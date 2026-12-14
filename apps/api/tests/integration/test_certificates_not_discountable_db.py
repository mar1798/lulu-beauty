"""The owner's discounts never reach a gift certificate: a refusal, before anything is written."""

import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from app.cart.service import CartService
from app.catalog.results import FaceValueSpec
from app.catalog.service import ProductService
from app.orders.models import DiscountKind, Order, OrderStatus
from app.orders.service import LineNotDiscountableError, OrdersService
from tests.integration.factories import make_cycle, make_product, make_user, variant_id

pytestmark = pytest.mark.usefixtures("certificates_on_sale")

FACE = 500_000


async def _mixed(session: AsyncSession, goods_qty: int = 1, with_goods: bool = True) -> Order:
    user = await make_user(session)
    await make_cycle(session)
    design = await ProductService(session).create_certificate(
        name="Сертификат", slug="gift", face_values=[FaceValueSpec(face_value_cents=FACE)]
    )
    cart = CartService(session)
    if with_goods:
        goods = await make_product(session, price_cents=100_000)
        await cart.add_item(user.id, variant_id(goods), goods_qty)
    await cart.add_item(user.id, design.live_variants[0].id, 1)
    return await OrdersService(session).checkout(user.id, note=None)


def _certificate_line(order: Order) -> object:
    return next(i for i in order.items if i.product_face_value_cents is not None)


@pytest.mark.parametrize("discount", [(DiscountKind.PERCENT, 10), (DiscountKind.AMOUNT, 30_000)])
async def test_a_line_discount_on_a_certificate_is_refused_and_nothing_is_written(
    db_session: AsyncSession, discount: tuple[DiscountKind, int]
) -> None:
    order = await _mixed(db_session)
    line = _certificate_line(order)
    before = order.total_cents
    with pytest.raises(LineNotDiscountableError):
        await OrdersService(db_session).set_discount(
            order.id,
            order.revision,
            line.id,  # type: ignore[attr-defined]
            discount,
            None,
        )
    await db_session.refresh(order)
    assert order.total_cents == before
    assert all(i.discount_kind is None for i in order.items)


async def test_a_discount_on_the_goods_line_of_a_mixed_order_still_works(
    db_session: AsyncSession,
) -> None:
    order = await _mixed(db_session)
    goods = next(i for i in order.items if i.product_face_value_cents is None)
    order, _ = await OrdersService(db_session).set_discount(
        order.id, order.revision, goods.id, (DiscountKind.AMOUNT, 30_000), None
    )
    assert order.total_cents == 70_000 + FACE


@pytest.mark.parametrize("discount", [(DiscountKind.PERCENT, 10), (DiscountKind.AMOUNT, 30_000)])
async def test_an_order_discount_on_certificates_only_is_not_discountable(
    db_session: AsyncSession, discount: tuple[DiscountKind, int]
) -> None:
    order = await _mixed(db_session, with_goods=False)
    # Not `DiscountRoundsToZeroError`: there is no goods base at all.
    with pytest.raises(LineNotDiscountableError):
        await OrdersService(db_session).set_discount(order.id, order.revision, None, discount, None)
    await db_session.refresh(order)
    assert order.discount_kind is None
    assert order.total_cents == FACE


async def test_an_order_discount_on_a_mixed_order_takes_the_goods_only(
    db_session: AsyncSession,
) -> None:
    order = await _mixed(db_session)
    order, _ = await OrdersService(db_session).set_discount(
        order.id, order.revision, None, (DiscountKind.PERCENT, 10), None
    )
    assert order.total_cents == 90_000 + FACE


@pytest.mark.parametrize("by_variant", [False, True])
@pytest.mark.parametrize("discount", [(DiscountKind.PERCENT, 10), (DiscountKind.AMOUNT, 30_000)])
async def test_dropping_all_the_goods_under_an_order_discount_takes_the_discount_off(
    db_session: AsyncSession, discount: tuple[DiscountKind, int], by_variant: bool
) -> None:
    order = await _mixed(db_session)
    service = OrdersService(db_session)
    order, _ = await service.set_discount(order.id, order.revision, None, discount, None)
    goods = next(i for i in order.items if i.product_face_value_cents is None)
    if by_variant:
        await service.drop_variants([goods.variant_id])
    else:
        await service.drop_product(goods.product_id)
    await db_session.refresh(order)
    assert order.status is OrderStatus.PENDING
    assert (order.discount_kind, order.discount_value, order.discount_base_cents) == (
        None,
        None,
        None,
    )
    assert order.total_cents == FACE
    certificate = _certificate_line(order)
    _, loss = await service.set_item_quantity(
        order.user_id,
        order.id,
        certificate.id,  # type: ignore[attr-defined]
        2,
    )
    assert loss is None
