"""Money paths of a gift certificate that the other certificate suites leave open.

True concurrency (separate sessions and connections, no hand-made ordering between them),
and a restored order's amount following the price again.
"""

import asyncio
import uuid
from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.cart.service import CartService
from app.certificates.models import GiftCertificate, OrderCertificate, OrderCertificateStatus
from app.certificates.redemption import CertificateEmptyError
from app.certificates.service import CertificatesService
from app.db import async_session
from app.orders.models import Order, OrderStatus
from app.orders.service import OrdersService
from tests.integration.factories import make_cycle, make_product, make_user, variant_id

pytestmark = pytest.mark.usefixtures("certificates_on_sale")

PRICE = 10_000
NOW = datetime.now(UTC)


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


async def _order(session: AsyncSession, user_id: uuid.UUID) -> Order:
    product = await make_product(session, price_cents=PRICE, slug=f"p-{uuid.uuid4().hex[:8]}")
    await CartService(session).add_item(user_id, variant_id(product), 1)
    return await OrdersService(session).checkout(user_id, note=None)


async def test_orders_racing_without_any_coordination_never_overspend(
    db_session: AsyncSession,
) -> None:
    await make_cycle(db_session)
    orders = [await _order(db_session, (await make_user(db_session)).id) for _ in range(4)]
    certificate = await _certificate(db_session, 25_000)
    await db_session.commit()
    targets = [(order.user_id, order.id) for order in orders]
    code = certificate.code

    async def apply(user_id: uuid.UUID, order_id: uuid.UUID) -> bool:
        async with async_session() as session:
            try:
                await OrdersService(session).add_certificate(user_id, order_id, code)
            except CertificateEmptyError:
                await session.rollback()
                return False
            await session.commit()
            return True

    results = await asyncio.gather(*(apply(user, order) for user, order in targets))

    async with async_session() as session:
        rows = (await session.scalars(select(OrderCertificate))).all()
        amounts = sorted(row.amount_cents for row in rows)
        # 25 000 split over 10 000-sized orders: two full, one part, the fourth finds nothing.
        assert amounts == [5_000, 10_000, 10_000]
        assert results.count(True) == 3
        assert all(row.status is OrderCertificateStatus.RESERVED for row in rows)
        fresh = await session.get(GiftCertificate, certificate.id)
        assert fresh is not None
        assert await CertificatesService(session).balance(fresh) == 0


async def test_a_restored_order_follows_the_price_again(db_session: AsyncSession) -> None:
    user = await make_user(db_session)
    await make_cycle(db_session)
    order = await _order(db_session, user.id)
    certificate = await _certificate(db_session, 15_000)
    service = OrdersService(db_session)
    await service.add_certificate(user.id, order.id, certificate.code, revision=order.revision)
    await service.update_status(order.id, OrderStatus.CANCELLED_BY_OWNER)
    await service.update_status(order.id, OrderStatus.PENDING)

    variant = order.items[0].variant_id
    assert variant is not None
    await service.reprice_variants({variant: 20_000})
    rows = (
        await db_session.scalars(
            select(OrderCertificate).where(
                OrderCertificate.order_id == order.id,
                OrderCertificate.status != OrderCertificateStatus.RELEASED,
            )
        )
    ).all()
    assert [(r.amount_cents, r.status) for r in rows] == [(15_000, OrderCertificateStatus.RESERVED)]
    assert order.total_cents == 20_000
    await service.reprice_variants({variant: 6_000})
    await db_session.refresh(rows[0])
    assert (order.total_cents, rows[0].amount_cents) == (6_000, 6_000)
    assert await CertificatesService(db_session).balance(certificate) == 9_000
