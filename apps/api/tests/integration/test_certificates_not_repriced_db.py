"""A gift certificate is paid at its face value, so PENDING orders are never repriced for one."""

from collections.abc import AsyncIterator
from unittest.mock import AsyncMock, patch

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.auth.models import Role
from app.auth.token_service import create_access_token
from app.cart.service import CartService
from app.catalog.results import FaceValueSpec
from app.catalog.service import ProductService
from app.db import get_session
from app.main import app
from app.orders.models import Order
from app.orders.service import OrdersService
from tests.integration.factories import make_cycle, make_product, make_user, variant_id

pytestmark = pytest.mark.usefixtures("certificates_on_sale")

BASE = "/admin/certificates/designs"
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


async def _headers(session: AsyncSession) -> dict[str, str]:
    user = await make_user(session, role=Role.ADMIN)
    return {"Authorization": f"Bearer {create_access_token(user.id, Role.ADMIN)}"}


async def _pending_with_certificate(session: AsyncSession) -> tuple[object, object, object]:
    user = await make_user(session)
    await make_cycle(session)
    design = await ProductService(session).create_certificate(
        name="Сертификат",
        slug="gift",
        face_values=[FaceValueSpec(face_value_cents=FACE), FaceValueSpec(face_value_cents=300_000)],
    )
    face = next(v for v in design.live_variants if v.face_value_cents == FACE)
    goods = await make_product(session, price_cents=100_000)
    cart = CartService(session)
    await cart.add_item(user.id, variant_id(goods), 1)
    await cart.add_item(user.id, face.id, 2)
    order = await OrdersService(session).checkout(user.id, note=None)
    return design, face, order


async def _reload(session: AsyncSession, order: object) -> None:
    await session.execute(
        select(Order)
        .options(selectinload(Order.items))
        .where(Order.id == order.id)  # type: ignore[attr-defined]
        .execution_options(populate_existing=True)
    )


def _snapshot(order: object) -> tuple[object, ...]:
    return (
        order.revision,  # type: ignore[attr-defined]
        order.total_cents,  # type: ignore[attr-defined]
        sorted(
            (i.variant_id, i.quantity, i.product_price_cents, i.product_face_value_cents)
            for i in order.items  # type: ignore[attr-defined]
        ),
    )


async def test_changing_a_face_value_in_place_is_refused_and_pending_orders_stay(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _headers(db_session)
    design, face, order = await _pending_with_certificate(db_session)
    before = _snapshot(order)

    response = await client.patch(
        f"{BASE}/{design.id}",  # type: ignore[attr-defined]
        json={"faceValues": [{"id": str(face.id), "faceValueCents": 700_000}]},  # type: ignore[attr-defined]
        headers=headers,
    )

    assert response.status_code == 409
    assert response.json()["detail"] == "certificate_face_value_immutable"
    await _reload(db_session, order)
    await db_session.refresh(face)  # type: ignore[arg-type]
    assert _snapshot(order) == before
    assert (face.face_value_cents, face.price_cents) == (FACE, FACE)  # type: ignore[attr-defined]


async def test_withdrawing_and_re_adding_a_face_value_touches_no_other_line(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _headers(db_session)
    design, face, order = await _pending_with_certificate(db_session)
    goods_line = next(i for i in order.items if i.product_face_value_cents is None)  # type: ignore[attr-defined]
    goods_before = (goods_line.product_price_cents, goods_line.quantity)
    url = f"{BASE}/{design.id}"  # type: ignore[attr-defined]

    with patch(
        "app.catalog.certificates_router.notify_orders_item_dropped", new_callable=AsyncMock
    ):
        gone = await client.patch(
            url, json={"faceValues": [{"faceValueCents": 300_000}]}, headers=headers
        )
        assert gone.status_code == 200, gone.text
        # The withdrawn value took its line out of the PENDING order.
        await _reload(db_session, order)
        assert all(i.variant_id != face.id for i in order.items)  # type: ignore[attr-defined]
        total_after_drop = order.total_cents  # type: ignore[attr-defined]

        back = await client.patch(
            url,
            json={"faceValues": [{"faceValueCents": 300_000}, {"faceValueCents": FACE}]},
            headers=headers,
        )
        assert back.status_code == 200, back.text

    # Revived as itself, price == face value as before; nothing was repriced or re-added.
    await db_session.refresh(face)  # type: ignore[arg-type]
    assert face.deleted_at is None  # type: ignore[attr-defined]
    assert (face.face_value_cents, face.price_cents) == (FACE, FACE)  # type: ignore[attr-defined]
    await _reload(db_session, order)
    assert order.total_cents == total_after_drop  # type: ignore[attr-defined]
    assert all(i.variant_id != face.id for i in order.items)  # type: ignore[attr-defined]
    assert (goods_line.product_price_cents, goods_line.quantity) == goods_before


async def test_reprice_and_rename_leave_a_certificate_line_alone(
    db_session: AsyncSession,
) -> None:
    _, face, order = await _pending_with_certificate(db_session)
    before = _snapshot(order)
    service = OrdersService(db_session)

    changes = await service.reprice_variants({face.id: 1})  # type: ignore[attr-defined]
    await service.rename_variants({face.id: "Rose"})  # type: ignore[attr-defined]

    assert changes == []
    await _reload(db_session, order)
    assert _snapshot(order) == before
    line = next(i for i in order.items if i.variant_id == face.id)  # type: ignore[attr-defined]
    assert line.product_shade is None


async def test_goods_are_still_repriced_in_the_same_order(db_session: AsyncSession) -> None:
    _, face, order = await _pending_with_certificate(db_session)
    goods_line = next(i for i in order.items if i.product_face_value_cents is None)  # type: ignore[attr-defined]
    changes = await OrdersService(db_session).reprice_variants(
        {goods_line.variant_id: 120_000, face.id: 1}  # type: ignore[attr-defined]
    )
    assert [c.new_price_cents for c in changes] == [120_000]
    assert order.total_cents == 120_000 + 2 * FACE  # type: ignore[attr-defined]
