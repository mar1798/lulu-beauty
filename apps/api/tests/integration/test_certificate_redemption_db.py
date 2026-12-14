"""Paying a placed order with a gift certificate: reserving, refusals, recounting, locks."""

import asyncio
import uuid
from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.cart.service import CartService
from app.catalog.results import FaceValueSpec
from app.catalog.service import ProductService
from app.certificates.models import (
    GiftCertificate,
    GiftCertificateStatus,
    OrderCertificate,
    OrderCertificateStatus,
)
from app.certificates.redemption import (
    CertificateEmptyError,
    CertificateExpiredError,
    CertificateNotFoundError,
    CertificateNotPayableError,
    OrderHasCertificateError,
)
from app.certificates.service import CertificatesService
from app.db import async_session
from app.orders.models import DiscountKind, Order, OrderStatus
from app.orders.service import OrderChangedError, OrdersService
from app.promotions.models import Promotion
from app.promotions.owner_codes import OwnerCodeDraft, OwnerCodesService
from app.promotions.rules import (
    AnyReward,
    DiscountReward,
    RewardType,
    dump_conditions,
    dump_rewards,
)
from tests.integration.factories import make_cycle, make_product, make_user, variant_id

pytestmark = pytest.mark.usefixtures("certificates_on_sale")

PRICE = 10_000
NOW = datetime.now(UTC)


async def _certificate(
    session: AsyncSession,
    face: int = 30_000,
    *,
    valid_until: datetime | None = None,
    status: GiftCertificateStatus = GiftCertificateStatus.ACTIVE,
) -> GiftCertificate:
    certificate = GiftCertificate(
        code=f"GIFT-{uuid.uuid4().hex[:4].upper()}-{uuid.uuid4().hex[:4].upper()}".replace(
            "0", "A"
        ).replace("1", "B"),
        unit_index=0,
        face_value_cents=face,
        valid_from=NOW - timedelta(days=1),
        valid_until=valid_until or NOW + timedelta(days=90),
        status=status,
    )
    session.add(certificate)
    await session.flush()
    return certificate


async def _order(
    session: AsyncSession, user_id: uuid.UUID | None = None, price: int = PRICE
) -> Order:
    if user_id is None:
        user_id = (await make_user(session)).id
        await make_cycle(session)
    product = await make_product(session, price_cents=price, slug=f"p-{uuid.uuid4().hex[:8]}")
    await CartService(session).add_item(user_id, variant_id(product), 1)
    return await OrdersService(session).checkout(user_id, note=None)


async def _rows(session: AsyncSession, order: Order) -> list[OrderCertificate]:
    return list(
        (
            await session.scalars(
                select(OrderCertificate).where(OrderCertificate.order_id == order.id)
            )
        ).all()
    )


def _percent(value: int) -> DiscountReward:
    return DiscountReward(type=RewardType.DISCOUNT, kind=DiscountKind.PERCENT, value=value)


async def _promotion(session: AsyncSession, rewards: list[AnyReward]) -> Promotion:
    promotion = Promotion(
        slug=f"promo-{uuid.uuid4().hex[:10]}",
        title="Акция",
        starts_at=NOW - timedelta(days=1),
        ends_at=NOW + timedelta(days=1),
        is_enabled=True,
        sort_order=0,
        conditions=dump_conditions([]),
        rewards=dump_rewards(rewards),
    )
    session.add(promotion)
    await session.flush()
    return promotion


async def _apply(
    session: AsyncSession, order: Order, certificate: GiftCertificate, raw: str | None = None
) -> Order:
    applied, _ = await OrdersService(session).add_certificate(
        order.user_id, order.id, raw or certificate.code, revision=order.revision
    )
    return applied


# --- Amount ----------------------------------------------------------------------------


async def test_a_balance_above_the_total_covers_all_of_it_and_never_lowers_the_total(
    db_session: AsyncSession,
) -> None:
    order = await _order(db_session)
    certificate = await _certificate(db_session, 30_000)

    order = await _apply(db_session, order, certificate)

    [row] = await _rows(db_session, order)
    assert (row.amount_cents, row.status) == (PRICE, OrderCertificateStatus.RESERVED)
    assert order.total_cents == PRICE
    service = CertificatesService(db_session)
    assert await service.balance(certificate) == 20_000


async def test_a_balance_below_the_total_is_covered_in_part(db_session: AsyncSession) -> None:
    order = await _order(db_session)
    certificate = await _certificate(db_session, 4_000)

    order = await _apply(db_session, order, certificate)

    [row] = await _rows(db_session, order)
    assert row.amount_cents == 4_000
    assert order.total_cents == PRICE
    assert await CertificatesService(db_session).balance(certificate) == 0


async def test_the_code_is_read_however_it_is_typed(db_session: AsyncSession) -> None:
    order = await _order(db_session)
    certificate = await _certificate(db_session)
    typed = certificate.code.lower().replace("-", " ")

    order = await _apply(db_session, order, certificate, f"  {typed} ")

    assert len(await _rows(db_session, order)) == 1


async def test_taking_it_off_gives_the_balance_back(db_session: AsyncSession) -> None:
    order = await _order(db_session)
    certificate = await _certificate(db_session, 4_000)
    order = await _apply(db_session, order, certificate)
    revision = order.revision

    order = await OrdersService(db_session).remove_certificate(
        order.user_id, order.id, revision=revision
    )

    [row] = await _rows(db_session, order)
    assert row.status is OrderCertificateStatus.RELEASED
    assert await CertificatesService(db_session).balance(certificate) == 4_000
    assert order.revision == revision + 1
    # Free again: the same order takes a certificate again.
    await _apply(db_session, order, certificate)


async def test_taking_off_nothing_changes_nothing(db_session: AsyncSession) -> None:
    order = await _order(db_session)

    same = await OrdersService(db_session).remove_certificate(
        order.user_id, order.id, revision=order.revision
    )

    assert same.revision == order.revision


async def test_a_stale_revision_is_refused(db_session: AsyncSession) -> None:
    order = await _order(db_session)
    certificate = await _certificate(db_session)

    with pytest.raises(OrderChangedError):
        await OrdersService(db_session).add_certificate(
            order.user_id, order.id, certificate.code, revision=order.revision + 5
        )
    assert await _rows(db_session, order) == []


# --- Refusals --------------------------------------------------------------------------


@pytest.mark.parametrize("typed", ["GIFT-AAAA-BBBB", "just words", "AAAA-BBBB", ""])
async def test_an_unknown_code_is_not_found(db_session: AsyncSession, typed: str) -> None:
    order = await _order(db_session)

    with pytest.raises(CertificateNotFoundError) as refused:
        await OrdersService(db_session).add_certificate(
            order.user_id, order.id, typed, revision=order.revision
        )
    assert (refused.value.status_code, refused.value.code) == (404, "certificate_not_found")


async def test_a_revoked_code_is_not_found(db_session: AsyncSession) -> None:
    order = await _order(db_session)
    certificate = await _certificate(db_session, status=GiftCertificateStatus.REVOKED)

    with pytest.raises(CertificateNotFoundError):
        await _apply(db_session, order, certificate)


async def test_an_expired_code_is_refused(db_session: AsyncSession) -> None:
    order = await _order(db_session)
    certificate = await _certificate(db_session, valid_until=NOW - timedelta(seconds=1))

    with pytest.raises(CertificateExpiredError) as refused:
        await _apply(db_session, order, certificate)
    assert (refused.value.status_code, refused.value.code) == (409, "certificate_expired")
    assert await _rows(db_session, order) == []


async def test_a_code_with_nothing_left_is_empty(db_session: AsyncSession) -> None:
    certificate = await _certificate(db_session, 4_000)
    first = await _order(db_session)
    second = await _order(db_session, first.user_id)
    await _apply(db_session, first, certificate)

    with pytest.raises(CertificateEmptyError) as refused:
        await _apply(db_session, second, certificate)
    assert (refused.value.status_code, refused.value.code) == (409, "certificate_empty")


async def test_a_certificate_order_is_not_paid_with_a_certificate(
    db_session: AsyncSession,
) -> None:
    user = await make_user(db_session)
    await make_cycle(db_session)
    design = await ProductService(db_session).create_certificate(
        name="Сертификат", slug="gift", face_values=[FaceValueSpec(face_value_cents=5_000)]
    )
    await CartService(db_session).add_item(user.id, design.live_variants[0].id, 1)
    order = await OrdersService(db_session).checkout(user.id, note=None)
    certificate = await _certificate(db_session)

    with pytest.raises(CertificateNotPayableError) as refused:
        await _apply(db_session, order, certificate)
    assert refused.value.code == "certificate_not_payable_by_certificate"


async def test_an_order_holds_one_certificate(db_session: AsyncSession) -> None:
    order = await _order(db_session)
    first = await _certificate(db_session)
    second = await _certificate(db_session)
    order = await _apply(db_session, order, first)

    with pytest.raises(OrderHasCertificateError) as refused:
        await _apply(db_session, order, second)
    assert (refused.value.status_code, refused.value.code) == (409, "order_has_certificate")


async def test_an_order_past_editing_is_refused(db_session: AsyncSession) -> None:
    from app.orders.service import OrderNotEditableError

    order = await _order(db_session)
    certificate = await _certificate(db_session)
    order.status = OrderStatus.AWAITING_PAYMENT
    await db_session.flush()

    with pytest.raises(OrderNotEditableError):
        await _apply(db_session, order, certificate)


# --- Promotions and discounts ----------------------------------------------------------


async def test_applying_releases_the_promotions_and_takes_the_discounts_off(
    db_session: AsyncSession,
) -> None:
    await _promotion(db_session, [_percent(10)])
    order = await _order(db_session)
    service = OrdersService(db_session)
    assert order.total_cents == 9_000
    assert [p.released_at for p in order.promotions] == [None]
    order, _ = await service.set_discount(
        order.id, order.revision, order.items[0].id, (DiscountKind.AMOUNT, 500), "Помятая коробка"
    )
    certificate = await _certificate(db_session, 30_000)

    order = await _apply(db_session, order, certificate)

    assert all(p.released_at is not None for p in order.promotions)
    assert order.items[0].discount_kind is None
    assert order.total_cents == PRICE
    [row] = await _rows(db_session, order)
    # The amount is worked out on the total the order has without them.
    assert row.amount_cents == PRICE


async def test_the_promotion_stays_away_while_the_certificate_is_on_and_returns_after(
    db_session: AsyncSession,
) -> None:
    await _promotion(db_session, [_percent(10)])
    order = await _order(db_session)
    certificate = await _certificate(db_session, 30_000)
    order = await _apply(db_session, order, certificate)
    service = OrdersService(db_session)

    # A recount (a line changes) does not bring the promotion back...
    order = (await service.set_item_quantity(order.user_id, order.id, order.items[0].id, 2))[0]
    assert order.total_cents == 2 * PRICE
    assert all(p.released_at is not None for p in order.promotions)
    [row] = await _rows(db_session, order)
    assert row.amount_cents == 2 * PRICE

    # ...taking the certificate off does.
    order = await service.remove_certificate(order.user_id, order.id, revision=order.revision)
    assert [p.released_at for p in order.promotions if p.released_at is None] == [None]
    assert order.total_cents == 2 * PRICE - 2_000


async def test_the_customers_own_promo_code_stays_and_the_amount_is_counted_after_it(
    db_session: AsyncSession,
) -> None:
    await OwnerCodesService(db_session).create(
        OwnerCodeDraft(
            code="LETO2026",
            title="Скидка",
            description_html=None,
            starts_at=NOW - timedelta(days=1),
            ends_at=None,
            is_enabled=True,
            assigned_user_ids=[],
            uses_per_customer=None,
            conditions=[],
            rewards=[_percent(20)],
        )
    )
    await _promotion(db_session, [_percent(10)])
    order = await _order(db_session)
    service = OrdersService(db_session)
    order = await service.add_promo_code(order.user_id, order.id, "LETO2026")
    certificate = await _certificate(db_session, 30_000)

    order = await _apply(db_session, order, certificate)

    live = [p for p in order.promotions if p.released_at is None]
    assert [p.title for p in live] == ["Промокод LETO2026"]
    assert order.total_cents == PRICE - 2_000
    [row] = await _rows(db_session, order)
    assert row.amount_cents == order.total_cents


async def test_the_promo_code_changing_the_total_moves_the_amount(
    db_session: AsyncSession,
) -> None:
    await OwnerCodesService(db_session).create(
        OwnerCodeDraft(
            code="LETO2026",
            title="Скидка",
            description_html=None,
            starts_at=NOW - timedelta(days=1),
            ends_at=None,
            is_enabled=True,
            assigned_user_ids=[],
            uses_per_customer=None,
            conditions=[],
            rewards=[_percent(20)],
        )
    )
    order = await _order(db_session)
    certificate = await _certificate(db_session, 30_000)
    order = await _apply(db_session, order, certificate)
    service = OrdersService(db_session)

    order = await service.add_promo_code(order.user_id, order.id, "LETO2026")
    [row] = await _rows(db_session, order)
    assert (order.total_cents, row.amount_cents) == (8_000, 8_000)

    order = await service.remove_promo_code(order.user_id, order.id, revision=order.revision)
    [row] = await _rows(db_session, order)
    assert (order.total_cents, row.amount_cents) == (PRICE, PRICE)


async def test_the_preview_names_what_is_lost_and_changes_nothing(
    db_session: AsyncSession,
) -> None:
    promotion = await _promotion(db_session, [_percent(10)])
    order = await _order(db_session)
    certificate = await _certificate(db_session, 4_000)
    user_id, order_id, revision, code = order.user_id, order.id, order.revision, certificate.code
    promotion_id = promotion.id
    await db_session.commit()

    impact = await OrdersService(db_session).preview_customer_edit(
        user_id,
        order_id,
        revision=revision,
        item_id=None,
        variant_id=None,
        quantity=0,
        certificate_code=code,
    )
    await db_session.rollback()

    assert impact.lost == [(promotion_id, "Акция")]
    assert impact.certificate_cents == 4_000
    assert impact.total_cents == PRICE
    again = await db_session.get(Order, order_id)
    assert again is not None and again.total_cents == 9_000
    assert (await db_session.scalars(select(OrderCertificate))).all() == []


# --- Recounting ------------------------------------------------------------------------


async def test_the_amount_follows_the_total_while_the_order_is_pending(
    db_session: AsyncSession,
) -> None:
    user = await make_user(db_session)
    await make_cycle(db_session)
    product = await make_product(db_session, price_cents=PRICE)
    await CartService(db_session).add_item(user.id, variant_id(product), 1)
    order = await OrdersService(db_session).checkout(user.id, note=None)
    certificate = await _certificate(db_session, 15_000)
    order = await _apply(db_session, order, certificate)
    service = OrdersService(db_session)

    async def amount() -> int:
        [row] = await _rows(db_session, order)
        return row.amount_cents

    assert await amount() == 10_000
    await service.reprice_variants({variant_id(product): 20_000})
    assert (order.total_cents, await amount()) == (20_000, 15_000)
    await service.reprice_variants({variant_id(product): 5_000})
    assert (order.total_cents, await amount()) == (5_000, 5_000)


@pytest.mark.parametrize("how", ["expired", "revoked"])
async def test_a_reservation_on_a_dead_certificate_never_grows_but_may_shrink(
    db_session: AsyncSession, how: str
) -> None:
    user = await make_user(db_session)
    await make_cycle(db_session)
    product = await make_product(db_session, price_cents=PRICE)
    await CartService(db_session).add_item(user.id, variant_id(product), 1)
    order = await OrdersService(db_session).checkout(user.id, note=None)
    certificate = await _certificate(db_session, 15_000)
    order = await _apply(db_session, order, certificate)
    service = OrdersService(db_session)
    if how == "expired":
        certificate.valid_until = datetime.now(UTC) - timedelta(minutes=1)
    else:
        certificate.status = GiftCertificateStatus.REVOKED
    await db_session.flush()

    async def amount() -> int:
        [row] = await _rows(db_session, order)
        return row.amount_cents

    await service.reprice_variants({variant_id(product): 20_000})
    assert (order.total_cents, await amount()) == (20_000, 10_000)
    await service.reprice_variants({variant_id(product): 4_000})
    assert (order.total_cents, await amount()) == (4_000, 4_000)


async def test_applying_reports_the_discounts_it_took_off(db_session: AsyncSession) -> None:
    order = await _order(db_session)
    service = OrdersService(db_session)
    order, _ = await service.set_discount(
        order.id, order.revision, order.items[0].id, (DiscountKind.AMOUNT, 500), None
    )
    order, _ = await service.set_discount(
        order.id, order.revision, None, (DiscountKind.AMOUNT, 100), None
    )
    certificate = await _certificate(db_session, 30_000)

    _, loss = await service.add_certificate(
        order.user_id, order.id, certificate.code, revision=order.revision
    )

    assert loss is not None
    assert [(d.kind, d.value, d.product_name is None) for d in loss.lost] == [
        (DiscountKind.AMOUNT, 100, True),
        (DiscountKind.AMOUNT, 500, False),
    ]


async def test_applying_with_no_discounts_reports_no_loss(db_session: AsyncSession) -> None:
    order = await _order(db_session)
    certificate = await _certificate(db_session)

    _, loss = await OrdersService(db_session).add_certificate(
        order.user_id, order.id, certificate.code, revision=order.revision
    )

    assert loss is None


async def test_the_amount_is_frozen_once_the_bill_goes_out(db_session: AsyncSession) -> None:
    order = await _order(db_session)
    certificate = await _certificate(db_session, 30_000)
    order = await _apply(db_session, order, certificate)
    service = OrdersService(db_session)
    order, _ = await service.update_status(order.id, OrderStatus.AWAITING_PAYMENT)
    [row] = await _rows(db_session, order)
    assert row.amount_cents == PRICE

    await service.reprice_variants({order.items[0].variant_id: 4_000})  # type: ignore[dict-item]

    assert order.total_cents == PRICE
    assert (await _rows(db_session, order))[0].amount_cents == PRICE


# --- Giving it back --------------------------------------------------------------------


async def test_cancelling_releases_the_reservation(db_session: AsyncSession) -> None:
    order = await _order(db_session)
    certificate = await _certificate(db_session, 4_000)
    order = await _apply(db_session, order, certificate)

    await OrdersService(db_session).cancel(order.user_id, order.id)

    assert (await _rows(db_session, order))[0].status is OrderCertificateStatus.RELEASED
    assert await CertificatesService(db_session).balance(certificate) == 4_000


async def test_the_owner_cancelling_releases_the_reservation(db_session: AsyncSession) -> None:
    order = await _order(db_session)
    certificate = await _certificate(db_session, 4_000)
    order = await _apply(db_session, order, certificate)

    await OrdersService(db_session).update_status(order.id, OrderStatus.CANCELLED_BY_OWNER)

    assert (await _rows(db_session, order))[0].status is OrderCertificateStatus.RELEASED


async def test_deleting_an_order_releases_its_reservation(db_session: AsyncSession) -> None:
    order = await _order(db_session)
    certificate = await _certificate(db_session, 4_000)
    order = await _apply(db_session, order, certificate)

    await OrdersService(db_session).delete(order.id)
    await db_session.flush()

    rows = (await db_session.scalars(select(OrderCertificate))).all()
    assert [(r.order_id, r.status) for r in rows] == [(None, OrderCertificateStatus.RELEASED)]
    assert await CertificatesService(db_session).balance(certificate) == 4_000


async def test_deleting_an_order_keeps_what_was_spent(db_session: AsyncSession) -> None:
    order = await _order(db_session)
    certificate = await _certificate(db_session, 4_000)
    order = await _apply(db_session, order, certificate)
    (await _rows(db_session, order))[0].status = OrderCertificateStatus.USED
    await db_session.flush()

    await OrdersService(db_session).delete(order.id)
    await db_session.flush()

    rows = (await db_session.scalars(select(OrderCertificate))).all()
    assert [(r.order_id, r.status) for r in rows] == [(None, OrderCertificateStatus.USED)]
    assert await CertificatesService(db_session).balance(certificate) == 0


async def test_the_reminder_balance_counts_only_what_was_spent(db_session: AsyncSession) -> None:
    order = await _order(db_session)
    certificate = await _certificate(db_session, 4_000)
    await _apply(db_session, order, certificate)
    service = CertificatesService(db_session)

    assert await service.balance(certificate) == 0
    assert await service.balance(certificate, reserved=False) == 4_000


# --- Two orders, one balance -----------------------------------------------------------


async def test_two_orders_cannot_spend_the_same_balance(db_session: AsyncSession) -> None:
    user = await make_user(db_session)
    await make_cycle(db_session)
    first_order = await _order(db_session, user.id)
    other = await make_user(db_session)
    second_order = await _order(db_session, other.id)
    certificate = await _certificate(db_session, 15_000)
    await db_session.commit()

    first_holds = asyncio.Event()
    second_started = asyncio.Event()

    async def first() -> None:
        async with async_session() as session:
            await OrdersService(session).add_certificate(
                first_order.user_id, first_order.id, certificate.code
            )
            first_holds.set()
            # Holds the certificate's row while the second order reaches for it.
            await second_started.wait()
            await asyncio.sleep(0.3)
            await session.commit()

    async def second() -> None:
        await first_holds.wait()
        async with async_session() as session:
            second_started.set()
            await OrdersService(session).add_certificate(
                second_order.user_id, second_order.id, certificate.code
            )
            await session.commit()

    await asyncio.gather(first(), second())

    async with async_session() as session:
        rows = (await session.scalars(select(OrderCertificate))).all()
        by_order = {row.order_id: row.amount_cents for row in rows}
        assert by_order == {first_order.id: 10_000, second_order.id: 5_000}
        fresh = await session.get(GiftCertificate, certificate.id)
        assert fresh is not None
        assert await CertificatesService(session).balance(fresh) == 0


# --- Admin discounts -------------------------------------------------------------------


async def test_an_admin_discount_on_an_order_with_a_certificate_is_refused(
    db_session: AsyncSession,
) -> None:
    order = await _order(db_session)
    line = order.items[0]
    order = await _apply(db_session, order, await _certificate(db_session))
    service = OrdersService(db_session)

    for item_id in (None, line.id):
        with pytest.raises(OrderHasCertificateError) as refused:
            await service.set_discount(
                order.id, order.revision, item_id, (DiscountKind.PERCENT, 10), None
            )
        assert (refused.value.status_code, refused.value.code) == (409, "order_has_certificate")
    await db_session.refresh(order)
    assert order.discount_kind is None
    assert order.total_cents == PRICE


async def test_a_discount_may_be_set_again_once_the_certificate_is_off(
    db_session: AsyncSession,
) -> None:
    order = await _order(db_session)
    order = await _apply(db_session, order, await _certificate(db_session))
    order = await OrdersService(db_session).remove_certificate(
        order.user_id, order.id, revision=order.revision
    )

    order, change = await OrdersService(db_session).set_discount(
        order.id, order.revision, None, (DiscountKind.AMOUNT, 1_000), None
    )
    assert change is not None
    assert order.total_cents == PRICE - 1_000


async def test_removing_a_discount_stays_allowed_with_a_certificate(
    db_session: AsyncSession,
) -> None:
    order = await _order(db_session)
    order, _ = await OrdersService(db_session).set_discount(
        order.id, order.revision, None, (DiscountKind.AMOUNT, 1_000), None
    )
    # A row written directly: applying through the service would take the discount off.
    certificate = await _certificate(db_session)
    db_session.add(
        OrderCertificate(
            order_id=order.id,
            certificate_id=certificate.id,
            amount_cents=1_000,
            status=OrderCertificateStatus.RESERVED,
        )
    )
    await db_session.flush()

    order, change = await OrdersService(db_session).set_discount(
        order.id, order.revision, None, None, None
    )
    assert change is not None
    assert order.discount_kind is None
    held = (
        await db_session.execute(
            select(OrderCertificate).where(OrderCertificate.order_id == order.id)
        )
    ).scalar_one()
    await db_session.refresh(held)
    assert held.amount_cents == min(certificate.face_value_cents, PRICE)
