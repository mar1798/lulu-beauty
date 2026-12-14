"""An order a gift certificate pays in full: «Принять» takes it straight to CONFIRMED, paid."""

import uuid
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta
from unittest.mock import AsyncMock

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.dependencies import CurrentUser, get_current_user
from app.auth.models import Role
from app.cart.service import CartService
from app.certificates.models import (
    GiftCertificate,
    OrderCertificate,
    OrderCertificateStatus,
)
from app.certificates.redemption import CertificateRedemptionService
from app.db import get_session
from app.main import app
from app.orders.models import DiscountKind, Order, OrderStatus
from app.orders.router import _order_response
from app.orders.service import OrdersService, StatusTransitionError
from app.promotions.models import PromoCode, PromoCodeStatus, Promotion
from app.promotions.rules import DiscountReward, RewardType, dump_rewards
from app.telegram.notify import notify_order_status
from tests.integration.factories import make_cycle, make_product, make_user, variant_id

pytestmark = pytest.mark.usefixtures("certificates_on_sale")

PRICE = 10_000
NOW = datetime.now(UTC)


_PERCENT_10 = DiscountReward(type=RewardType.DISCOUNT, kind=DiscountKind.PERCENT, value=10)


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


async def _order_with(session: AsyncSession, certificate: GiftCertificate | None) -> Order:
    user = await make_user(session)
    await make_cycle(session)
    product = await make_product(session, price_cents=PRICE, slug=f"p-{uuid.uuid4().hex[:8]}")
    await CartService(session).add_item(user.id, variant_id(product), 1)
    order = await OrdersService(session).checkout(user.id, note=None)
    if certificate is None:
        return order
    applied, _ = await OrdersService(session).add_certificate(
        order.user_id, order.id, certificate.code, revision=order.revision
    )
    return applied


async def _row(session: AsyncSession, order: Order) -> OrderCertificate:
    return (
        await session.scalars(select(OrderCertificate).where(OrderCertificate.order_id == order.id))
    ).one()


async def test_accepting_a_fully_covered_order_pays_it_without_a_bill(
    db_session: AsyncSession,
) -> None:
    certificate = await _certificate(db_session, 30_000)
    order = await _order_with(db_session, certificate)
    service = OrdersService(db_session)

    paid, changed = await service.update_status(order.id, OrderStatus.AWAITING_PAYMENT)

    assert changed
    assert paid.status is OrderStatus.CONFIRMED
    assert paid.paid_at is not None
    assert service.paid_now
    assert (await _row(db_session, order)).status is OrderCertificateStatus.USED


async def test_naming_confirmed_directly_works_for_a_covered_order(
    db_session: AsyncSession,
) -> None:
    order = await _order_with(db_session, await _certificate(db_session, PRICE))

    paid, _ = await OrdersService(db_session).update_status(order.id, OrderStatus.CONFIRMED)

    assert (paid.status, paid.paid_at is not None) == (OrderStatus.CONFIRMED, True)


async def test_pending_to_confirmed_is_refused_without_full_coverage(
    db_session: AsyncSession,
) -> None:
    plain = await _order_with(db_session, None)
    partial = await _order_with(db_session, await _certificate(db_session, 4_000))
    service = OrdersService(db_session)

    for order in (plain, partial):
        with pytest.raises(StatusTransitionError):
            await service.update_status(order.id, OrderStatus.CONFIRMED)


async def test_a_partly_covered_order_still_gets_a_bill_with_the_amount_frozen(
    db_session: AsyncSession,
) -> None:
    certificate = await _certificate(db_session, 4_000)
    order = await _order_with(db_session, certificate)
    service = OrdersService(db_session)

    billed, _ = await service.update_status(order.id, OrderStatus.AWAITING_PAYMENT)

    assert billed.status is OrderStatus.AWAITING_PAYMENT
    assert not service.paid_now
    row = await _row(db_session, order)
    assert (row.amount_cents, row.status) == (4_000, OrderCertificateStatus.RESERVED)
    applied = (await CertificateRedemptionService(db_session).for_orders([billed]))[order.id]
    assert (applied.code, applied.amount_cents) == (certificate.code, 4_000)
    assert not applied.covers(billed.total_cents)


async def test_confirming_settles_the_amount_once_before_freezing_it(
    db_session: AsyncSession,
) -> None:
    certificate = await _certificate(db_session, 30_000)
    order = await _order_with(db_session, certificate)
    # The row drifted from what the order costs (a missed recount): the bill must not freeze it.
    row = await _row(db_session, order)
    row.amount_cents = 3_000
    await db_session.flush()

    billed, _ = await OrdersService(db_session).update_status(order.id, OrderStatus.CONFIRMED)

    assert billed.status is OrderStatus.CONFIRMED
    assert (await _row(db_session, order)).amount_cents == PRICE


async def test_a_covered_order_runs_the_same_hooks_as_any_payment(
    db_session: AsyncSession,
) -> None:
    # A certificate takes every promotion off the order, so no reward code can be issued
    # here; what is left of `PromoCodesService.on_paid` is spending the customer's own code.
    user = await make_user(db_session)
    await make_cycle(db_session)
    product = await make_product(db_session, price_cents=PRICE, slug=f"p-{uuid.uuid4().hex[:8]}")
    earlier = Promotion(
        slug=f"promo-{uuid.uuid4().hex[:10]}",
        title="Прошлая акция",
        starts_at=NOW - timedelta(days=5),
        ends_at=NOW - timedelta(days=3),
        is_enabled=False,
        conditions=[],
        rewards=dump_rewards([_PERCENT_10]),
    )
    db_session.add(earlier)
    await db_session.flush()
    spent = PromoCode(
        code="ABCD2345",
        user_id=user.id,
        promotion_id=earlier.id,
        conditions=[],
        rewards=dump_rewards([_PERCENT_10]),
        valid_from=NOW - timedelta(days=2),
        expires_at=NOW + timedelta(days=2),
        status=PromoCodeStatus.ACTIVE,
    )
    db_session.add(spent)
    await db_session.flush()
    await CartService(db_session).add_item(user.id, variant_id(product), 1)
    service = OrdersService(db_session)
    order = await service.checkout(user.id, note=None, promo_code=spent.code)
    order, _ = await service.add_certificate(
        user.id, order.id, (await _certificate(db_session, 30_000)).code, revision=order.revision
    )
    assert spent.status is PromoCodeStatus.RESERVED

    paid, _ = await service.update_status(order.id, OrderStatus.AWAITING_PAYMENT)

    assert paid.paid_at is not None
    assert spent.status is PromoCodeStatus.USED
    assert spent.used_order_id == order.id
    assert service.paid_now
    assert (await _row(db_session, order)).status is OrderCertificateStatus.USED


async def test_only_the_certificates_own_payment_is_flagged_as_by_certificate(
    db_session: AsyncSession,
) -> None:
    covered = await _order_with(db_session, await _certificate(db_session, 30_000))
    service = OrdersService(db_session)
    await service.update_status(covered.id, OrderStatus.AWAITING_PAYMENT)
    assert service.paid_by_certificate

    # Billed for the rest, then marked paid by hand: a normal payment, flag down.
    partial = await _order_with(db_session, await _certificate(db_session, 4_000))
    await service.update_status(partial.id, OrderStatus.AWAITING_PAYMENT)
    assert not service.paid_by_certificate
    await service.update_status(partial.id, OrderStatus.CONFIRMED)
    assert service.paid_now
    assert not service.paid_by_certificate


async def test_the_order_response_names_the_certificate(db_session: AsyncSession) -> None:
    certificate = await _certificate(db_session, 4_000)
    order = await _order_with(db_session, certificate)
    service = OrdersService(db_session)

    codes = await service.load_codes([order])
    response = _order_response(order, {}, codes=codes.get(order.id))

    assert response.certificate is not None
    assert (response.certificate.code, response.certificate.amount_cents) == (
        certificate.code,
        4_000,
    )
    assert response.total_cents == PRICE


async def test_the_admin_status_change_takes_a_covered_order_to_confirmed(
    db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    order = await _order_with(db_session, await _certificate(db_session, 30_000))
    owner = await make_user(db_session, role=Role.SUPER_ADMIN)
    order_id, owner_id = order.id, owner.id
    notify = AsyncMock()
    monkeypatch.setattr("app.orders.router.notify_order_status", notify)

    async def session() -> AsyncIterator[AsyncSession]:
        yield db_session

    app.dependency_overrides[get_session] = session
    app.dependency_overrides[get_current_user] = lambda: CurrentUser(
        id=owner_id, role=Role.SUPER_ADMIN
    )
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as http:
            response = await http.patch(
                f"/admin/orders/{order_id}/status", json={"status": "AWAITING_PAYMENT"}
            )
    finally:
        app.dependency_overrides.clear()

    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "CONFIRMED"
    assert body["paidAt"] is not None
    assert body["certificate"]["amountCents"] == PRICE
    notify.assert_awaited_once_with(order_id, paid=True, by_certificate=True)


async def test_a_hand_marked_payment_after_the_total_fell_is_not_a_certificate_payment(
    db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Billed for the rest, then an edit lowered the total under the frozen amount: the
    customer may have transferred the bill, so the mark must not say «оплачена сертификатом»."""
    order = await _order_with(db_session, await _certificate(db_session, 4_000))
    service = OrdersService(db_session)
    await service.update_status(order.id, OrderStatus.AWAITING_PAYMENT)
    order.total_cents = 3_000  # what an admin edit of the goods leaves, the amount stays frozen
    await db_session.flush()
    await service.update_status(order.id, OrderStatus.CONFIRMED)
    assert service.paid_now
    assert not service.paid_by_certificate

    @asynccontextmanager
    async def factory() -> AsyncIterator[AsyncSession]:
        yield db_session

    monkeypatch.setattr("app.telegram.notify.async_session", factory)
    sent = AsyncMock(return_value=True)
    monkeypatch.setattr("app.telegram.notify.notifications_service._try_send", sent)

    await notify_order_status(
        order.id, paid=service.paid_now, by_certificate=service.paid_by_certificate
    )

    text = sent.await_args.args[1]
    assert "Оплата по заявке" in text
    assert "оплачена сертификатом" not in text
