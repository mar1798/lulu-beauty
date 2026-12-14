"""`GET /me/certificates` over HTTP, against the real database."""

import uuid
from collections.abc import AsyncIterator
from datetime import UTC, datetime, timedelta

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import delete, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.models import Role
from app.auth.token_service import create_access_token
from app.cart.service import CartService
from app.catalog.models import Product
from app.catalog.results import FaceValueSpec
from app.catalog.service import ProductService
from app.certificates.models import GiftCertificate, GiftCertificateStatus
from app.certificates.schemas import CertificateState, certificate_state
from app.certificates.service import CertificatesService
from app.db import get_session
from app.main import app
from app.orders.models import Order
from app.orders.service import OrdersService
from tests.integration.factories import make_cycle, make_user

pytestmark = pytest.mark.usefixtures("certificates_on_sale")

NOW = datetime.now(UTC)
FACE = 500_000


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


def _auth(user_id: uuid.UUID) -> dict[str, str]:
    return {"Authorization": f"Bearer {create_access_token(user_id, Role.CUSTOMER)}"}


async def _bought(
    session: AsyncSession,
    user_id: uuid.UUID,
    *,
    until: datetime | None = None,
    units: int = 1,
    slug: str = "gift",
) -> tuple[Order, Product]:
    design = await ProductService(session).create_certificate(
        name=f"Сертификат {slug}", slug=slug, face_values=[FaceValueSpec(face_value_cents=FACE)]
    )
    await CartService(session).add_item(user_id, design.live_variants[0].id, units)
    order = await OrdersService(session).checkout(user_id, note=None)
    service = CertificatesService(session)
    for unit in range(units):
        await service.issue(
            order,
            order.items[0],
            unit,
            valid_from=NOW - timedelta(days=1),
            valid_until=until or NOW + timedelta(days=90),
        )
    return order, design


async def test_requires_login(client: AsyncClient) -> None:
    assert (await client.get("/me/certificates")).status_code == 401


async def test_empty_for_a_customer_without_certificates(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    user = await make_user(db_session)

    response = await client.get("/me/certificates", headers=_auth(user.id))

    assert response.status_code == 200
    assert response.json() == []


async def test_lists_only_the_callers_own_certificates(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await make_cycle(db_session)
    me = await make_user(db_session)
    other = await make_user(db_session)
    await _bought(db_session, me.id, slug="mine")
    _, _ = await _bought(db_session, other.id, slug="theirs")
    other_codes = {c.code for c in await CertificatesService(db_session).list_for_buyer(other.id)}

    response = await client.get("/me/certificates", headers=_auth(me.id))

    assert response.status_code == 200
    body = response.json()
    assert len(body) == 1
    assert body[0]["code"] not in other_codes
    assert body[0]["designName"] == "Сертификат mine"


async def test_fields_and_active_state(client: AsyncClient, db_session: AsyncSession) -> None:
    await make_cycle(db_session)
    user = await make_user(db_session)
    order, _ = await _bought(db_session, user.id)

    item = (await client.get("/me/certificates", headers=_auth(user.id))).json()[0]

    assert item["code"].startswith("GIFT-")
    assert (item["faceValueCents"], item["balanceCents"]) == (FACE, FACE)
    assert item["status"] == "ACTIVE" and item["state"] == "ACTIVE"
    assert item["sourceOrderId"] == str(order.id)
    assert item["uses"] == []
    assert {"id", "validFrom", "validUntil", "createdAt"} <= item.keys()


async def test_states_expired_revoked_and_late(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await make_cycle(db_session)
    user = await make_user(db_session)
    order, _ = await _bought(db_session, user.id, units=2)
    service = CertificatesService(db_session)
    first, second = await service.list_for_order(order.id)
    first.valid_until = NOW - timedelta(seconds=1)
    first.valid_from = NOW - timedelta(days=5)
    await service.revoke(second)
    assert second.status is GiftCertificateStatus.REVOKED
    await _bought(db_session, user.id, slug="late", until=NOW - timedelta(hours=1))
    await db_session.flush()

    items = (await client.get("/me/certificates", headers=_auth(user.id))).json()

    assert len(items) == 3
    states = {i["id"]: i["state"] for i in items}
    assert states[str(first.id)] == "EXPIRED"
    assert states[str(second.id)] == "REVOKED"
    late = [i for i in items if i["id"] not in {str(first.id), str(second.id)}]
    assert [i["state"] for i in late] == ["EXPIRED"]


async def test_revoked_wins_over_expired(client: AsyncClient, db_session: AsyncSession) -> None:
    await make_cycle(db_session)
    user = await make_user(db_session)
    order, _ = await _bought(db_session, user.id, until=NOW - timedelta(hours=1))
    (certificate,) = await CertificatesService(db_session).list_for_order(order.id)
    certificate.status = GiftCertificateStatus.REVOKED
    await db_session.flush()

    item = (await client.get("/me/certificates", headers=_auth(user.id))).json()[0]

    assert item["state"] == "REVOKED"


def _cert_at(valid_until: datetime) -> GiftCertificate:
    return GiftCertificate(status=GiftCertificateStatus.ACTIVE, valid_until=valid_until)


def test_state_boundary_valid_until_equal_to_now_is_expired() -> None:
    now = datetime.now(UTC)

    assert certificate_state(_cert_at(now), FACE, now) is CertificateState.EXPIRED
    assert (
        certificate_state(_cert_at(now + timedelta(seconds=1)), FACE, now)
        is CertificateState.ACTIVE
    )


def test_state_zero_balance_is_spent() -> None:
    now = datetime.now(UTC)

    assert certificate_state(_cert_at(now + timedelta(days=1)), 0, now) is CertificateState.SPENT


async def test_newest_first_with_units_in_order(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await make_cycle(db_session)
    user = await make_user(db_session)
    older_order, _ = await _bought(db_session, user.id, units=3, slug="older")
    newer_order, _ = await _bought(db_session, user.id, units=1, slug="newer")
    service = CertificatesService(db_session)
    older = await service.list_for_order(older_order.id)
    (newer,) = await service.list_for_order(newer_order.id)
    for certificate in older:
        certificate.created_at = NOW - timedelta(days=2)
    newer.created_at = NOW - timedelta(days=1)
    await db_session.flush()

    items = (await client.get("/me/certificates", headers=_auth(user.id))).json()

    assert [i["id"] for i in items] == [str(newer.id), *(str(c.id) for c in older)]
    assert [c.unit_index for c in older] == [0, 1, 2]


async def test_readable_with_the_storefront_switch_off(
    client: AsyncClient, db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    await make_cycle(db_session)
    user = await make_user(db_session)
    await _bought(db_session, user.id)
    monkeypatch.setattr("app.config.settings.gift_certificates_on_sale", False)

    response = await client.get("/me/certificates", headers=_auth(user.id))

    assert response.status_code == 200
    assert len(response.json()) == 1


async def test_archived_design_still_gives_its_name(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await make_cycle(db_session)
    user = await make_user(db_session)
    headers = _auth(user.id)
    _, design = await _bought(db_session, user.id, slug="old")
    await db_session.execute(
        update(Product).where(Product.id == design.id).values(deleted_at=datetime.now(UTC))
    )
    db_session.expire_all()

    item = (await client.get("/me/certificates", headers=headers)).json()[0]

    assert item["designName"] == "Сертификат old"


async def test_design_deleted_gives_null_name(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await make_cycle(db_session)
    user = await make_user(db_session)
    headers = _auth(user.id)
    _, design = await _bought(db_session, user.id)
    # Designs are archived, never deleted (a hard delete trips order_items' variant FK); the
    # state under test is what the FKs' SET NULL would leave on the certificate.
    await db_session.execute(
        update(GiftCertificate)
        .where(GiftCertificate.product_id == design.id)
        .values(product_id=None, variant_id=None)
    )
    db_session.expire_all()

    item = (await client.get("/me/certificates", headers=headers)).json()[0]

    assert item["designName"] is None


async def test_order_deleted_gives_null_source_order(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await make_cycle(db_session)
    user = await make_user(db_session)
    headers = _auth(user.id)
    order, _ = await _bought(db_session, user.id)
    order_id = order.id
    await db_session.execute(delete(Order).where(Order.id == order_id))
    db_session.expire_all()

    item = (await client.get("/me/certificates", headers=headers)).json()[0]

    assert item["sourceOrderId"] is None
