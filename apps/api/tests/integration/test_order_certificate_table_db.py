"""The `order_certificates` table: one live row per order, certificates that cannot vanish."""

import uuid
from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import func, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.certificates.models import (
    GiftCertificate,
    OrderCertificate,
    OrderCertificateStatus,
)
from app.orders.models import Order
from tests.integration.factories import make_cycle, make_user


async def _certificate(session: AsyncSession) -> GiftCertificate:
    now = datetime.now(UTC)
    certificate = GiftCertificate(
        code=f"GIFT-{uuid.uuid4().hex[:4].upper()}-{uuid.uuid4().hex[:4].upper()}",
        unit_index=0,
        face_value_cents=300000,
        valid_from=now,
        valid_until=now + timedelta(days=90),
    )
    session.add(certificate)
    await session.flush()
    return certificate


async def _order(session: AsyncSession) -> Order:
    user = await make_user(session)
    cycle = await make_cycle(session)
    order = Order(user_id=user.id, cycle_id=cycle.id, total_cents=100000)
    session.add(order)
    await session.flush()
    return order


def _use(
    order: Order,
    certificate: GiftCertificate,
    *,
    status: OrderCertificateStatus = OrderCertificateStatus.RESERVED,
    amount_cents: int = 100000,
) -> OrderCertificate:
    return OrderCertificate(
        order_id=order.id,
        certificate_id=certificate.id,
        amount_cents=amount_cents,
        status=status,
    )


async def test_a_row_is_reserved_by_default(db_session: AsyncSession) -> None:
    order = await _order(db_session)
    row = OrderCertificate(
        order_id=order.id, certificate_id=(await _certificate(db_session)).id, amount_cents=500
    )
    db_session.add(row)
    await db_session.flush()

    assert row.status is OrderCertificateStatus.RESERVED
    assert row.created_at is not None


async def test_an_order_holds_one_live_row(db_session: AsyncSession) -> None:
    order = await _order(db_session)
    first = await _certificate(db_session)
    second = await _certificate(db_session)
    db_session.add(_use(order, first))
    await db_session.flush()
    db_session.add(_use(order, second, status=OrderCertificateStatus.USED))

    with pytest.raises(IntegrityError):
        await db_session.flush()


async def test_a_released_row_frees_the_slot(db_session: AsyncSession) -> None:
    order = await _order(db_session)
    first = await _certificate(db_session)
    second = await _certificate(db_session)
    db_session.add(_use(order, first, status=OrderCertificateStatus.RELEASED))
    db_session.add(_use(order, first, status=OrderCertificateStatus.RELEASED))
    await db_session.flush()
    db_session.add(_use(order, second))
    await db_session.flush()


async def test_two_orders_may_use_one_certificate(db_session: AsyncSession) -> None:
    certificate = await _certificate(db_session)
    db_session.add(_use(await _order(db_session), certificate, amount_cents=100000))
    db_session.add(_use(await _order(db_session), certificate, amount_cents=100000))
    await db_session.flush()


async def test_a_non_positive_amount_is_refused(db_session: AsyncSession) -> None:
    order = await _order(db_session)
    db_session.add(_use(order, await _certificate(db_session), amount_cents=0))

    with pytest.raises(IntegrityError):
        await db_session.flush()


async def test_a_certificate_with_rows_cannot_be_deleted(db_session: AsyncSession) -> None:
    order = await _order(db_session)
    certificate = await _certificate(db_session)
    db_session.add(_use(order, certificate, status=OrderCertificateStatus.USED))
    await db_session.flush()

    with pytest.raises(IntegrityError):
        await db_session.execute(
            text("DELETE FROM gift_certificates WHERE id = :id"), {"id": certificate.id}
        )


async def test_deleting_the_order_keeps_the_row_as_history(db_session: AsyncSession) -> None:
    order = await _order(db_session)
    certificate = await _certificate(db_session)
    certificate_id = certificate.id
    row = _use(order, certificate, status=OrderCertificateStatus.USED)
    db_session.add(row)
    await db_session.flush()
    row_id = row.id

    await db_session.delete(order)
    await db_session.flush()
    await db_session.execute(text("SET CONSTRAINTS ALL IMMEDIATE"))
    db_session.expire_all()

    kept = await db_session.get(OrderCertificate, row_id)
    assert kept is not None
    assert kept.order_id is None
    assert kept.status is OrderCertificateStatus.USED
    assert kept.amount_cents == 100000
    assert await db_session.get(GiftCertificate, certificate_id) is not None


async def test_orphaned_rows_do_not_collide(db_session: AsyncSession) -> None:
    certificate = await _certificate(db_session)
    first, second = await _order(db_session), await _order(db_session)
    db_session.add(_use(first, certificate, status=OrderCertificateStatus.USED))
    db_session.add(_use(second, certificate, status=OrderCertificateStatus.USED))
    await db_session.flush()

    await db_session.delete(first)
    await db_session.delete(second)
    await db_session.flush()
    await db_session.execute(text("SET CONSTRAINTS ALL IMMEDIATE"))

    count = (
        await db_session.execute(
            select(func.count())
            .select_from(OrderCertificate)
            .where(OrderCertificate.order_id.is_(None))
        )
    ).scalar_one()
    assert count == 2
