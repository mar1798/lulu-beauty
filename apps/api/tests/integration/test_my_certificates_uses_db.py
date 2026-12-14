"""«Мои сертификаты»: история списаний и её приватность, SPENT и остаток в реестре."""

import uuid
from collections.abc import AsyncIterator
from datetime import UTC, datetime, timedelta

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.models import Role
from app.auth.token_service import create_access_token
from app.cart.service import CartService
from app.certificates.models import GiftCertificate, OrderCertificate, OrderCertificateStatus
from app.certificates.service import CertificatesService
from app.db import get_session
from app.main import app
from app.orders.models import Order
from app.orders.service import OrdersService
from tests.integration.factories import make_cycle, make_product, make_user, variant_id

pytestmark = pytest.mark.usefixtures("certificates_on_sale")

NOW = datetime.now(UTC)
FACE = 30_000
PRICE = 10_000


@pytest.fixture
async def client(db_session: AsyncSession) -> AsyncIterator[AsyncClient]:
    async def _session() -> AsyncIterator[AsyncSession]:
        yield db_session

    app.dependency_overrides[get_session] = _session
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as http:
            yield http
    finally:
        app.dependency_overrides.clear()


def _auth(user_id: uuid.UUID, role: Role = Role.CUSTOMER) -> dict[str, str]:
    return {"Authorization": f"Bearer {create_access_token(user_id, role)}"}


async def _certificate(
    session: AsyncSession, buyer_id: uuid.UUID, face: int = FACE
) -> GiftCertificate:
    certificate = GiftCertificate(
        code=f"GIFT-{uuid.uuid4().hex[:4].upper()}-{uuid.uuid4().hex[:4].upper()}".replace(
            "0", "A"
        ).replace("1", "B"),
        unit_index=0,
        face_value_cents=face,
        buyer_id=buyer_id,
        valid_from=NOW - timedelta(days=1),
        valid_until=NOW + timedelta(days=90),
    )
    session.add(certificate)
    await session.flush()
    return certificate


async def _spend(session: AsyncSession, user_id: uuid.UUID, certificate: GiftCertificate) -> Order:
    product = await make_product(session, price_cents=PRICE, slug=f"p-{uuid.uuid4().hex[:8]}")
    await CartService(session).add_item(user_id, variant_id(product), 1)
    order = await OrdersService(session).checkout(user_id, note=None)
    order, _ = await OrdersService(session).add_certificate(
        user_id, order.id, certificate.code, revision=order.revision
    )
    return order


async def test_uses_list_own_and_foreign_orders_without_leaking_the_foreign_one(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    buyer = await make_user(db_session)
    recipient = await make_user(db_session)
    await make_cycle(db_session)
    certificate = await _certificate(db_session, buyer.id)
    own = await _spend(db_session, buyer.id, certificate)
    foreign = await _spend(db_session, recipient.id, certificate)

    body = (await client.get("/me/certificates", headers=_auth(buyer.id))).json()

    [item] = body
    uses = item["uses"]
    assert len(uses) == 2
    by_own = {use["isOwnOrder"]: use for use in uses}
    assert by_own[True]["orderId"] == str(own.id)
    assert by_own[False]["orderId"] is None
    assert {use["amountCents"] for use in uses} == {PRICE}
    assert {use["status"] for use in uses} == {"RESERVED"}
    assert "createdAt" in by_own[False]
    # Nothing else of the recipient's order is in the response.
    assert str(foreign.id) not in str(body)
    assert str(recipient.id) not in str(body)
    # The balance is what `balance()` says: the face value less both reservations.
    assert item["balanceCents"] == FACE - 2 * PRICE
    assert item["balanceCents"] == await CertificatesService(db_session).balance(certificate)


async def test_released_uses_are_not_listed_and_used_ones_are(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    buyer = await make_user(db_session)
    await make_cycle(db_session)
    certificate = await _certificate(db_session, buyer.id)
    order = await _spend(db_session, buyer.id, certificate)
    row = await db_session.scalar(
        select(OrderCertificate).where(OrderCertificate.order_id == order.id)
    )
    assert row is not None

    row.status = OrderCertificateStatus.RELEASED
    await db_session.flush()
    [item] = (await client.get("/me/certificates", headers=_auth(buyer.id))).json()
    assert item["uses"] == []
    assert item["balanceCents"] == FACE

    row.status = OrderCertificateStatus.USED
    await db_session.flush()
    [item] = (await client.get("/me/certificates", headers=_auth(buyer.id))).json()
    assert [(u["status"], u["isOwnOrder"]) for u in item["uses"]] == [("USED", True)]


async def test_a_use_whose_order_was_deleted_is_not_an_own_order(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    buyer = await make_user(db_session)
    await make_cycle(db_session)
    certificate = await _certificate(db_session, buyer.id)
    order = await _spend(db_session, buyer.id, certificate)
    row = await db_session.scalar(
        select(OrderCertificate).where(OrderCertificate.order_id == order.id)
    )
    assert row is not None
    row.status = OrderCertificateStatus.USED
    row.order_id = None
    await db_session.flush()

    [item] = (await client.get("/me/certificates", headers=_auth(buyer.id))).json()

    assert item["uses"][0]["orderId"] is None
    assert item["uses"][0]["isOwnOrder"] is False
    assert item["balanceCents"] == FACE - PRICE


async def test_the_register_counts_balances_and_filters_spent(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    admin = await make_user(db_session, role=Role.SUPER_ADMIN)
    buyer = await make_user(db_session)
    await make_cycle(db_session)
    partly = await _certificate(db_session, buyer.id, 30_000)
    spent = await _certificate(db_session, buyer.id, PRICE)
    await _spend(db_session, buyer.id, partly)  # holds 10 000, 20 000 left
    foreign = await make_user(db_session)
    spent_order = await _spend(db_session, foreign.id, spent)  # holds all of 10 000

    service = CertificatesService(db_session)
    count, outstanding = await service.outstanding(NOW)
    assert (count, outstanding) == (1, 20_000)

    page = (
        await client.get("/admin/certificates", headers=_auth(admin.id, Role.SUPER_ADMIN))
    ).json()
    assert page["summary"] == {"activeCount": 1, "outstandingCents": 20_000}
    states = {item["code"]: item["state"] for item in page["items"]}
    assert states == {partly.code: "ACTIVE", spent.code: "SPENT"}

    for state, expected in (("SPENT", spent.code), ("ACTIVE", partly.code)):
        filtered = (
            await client.get(
                "/admin/certificates",
                params={"state": state},
                headers=_auth(admin.id, Role.SUPER_ADMIN),
            )
        ).json()
        assert [item["code"] for item in filtered["items"]] == [expected]
    # The admin may open any order.
    spent_item = next(i for i in page["items"] if i["code"] == spent.code)
    assert spent_item["uses"][0]["orderId"] == str(spent_order.id)
    assert spent_item["uses"][0]["isOwnOrder"] is True
