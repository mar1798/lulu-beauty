"""A paid order's certificate lines are frozen against the owner's composition edit."""

from datetime import UTC, datetime

import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from app.cart.service import CartService
from app.catalog.results import FaceValueSpec
from app.catalog.service import ProductService
from app.orders.models import DiscountKind, Order, OrderItem, OrderStatus
from app.orders.service import CertificateLineFrozenError, OrdersService
from tests.integration.factories import make_cycle, make_product, make_user, variant_id

pytestmark = pytest.mark.usefixtures("certificates_on_sale")

FACE = 500_000


async def _order(session: AsyncSession, *, paid: bool, status: OrderStatus) -> Order:
    """Goods ×2 at 100 000 and a certificate ×2 at its face value, in `status`."""
    user = await make_user(session)
    await make_cycle(session)
    design = await ProductService(session).create_certificate(
        name="Сертификат", slug="gift", face_values=[FaceValueSpec(face_value_cents=FACE)]
    )
    cart = CartService(session)
    goods = await make_product(session, price_cents=100_000)
    await cart.add_item(user.id, variant_id(goods), 2)
    await cart.add_item(user.id, design.live_variants[0].id, 2)
    order = await OrdersService(session).checkout(user.id, note=None)
    order.status = status
    order.paid_at = datetime.now(UTC) if paid else None
    await session.flush()
    return order


def _lines(order: Order) -> tuple[OrderItem, OrderItem]:
    goods = next(i for i in order.items if i.product_face_value_cents is None)
    gift = next(i for i in order.items if i.product_face_value_cents is not None)
    return goods, gift


async def _edit(
    session: AsyncSession, order: Order, kept: dict[object, int]
) -> tuple[Order, object]:
    return await OrdersService(session).edit_by_admin(
        order.id,
        order.revision,
        kept,  # type: ignore[arg-type]
        [],
    )


@pytest.mark.parametrize("quantity", [1, 3])
async def test_changing_a_paid_certificate_quantity_is_refused_and_nothing_is_written(
    db_session: AsyncSession, quantity: int
) -> None:
    order = await _order(db_session, paid=True, status=OrderStatus.CONFIRMED)
    goods, gift = _lines(order)
    total, revision = order.total_cents, order.revision

    with pytest.raises(CertificateLineFrozenError):
        # The goods change too: the refusal is of the whole edit.
        await _edit(db_session, order, {goods.id: 1, gift.id: quantity})

    await db_session.refresh(order)
    assert {i.product_face_value_cents: i.quantity for i in order.items} == {None: 2, FACE: 2}
    assert (order.total_cents, order.revision) == (total, revision)


async def test_removing_a_paid_certificate_line_is_refused_and_nothing_is_written(
    db_session: AsyncSession,
) -> None:
    # Discounts are only given on an unpaid order, so give them first and pay afterwards.
    order = await _order(db_session, paid=False, status=OrderStatus.PENDING)
    goods, _ = _lines(order)
    service = OrdersService(db_session)
    order, _ = await service.set_discount(
        order.id, order.revision, goods.id, (DiscountKind.AMOUNT, 20_000), None
    )
    order, _ = await service.set_discount(
        order.id, order.revision, None, (DiscountKind.PERCENT, 10), None
    )
    order.status = OrderStatus.CONFIRMED
    order.paid_at = datetime.now(UTC)
    await db_session.flush()
    goods, _ = _lines(order)
    total = order.total_cents

    with pytest.raises(CertificateLineFrozenError):
        await _edit(db_session, order, {goods.id: 2})

    await db_session.refresh(order)
    assert len(order.items) == 2
    assert order.total_cents == total
    # The guard runs before anything is cleared: both discounts survive the refusal.
    assert (order.discount_kind, order.discount_value) == (DiscountKind.PERCENT, 10)
    goods, _ = _lines(order)
    assert (goods.discount_kind, goods.discount_value) == (DiscountKind.AMOUNT, 20_000)


async def test_a_paid_order_keeps_the_certificate_line_while_the_goods_change(
    db_session: AsyncSession,
) -> None:
    order = await _order(db_session, paid=True, status=OrderStatus.CONFIRMED)
    goods, gift = _lines(order)

    edited, edit = await _edit(db_session, order, {goods.id: 1, gift.id: 2})

    assert edit is not None
    assert {i.product_face_value_cents: i.quantity for i in edited.items} == {None: 1, FACE: 2}


async def test_a_paid_order_may_drop_its_goods_and_keep_the_certificates(
    db_session: AsyncSession,
) -> None:
    order = await _order(db_session, paid=True, status=OrderStatus.CONFIRMED)
    _, gift = _lines(order)

    edited, _ = await _edit(db_session, order, {gift.id: 2})

    assert [i.product_face_value_cents for i in edited.items] == [FACE]


@pytest.mark.parametrize("status", [OrderStatus.PENDING, OrderStatus.AWAITING_PAYMENT])
async def test_an_unpaid_order_still_changes_and_removes_its_certificate_line(
    db_session: AsyncSession, status: OrderStatus
) -> None:
    order = await _order(db_session, paid=False, status=status)
    goods, gift = _lines(order)

    edited, _ = await _edit(db_session, order, {goods.id: 2, gift.id: 3})
    assert {i.product_face_value_cents: i.quantity for i in edited.items} == {None: 2, FACE: 3}

    edited, _ = await _edit(db_session, edited, {goods.id: 2})
    assert [i.product_face_value_cents for i in edited.items] == [None]
