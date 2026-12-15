"""Дизайн сертификата не сохраняется в избранное: ни вручную, ни слиянием, ни при закрытии сбора."""

from datetime import UTC, datetime, timedelta

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.dependencies import CurrentUser, get_current_user
from app.auth.models import Role
from app.cart.models import Cart, CartItem
from app.cart.service import CartService
from app.catalog.models import Product, ProductKind
from app.catalog.service import ProductKindMismatchError
from app.cycles.scheduler_service import CycleSchedulerService
from app.db import get_session
from app.main import app
from app.wishlist.models import WishlistItem
from app.wishlist.service import WishlistService
from tests.integration.factories import make_cycle, make_product, make_user, variant_id


async def _design(session: AsyncSession) -> Product:
    design = await make_product(session, name="Сертификат", price_cents=300000)
    design.kind = ProductKind.GIFT_CERTIFICATE
    design.variants[0].face_value_cents = 300000
    await session.flush()
    return design


async def test_add_item_refuses_a_design(db_session: AsyncSession) -> None:
    user = await make_user(db_session)
    design = await _design(db_session)

    with pytest.raises(ProductKindMismatchError):
        await WishlistService(db_session).add_item(user.id, design.id)

    assert (await db_session.execute(select(WishlistItem))).scalars().all() == []


async def test_add_item_route_answers_409_for_a_design(db_session: AsyncSession) -> None:
    user = await make_user(db_session)
    design = await _design(db_session)
    app.dependency_overrides[get_session] = lambda: db_session
    app.dependency_overrides[get_current_user] = lambda: CurrentUser(id=user.id, role=Role.CUSTOMER)
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as c:
            response = await c.post("/wishlist/items", json={"productId": str(design.id)})
    finally:
        app.dependency_overrides.clear()

    assert response.status_code == 409
    assert response.json()["detail"] == "product_kind_mismatch"


async def test_merge_skips_a_design_and_keeps_the_goods(db_session: AsyncSession) -> None:
    user = await make_user(db_session)
    cream = await make_product(db_session, name="Крем")
    design = await _design(db_session)

    response = await WishlistService(db_session).merge(user.id, [design.id, cream.id])

    assert [item.product.id for item in response.items] == [cream.id]
    stored = await db_session.execute(
        select(WishlistItem.product_id).where(WishlistItem.user_id == user.id)
    )
    assert list(stored.scalars().all()) == [cream.id]


async def test_preview_drops_a_design(db_session: AsyncSession) -> None:
    cream = await make_product(db_session, name="Крем")
    design = await _design(db_session)

    response = await WishlistService(db_session).preview([design.id, cream.id])

    assert [product.id for product in response.products] == [cream.id]


async def test_a_stored_design_row_never_reaches_the_list(db_session: AsyncSession) -> None:
    user = await make_user(db_session)
    design = await _design(db_session)
    db_session.add(WishlistItem(user_id=user.id, product_id=design.id))
    await db_session.flush()

    assert (await WishlistService(db_session).get_wishlist(user.id)).items == []


async def test_cart_rescue_skips_certificate_lines(db_session: AsyncSession) -> None:
    user = await make_user(db_session)
    only_design = await make_user(db_session)
    cycle = await make_cycle(db_session, deadline_at=datetime.now(UTC) + timedelta(seconds=1))
    cream = await make_product(db_session, name="Крем")
    design = await _design(db_session)
    cart = CartService(db_session)
    await cart.add_item(user.id, variant_id(cream), 1)
    await cart.add_item(user.id, variant_id(design), 1)
    await cart.add_item(only_design.id, variant_id(design), 1)
    cycle.deadline_at = datetime.now(UTC) - timedelta(seconds=1)
    await db_session.flush()

    closures = await CycleSchedulerService(db_session).sweep_deadlines()

    assert [(r.user_id, r.saved, r.dropped, r.certificates) for r in closures[0].rescued_carts] == [
        (user.id, 1, 0, 1)
    ]
    rows = await db_session.execute(select(WishlistItem.user_id, WishlistItem.product_id))
    assert [tuple(row) for row in rows.all()] == [(user.id, cream.id)]
    # The certificate is not saved to the wishlist, but it is not lost: it moves to the
    # cycle-less cart, and the cycle's own carts are emptied.
    lines = (
        await db_session.execute(
            select(Cart.user_id, Cart.cycle_id, CartItem.variant_id).join(Cart)
        )
    ).all()
    assert sorted((tuple(row) for row in lines), key=str) == sorted(
        [(user.id, None, variant_id(design)), (only_design.id, None, variant_id(design))], key=str
    )
