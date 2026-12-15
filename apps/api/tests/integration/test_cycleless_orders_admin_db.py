"""Orders outside any cycle (certificates bought between cycles): flags, admin and export."""

import uuid
from datetime import UTC, datetime, timedelta
from io import BytesIO

import pytest
from openpyxl import load_workbook
from sqlalchemy.ext.asyncio import AsyncSession

from app.cart.service import CartService
from app.catalog.results import FaceValueSpec
from app.catalog.service import ProductService
from app.certificates.service import CertificatesService
from app.cycles.models import CycleStatus
from app.cycles.scheduler_service import CycleSchedulerService
from app.cycles.service import CyclesService
from app.export.service import ExportService
from app.orders.models import Order, OrderStatus
from app.orders.service import (
    OrderNotEditableError,
    OrdersService,
    OrderWithoutCycleError,
)
from app.payments.models import ReceiptKind
from app.payments.service import PaymentsService, ReceiptFile
from tests.integration.factories import make_cycle, make_product, make_user, variant_id

FACE = 300_000


async def _cycleless_order(session: AsyncSession, quantity: int = 1) -> Order:
    user = await make_user(session)
    design = await ProductService(session).create_certificate(
        name="Сертификат", slug="gift", face_values=[FaceValueSpec(face_value_cents=FACE)]
    )
    await CartService(session).add_item(user.id, design.live_variants[0].id, quantity)
    order = await OrdersService(session).checkout(user.id, note=None)
    assert order.cycle_id is None
    return order


async def test_flags_of_a_pending_order_without_a_cycle(db_session: AsyncSession) -> None:
    order = await _cycleless_order(db_session)

    flags = (await OrdersService(db_session).customer_flags([order]))[order.id]

    assert flags.is_editable is False
    assert flags.is_cancellable is True
    assert flags.is_restorable is False
    assert flags.pending_stage is None


async def test_cancel_and_restore_an_order_without_a_cycle(db_session: AsyncSession) -> None:
    order = await _cycleless_order(db_session)
    service = OrdersService(db_session)

    cancelled = await service.cancel(order.user_id, order.id)
    assert cancelled.status == OrderStatus.CANCELLED_BY_CUSTOMER
    flags = (await service.customer_flags([cancelled]))[order.id]
    assert flags.is_restorable is True
    assert flags.is_cancellable is False

    restored = await service.restore(order.user_id, order.id)
    assert restored.status == OrderStatus.PENDING
    assert restored.cycle_id is None


async def test_an_awaiting_payment_order_without_a_cycle_can_be_cancelled(
    db_session: AsyncSession,
) -> None:
    order = await _cycleless_order(db_session)
    service = OrdersService(db_session)
    await service.update_status(order.id, OrderStatus.AWAITING_PAYMENT)

    flags = (await service.customer_flags([order]))[order.id]
    assert flags.is_cancellable is True
    assert flags.is_editable is False
    assert flags.pending_stage is None

    cancelled = await service.cancel(order.user_id, order.id)
    assert cancelled.status == OrderStatus.CANCELLED_BY_CUSTOMER


async def test_a_paid_order_without_a_cycle_cannot_be_cancelled(
    db_session: AsyncSession,
) -> None:
    order = await _cycleless_order(db_session)
    order.status = OrderStatus.CONFIRMED
    await db_session.flush()

    with pytest.raises(OrderNotEditableError):
        await OrdersService(db_session).cancel(order.user_id, order.id)


async def test_the_customer_cannot_edit_an_order_without_a_cycle(
    db_session: AsyncSession,
) -> None:
    order = await _cycleless_order(db_session)
    item = order.items[0]

    with pytest.raises(OrderNotEditableError):
        await OrdersService(db_session).set_item_quantity(order.user_id, order.id, item.id, 2)


async def test_the_whole_path_without_a_cycle_ends_completed(db_session: AsyncSession) -> None:
    order = await _cycleless_order(db_session, 2)
    service = OrdersService(db_session)
    await service.update_status(order.id, OrderStatus.AWAITING_PAYMENT)
    payments = PaymentsService(db_session)
    added = await payments.add_receipt(
        order.user_id, order.id, ReceiptFile(ReceiptKind.PHOTO, "f", "u")
    )

    reviewed = await payments.review(added.receipt.id, accept=True)

    assert len(reviewed.issued_certificates) == 2
    assert order.paid_at is not None
    assert order.status == OrderStatus.COMPLETED
    assert order.cycle_id is None
    assert len(await CertificatesService(db_session).list_for_order(order.id)) == 2


async def test_admin_cannot_add_goods_to_an_order_without_a_cycle(
    db_session: AsyncSession,
) -> None:
    order = await _cycleless_order(db_session)
    await make_cycle(db_session)
    product = await make_product(db_session, slug="serum")

    with pytest.raises(OrderWithoutCycleError):
        await OrdersService(db_session).edit_by_admin(
            order.id,
            order.revision,
            {order.items[0].id: 1},
            [(variant_id(product), 1)],
        )


async def test_admin_may_still_change_a_certificate_quantity_without_a_cycle(
    db_session: AsyncSession,
) -> None:
    order = await _cycleless_order(db_session, 1)

    edited, edit = await OrdersService(db_session).edit_by_admin(
        order.id, order.revision, {order.items[0].id: 3}, []
    )

    assert edit is not None
    assert edited.total_cents == 3 * FACE


async def test_the_admin_filter_without_a_cycle(db_session: AsyncSession) -> None:
    outside = await _cycleless_order(db_session, 2)
    cycle = await make_cycle(db_session)
    user = await make_user(db_session)
    product = await make_product(db_session, price_cents=1000, slug="balm")
    inside, _ = await OrdersService(db_session).create_for_customer(
        user.id, uuid.uuid4(), user.id, cycle.id, [(variant_id(product), 1)], None
    )
    service = OrdersService(db_session)

    only_outside = await service.list_admin(None, without_cycle=True)
    assert [o.id for o in only_outside] == [outside.id]

    page, total = await service.list_admin_page(None, None, 1, 20, without_cycle=True)
    assert [o.id for o in page] == [outside.id]
    assert total == 1

    assert await service.admin_summary(None, None, without_cycle=True) == (2, 2 * FACE)
    assert await service.admin_summary(cycle.id, None) == (1, 1000)
    # Both together match nothing; the routers refuse the pair before it gets here.
    assert await service.list_admin(cycle.id, without_cycle=True) == []
    assert {o.id for o in await service.list_admin(None)} == {outside.id, inside.id}


async def test_the_export_without_a_cycle_has_only_those_orders(db_session: AsyncSession) -> None:
    await _cycleless_order(db_session, 2)
    cycle = await make_cycle(db_session)
    user = await make_user(db_session)
    product = await make_product(db_session, price_cents=1000, slug="balm")
    await OrdersService(db_session).create_for_customer(
        user.id, uuid.uuid4(), user.id, cycle.id, [(variant_id(product), 1)], None
    )

    content, filename = await ExportService(db_session).export_orders(None, without_cycle=True)

    assert filename == "orders-without-cycle.xlsx"
    sheet = list(load_workbook(BytesIO(content)).active.iter_rows(values_only=True))  # type: ignore[union-attr]
    flat = " ".join(str(cell) for row in sheet for cell in row if cell is not None)
    assert "Сертификат" in flat
    assert "Balm" not in flat


async def test_closing_a_cycle_tallies_only_its_own_orders(db_session: AsyncSession) -> None:
    outside = await _cycleless_order(db_session, 2)
    cycle = await make_cycle(db_session, status=CycleStatus.ACTIVE)
    user = await make_user(db_session)
    product = await make_product(db_session, price_cents=1000, slug="balm")
    await OrdersService(db_session).create_for_customer(
        user.id, uuid.uuid4(), user.id, cycle.id, [(variant_id(product), 1)], None
    )
    design = await ProductService(db_session).create_certificate(
        name="Сертификат внутри",
        slug="gift-inside",
        face_values=[FaceValueSpec(face_value_cents=FACE)],
    )
    buyer = await make_user(db_session)
    await CartService(db_session).add_item(buyer.id, design.live_variants[0].id, 1)
    inside_certificate = await OrdersService(db_session).checkout(buyer.id, note=None)
    assert inside_certificate.cycle_id == cycle.id

    closure = await CycleSchedulerService(db_session).close_now(cycle.id)

    assert closure.orders_count == 2
    assert closure.total_cents == 1000 + FACE
    assert closure.certificates_cents == FACE
    await db_session.refresh(outside)
    assert outside.status == OrderStatus.PENDING
    assert outside.cycle_id is None


async def test_closing_and_deleting_a_cycle_leave_orders_without_one(
    db_session: AsyncSession,
) -> None:
    outside = await _cycleless_order(db_session)
    cycle = await make_cycle(db_session, status=CycleStatus.CLOSED)
    cycle.closed_at = datetime.now(UTC) - timedelta(days=365)
    await db_session.flush()
    cycles = CyclesService(db_session)

    deletion = await cycles.deletion(cycle.id)
    assert deletion.orders == 0
    await cycles.delete(cycle.id, expected_orders=0)

    await db_session.refresh(outside)
    assert outside.status == OrderStatus.PENDING
    assert outside.cycle_id is None
