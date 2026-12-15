"""Carts across a cycle boundary: opening adopts the cycle-less carts, closing leaves
the gift certificates in them while the goods go to the wishlist."""

import uuid
from datetime import UTC, datetime, timedelta

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.cart.cycle_transfer import adopt_cycleless_carts
from app.cart.models import Cart, CartItem
from app.cart.service import CartService
from app.catalog.models import ProductVariant
from app.catalog.results import FaceValueSpec
from app.catalog.service import ProductService
from app.cycles.models import CycleStatus
from app.cycles.scheduler_service import CycleSchedulerService
from app.cycles.service import CyclesService
from app.telegram import messages
from app.wishlist.service import WishlistService
from tests.integration.factories import make_cycle, make_product, make_user, variant_id

FACE = 300_000


async def _design(session: AsyncSession, slug: str = "gift") -> uuid.UUID:
    design = await ProductService(session).create_certificate(
        name=f"Сертификат {slug}", slug=slug, face_values=[FaceValueSpec(face_value_cents=FACE)]
    )
    return design.live_variants[0].id


async def _carts(session: AsyncSession) -> list[tuple[uuid.UUID, uuid.UUID | None]]:
    rows = await session.execute(select(Cart.user_id, Cart.cycle_id))
    return [(user_id, cycle_id) for user_id, cycle_id in rows.all()]


async def _lines(session: AsyncSession, cart_id: uuid.UUID) -> dict[uuid.UUID, int]:
    rows = await session.execute(
        select(CartItem.variant_id, CartItem.quantity).where(CartItem.cart_id == cart_id)
    )
    return {variant: quantity for variant, quantity in rows.all()}


async def test_creating_a_cycle_adopts_the_cycleless_cart(db_session: AsyncSession) -> None:
    user = await make_user(db_session)
    gift = await _design(db_session)
    await CartService(db_session).add_item(user.id, gift, 2)

    cycle = await CyclesService(db_session).create(datetime.now(UTC) + timedelta(days=3), None)

    assert await _carts(db_session) == [(user.id, cycle.id)]
    response = await CartService(db_session).get_cart(user.id)
    assert response.cycle_id == cycle.id
    assert [(item.quantity) for item in response.items] == [2]


async def _seed(
    session: AsyncSession,
    user_id: uuid.UUID,
    cycle_id: uuid.UUID | None,
    variant: uuid.UUID,
    qty: int,
) -> Cart:
    """A cart with one line, written directly: the service only ever builds the cart of the
    cycle that is open, and these tests need both kinds side by side."""
    product_id = await session.scalar(
        select(ProductVariant.product_id).where(ProductVariant.id == variant)
    )
    assert product_id is not None
    cart = Cart(user_id=user_id, cycle_id=cycle_id)
    session.add(cart)
    await session.flush()
    session.add(CartItem(cart_id=cart.id, product_id=product_id, variant_id=variant, quantity=qty))
    await session.flush()
    return cart


async def test_adoption_keeps_the_larger_quantity_and_drops_the_cycleless_cart(
    db_session: AsyncSession,
) -> None:
    both = await make_user(db_session)
    only_cycleless = await make_user(db_session)
    gift = await _design(db_session)
    other_gift = await _design(db_session, "gift-2")
    cycle = await make_cycle(db_session)

    cycle_cart = await _seed(db_session, both.id, cycle.id, gift, 3)
    await _seed(db_session, both.id, None, gift, 2)
    cycleless_only = await _seed(db_session, only_cycleless.id, None, other_gift, 4)

    await adopt_cycleless_carts(db_session, cycle.id)

    assert sorted((await _carts(db_session)), key=str) == sorted(
        [(both.id, cycle.id), (only_cycleless.id, cycle.id)], key=str
    )
    assert await _lines(db_session, cycle_cart.id) == {gift: 3}
    # A user with no cart in the cycle keeps theirs: it is the cycle-less one, re-homed.
    assert await _lines(db_session, cycleless_only.id) == {other_gift: 4}

    # A second adoption has nothing left to do.
    await adopt_cycleless_carts(db_session, cycle.id)
    assert len(await _carts(db_session)) == 2


async def test_adoption_takes_the_larger_of_the_two_quantities(db_session: AsyncSession) -> None:
    user = await make_user(db_session)
    gift = await _design(db_session)
    cycle = await make_cycle(db_session)
    cycle_cart = await _seed(db_session, user.id, cycle.id, gift, 1)
    await _seed(db_session, user.id, None, gift, 6)

    await adopt_cycleless_carts(db_session, cycle.id)

    assert await _lines(db_session, cycle_cart.id) == {gift: 6}


async def test_a_closed_early_cycle_renamed_does_not_adopt(db_session: AsyncSession) -> None:
    user = await make_user(db_session)
    gift = await _design(db_session)
    cycle = await make_cycle(db_session, deadline_at=datetime.now(UTC) + timedelta(days=2))
    cycle.status = CycleStatus.CLOSED
    await db_session.flush()
    await CartService(db_session).add_item(user.id, gift, 1)

    await CyclesService(db_session).update(cycle.id, {"label": "Новое имя"})

    assert await _carts(db_session) == [(user.id, None)]


async def test_closing_keeps_certificates_in_the_cycleless_cart_and_wishlists_goods(
    db_session: AsyncSession,
) -> None:
    mixed = await make_user(db_session)
    only_gift = await make_user(db_session)
    only_goods = await make_user(db_session)
    cycle = await make_cycle(db_session, deadline_at=datetime.now(UTC) + timedelta(seconds=1))
    cream = await make_product(db_session, name="Крем")
    gift = await _design(db_session)

    cart = CartService(db_session)
    await cart.add_item(mixed.id, variant_id(cream), 1)
    await cart.add_item(mixed.id, gift, 2)
    await cart.add_item(only_gift.id, gift, 1)
    await cart.add_item(only_goods.id, variant_id(cream), 1)
    cycle.deadline_at = datetime.now(UTC) - timedelta(seconds=1)
    await db_session.flush()

    closures = await CycleSchedulerService(db_session).sweep_deadlines()

    # Goods: wishlist, as before. Only the mixed and goods-only carts are announced.
    rescued = {r.user_id: r for r in closures[0].rescued_carts}
    assert set(rescued) == {mixed.id, only_goods.id}
    assert (rescued[mixed.id].saved, rescued[mixed.id].certificates) == (1, 1)
    assert [
        i.product.name for i in (await WishlistService(db_session).get_wishlist(mixed.id)).items
    ] == ["Крем"]
    # Certificates: the cycle-less cart, quantities intact; the closed cycle's carts are empty.
    cycleless = {
        user_id: cart_id
        for cart_id, user_id in (
            await db_session.execute(select(Cart.id, Cart.user_id).where(Cart.cycle_id.is_(None)))
        ).all()
    }
    assert set(cycleless) == {mixed.id, only_gift.id}
    assert list((await _lines(db_session, cycleless[mixed.id])).values()) == [2]
    assert list((await _lines(db_session, cycleless[only_gift.id])).values()) == [1]
    leftovers = (
        await db_session.execute(select(CartItem.id).join(Cart).where(Cart.cycle_id == cycle.id))
    ).all()
    assert leftovers == []
    assert (await cart.get_cart(only_goods.id)).items == []
    assert [i.quantity for i in (await cart.get_cart(mixed.id)).items] == [2]


async def test_closing_does_not_double_a_certificate_already_in_the_cycleless_cart(
    db_session: AsyncSession,
) -> None:
    user = await make_user(db_session)
    gift = await _design(db_session)
    cycle = await make_cycle(db_session, deadline_at=datetime.now(UTC) + timedelta(seconds=1))
    await CartService(db_session).add_item(user.id, gift, 2)
    cycleless = await _seed(db_session, user.id, None, gift, 5)
    cycle.deadline_at = datetime.now(UTC) - timedelta(seconds=1)
    await db_session.flush()

    await CycleSchedulerService(db_session).sweep_deadlines()

    assert await _lines(db_session, cycleless.id) == {gift: 5}


async def test_a_sweep_of_an_overtaken_cycle_hands_certificates_to_the_open_one(
    db_session: AsyncSession,
) -> None:
    user = await make_user(db_session)
    gift = await _design(db_session)
    old = await make_cycle(db_session, deadline_at=datetime.now(UTC) + timedelta(seconds=1))
    await CartService(db_session).add_item(user.id, gift, 1)
    old.deadline_at = datetime.now(UTC) - timedelta(seconds=1)
    await db_session.flush()
    newer = await CyclesService(db_session).create(datetime.now(UTC) + timedelta(days=3), None)

    await CycleSchedulerService(db_session).sweep_deadlines()

    response = await CartService(db_session).get_cart(user.id)
    assert response.cycle_id == newer.id
    assert [item.quantity for item in response.items] == [1]


async def test_reopening_a_closed_cycle_adopts_the_cycleless_carts(
    db_session: AsyncSession,
) -> None:
    fresh = await make_user(db_session)
    both = await make_user(db_session)
    gift = await _design(db_session)
    cycle = await make_cycle(db_session, deadline_at=datetime.now(UTC) + timedelta(seconds=1))
    cart = CartService(db_session)
    await cart.add_item(fresh.id, gift, 3)
    await cart.add_item(both.id, gift, 1)
    cycle.deadline_at = datetime.now(UTC) - timedelta(seconds=1)
    await db_session.flush()
    await CycleSchedulerService(db_session).sweep_deadlines()
    assert cycle.status is CycleStatus.CLOSED
    # `both` has ordered again into the (emptied) cart of the cycle: same variant, smaller.
    both_cart = await db_session.scalar(
        select(Cart.id).where(Cart.user_id == both.id, Cart.cycle_id == cycle.id)
    )
    assert both_cart is not None
    product_id = await db_session.scalar(
        select(ProductVariant.product_id).where(ProductVariant.id == gift)
    )
    db_session.add(CartItem(cart_id=both_cart, product_id=product_id, variant_id=gift, quantity=1))
    await db_session.flush()
    parked = await db_session.scalar(
        select(Cart.id).where(Cart.user_id == both.id, Cart.cycle_id.is_(None))
    )
    assert parked is not None
    await db_session.execute(
        CartItem.__table__.update().where(CartItem.cart_id == parked).values(quantity=4)
    )

    await CyclesService(db_session).update(
        cycle.id, {"deadline_at": datetime.now(UTC) + timedelta(days=2)}
    )

    assert sorted(await _carts(db_session), key=str) == sorted(
        [(fresh.id, cycle.id), (both.id, cycle.id)], key=str
    )
    quantities = {
        user_id: list((await _lines(db_session, cart_id)).values())
        for cart_id, user_id in (await db_session.execute(select(Cart.id, Cart.user_id))).all()
    }
    assert quantities == {fresh.id: [3], both.id: [4]}


def test_the_mixed_cart_message_says_the_certificate_stayed() -> None:
    text = messages.cart_moved_to_wishlist("«Июнь»", saved=1, dropped=0, certificates=1)

    assert text.endswith("Сертификат остался в корзине - его можно оформить в любое время")
