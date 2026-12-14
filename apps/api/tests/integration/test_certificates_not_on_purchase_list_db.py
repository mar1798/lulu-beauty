"""Gift certificates are issued, not bought: the purchase checklist and the owner's closing
summary leave them out of the shopping, while the order sheet and the money keep them."""

from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import update
from sqlalchemy.ext.asyncio import AsyncSession

from app.cart.service import CartService
from app.catalog.results import FaceValueSpec
from app.catalog.service import ProductService
from app.cycles.scheduler_service import CycleSchedulerService
from app.export.service import ExportService
from app.orders.models import OrderStatus
from app.orders.service import OrdersService
from app.promotions.models import OrderGift, Promotion
from app.promotions.rules import GiftKind, GiftReward, RewardType
from tests.integration.factories import make_cycle, make_product, make_user, variant_id

pytestmark = pytest.mark.usefixtures("certificates_on_sale")

FACE = 500_000


async def _design(session: AsyncSession, slug: str = "gift"):  # type: ignore[no-untyped-def]
    return await ProductService(session).create_certificate(
        name="Сертификат", slug=slug, face_values=[FaceValueSpec(face_value_cents=FACE)]
    )


async def _mixed_order(session: AsyncSession, slug: str = "gift"):  # type: ignore[no-untyped-def]
    user = await make_user(session)
    design = await _design(session, slug)
    goods = await make_product(session, name="Serum", price_cents=100_000)
    cart = CartService(session)
    await cart.add_item(user.id, variant_id(goods), 2)
    await cart.add_item(user.id, design.live_variants[0].id, 3)
    order = await OrdersService(session).checkout(user.id, note=None)
    return order, goods, design


async def test_checklist_has_goods_only_and_the_sheet_keeps_certificates(
    db_session: AsyncSession,
) -> None:
    cycle = await make_cycle(db_session)
    await _mixed_order(db_session)

    exports = ExportService(db_session)
    checklist = await exports.checklist_rows(cycle.id)
    assert [(r.product_name, r.quantity) for r in checklist] == [("Serum", 2)]

    sheet = await exports._export_rows(cycle.id)
    assert {r.product_name for r in sheet} == {"Serum", "Сертификат"}


async def test_a_certificate_gift_is_not_on_the_checklist_but_a_goods_gift_is(
    db_session: AsyncSession,
) -> None:
    cycle = await make_cycle(db_session)
    user = await make_user(db_session)
    present = await make_product(db_session, name="Tester", price_cents=500, volume_ml=10)
    design = await _design(db_session)
    now = datetime.now(UTC)
    promotion = Promotion(
        slug="p-gifts",
        title="Акция",
        starts_at=now - timedelta(days=1),
        ends_at=now + timedelta(days=1),
        is_enabled=True,
        sort_order=0,
        conditions=[],
        rewards=[
            GiftReward(
                type=RewardType.GIFT,
                gift=GiftKind.PRODUCT,
                title="x",
                variant_id=variant_id(present),
                quantity=1,
            ).model_dump(mode="json")
        ],
    )
    db_session.add(promotion)
    await db_session.flush()
    goods = await make_product(db_session, name="Serum", price_cents=1_000)
    await CartService(db_session).add_item(user.id, variant_id(goods), 1)
    await OrdersService(db_session).checkout(user.id, note=None)
    # The write path refuses a certificate as a gift; this is what a stray row would do.
    other = await make_user(db_session)
    await CartService(db_session).add_item(other.id, variant_id(goods), 1)
    await OrdersService(db_session).checkout(other.id, note=None)
    gift = (await db_session.execute(OrderGift.__table__.select())).first()
    assert gift is not None
    gifts_before = {
        r.product_name for r in await ExportService(db_session).checklist_rows(cycle.id)
    }
    assert "Tester" in gifts_before
    gift_rows = await ExportService(db_session).checklist_rows(cycle.id)
    # One gift per order, and two orders were placed.
    assert ("Tester", 2) in [(r.product_name, r.quantity) for r in gift_rows]

    await db_session.execute(
        update(OrderGift)
        .where(OrderGift.order_id == gift.order_id)
        .values(variant_id=design.live_variants[0].id)
    )
    after = {r.product_name for r in await ExportService(db_session).checklist_rows(cycle.id)}
    assert "Сертификат" not in after
    assert "Serum" in after
    assert "Tester" in after


async def test_closing_summary_keeps_certificates_in_the_sum_and_reports_them(
    db_session: AsyncSession,
) -> None:
    cycle = await make_cycle(db_session, deadline_at=datetime.now(UTC) + timedelta(seconds=1))
    order, _, _ = await _mixed_order(db_session)
    cancelled, _, _ = await _mixed_order(db_session, "gift-2")
    cancelled.status = OrderStatus.CANCELLED_BY_OWNER
    cycle.deadline_at = datetime.now(UTC) - timedelta(seconds=1)
    await db_session.flush()

    closures = await CycleSchedulerService(db_session).sweep_deadlines()

    assert closures[0].total_cents == order.total_cents == 2 * 100_000 + 3 * FACE
    assert closures[0].certificates_cents == 3 * FACE
