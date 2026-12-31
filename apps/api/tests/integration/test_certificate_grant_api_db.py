"""`POST /admin/certificates`: an admin grants a certificate, over HTTP (real database)."""

import asyncio
import uuid
from collections.abc import AsyncIterator
from datetime import UTC, date, datetime, timedelta
from typing import Any
from unittest.mock import AsyncMock

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.models import Role, User
from app.auth.token_service import create_access_token
from app.cart.service import CartService
from app.catalog.models import Product
from app.catalog.results import FaceValueSpec
from app.catalog.service import ProductService
from app.certificates.models import GiftCertificate
from app.certificates.service import (
    MAX_EXTENSION,
    CertificatesService,
    end_of_shop_day,
    shop_zone,
)
from app.db import get_session
from app.main import app
from app.telegram.service import Delivery
from app.users.service import UsersService
from tests.integration.factories import make_cycle, make_product, make_user, variant_id

FACE = 300_000
CHAT = 4242


def _today() -> date:
    return datetime.now(shop_zone()).date()


LAST_DAY = _today() + timedelta(days=90)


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


@pytest.fixture
def delivered(monkeypatch: pytest.MonkeyPatch) -> AsyncMock:
    """Every text the bot would send; the notification itself runs for real."""
    deliver = AsyncMock(return_value=Delivery.SENT)
    monkeypatch.setattr("app.telegram.notify.notifications_service._deliver", deliver)
    return deliver


def _auth(user: User) -> dict[str, str]:
    return {"Authorization": f"Bearer {create_access_token(user.id, user.role)}"}


async def _setup(session: AsyncSession) -> tuple[User, User, Product]:
    admin = await make_user(session, role=Role.ADMIN, name="Owner")
    user = await make_user(session, name="Анна", telegram_chat_id=CHAT)
    design = await ProductService(session).create_certificate(
        name="Сертификат", slug="gift", face_values=[FaceValueSpec(face_value_cents=FACE)]
    )
    await session.commit()
    return admin, user, design


def _body(user: User, design: Product, **changes: Any) -> dict[str, Any]:
    return {
        "requestId": str(uuid.uuid4()),
        "userId": str(user.id),
        "designId": str(design.id),
        "variantId": str(design.live_variants[0].id),
        "validUntil": LAST_DAY.isoformat(),
        **changes,
    }


async def _count(session: AsyncSession) -> int:
    return await session.scalar(select(func.count()).select_from(GiftCertificate)) or 0


async def test_grants_a_code_answers_the_register_row_and_tells_the_recipient(
    client: AsyncClient, db_session: AsyncSession, delivered: AsyncMock
) -> None:
    admin, user, design = await _setup(db_session)

    response = await client.post(
        "/admin/certificates",
        json=_body(user, design, note="  За\nотзыв ", message=" С днём рождения! "),
        headers=_auth(admin),
    )

    assert response.status_code == 201
    row = response.json()
    assert row["code"].startswith("GIFT-")
    assert (row["faceValueCents"], row["balanceCents"], row["state"]) == (FACE, FACE, "ACTIVE")
    assert datetime.fromisoformat(row["validUntil"]) == end_of_shop_day(LAST_DAY)
    assert row["isGift"] is True
    assert (row["giftMessage"], row["grantNote"]) == ("С днём рождения!", "За отзыв")
    assert row["grantedBy"] == {"id": str(admin.id), "name": "Owner"}
    assert row["buyer"]["id"] == str(user.id)
    assert row["sourceOrderId"] is None and row["uses"] == []
    assert row["designName"] == "Сертификат"
    register = (await client.get("/admin/certificates", headers=_auth(admin))).json()
    assert register["items"] == [row]
    assert register["summary"] == {"activeCount": 1, "outstandingCents": FACE}

    (call,) = delivered.await_args_list
    assert call.args[0] == CHAT and call.kwargs["parse_mode"] == "HTML"
    text = call.args[1]
    assert text.startswith("🎁 Вам подарили сертификат Sululu\n«С днём рождения!»\n")
    assert f"<code>{row['code']}</code>" in text
    assert "За отзыв" not in text and "Перешлите" not in text


async def test_blank_texts_are_stored_as_none(
    client: AsyncClient, db_session: AsyncSession, delivered: AsyncMock
) -> None:
    admin, user, design = await _setup(db_session)

    row = (
        await client.post(
            "/admin/certificates",
            json=_body(user, design, note="   ", message=" \n\t "),
            headers=_auth(admin),
        )
    ).json()

    assert row["grantNote"] is None and row["giftMessage"] is None
    assert "«" not in delivered.await_args_list[0].args[1]


@pytest.mark.parametrize("field", ["note", "message"])
async def test_a_text_is_capped_at_300_characters(
    client: AsyncClient, db_session: AsyncSession, delivered: AsyncMock, field: str
) -> None:
    admin, user, design = await _setup(db_session)

    too_long = await client.post(
        "/admin/certificates", json=_body(user, design, **{field: "я" * 301}), headers=_auth(admin)
    )
    padded = await client.post(
        "/admin/certificates",
        json=_body(user, design, **{field: f"  {'я' * 300}  "}),
        headers=_auth(admin),
    )

    assert too_long.status_code == 422
    assert padded.status_code == 201
    assert await _count(db_session) == 1


async def test_a_repeat_answers_200_with_the_same_code_and_one_message(
    client: AsyncClient, db_session: AsyncSession, delivered: AsyncMock
) -> None:
    admin, user, design = await _setup(db_session)
    body = _body(user, design)

    first = await client.post("/admin/certificates", json=body, headers=_auth(admin))
    again = await client.post("/admin/certificates", json=body, headers=_auth(admin))

    assert (first.status_code, again.status_code) == (201, 200)
    assert again.json() == first.json()
    assert await _count(db_session) == 1
    assert delivered.await_count == 1


async def test_parallel_requests_issue_one_code_and_one_message(
    db_session: AsyncSession, delivered: AsyncMock
) -> None:
    admin, user, design = await _setup(db_session)
    body = _body(user, design)

    # No session override: each request takes its own from the pool.
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as http:
        responses = await asyncio.gather(
            *(http.post("/admin/certificates", json=body, headers=_auth(admin)) for _ in range(3))
        )

    assert sorted(r.status_code for r in responses) == [200, 200, 201]
    assert len({r.json()["code"] for r in responses}) == 1
    assert await _count(db_session) == 1
    assert delivered.await_count == 1


async def test_only_an_admin_grants(
    client: AsyncClient, db_session: AsyncSession, delivered: AsyncMock
) -> None:
    _, user, design = await _setup(db_session)
    body = _body(user, design)

    anonymous = await client.post("/admin/certificates", json=body)
    customer = await client.post("/admin/certificates", json=body, headers=_auth(user))

    assert (anonymous.status_code, customer.status_code) == (401, 403)
    assert await _count(db_session) == 0
    delivered.assert_not_awaited()


async def test_refusals_carry_their_codes(
    client: AsyncClient, db_session: AsyncSession, delivered: AsyncMock
) -> None:
    admin, user, design = await _setup(db_session)
    goods = await make_product(db_session)
    erased = await make_user(db_session)
    await UsersService(db_session).delete_account(erased.id)
    archived = await ProductService(db_session).create_certificate(
        name="Старый", slug="old", face_values=[FaceValueSpec(face_value_cents=FACE)]
    )
    archived_variant = archived.live_variants[0].id
    archived.deleted_at = datetime.now(UTC)
    await db_session.commit()
    farthest = (datetime.now(UTC) + MAX_EXTENSION).astimezone(shop_zone()).date()

    cases: list[tuple[dict[str, Any], int, str]] = [
        ({"userId": str(uuid.uuid4())}, 404, "user_not_found"),
        ({"userId": str(erased.id)}, 404, "user_not_found"),
        ({"designId": str(uuid.uuid4())}, 404, "product_not_found"),
        (
            {"designId": str(archived.id), "variantId": str(archived_variant)},
            404,
            "product_not_found",
        ),
        ({"designId": str(goods.id)}, 409, "product_kind_mismatch"),
        ({"variantId": str(archived_variant)}, 404, "certificate_face_value_not_found"),
        (
            {"validUntil": (_today() - timedelta(days=1)).isoformat()},
            422,
            "certificate_valid_until_invalid",
        ),
        (
            {"validUntil": (farthest + timedelta(days=1)).isoformat()},
            422,
            "certificate_valid_until_invalid",
        ),
    ]
    for changes, status_code, code in cases:
        response = await client.post(
            "/admin/certificates", json=_body(user, design, **changes), headers=_auth(admin)
        )
        assert (response.status_code, response.json()["detail"]) == (status_code, code), changes
    assert await _count(db_session) == 0
    delivered.assert_not_awaited()


async def test_a_face_value_out_of_stock_is_granted(
    client: AsyncClient, db_session: AsyncSession, delivered: AsyncMock
) -> None:
    admin, user, design = await _setup(db_session)
    design.live_variants[0].in_stock = False
    design.in_stock = False
    await db_session.commit()

    response = await client.post(
        "/admin/certificates", json=_body(user, design), headers=_auth(admin)
    )

    assert response.status_code == 201


async def test_the_recipient_sees_the_gift_but_never_the_note(
    client: AsyncClient, db_session: AsyncSession, delivered: AsyncMock
) -> None:
    admin, user, design = await _setup(db_session)
    await client.post(
        "/admin/certificates",
        json=_body(user, design, note="секретная заметка", message="Поздравляем"),
        headers=_auth(admin),
    )

    response = await client.get("/me/certificates", headers=_auth(user))

    (item,) = response.json()
    assert item["isGift"] is True and item["giftMessage"] == "Поздравляем"
    assert "grantNote" not in item and "grantedBy" not in item
    assert "секретная заметка" not in response.text


async def test_a_granted_code_pays_an_order_and_is_extended_and_revoked(
    client: AsyncClient, db_session: AsyncSession, delivered: AsyncMock
) -> None:
    admin, user, design = await _setup(db_session)
    headers = _auth(admin)
    row = (
        await client.post("/admin/certificates", json=_body(user, design), headers=headers)
    ).json()
    await make_cycle(db_session)
    goods = await make_product(db_session, price_cents=10_000)
    await CartService(db_session).add_item(user.id, variant_id(goods), 1)
    await db_session.commit()

    order = await client.post(
        "/orders/checkout", json={"promoCode": row["code"]}, headers=_auth(user)
    )

    assert order.status_code == 201
    assert order.json()["certificate"]["code"] == row["code"]
    (held,) = (await client.get("/admin/certificates", headers=headers)).json()["items"]
    assert held["balanceCents"] == FACE - 10_000
    assert [use["orderId"] for use in held["uses"]] == [order.json()["id"]]
    # A gift owes no code to anyone: the sweep finds nothing to issue.
    assert await CertificatesService(db_session).issue_missing() == []

    later = LAST_DAY + timedelta(days=10)
    extended = await client.post(
        f"/admin/certificates/{row['id']}/extend",
        json={"validUntil": later.isoformat()},
        headers=headers,
    )
    assert datetime.fromisoformat(extended.json()["validUntil"]) == end_of_shop_day(later)
    assert extended.json()["grantedBy"]["id"] == str(admin.id)

    other = (
        await client.post("/admin/certificates", json=_body(user, design), headers=headers)
    ).json()
    revoked = await client.post(f"/admin/certificates/{other['id']}/revoke", headers=headers)
    assert (revoked.status_code, revoked.json()["state"]) == (200, "REVOKED")
    assert revoked.json()["isGift"] is True
