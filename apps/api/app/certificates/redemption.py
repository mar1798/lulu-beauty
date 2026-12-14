"""Paying an order with a gift certificate: reserving, recounting and releasing.

A certificate is **a payment, not a discount**: the order's `total_cents` is never lowered by
it. What it covers is `order_certificates.amount_cents`, `min(balance, total after the
customer's promo code)`, and the customer transfers the rest.

Mutates and flushes; never commits. Lock order, everywhere: the order's row first, the
certificate's last (`reserve` and `settle` lock the certificate, and their callers hold the
order), so two orders racing for one balance queue on the certificate and never deadlock.
"""

import uuid
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, datetime

from fastapi import status
from sqlalchemy import ColumnElement, func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.certificates.models import (
    GiftCertificate,
    GiftCertificateStatus,
    OrderCertificate,
    OrderCertificateStatus,
)
from app.certificates.service import CertificatesService
from app.orders.models import Order, OrderStatus


@dataclass(frozen=True)
class AppliedCertificate:
    """The certificate an order holds, as the bill and the responses show it."""

    code: str
    amount_cents: int
    status: OrderCertificateStatus

    def covers(self, total_cents: int) -> bool:
        """Whether it pays the whole order, so there is nothing left to transfer."""
        return self.amount_cents >= total_cents


class CertificateError(Exception):
    """A gift certificate cannot pay for the order.

    `code` is the `detail` of the HTTP answer (the Russian text lives on the website,
    `apiErrors.ts`) and `status_code` its status, the way `PromoCodeError` does it.
    """

    code = "certificate_not_found"
    status_code = status.HTTP_404_NOT_FOUND


class CertificateNotFoundError(CertificateError):
    """No such code - or a revoked one: the API does not tell the two apart."""

    code = "certificate_not_found"
    status_code = status.HTTP_404_NOT_FOUND


class CertificateExpiredError(CertificateError):
    code = "certificate_expired"
    status_code = status.HTTP_409_CONFLICT


class CertificateEmptyError(CertificateError):
    """Nothing is left to spend: the balance is used up or held by other orders."""

    code = "certificate_empty"
    status_code = status.HTTP_409_CONFLICT


class CertificateNotPayableError(CertificateError):
    """An order that buys gift certificates is not paid with one."""

    code = "certificate_not_payable_by_certificate"
    status_code = status.HTTP_409_CONFLICT


class OrderHasCertificateError(CertificateError):
    """One order, one certificate: the held one is taken off first."""

    code = "order_has_certificate"
    status_code = status.HTTP_409_CONFLICT


class CertificateRedemptionService:
    def __init__(self, session: AsyncSession) -> None:
        self._session = session
        self._certificates = CertificatesService(session)

    async def live_row(self, order_id: uuid.UUID) -> OrderCertificate | None:
        """The certificate row the order holds (`RESERVED` or `USED`), if any."""
        row: OrderCertificate | None = await self._session.scalar(
            select(OrderCertificate).where(
                OrderCertificate.order_id == order_id,
                OrderCertificate.status != OrderCertificateStatus.RELEASED,
            )
        )
        return row

    async def for_orders(self, orders: Sequence[Order]) -> dict[uuid.UUID, AppliedCertificate]:
        """The certificate each of these orders holds (`RESERVED` or `USED`), keyed by order id.

        Read fresh (`populate_existing`): a row changed a moment ago in this transaction must
        show in the response or the message built right after.
        """
        ids = {order.id for order in orders}
        if not ids:
            return {}
        rows = await self._session.execute(
            select(OrderCertificate, GiftCertificate.code)
            .join(GiftCertificate, GiftCertificate.id == OrderCertificate.certificate_id)
            .where(
                OrderCertificate.order_id.in_(ids),
                OrderCertificate.status != OrderCertificateStatus.RELEASED,
            )
            .execution_options(populate_existing=True)
        )
        return {
            row.order_id: AppliedCertificate(code, row.amount_cents, row.status)
            for row, code in rows.tuples().all()
            if row.order_id is not None
        }

    async def _available(
        self, certificate: GiftCertificate, *, except_row: OrderCertificate | None = None
    ) -> int:
        """What the certificate can still cover, ignoring one row (the order's own).

        The same figure `CertificatesService.balance` gives, read after the certificate's
        row is locked, so it is the figure nobody else can change until the commit.
        """
        query = select(func.coalesce(func.sum(OrderCertificate.amount_cents), 0)).where(
            OrderCertificate.certificate_id == certificate.id,
            OrderCertificate.status != OrderCertificateStatus.RELEASED,
        )
        if except_row is not None:
            query = query.where(OrderCertificate.id != except_row.id)
        taken = int(await self._session.scalar(query) or 0)
        return max(0, certificate.face_value_cents - taken)

    async def _clear_reminder(self, certificate_id: uuid.UUID) -> None:
        """Forget that the expiry reminder was sent (or skipped as "nothing left").

        The sweep stamps `reminded_at` without a message when no `USED` row leaves a balance.
        A `USED` row that stops being used (a paid order cancelled, or taken back to
        `PENDING`) gives that balance back, so the stamp is stale and the buyer must be
        reminded after all. A plain UPDATE: no certificate lock is needed for it.
        """
        await self._session.execute(
            update(GiftCertificate)
            .where(GiftCertificate.id == certificate_id)
            .values(reminded_at=None)
            .execution_options(synchronize_session="fetch")
        )

    async def _usable(
        self, raw_code: str, total_cents: int, *, for_update: bool
    ) -> tuple[GiftCertificate, int]:
        """The certificate a typed code names and what it can cover of `total_cents`.

        Unknown or revoked, expired (`valid_until <= now`), or with nothing left to spend
        are refused. `for_update` locks the certificate row first, so the figure is the one
        nobody else can change until the commit.
        """
        certificate = await self._certificates.get_by_code(raw_code, for_update=for_update)
        if certificate is None or certificate.status is GiftCertificateStatus.REVOKED:
            raise CertificateNotFoundError
        if certificate.valid_until <= datetime.now(UTC):
            raise CertificateExpiredError
        amount = min(await self._available(certificate), total_cents)
        if amount <= 0:
            raise CertificateEmptyError
        return certificate, amount

    async def quote(
        self, raw_code: str, lines_cents: int, *, certificate_lines: bool
    ) -> tuple[GiftCertificate, int]:
        """The certificate a typed code names and what it would cover of a cart worth
        `lines_cents`; writes and locks nothing. The refusals are `reserve`'s, a cart that
        buys certificates included."""
        if certificate_lines:
            raise CertificateNotPayableError
        return await self._usable(raw_code, lines_cents, for_update=False)

    async def reserve(self, order: Order, raw_code: str) -> OrderCertificate:
        """Hold what a typed code can cover of the order, before anything else is changed.

        Refuses, in this order: an order that buys certificates
        (`CertificateNotPayableError`), one that already holds a certificate
        (`OrderHasCertificateError`), an unknown or revoked code, an expired one
        (`valid_until <= now`, read under the lock - an extension or a shortening committed
        a moment ago counts), a certificate with nothing left to spend. The order must be
        locked by the caller; the certificate row is locked here.

        The amount is worked out on the order as it stands. The caller lets the promotions
        go and counts the total again, then `settle`s the amount to the new total.
        """
        if any(item.product_face_value_cents is not None for item in order.items):
            raise CertificateNotPayableError
        if await self.live_row(order.id) is not None:
            raise OrderHasCertificateError
        certificate, amount = await self._usable(raw_code, order.total_cents, for_update=True)
        row = OrderCertificate(
            order_id=order.id,
            certificate_id=certificate.id,
            amount_cents=amount,
            status=OrderCertificateStatus.RESERVED,
        )
        self._session.add(row)
        await self._session.flush()
        return row

    async def settle(self, order: Order) -> None:
        """The total changed: bring a PENDING order's reservation to `min(balance, total)`.

        A no-op without a reservation, and for any other status: from the bill on the amount
        is frozen, whatever happens to the lines. The certificate is locked first, since a
        higher total takes more of the balance. A reservation the total no longer leaves
        anything for (nothing to transfer, or the balance went elsewhere) is released.
        An expired or revoked certificate keeps what it already holds: the order was promised
        that amount, and the customer is not told otherwise by a clock.
        """
        if order.status is not OrderStatus.PENDING:
            return
        row = await self.live_row(order.id)
        if row is None or row.status is not OrderCertificateStatus.RESERVED:
            return
        certificate = await self._certificates.get(row.certificate_id, for_update=True)
        if certificate is None:
            return
        amount = min(await self._available(certificate, except_row=row), order.total_cents)
        if (
            certificate.status is GiftCertificateStatus.REVOKED
            or certificate.valid_until <= datetime.now(UTC)
        ):
            # What it holds is kept, never grown: `reserve` would refuse that balance now.
            amount = min(amount, row.amount_cents)
        if amount <= 0:
            row.status = OrderCertificateStatus.RELEASED
        else:
            row.amount_cents = amount
        await self._session.flush()

    async def release(self, order: Order, *, cancelled: bool = False) -> bool:
        """Give back what the order holds against a certificate: the customer takes the
        certificate off, or the order is withdrawn. Only a `RESERVED` row goes; a `USED`
        one is spent and stays. True when a row was released.

        `cancelled=True` is a cancellation of the order itself (the customer's, the
        owner's, an account erasure, the last line leaving the catalogue). The order will
        never be handed over, so a `USED` row is given back too: the certificate is not
        money the shop keeps for goods it will not deliver. The row is marked
        `released_by_cancel`, which is what `reattach` looks for when the order comes back.

        No lock on the certificate: a release only adds to the balance, and the next
        reservation reads it under its own lock.
        """
        row = await self.live_row(order.id)
        if row is None:
            return False
        if row.status is OrderCertificateStatus.USED and not cancelled:
            return False
        was_used = row.status is OrderCertificateStatus.USED
        row.status = OrderCertificateStatus.RELEASED
        row.released_by_cancel = cancelled
        if was_used:
            await self._clear_reminder(row.certificate_id)
        await self._session.flush()
        return True

    async def mark_used(self, order: Order) -> bool:
        """The order is paid: what it reserved is spent, `RESERVED` -> `USED`.

        Called in the same transaction as the payment (`PaymentsService.review`, the
        owner's manual status change), right where the promo code is marked used. The amount
        was frozen when the bill went out and is not touched; no lock is needed, since a
        reservation and a use count against the balance alike. An expired or revoked
        certificate does not matter: the order reserved it before, and the customer paid
        the transfer net of it. True when a row was spent.
        """
        row = await self.live_row(order.id)
        if row is None or row.status is not OrderCertificateStatus.RESERVED:
            return False
        row.status = OrderCertificateStatus.USED
        await self._session.flush()
        return True

    async def reattach(self, order: Order) -> OrderCertificate | None:
        """The order is `PENDING` again (the cancellation undone, or taken back from the
        bill or from payment): hold the certificate it had, if it still can.

        The row is the live one (a `USED` row of an order taken back from payment), or the
        one the cancellation released (`released_by_cancel`; a certificate the customer took
        off earlier stays off). It is held again only if the certificate is `ACTIVE`,
        `valid_until` is still ahead and something is left of the balance - the amount is
        `min(available, total)`, worked out under the certificate's lock, so a balance spent
        elsewhere meanwhile gives less, or nothing. Otherwise the order keeps no certificate
        (the row stays or becomes `RELEASED`). Call it with the order already `PENDING` and
        before the recount, which asks the promotions again and `settle`s the amount. The
        caller holds the order's lock; the certificate is locked here.
        """
        row = await self.live_row(order.id)
        if row is not None and row.status is OrderCertificateStatus.RESERVED:
            return row
        was_used = row is not None and row.status is OrderCertificateStatus.USED
        if row is None:
            row = await self._session.scalar(
                select(OrderCertificate)
                .where(
                    OrderCertificate.order_id == order.id,
                    OrderCertificate.released_by_cancel.is_(True),
                )
                .order_by(OrderCertificate.updated_at.desc(), OrderCertificate.id)
                .limit(1)
            )
            if row is None:
                return None
            # Consumed whatever comes of it: a second restore does not resurrect it.
            row.released_by_cancel = False
        certificate = await self._certificates.get(row.certificate_id, for_update=True)
        if was_used:
            # The spent balance is held again, not spent: the reminder may be due again.
            await self._clear_reminder(row.certificate_id)
        amount = 0
        if (
            certificate is not None
            and certificate.status is GiftCertificateStatus.ACTIVE
            and certificate.valid_until > datetime.now(UTC)
            and not any(item.product_face_value_cents is not None for item in order.items)
        ):
            amount = min(await self._available(certificate, except_row=row), order.total_cents)
        if amount <= 0:
            row.status = OrderCertificateStatus.RELEASED
            await self._session.flush()
            return None
        row.status = OrderCertificateStatus.RESERVED
        row.amount_cents = amount
        await self._session.flush()
        return row


async def paid_by_certificates_cents(
    session: AsyncSession, *orders_where: ColumnElement[bool]
) -> int:
    """What gift certificates paid on the orders matching the conditions, in cents.

    The live rows only (`RESERVED`, `USED`): a `RELEASED` one paid nothing. The conditions
    are on `Order` (the export's scope, the cycle summary's), so a figure is always for
    exactly the orders next to it. A certificate is a payment, not a discount: this is
    taken off what is left to transfer, never off `total_cents`. Each row is clamped to its
    order's `total_cents`: the amount is frozen at the bill, and an admin edit may lower the
    total below it (as `to_transfer_cents` clamps).
    """
    total = await session.scalar(
        select(
            func.coalesce(func.sum(func.least(OrderCertificate.amount_cents, Order.total_cents)), 0)
        )
        .select_from(OrderCertificate)
        .join(Order, Order.id == OrderCertificate.order_id)
        .where(OrderCertificate.status != OrderCertificateStatus.RELEASED, *orders_where)
    )
    return int(total or 0)
