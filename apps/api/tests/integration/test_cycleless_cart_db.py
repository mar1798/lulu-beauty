"""Gift certificates bought while no cycle is open: the cycle-less cart and checkout."""

import asyncio
import uuid

import pytest
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.cart.models import Cart, CartItem
from app.cart.schemas import GuestCartLine
from app.cart.service import (
    CartEmptyError,
    CartItemNotFoundError,
    CartService,
    GuestCartCycleChangedError,
)
from app.cart.service import NoActiveCycleError as CartNoActiveCycleError
from app.catalog.results import FaceValueSpec
from app.catalog.service import ProductService
from app.certificates.redemption import CertificateNotPayableError
from app.db import async_session
from app.orders.models import Order, OrderStatus
from app.orders.service import EmptyCartError, NoActiveCycleError, OrdersService
from app.promotions.code_errors import PromoCodeGoodsOnlyError
from tests.integration.factories import make_product, make_user, variant_id
from tests.integration.test_certificate_one_field_db import _certificate, _owner_code

FACE = 300_000


async def _design(session: AsyncSession) -> uuid.UUID:
    design = await ProductService(session).create_certificate(
        name="Сертификат", slug="gift", face_values=[FaceValueSpec(face_value_cents=FACE)]
    )
    return design.live_variants[0].id


async def test_certificate_goes_into_the_cycleless_cart(db_session: AsyncSession) -> None:
    user = await make_user(db_session)
    gift = await _design(db_session)
    service = CartService(db_session)

    response = await service.add_item(user.id, gift, 2)

    assert response.cycle_id is None
    assert response.items[0].quantity == 2
    assert response.total_cents == 2 * FACE
    cart = (await db_session.execute(select(Cart))).scalar_one()
    assert cart.cycle_id is None
    # get_cart sees it too, with no cycle open.
    assert len((await service.get_cart(user.id)).items) == 1


async def test_missing_certificate_line_without_a_cycle_is_not_found(
    db_session: AsyncSession,
) -> None:
    user = await make_user(db_session)
    gift = await _design(db_session)

    with pytest.raises(CartItemNotFoundError):
        await CartService(db_session).set_item_quantity(user.id, gift, 2)


async def test_goods_without_a_cycle_still_raise_no_active_cycle(
    db_session: AsyncSession,
) -> None:
    user = await make_user(db_session)
    product = await make_product(db_session)

    with pytest.raises(CartNoActiveCycleError):
        await CartService(db_session).add_item(user.id, variant_id(product), 1)

    assert (await db_session.execute(select(Cart))).scalars().all() == []


async def test_quantity_removal_and_emptying_work_without_a_cycle(
    db_session: AsyncSession,
) -> None:
    user = await make_user(db_session)
    gift = await _design(db_session)
    service = CartService(db_session)
    await service.add_item(user.id, gift, 1)

    updated = await service.set_item_quantity(user.id, gift, 4)
    assert updated.items[0].quantity == 4

    removed = await service.remove_item(user.id, gift)
    assert removed.items == []

    await service.add_item(user.id, gift, 1)
    emptied = await service.empty_cart(user.id)
    assert emptied.items == []


async def test_the_cycleless_cart_is_one_per_user(db_session: AsyncSession) -> None:
    user = await make_user(db_session)
    gift = await _design(db_session)
    service = CartService(db_session)
    await service.add_item(user.id, gift, 1)
    await service.add_item(user.id, gift, 1)

    count = await db_session.scalar(select(func.count()).select_from(Cart))
    assert count == 1


async def test_merge_without_a_cycle_keeps_only_certificates(db_session: AsyncSession) -> None:
    user = await make_user(db_session)
    gift = await _design(db_session)
    product = await make_product(db_session)

    response = await CartService(db_session).merge(
        user.id,
        [
            GuestCartLine(variant_id=gift, quantity=2),
            GuestCartLine(variant_id=variant_id(product), quantity=1),
        ],
    )

    assert response.cycle_id is None
    assert [item.variant_id for item in response.items] == [gift]


async def test_merge_of_a_cart_from_a_closed_cycle_is_refused(db_session: AsyncSession) -> None:
    user = await make_user(db_session)
    gift = await _design(db_session)

    with pytest.raises(GuestCartCycleChangedError):
        await CartService(db_session).merge(
            user.id, [GuestCartLine(variant_id=gift, quantity=1)], uuid.uuid4()
        )


async def test_checkout_without_a_cycle_makes_an_order_outside_any_cycle(
    db_session: AsyncSession,
) -> None:
    user = await make_user(db_session)
    gift = await _design(db_session)
    await CartService(db_session).add_item(user.id, gift, 2)

    order = await OrdersService(db_session).checkout(user.id, note=None)

    assert order.cycle_id is None
    assert order.status == OrderStatus.PENDING
    assert order.total_cents == 2 * FACE
    assert (await CartService(db_session).get_cart(user.id)).items == []
    remaining = await db_session.scalar(select(func.count()).select_from(CartItem))
    assert remaining == 0
    with pytest.raises(EmptyCartError):
        await OrdersService(db_session).checkout(user.id, note=None)


async def test_goods_in_the_cycleless_cart_do_not_become_an_order(
    db_session: AsyncSession,
) -> None:
    user = await make_user(db_session)
    product = await make_product(db_session)
    cart = Cart(user_id=user.id, cycle_id=None)
    db_session.add(cart)
    await db_session.flush()
    db_session.add(
        CartItem(
            cart_id=cart.id,
            product_id=product.id,
            variant_id=variant_id(product),
            quantity=1,
        )
    )
    await db_session.flush()

    with pytest.raises(NoActiveCycleError):
        await OrdersService(db_session).checkout(user.id, note=None)

    assert (await db_session.execute(select(Order))).scalars().all() == []


async def test_a_certificate_cannot_pay_for_a_certificate_without_a_cycle(
    db_session: AsyncSession,
) -> None:
    user = await make_user(db_session)
    gift = await _design(db_session)
    certificate = await _certificate(db_session)
    await CartService(db_session).add_item(user.id, gift, 1)

    with pytest.raises(CertificateNotPayableError):
        await CartService(db_session).check_promo_code(user.id, certificate.code)

    # Nor at checkout: the same refusal, and the order is not written.
    with pytest.raises(CertificateNotPayableError):
        await OrdersService(db_session).checkout(
            user.id, note=None, certificate_code=certificate.code
        )


async def test_a_promo_code_on_the_cycleless_cart_is_goods_only(
    db_session: AsyncSession,
) -> None:
    user = await make_user(db_session)
    gift = await _design(db_session)
    await _owner_code(db_session)
    await CartService(db_session).add_item(user.id, gift, 1)

    with pytest.raises(PromoCodeGoodsOnlyError):
        await CartService(db_session).check_promo_code(user.id, "LETO2026")

    with pytest.raises(PromoCodeGoodsOnlyError):
        await OrdersService(db_session).checkout(user.id, note=None, promo_code="LETO2026")
    assert (await db_session.execute(select(Order))).scalars().all() == []


async def test_checking_a_certificate_on_an_empty_cart_without_a_cycle(
    db_session: AsyncSession,
) -> None:
    user = await make_user(db_session)
    certificate = await _certificate(db_session)
    with pytest.raises(CartEmptyError):
        await CartService(db_session).check_promo_code(user.id, certificate.code)


async def test_double_checkout_without_a_cycle_gives_one_order(db_session: AsyncSession) -> None:
    user = await make_user(db_session)
    gift = await _design(db_session)
    await CartService(db_session).add_item(user.id, gift, 1)
    await db_session.commit()

    loser_started = asyncio.Event()

    async def winner() -> str:
        async with async_session() as session:
            await OrdersService(session).checkout(user.id, note=None)
            # Holds the cart lock while the loser tries to take it.
            await loser_started.wait()
            await asyncio.sleep(0.3)
            await session.commit()
            return "ok"

    async def loser() -> str:
        async with async_session() as session:
            loser_started.set()
            try:
                await OrdersService(session).checkout(user.id, note=None)
                await session.commit()
            except EmptyCartError:
                await session.rollback()
                return "empty"
            return "ok"

    results = await asyncio.gather(winner(), loser())

    assert results == ["ok", "empty"]
    async with async_session() as session:
        assert await session.scalar(select(func.count()).select_from(Order)) == 1
