"""The `gift_certificates` table: one live code per unit, and codes that outlive their links."""

import uuid
from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.certificates.models import GiftCertificate, GiftCertificateStatus
from app.cycles.models import CycleStatus, OrderCycle
from app.cycles.service import CyclesService
from app.orders.models import Order, OrderItem, OrderStatus
from tests.integration.factories import make_cycle, make_product, make_user, variant_id


def _code() -> str:
    return f"GIFT-{uuid.uuid4().hex[:4].upper()}-{uuid.uuid4().hex[:4].upper()}"


async def _order_line(
    session: AsyncSession,
    *,
    cycle: OrderCycle | None = None,
    status: OrderStatus = OrderStatus.PENDING,
) -> tuple[Order, OrderItem, uuid.UUID]:
    buyer = await make_user(session)
    cycle = cycle or await make_cycle(session)
    order = Order(user_id=buyer.id, cycle_id=cycle.id, total_cents=300000, status=status)
    session.add(order)
    await session.flush()
    item = OrderItem(
        order_id=order.id,
        product_name="Подарочный сертификат",
        product_price_cents=300000,
        quantity=2,
        product_face_value_cents=300000,
    )
    session.add(item)
    await session.flush()
    return order, item, buyer.id


def _certificate(
    order: Order,
    item: OrderItem,
    buyer_id: uuid.UUID,
    *,
    unit_index: int = 0,
    code: str | None = None,
    status: GiftCertificateStatus = GiftCertificateStatus.ACTIVE,
) -> GiftCertificate:
    now = datetime.now(UTC)
    return GiftCertificate(
        code=code or _code(),
        source_order_id=order.id,
        source_order_item_id=item.id,
        unit_index=unit_index,
        buyer_id=buyer_id,
        face_value_cents=300000,
        valid_from=now,
        valid_until=now + timedelta(days=90),
        status=status,
    )


async def test_a_certificate_is_stored_active_by_default(db_session: AsyncSession) -> None:
    order, item, buyer_id = await _order_line(db_session)
    certificate = _certificate(order, item, buyer_id)
    db_session.add(certificate)
    await db_session.flush()

    assert certificate.status is GiftCertificateStatus.ACTIVE
    assert certificate.revoked_at is None
    assert certificate.reminded_at is None
    assert certificate.created_at is not None


async def test_a_code_cannot_repeat(db_session: AsyncSession) -> None:
    order, item, buyer_id = await _order_line(db_session)
    db_session.add(_certificate(order, item, buyer_id, unit_index=0, code="GIFT-AAAA-BBBB"))
    db_session.add(_certificate(order, item, buyer_id, unit_index=1, code="GIFT-AAAA-BBBB"))

    with pytest.raises(IntegrityError):
        await db_session.flush()


async def test_a_unit_of_a_line_is_issued_once(db_session: AsyncSession) -> None:
    order, item, buyer_id = await _order_line(db_session)
    db_session.add(_certificate(order, item, buyer_id, unit_index=0))
    db_session.add(_certificate(order, item, buyer_id, unit_index=1))
    await db_session.flush()
    db_session.add(_certificate(order, item, buyer_id, unit_index=1))

    with pytest.raises(IntegrityError):
        await db_session.flush()


async def test_a_revoked_unit_can_be_issued_again(db_session: AsyncSession) -> None:
    order, item, buyer_id = await _order_line(db_session)
    db_session.add(_certificate(order, item, buyer_id, status=GiftCertificateStatus.REVOKED))
    await db_session.flush()
    db_session.add(_certificate(order, item, buyer_id))

    await db_session.flush()


async def test_an_empty_window_is_refused(db_session: AsyncSession) -> None:
    order, item, buyer_id = await _order_line(db_session)
    certificate = _certificate(order, item, buyer_id)
    certificate.valid_until = certificate.valid_from
    db_session.add(certificate)

    with pytest.raises(IntegrityError):
        await db_session.flush()


async def test_a_zero_face_value_is_refused(db_session: AsyncSession) -> None:
    order, item, buyer_id = await _order_line(db_session)
    certificate = _certificate(order, item, buyer_id)
    certificate.face_value_cents = 0
    db_session.add(certificate)

    with pytest.raises(IntegrityError):
        await db_session.flush()


async def test_a_negative_unit_index_is_refused(db_session: AsyncSession) -> None:
    order, item, buyer_id = await _order_line(db_session)
    db_session.add(_certificate(order, item, buyer_id, unit_index=-1))

    with pytest.raises(IntegrityError):
        await db_session.flush()


async def test_units_of_deleted_lines_do_not_collide(db_session: AsyncSession) -> None:
    order, item, buyer_id = await _order_line(db_session)
    for _ in range(2):
        certificate = _certificate(order, item, buyer_id, unit_index=0)
        certificate.source_order_item_id = None
        db_session.add(certificate)

    await db_session.flush()


async def test_deleting_the_order_keeps_the_code(db_session: AsyncSession) -> None:
    order, item, buyer_id = await _order_line(db_session)
    certificate = _certificate(order, item, buyer_id)
    db_session.add(certificate)
    await db_session.flush()
    certificate_id = certificate.id

    await db_session.delete(order)
    await db_session.flush()
    # The links are deferred: run their checks now, inside the test's transaction.
    await db_session.execute(text("SET CONSTRAINTS ALL IMMEDIATE"))
    db_session.expire_all()

    kept = (
        await db_session.execute(
            select(GiftCertificate).where(GiftCertificate.id == certificate_id)
        )
    ).scalar_one()
    assert kept.source_order_id is None
    assert kept.source_order_item_id is None
    assert kept.buyer_id == buyer_id


async def test_deleting_the_buyer_and_the_design_keeps_the_code(db_session: AsyncSession) -> None:
    order, item, buyer_id = await _order_line(db_session)
    product = await make_product(db_session, slug="gift")
    certificate = _certificate(order, item, buyer_id)
    certificate.product_id = product.id
    certificate.variant_id = variant_id(product)
    db_session.add(certificate)
    await db_session.flush()
    certificate_id = certificate.id

    # Raw SQL, so the database's own ON DELETE actions run. The app never deletes users
    # (erasure anonymises), but the buyer link must still survive it.
    await db_session.execute(text("DELETE FROM users WHERE id = :id"), {"id": buyer_id})
    # Variants first: one statement deleting a product would cascade to its variants while
    # SET NULL rewrites the same row, which Postgres refuses (as for `order_items`).
    # Designs are archived, never deleted, so no code path does that.
    await db_session.execute(
        text("DELETE FROM product_variants WHERE product_id = :id"), {"id": product.id}
    )
    await db_session.execute(text("DELETE FROM products WHERE id = :id"), {"id": product.id})
    await db_session.execute(text("SET CONSTRAINTS ALL IMMEDIATE"))
    db_session.expire_all()

    kept = (
        await db_session.execute(
            select(GiftCertificate).where(GiftCertificate.id == certificate_id)
        )
    ).scalar_one()
    assert kept.product_id is None
    assert kept.variant_id is None
    assert kept.buyer_id is None
    assert kept.source_order_id is None
    assert kept.source_order_item_id is None


async def test_deleting_the_cycle_keeps_the_code(db_session: AsyncSession) -> None:
    """The reachable path: `CyclesService.delete` cascades orders -> order_items in one
    statement, firing two SET NULL actions on one certificate row (order and line)."""
    cycle = await make_cycle(
        db_session,
        status=CycleStatus.CLOSED,
        deadline_at=datetime.now(UTC) - timedelta(days=60),
    )
    order, item, buyer_id = await _order_line(
        db_session, cycle=cycle, status=OrderStatus.CANCELLED_BY_OWNER
    )
    certificate = _certificate(order, item, buyer_id)
    db_session.add(certificate)
    await db_session.flush()
    certificate_id = certificate.id
    cycle_id = cycle.id
    db_session.expire_all()

    await CyclesService(db_session).delete(cycle_id, expected_orders=1)
    await db_session.flush()
    await db_session.execute(text("SET CONSTRAINTS ALL IMMEDIATE"))
    db_session.expire_all()

    kept = (
        await db_session.execute(
            select(GiftCertificate).where(GiftCertificate.id == certificate_id)
        )
    ).scalar_one()
    assert kept.source_order_id is None
    assert kept.source_order_item_id is None
    assert kept.buyer_id == buyer_id
