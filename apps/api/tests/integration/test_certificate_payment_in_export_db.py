"""«Оплачено сертификатом» в выгрузке заявок, в итоге закрытия сбора и в «К переводу».

Сертификат - оплата, а не скидка: `total_cents` и строки листа не меняются.
"""

import uuid
from datetime import UTC, datetime, timedelta
from io import BytesIO

import pytest
from openpyxl import load_workbook
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.cart.service import CartService
from app.certificates.models import GiftCertificate, OrderCertificate, OrderCertificateStatus
from app.certificates.redemption import paid_by_certificates_cents
from app.cycles.scheduler_service import CycleSchedulerService
from app.export.service import PAID_BY_CERTIFICATE_LABEL, TO_TRANSFER_LABEL, ExportService
from app.orders.models import Order, OrderStatus
from app.orders.service import OrdersService
from app.telegram import messages
from tests.integration.factories import make_cycle, make_product, make_user, variant_id

pytestmark = pytest.mark.usefixtures("certificates_on_sale")

NOW = datetime.now(UTC)
PRICE = 10_000


async def _certificate(session: AsyncSession, face: int) -> GiftCertificate:
    certificate = GiftCertificate(
        code=f"GIFT-{uuid.uuid4().hex[:4].upper()}-{uuid.uuid4().hex[:4].upper()}".replace(
            "0", "A"
        ).replace("1", "B"),
        unit_index=0,
        face_value_cents=face,
        valid_from=NOW - timedelta(days=1),
        valid_until=NOW + timedelta(days=90),
    )
    session.add(certificate)
    await session.flush()
    return certificate


async def _order(session: AsyncSession, user_id: uuid.UUID, quantity: int = 1) -> Order:
    product = await make_product(session, price_cents=PRICE, slug=f"p-{uuid.uuid4().hex[:8]}")
    await CartService(session).add_item(user_id, variant_id(product), quantity)
    return await OrdersService(session).checkout(user_id, note=None)


async def _paid_order(session: AsyncSession, user_id: uuid.UUID, face: int) -> Order:
    order = await _order(session, user_id)
    certificate = await _certificate(session, face)
    order, _ = await OrdersService(session).add_certificate(
        user_id, order.id, certificate.code, revision=order.revision
    )
    return order


def _sheet(content: bytes) -> list[tuple[object, ...]]:
    return list(load_workbook(BytesIO(content)).active.iter_rows(values_only=True))  # type: ignore[union-attr]


async def test_the_sheet_shows_what_certificates_paid_and_what_is_left_to_transfer(
    db_session: AsyncSession,
) -> None:
    user = await make_user(db_session)
    cycle = await make_cycle(db_session)
    covered = await _paid_order(db_session, user.id, 4_000)
    second = await make_user(db_session)
    await _paid_order(db_session, second.id, 50_000)  # pays the whole 100.00
    plain = await make_user(db_session)
    await _order(db_session, plain.id)

    content, _ = await ExportService(db_session).export_orders(cycle.id)

    rows = _sheet(content)
    total = 3 * PRICE / 100
    assert rows[-3][0] == "Итого"
    assert rows[-3][4] == total
    assert rows[-2][0] == PAID_BY_CERTIFICATE_LABEL
    assert rows[-2][4] == (4_000 + PRICE) / 100
    assert rows[-1][0] == TO_TRANSFER_LABEL
    assert rows[-1][4] == total - (4_000 + PRICE) / 100
    # A payment, not a discount: the order's own total is whole.
    assert covered.total_cents == PRICE


async def test_a_sheet_without_a_certificate_is_unchanged(db_session: AsyncSession) -> None:
    user = await make_user(db_session)
    cycle = await make_cycle(db_session)
    await _order(db_session, user.id)

    content, _ = await ExportService(db_session).export_orders(cycle.id)

    labels = [row[0] for row in _sheet(content)]
    assert PAID_BY_CERTIFICATE_LABEL not in labels
    assert TO_TRANSFER_LABEL not in labels


async def test_released_rows_do_not_count_and_the_scope_is_the_sheets(
    db_session: AsyncSession,
) -> None:
    user = await make_user(db_session)
    cycle = await make_cycle(db_session)
    order = await _paid_order(db_session, user.id, 5_000)
    other = await make_user(db_session)
    await _paid_order(db_session, other.id, 3_000)

    # Scoped by status: only the PENDING orders; both are.
    service = ExportService(db_session)
    assert await service._paid_by_certificate(cycle.id, OrderStatus.PENDING) == 8_000
    assert await service._paid_by_certificate(cycle.id, OrderStatus.CONFIRMED) == 0
    assert await service._paid_by_certificate(uuid.uuid4(), None) == 0

    row = await db_session.scalar(
        select(OrderCertificate).where(OrderCertificate.order_id == order.id)
    )
    assert row is not None
    row.status = OrderCertificateStatus.RELEASED
    await db_session.flush()

    assert await service._paid_by_certificate(cycle.id, None) == 3_000


async def test_the_sheet_without_prices_shows_no_certificate_rows(
    db_session: AsyncSession,
) -> None:
    user = await make_user(db_session)
    cycle = await make_cycle(db_session)
    await _paid_order(db_session, user.id, 5_000)

    content, _ = await ExportService(db_session).export_orders(cycle.id, include_prices=False)

    assert PAID_BY_CERTIFICATE_LABEL not in [row[0] for row in _sheet(content)]


async def test_the_closing_summary_totals_certificate_payments_per_cycle(
    db_session: AsyncSession,
) -> None:
    cycle = await make_cycle(db_session, deadline_at=datetime.now(UTC) + timedelta(seconds=1))
    first = await make_user(db_session)
    second = await make_user(db_session)
    kept = await _paid_order(db_session, first.id, 4_000)
    cancelled = await _paid_order(db_session, second.id, 6_000)
    cancelled.status = OrderStatus.CANCELLED_BY_OWNER
    cycle.deadline_at = datetime.now(UTC) - timedelta(seconds=1)
    await db_session.flush()

    [closure] = await CycleSchedulerService(db_session).sweep_deadlines()

    assert closure.total_cents == kept.total_cents == PRICE
    assert closure.paid_by_certificate_cents == 4_000
    text = messages.cycle_closed_for_owner(
        cycle,
        closure.orders_count,
        closure.total_cents,
        closure.certificates_cents,
        closure.paid_by_certificate_cents,
    )
    assert "Оплачено сертификатом: 40 сом" in text.replace("\xa0", " ")
    assert "К переводу: 60 сом" in text.replace("\xa0", " ")


def test_the_closing_message_has_no_certificate_payment_lines_without_one() -> None:
    cycle = make_cycle_stub()
    text = messages.cycle_closed_for_owner(cycle, 1, PRICE, 0)
    assert "Оплачено сертификатом" not in text
    assert "К переводу" not in text


def make_cycle_stub():  # type: ignore[no-untyped-def]
    from app.cycles.models import OrderCycle

    return OrderCycle(deadline_at=datetime(2030, 6, 12, tzinfo=UTC), label="Июнь")


async def test_to_transfer_is_over_the_orders_totals_and_leaves_cancelled_orders_out(
    db_session: AsyncSession,
) -> None:
    cycle = await make_cycle(db_session)
    first = await make_user(db_session)
    covered = await _paid_order(db_session, first.id, 50_000)
    # The order's own total sits below the lines' gross (a promo code took 10% off).
    covered.total_cents = PRICE - 1_000
    cancelled = await _order(db_session, (await make_user(db_session)).id)
    cancelled.status = OrderStatus.CANCELLED_BY_CUSTOMER
    plain = await _order(db_session, (await make_user(db_session)).id)
    await db_session.flush()
    # The certificate was taken against the full price; its row is frozen above the new total.

    content, _ = await ExportService(db_session).export_orders(cycle.id)

    rows = _sheet(content)
    assert rows[-2][0] == PAID_BY_CERTIFICATE_LABEL
    assert rows[-2][4] == (PRICE - 1_000) / 100
    assert rows[-1][0] == TO_TRANSFER_LABEL
    # Only the uncovered order is left to transfer: no gross, no cancelled order.
    assert rows[-1][4] == plain.total_cents / 100


async def test_the_paid_figure_never_exceeds_an_orders_lowered_total(
    db_session: AsyncSession,
) -> None:
    cycle = await make_cycle(db_session)
    user = await make_user(db_session)
    order = await _paid_order(db_session, user.id, 5_000)
    row = await db_session.scalar(
        select(OrderCertificate).where(OrderCertificate.order_id == order.id)
    )
    assert row is not None and row.amount_cents == 5_000
    order.total_cents = 3_000
    await db_session.flush()

    assert await paid_by_certificates_cents(db_session, Order.cycle_id == cycle.id) == 3_000
    assert await ExportService(db_session)._to_transfer(cycle.id, None) == 0
