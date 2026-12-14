"""A certificate reservation through the life of the order: paid, cancelled, restored, erased."""

import uuid
from collections.abc import AsyncIterator
from datetime import UTC, datetime, timedelta

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.models import Role
from app.auth.token_service import create_access_token
from app.cart.service import CartService
from app.certificates.models import (
    GiftCertificate,
    GiftCertificateStatus,
    OrderCertificate,
    OrderCertificateStatus,
)
from app.certificates.redemption import CertificateRedemptionService
from app.certificates.service import CertificateReservedError, CertificatesService
from app.db import get_session
from app.main import app
from app.orders.models import DiscountKind, Order, OrderStatus
from app.orders.service import OrdersService
from app.payments.models import ReceiptKind
from app.payments.service import PaymentsService, ReceiptFile
from app.promotions.models import Promotion
from app.promotions.rules import DiscountReward, RewardType, dump_conditions, dump_rewards
from app.users.service import AccountHasUnfinishedOrdersError, UsersService
from tests.integration.factories import make_cycle, make_product, make_user, variant_id

pytestmark = pytest.mark.usefixtures("certificates_on_sale")

PRICE = 10_000
NOW = datetime.now(UTC)


async def _certificate(
    session: AsyncSession, face: int = 30_000, *, valid_until: datetime | None = None
) -> GiftCertificate:
    certificate = GiftCertificate(
        code=f"GIFT-{uuid.uuid4().hex[:4].upper()}-{uuid.uuid4().hex[:4].upper()}".replace(
            "0", "A"
        ).replace("1", "B"),
        unit_index=0,
        face_value_cents=face,
        valid_from=NOW - timedelta(days=1),
        valid_until=valid_until or NOW + timedelta(days=90),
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


async def _with_certificate(
    session: AsyncSession, certificate: GiftCertificate, price: int = PRICE
) -> Order:
    order = await _order(session, price=price)
    applied, _ = await OrdersService(session).add_certificate(
        order.user_id, order.id, certificate.code, revision=order.revision
    )
    return applied


async def _rows(session: AsyncSession, order: Order) -> list[OrderCertificate]:
    await session.refresh(order)
    return list(
        (
            await session.scalars(
                select(OrderCertificate)
                .where(OrderCertificate.order_id == order.id)
                .order_by(OrderCertificate.created_at)
            )
        ).all()
    )


async def _statuses(session: AsyncSession, order: Order) -> list[OrderCertificateStatus]:
    return [row.status for row in await _rows(session, order)]


async def _pay_by_receipt(session: AsyncSession, order: Order) -> None:
    """Bill the order and accept a receipt. An order the certificate covers whole has no
    bill and no receipt: «Принять» pays it (`update_status`), and that is all there is."""
    await OrdersService(session).update_status(order.id, OrderStatus.AWAITING_PAYMENT)
    await session.refresh(order)
    if order.status is OrderStatus.CONFIRMED:
        return
    payments = PaymentsService(session)
    added = await payments.add_receipt(
        order.user_id, order.id, ReceiptFile(ReceiptKind.PHOTO, "f", "u")
    )
    await payments.review(added.receipt.id, accept=True)


# --- Payment ---------------------------------------------------------------------------


async def test_accepting_a_receipt_spends_the_reservation(db_session: AsyncSession) -> None:
    certificate = await _certificate(db_session)
    # Dearer than the certificate, so the bill goes out and the receipt is what pays.
    order = await _with_certificate(db_session, certificate, price=40_000)
    assert await _statuses(db_session, order) == [OrderCertificateStatus.RESERVED]

    await _pay_by_receipt(db_session, order)

    assert order.paid_at is not None
    assert order.status is OrderStatus.CONFIRMED
    assert await _statuses(db_session, order) == [OrderCertificateStatus.USED]
    assert await CertificatesService(db_session).balance(certificate) == 0


async def test_the_owner_marking_it_paid_by_hand_spends_the_reservation(
    db_session: AsyncSession,
) -> None:
    certificate = await _certificate(db_session)
    order = await _with_certificate(db_session, certificate)
    service = OrdersService(db_session)
    await service.update_status(order.id, OrderStatus.AWAITING_PAYMENT)

    await service.update_status(order.id, OrderStatus.CONFIRMED)

    assert order.paid_at is not None
    assert await _statuses(db_session, order) == [OrderCertificateStatus.USED]


async def test_a_reservation_on_a_certificate_that_expired_meanwhile_is_still_spent(
    db_session: AsyncSession,
) -> None:
    certificate = await _certificate(db_session)
    order = await _with_certificate(db_session, certificate)
    await OrdersService(db_session).update_status(order.id, OrderStatus.AWAITING_PAYMENT)
    certificate.valid_until = NOW - timedelta(hours=1)
    await db_session.flush()

    await OrdersService(db_session).update_status(order.id, OrderStatus.CONFIRMED)

    assert await _statuses(db_session, order) == [OrderCertificateStatus.USED]


async def test_shortening_the_validity_keeps_a_reservation_and_never_grows_it(
    db_session: AsyncSession,
) -> None:
    certificate = await _certificate(db_session, 4_000)
    order = await _with_certificate(db_session, certificate)
    service = CertificatesService(db_session)
    await service.extend(certificate, (NOW + timedelta(days=1)).date())
    # More balance than the order wants, so only the guard keeps the amount at what it holds.
    certificate.face_value_cents = 30_000
    certificate.valid_until = NOW - timedelta(minutes=1)
    await db_session.flush()

    orders = OrdersService(db_session)
    locked = await orders.get_for_user(order.user_id, order.id, for_update=True)
    await orders._recount(locked)

    [row] = await _rows(db_session, order)
    assert (row.amount_cents, row.status) == (4_000, OrderCertificateStatus.RESERVED)


# --- Cancel ----------------------------------------------------------------------------


async def test_the_customers_cancel_releases_the_reservation(db_session: AsyncSession) -> None:
    certificate = await _certificate(db_session)
    order = await _with_certificate(db_session, certificate)

    await OrdersService(db_session).cancel(order.user_id, order.id)

    assert await _statuses(db_session, order) == [OrderCertificateStatus.RELEASED]
    assert await CertificatesService(db_session).balance(certificate) == 30_000


async def test_the_owners_cancel_releases_the_reservation(db_session: AsyncSession) -> None:
    certificate = await _certificate(db_session)
    order = await _with_certificate(db_session, certificate)

    await OrdersService(db_session).update_status(order.id, OrderStatus.CANCELLED_BY_OWNER)

    assert await _statuses(db_session, order) == [OrderCertificateStatus.RELEASED]


async def test_cancelling_a_paid_order_gives_the_spent_certificate_back(
    db_session: AsyncSession,
) -> None:
    certificate = await _certificate(db_session)
    order = await _with_certificate(db_session, certificate)
    await _pay_by_receipt(db_session, order)

    await OrdersService(db_session).update_status(order.id, OrderStatus.CANCELLED_BY_OWNER)

    assert await _statuses(db_session, order) == [OrderCertificateStatus.RELEASED]
    assert await CertificatesService(db_session).balance(certificate) == 30_000


async def test_deleting_a_paid_order_keeps_the_spent_row_as_history(
    db_session: AsyncSession,
) -> None:
    certificate = await _certificate(db_session)
    order = await _with_certificate(db_session, certificate)
    await _pay_by_receipt(db_session, order)
    order_id = order.id

    await OrdersService(db_session).delete(order_id)
    await db_session.flush()

    rows = (await db_session.scalars(select(OrderCertificate))).all()
    assert [(r.order_id, r.status) for r in rows] == [(None, OrderCertificateStatus.USED)]


# --- Restore ---------------------------------------------------------------------------


async def test_the_owners_restore_holds_the_certificate_again(db_session: AsyncSession) -> None:
    certificate = await _certificate(db_session)
    order = await _with_certificate(db_session, certificate)
    service = OrdersService(db_session)
    await service.update_status(order.id, OrderStatus.CANCELLED_BY_OWNER)

    await service.update_status(order.id, OrderStatus.PENDING)

    assert await _statuses(db_session, order) == [OrderCertificateStatus.RESERVED]
    [live] = [
        r for r in await _rows(db_session, order) if r.status is not OrderCertificateStatus.RELEASED
    ]
    assert live.amount_cents == PRICE
    assert await CertificatesService(db_session).balance(certificate) == 20_000


async def test_the_customers_restore_holds_the_certificate_again(
    db_session: AsyncSession,
) -> None:
    certificate = await _certificate(db_session)
    order = await _with_certificate(db_session, certificate)
    service = OrdersService(db_session)
    await service.cancel(order.user_id, order.id)

    await service.restore(order.user_id, order.id)

    assert await CertificatesService(db_session).balance(certificate) == 20_000


async def test_restoring_a_paid_cancelled_order_reserves_it_again_not_spends_it(
    db_session: AsyncSession,
) -> None:
    certificate = await _certificate(db_session)
    order = await _with_certificate(db_session, certificate)
    await _pay_by_receipt(db_session, order)
    service = OrdersService(db_session)
    await service.update_status(order.id, OrderStatus.CANCELLED_BY_OWNER)

    await service.update_status(order.id, OrderStatus.PENDING)

    assert order.paid_at is None
    live = [
        r for r in await _rows(db_session, order) if r.status is not OrderCertificateStatus.RELEASED
    ]
    assert [r.status for r in live] == [OrderCertificateStatus.RESERVED]


async def test_restore_gives_what_is_left_when_the_balance_went_elsewhere(
    db_session: AsyncSession,
) -> None:
    certificate = await _certificate(db_session, 15_000)
    first = await _with_certificate(db_session, certificate)
    service = OrdersService(db_session)
    await service.update_status(first.id, OrderStatus.CANCELLED_BY_OWNER)
    # Another order spends 10 000 of the 15 000 while the first one is cancelled.
    second = await _order(db_session)
    await service.add_certificate(
        second.user_id, second.id, certificate.code, revision=second.revision
    )

    await service.update_status(first.id, OrderStatus.PENDING)

    live = [
        r for r in await _rows(db_session, first) if r.status is not OrderCertificateStatus.RELEASED
    ]
    assert [(r.amount_cents, r.status) for r in live] == [(5_000, OrderCertificateStatus.RESERVED)]
    assert await CertificatesService(db_session).balance(certificate) == 0


async def test_restore_drops_the_certificate_when_nothing_is_left(
    db_session: AsyncSession,
) -> None:
    certificate = await _certificate(db_session, PRICE)
    first = await _with_certificate(db_session, certificate)
    service = OrdersService(db_session)
    await service.update_status(first.id, OrderStatus.CANCELLED_BY_OWNER)
    second = await _order(db_session)
    await service.add_certificate(
        second.user_id, second.id, certificate.code, revision=second.revision
    )

    await service.update_status(first.id, OrderStatus.PENDING)

    assert set(await _statuses(db_session, first)) == {OrderCertificateStatus.RELEASED}
    assert first.total_cents == PRICE


@pytest.mark.parametrize("how", ["expired", "revoked"])
async def test_restore_drops_an_expired_or_revoked_certificate(
    db_session: AsyncSession, how: str
) -> None:
    certificate = await _certificate(db_session)
    order = await _with_certificate(db_session, certificate)
    service = OrdersService(db_session)
    await service.update_status(order.id, OrderStatus.CANCELLED_BY_OWNER)
    if how == "expired":
        certificate.valid_until = NOW - timedelta(minutes=1)
    else:
        certificate.status = GiftCertificateStatus.REVOKED
    await db_session.flush()

    await service.update_status(order.id, OrderStatus.PENDING)

    assert set(await _statuses(db_session, order)) == {OrderCertificateStatus.RELEASED}


async def test_a_certificate_the_customer_took_off_does_not_come_back_with_a_restore(
    db_session: AsyncSession,
) -> None:
    certificate = await _certificate(db_session)
    order = await _with_certificate(db_session, certificate)
    service = OrdersService(db_session)
    await service.remove_certificate(order.user_id, order.id)
    await service.update_status(order.id, OrderStatus.CANCELLED_BY_OWNER)

    await service.update_status(order.id, OrderStatus.PENDING)

    assert set(await _statuses(db_session, order)) == {OrderCertificateStatus.RELEASED}


async def test_a_second_restore_does_not_resurrect_a_dropped_certificate(
    db_session: AsyncSession,
) -> None:
    certificate = await _certificate(db_session)
    order = await _with_certificate(db_session, certificate)
    service = OrdersService(db_session)
    await service.update_status(order.id, OrderStatus.CANCELLED_BY_OWNER)
    certificate.valid_until = NOW - timedelta(minutes=1)
    await db_session.flush()
    await service.update_status(order.id, OrderStatus.PENDING)
    certificate.valid_until = NOW + timedelta(days=30)
    await service.update_status(order.id, OrderStatus.CANCELLED_BY_OWNER)

    await service.update_status(order.id, OrderStatus.PENDING)

    assert set(await _statuses(db_session, order)) == {OrderCertificateStatus.RELEASED}


async def test_reattach_without_any_row_does_nothing(db_session: AsyncSession) -> None:
    order = await _order(db_session)
    assert await CertificateRedemptionService(db_session).reattach(order) is None


# --- Admin revoke ----------------------------------------------------------------------


@pytest.mark.parametrize("remainder", [False, True])
async def test_revoking_is_refused_while_an_open_order_holds_a_reservation(
    db_session: AsyncSession, remainder: bool
) -> None:
    certificate = await _certificate(db_session)
    await _with_certificate(db_session, certificate)

    with pytest.raises(CertificateReservedError):
        await CertificatesService(db_session).revoke_by_admin(certificate, remainder=remainder)

    assert certificate.status is GiftCertificateStatus.ACTIVE


async def test_revoking_the_remainder_is_allowed_once_the_order_is_paid(
    db_session: AsyncSession,
) -> None:
    certificate = await _certificate(db_session)
    order = await _with_certificate(db_session, certificate)
    await _pay_by_receipt(db_session, order)

    assert await CertificatesService(db_session).revoke_by_admin(certificate, remainder=True)

    assert certificate.status is GiftCertificateStatus.REVOKED
    assert await _statuses(db_session, order) == [OrderCertificateStatus.USED]


# --- Erasing an account ----------------------------------------------------------------


async def test_erasing_an_account_releases_its_reservations(db_session: AsyncSession) -> None:
    certificate = await _certificate(db_session)
    order = await _with_certificate(db_session, certificate)

    withdrawn = await UsersService(db_session).delete_account(order.user_id)

    assert withdrawn == [order.id]
    assert await _statuses(db_session, order) == [OrderCertificateStatus.RELEASED]
    assert await CertificatesService(db_session).balance(certificate) == 30_000


async def test_erasing_an_account_refuses_an_order_paid_meanwhile(
    db_session: AsyncSession,
) -> None:
    certificate = await _certificate(db_session)
    order = await _with_certificate(db_session, certificate)
    await _pay_by_receipt(db_session, order)

    with pytest.raises(AccountHasUnfinishedOrdersError):
        await UsersService(db_session).delete_account(order.user_id)

    assert await _statuses(db_session, order) == [OrderCertificateStatus.USED]


# --- The expiry reminder's stamp ---------------------------------------------------------


async def _stamped_and_paid(session: AsyncSession) -> tuple[GiftCertificate, Order]:
    certificate = await _certificate(session, PRICE, valid_until=NOW + timedelta(days=5))
    order = await _with_certificate(session, certificate)
    certificate.buyer_id = order.user_id
    certificate.created_at = NOW - timedelta(days=10)
    await _pay_by_receipt(session, order)
    # What the sweep does for a fully spent code: stamps it without a message.
    certificate.reminded_at = NOW
    await session.flush()
    return certificate, order


async def test_cancelling_a_paid_order_clears_the_reminder_stamp(
    db_session: AsyncSession,
) -> None:
    certificate, order = await _stamped_and_paid(db_session)
    service = CertificatesService(db_session)
    assert certificate not in await service.expiring(NOW)

    await OrdersService(db_session).update_status(order.id, OrderStatus.CANCELLED_BY_OWNER)
    await db_session.refresh(certificate)

    assert certificate.reminded_at is None
    assert certificate in await service.expiring(NOW)


async def test_reattaching_a_live_used_row_clears_the_reminder_stamp(
    db_session: AsyncSession,
) -> None:
    # No status move leads from a paid order to PENDING today; `reattach` still handles a
    # live USED row, so the stamp is checked on the service itself.
    certificate, order = await _stamped_and_paid(db_session)

    await CertificateRedemptionService(db_session).reattach(order)
    await db_session.refresh(certificate)

    assert await _statuses(db_session, order) == [OrderCertificateStatus.RESERVED]
    assert certificate.reminded_at is None


# --- Restore and the promotions --------------------------------------------------------


async def _promotion(session: AsyncSession) -> Promotion:
    promotion = Promotion(
        slug=f"promo-{uuid.uuid4().hex[:10]}",
        title="Акция",
        starts_at=NOW - timedelta(days=1),
        ends_at=NOW + timedelta(days=1),
        is_enabled=True,
        sort_order=0,
        conditions=dump_conditions([]),
        rewards=dump_rewards(
            [DiscountReward(type=RewardType.DISCOUNT, kind=DiscountKind.PERCENT, value=10)]
        ),
    )
    session.add(promotion)
    await session.flush()
    return promotion


def _live_promotions(order: Order) -> list[object]:
    return [p for p in order.promotions if p.released_at is None]


@pytest.mark.parametrize("how", ["spent", "revoked", "expired"])
async def test_dropping_the_certificate_on_restore_brings_the_promotions_back(
    db_session: AsyncSession, how: str
) -> None:
    await _promotion(db_session)
    certificate = await _certificate(db_session, PRICE)
    order = await _with_certificate(db_session, certificate)
    assert _live_promotions(order) == []
    service = OrdersService(db_session)
    await service.update_status(order.id, OrderStatus.CANCELLED_BY_OWNER)
    if how == "spent":
        other = await _order(db_session)
        await service.add_certificate(
            other.user_id, other.id, certificate.code, revision=other.revision
        )
    elif how == "revoked":
        certificate.status = GiftCertificateStatus.REVOKED
    else:
        certificate.valid_until = NOW - timedelta(minutes=1)
    await db_session.flush()

    await service.update_status(order.id, OrderStatus.PENDING)

    assert set(await _statuses(db_session, order)) == {OrderCertificateStatus.RELEASED}
    assert len(_live_promotions(order)) == 1
    assert order.total_cents == PRICE - 1_000


async def test_a_successful_reattach_leaves_the_order_without_promotions(
    db_session: AsyncSession,
) -> None:
    await _promotion(db_session)
    certificate = await _certificate(db_session)
    order = await _with_certificate(db_session, certificate)
    service = OrdersService(db_session)
    await service.update_status(order.id, OrderStatus.CANCELLED_BY_OWNER)

    await service.update_status(order.id, OrderStatus.PENDING)

    assert await _statuses(db_session, order) == [OrderCertificateStatus.RESERVED]
    assert _live_promotions(order) == []
    assert order.total_cents == PRICE


# --- Admin revoke over HTTP ------------------------------------------------------------


@pytest.fixture
async def client(db_session: AsyncSession) -> AsyncIterator[AsyncClient]:
    async def _session() -> AsyncIterator[AsyncSession]:
        yield db_session

    app.dependency_overrides[get_session] = _session
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as http:
            yield http
    finally:
        app.dependency_overrides.clear()


@pytest.mark.parametrize("body", [None, {"remainder": True}])
async def test_revoke_over_http_is_409_certificate_reserved(
    client: AsyncClient, db_session: AsyncSession, body: dict[str, bool] | None
) -> None:
    certificate = await _certificate(db_session)
    await _with_certificate(db_session, certificate)
    admin = await make_user(db_session, role=Role.ADMIN, name="Owner")
    headers = {"Authorization": f"Bearer {create_access_token(admin.id, admin.role)}"}

    response = await client.post(
        f"/admin/certificates/{certificate.id}/revoke", json=body, headers=headers
    )

    assert response.status_code == 409
    assert response.json()["detail"] == "certificate_reserved"
    assert certificate.status is GiftCertificateStatus.ACTIVE
