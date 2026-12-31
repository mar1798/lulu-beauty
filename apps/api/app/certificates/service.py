"""Gift certificates: issuing, reading, revoking.

Mutates and flushes; never commits. Notifying the buyer is the caller's business, after the
commit — `issue` returns the row it created for that. What decides *when* to issue (an order
was paid for) and for how long (`valid_until`) belongs to the callers, not to this class.
"""

import calendar
import logging
import uuid
from datetime import UTC, date, datetime, time, timedelta
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from sqlalchemy import ScalarSelect, exists, func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.models import User
from app.catalog.models import Product
from app.catalog.service import UNIQUE_VIOLATION, ProductService
from app.certificates.codes import (
    fold_code_chars,
    generate_certificate_code,
    normalize_certificate_code,
)
from app.certificates.models import (
    GiftCertificate,
    GiftCertificateStatus,
    OrderCertificate,
    OrderCertificateStatus,
)
from app.certificates.schemas import CertificateUseResponse, CertificateUseStatus
from app.config import settings
from app.orders.models import Order, OrderItem, OrderStatus
from app.promotions.codes import PAID_STATUSES, SWEEP_BATCH, code_string_taken

logger = logging.getLogger(__name__)

# A certificate is valid this many calendar months from the payment of the order that bought it.
VALIDITY_MONTHS = 3

# How far ahead of `valid_until` the buyer is reminded the code is about to expire. `valid_until`
# is always the end of a shop day (23:59:59.999 Bishkek), so 13.5 days makes the reminder fire
# around noon shop time, not in the middle of the night (14 days would land at midnight).
EXPIRY_REMINDER_LEAD = timedelta(days=13, hours=12)

# A code younger than this is not reminded about: the message that handed it over is still
# fresh, and a code issued with a short life would get both back to back.
EXPIRY_REMINDER_MIN_AGE = timedelta(days=1)

# One tick looks at this many certificates; the rest wait for the next one.
REMINDER_BATCH = 200

# Tries to find a code string nobody has — a collision in 32^8 is a freak, not a loop.
_ISSUE_ATTEMPTS = 5


def add_months(moment: datetime, months: int) -> datetime:
    """`moment` plus calendar months, the day clamped to the target month's length
    (Nov 30 + 3 months = Feb 28, or 29 in a leap year). Time of day and zone are kept; the
    callers pass UTC, like every other date here (cycle deadlines, promo code expiry)."""
    index = moment.year * 12 + (moment.month - 1) + months
    year, month = divmod(index, 12)
    month += 1
    day = min(moment.day, calendar.monthrange(year, month)[1])
    return moment.replace(year=year, month=month, day=day)


def certificate_valid_until(paid_at: datetime) -> datetime:
    """The last moment a certificate bought by an order paid at `paid_at` is valid.

    That is the end of the calendar day (23:59:59.999999, shop time, `CYCLE_TIMEZONE`) that
    falls three months after the payment day, stored in UTC. Inclusive on purpose: the
    notifier's `valid_until > now` check and the bot's «Действует до <date>» then agree on
    the date, which is the last day the code works.
    """
    local = add_months(paid_at.astimezone(shop_zone()), VALIDITY_MONTHS)
    return end_of_shop_day(local.date())


def shop_zone() -> ZoneInfo:
    try:
        return ZoneInfo(settings.cycle_timezone)
    except ZoneInfoNotFoundError:
        return ZoneInfo("UTC")


def end_of_shop_day(day: date) -> datetime:
    """The last moment (23:59:59.999999) of `day` in the shop's timezone, in UTC."""
    return datetime.combine(day, time.max, tzinfo=shop_zone()).astimezone(UTC)


def _like(text: str) -> str:
    """`%text%` with LIKE's wildcards escaped (escape character: backslash)."""
    needle = text.strip().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return f"%{needle}%"


class NotACertificateLineError(ValueError):
    """The order item carries no face value, so it is not a certificate line."""


class CertificatePartiallyUsedError(Exception):
    """An order's certificate has been spent from, so taking the order back cannot revoke it.

    The money is no longer simply the buyer's to get back: the owner settles it by hand and
    revokes the remainder explicitly. Carries the certificates that block, for the caller.
    """

    def __init__(self, certificates: list[GiftCertificate]) -> None:
        super().__init__(", ".join(c.code for c in certificates))
        self.certificates = certificates


class CertificateReservedError(Exception):
    """An open order holds part of the certificate: the admin cannot take it back yet."""


class CertificateValidUntilError(ValueError):
    """The requested last day is already over, or implausibly far away."""


class CertificateRevokedError(Exception):
    """A revoked certificate cannot be given a new validity."""


class CertificateRecipientNotFoundError(Exception):
    """The person to grant a certificate to does not exist, or their account is erased."""


class CertificateFaceValueNotFoundError(Exception):
    """The variant is not a live face value of the chosen design."""


# The farthest an admin may push a validity: a typo (2062) is not a certificate.
MAX_EXTENSION = timedelta(days=5 * 366)


def chosen_valid_until(last_day: date, now: datetime) -> datetime:
    """The `valid_until` of a certificate whose last day an admin picked: the end of that shop
    day. `CertificateValidUntilError` for a day already over or past `MAX_EXTENSION`."""
    until = end_of_shop_day(last_day)
    if until <= now or until > now + MAX_EXTENSION:
        raise CertificateValidUntilError
    return until


class CertificatesService:
    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    # --- Issuing --------------------------------------------------------------------------

    async def issue(
        self,
        order: Order,
        item: OrderItem,
        unit_index: int,
        *,
        valid_from: datetime,
        valid_until: datetime,
    ) -> GiftCertificate | None:
        """The code for one unit of a certificate line, or None when that unit has one.

        Idempotent: the partial unique index `uq_gift_certificates_live_unit` is the real
        guard. Two events racing (the payment and the sweep) both pass the check below, and
        the second insert fails inside a savepoint — read as "already issued", so the
        transaction stays usable. Only a freshly created row is returned, which is what the
        caller notifies about; use `list_for_order` to read what exists. A unit is covered by
        a live code, or by a code of any status issued for the same payment (`valid_from`):
        a revoked code frees its unit only for a new payment, so revoking never makes the
        sweep or a repeated call hand out a replacement.

        Raises:
            NotACertificateLineError: the item has no face value.
            ValueError: the item is of another order, `unit_index` is outside
                `0 <= unit_index < item.quantity`, or the validity window is empty.
        """
        if item.product_face_value_cents is None:
            raise NotACertificateLineError(str(item.id))
        if item.order_id != order.id:
            raise ValueError(f"item {item.id} is not a line of order {order.id}")
        if not 0 <= unit_index < item.quantity:
            raise ValueError(f"unit {unit_index} is outside the line's {item.quantity} units")
        if valid_until <= valid_from:
            raise ValueError("valid_until must be later than valid_from")
        for _ in range(_ISSUE_ATTEMPTS):
            if await self._unit_covered(item.id, unit_index, valid_from):
                return None
            code = await self._free_code()
            if code is None:
                break
            certificate = GiftCertificate(
                id=uuid.uuid4(),
                code=code,
                product_id=item.product_id,
                variant_id=item.variant_id,
                source_order_id=order.id,
                source_order_item_id=item.id,
                unit_index=unit_index,
                buyer_id=order.user_id,
                face_value_cents=item.product_face_value_cents,
                valid_from=valid_from,
                valid_until=valid_until,
                status=GiftCertificateStatus.ACTIVE,
            )
            try:
                async with self._session.begin_nested():
                    self._session.add(certificate)
                    await self._session.flush()
            except IntegrityError as error:
                if getattr(error.orig, "sqlstate", None) != UNIQUE_VIOLATION:
                    raise
                # The code string (`gift_certificates_code_key`) or the unit
                # (`uq_gift_certificates_live_unit`) was taken in between; the next round's
                # check tells which.
                continue
            return certificate
        logger.error("no certificate issued for item %s unit %d", item.id, unit_index)
        return None

    async def on_paid(self, order: Order) -> list[GiftCertificate]:
        """The order was just paid for: one code for every unit of every certificate line.

        Valid from `order.paid_at` for `VALIDITY_MONTHS` calendar months; the callers stamp
        it before calling, and a late code (the sweep) keeps the payment's window, since
        validity runs from `paid_at`, not from issue. Returns the certificates created, for
        the message the caller sends after the commit; a repeat call, or a line whose units
        are all covered (see `issue`), returns nothing. The callers hold the order's row lock
        (the receipt's verdict, the status change), and `issue` is idempotent per unit besides.

        Raises:
            ValueError: `order.paid_at` is not set.
        """
        if order.paid_at is None:
            raise ValueError(f"order {order.id} has no paid_at")
        paid_at = order.paid_at
        valid_until = certificate_valid_until(paid_at)
        items = (
            await self._session.scalars(
                select(OrderItem).where(OrderItem.order_id == order.id).order_by(OrderItem.id)
            )
        ).all()
        issued: list[GiftCertificate] = []
        for item in items:
            if item.product_face_value_cents is None:
                continue
            for unit_index in range(item.quantity):
                certificate = await self.issue(
                    order, item, unit_index, valid_from=paid_at, valid_until=valid_until
                )
                if certificate is not None:
                    issued.append(certificate)
        # An order of certificates only has nothing to hand over: paid, it is done. A system
        # transition, deliberately outside `ALLOWED_TRANSITIONS` (the owner is never offered
        # CONFIRMED → COMPLETED); it also finishes one paid before this rule shipped, via
        # the sweep. Mixed orders stay CONFIRMED and go through READY as usual.
        if (
            order.status is OrderStatus.CONFIRMED
            and items
            and all(item.product_face_value_cents is not None for item in items)
        ):
            order.status = OrderStatus.COMPLETED
        return issued

    async def issue_missing(self, limit: int = SWEEP_BATCH) -> list[GiftCertificate]:
        """Codes for paid orders that never got all of theirs — the event may have failed.

        A paid order (`PAID_STATUSES`, `paid_at` set) qualifies while a certificate line has
        an uncovered unit: one with no live code and none issued for this payment. A code
        revoked since the payment stays covered, so the sweep never undoes a revoke; only a
        new payment (another `paid_at`) owes the unit again. Each order is locked first, so
        the sweep waits for a payment still in flight (and skips what that commits) rather
        than racing it, and runs in a savepoint so one failing order does not block the batch.
        """
        covered = (
            select(func.count(func.distinct(GiftCertificate.unit_index)))
            .where(
                GiftCertificate.source_order_item_id == OrderItem.id,
                GiftCertificate.unit_index < OrderItem.quantity,
                or_(
                    GiftCertificate.status != GiftCertificateStatus.REVOKED,
                    GiftCertificate.valid_from == Order.paid_at,
                ),
            )
            .correlate(OrderItem, Order)
            .scalar_subquery()
        )
        owed = exists().where(
            OrderItem.order_id == Order.id,
            OrderItem.product_face_value_cents.is_not(None),
            covered < OrderItem.quantity,
        )
        order_ids = (
            await self._session.scalars(
                select(Order.id)
                .where(Order.status.in_(PAID_STATUSES), Order.paid_at.is_not(None), owed)
                .order_by(Order.paid_at, Order.id)
                .limit(limit)
            )
        ).all()
        issued: list[GiftCertificate] = []
        for order_id in order_ids:
            try:
                async with self._session.begin_nested():
                    order = await self._session.scalar(
                        select(Order)
                        .where(Order.id == order_id)
                        .with_for_update(of=Order)
                        .execution_options(populate_existing=True)
                    )
                    if order is None or order.status not in PAID_STATUSES or order.paid_at is None:
                        continue
                    created = await self.on_paid(order)
            except Exception:  # noqa: BLE001 - one bad order must not block the batch
                logger.exception("certificate sweep: order %s failed", order_id)
                continue
            issued.extend(created)
        return issued

    # --- Granting -------------------------------------------------------------------------

    async def grant(
        self,
        *,
        request_id: uuid.UUID,
        granted_by_id: uuid.UUID,
        user_id: uuid.UUID,
        design_id: uuid.UUID,
        variant_id: uuid.UUID,
        last_day: date,
        note: str | None = None,
        message: str | None = None,
    ) -> tuple[GiftCertificate, bool]:
        """A new code an admin gives to a customer: no order, no payment.

        Valid from now through the end of `last_day` (shop time). Any live design and face
        value will do, out of stock included. Idempotent by `request_id`: a repeat returns
        the certificate the first request made, and False for "created" so the caller does
        not announce it twice. The recipient's row is locked, so an erasure of the account
        either sees the new certificate (and clears its texts) or is seen here.

        Raises:
            CertificateRecipientNotFoundError: no such user, or the account is erased.
            ProductNotFoundError: no such design, or it is archived.
            ProductKindMismatchError: the product is goods, not a certificate design.
            CertificateFaceValueNotFoundError: not a live face value of the design.
            CertificateValidUntilError: see `chosen_valid_until`.
        """
        granted = await self._granted(request_id)
        if granted is not None:
            return granted, False

        # NO KEY UPDATE, not UPDATE: it still queues with an erasure, but lets through the
        # KEY SHARE that the deferred granted_by_id check takes at commit. Two admins
        # granting to each other would otherwise deadlock.
        recipient = await self._session.scalar(
            select(User.id)
            .where(User.id == user_id, User.deleted_at.is_(None))
            .with_for_update(key_share=True)
        )
        if recipient is None:
            raise CertificateRecipientNotFoundError
        design = await ProductService(self._session).get_certificate(design_id)
        face_value_cents = next(
            (v.face_value_cents for v in design.live_variants if v.id == variant_id), None
        )
        if face_value_cents is None:
            raise CertificateFaceValueNotFoundError
        now = datetime.now(UTC)
        valid_until = chosen_valid_until(last_day, now)

        for _ in range(_ISSUE_ATTEMPTS):
            code = await self._free_code()
            if code is None:
                break
            certificate = GiftCertificate(
                id=uuid.uuid4(),
                code=code,
                product_id=design.id,
                variant_id=variant_id,
                unit_index=0,
                buyer_id=user_id,
                face_value_cents=face_value_cents,
                valid_from=now,
                valid_until=valid_until,
                status=GiftCertificateStatus.ACTIVE,
                request_id=request_id,
                granted_by_id=granted_by_id,
                grant_note=note,
                gift_message=message,
            )
            try:
                async with self._session.begin_nested():
                    self._session.add(certificate)
                    await self._session.flush()
            except IntegrityError as error:
                if getattr(error.orig, "sqlstate", None) != UNIQUE_VIOLATION:
                    raise
                # Either a parallel request with this `request_id` got there first, or the
                # code string was taken in between.
                granted = await self._granted(request_id)
                if granted is not None:
                    return granted, False
                continue
            return certificate, True
        raise RuntimeError(f"no free certificate code for grant request {request_id}")

    async def _granted(self, request_id: uuid.UUID) -> GiftCertificate | None:
        certificate: GiftCertificate | None = await self._session.scalar(
            select(GiftCertificate).where(GiftCertificate.request_id == request_id)
        )
        return certificate

    async def _free_code(self) -> str | None:
        for _ in range(_ISSUE_ATTEMPTS):
            code = generate_certificate_code()
            if not await code_string_taken(self._session, code):
                return code
        return None

    async def _unit_covered(
        self, item_id: uuid.UUID, unit_index: int, valid_from: datetime
    ) -> bool:
        """The unit has a live code, or had one for this payment (revoked since): either
        way nothing is owed. A revoked code frees its unit only for a new payment."""
        return bool(
            await self._session.scalar(
                select(
                    exists().where(
                        GiftCertificate.source_order_item_id == item_id,
                        GiftCertificate.unit_index == unit_index,
                        or_(
                            GiftCertificate.status != GiftCertificateStatus.REVOKED,
                            GiftCertificate.valid_from == valid_from,
                        ),
                    )
                )
            )
        )

    # --- Revoking -------------------------------------------------------------------------

    async def revoke(self, certificate: GiftCertificate) -> bool:
        """Take the certificate back. False when it already was (`revoked_at` is kept).

        Callers pass a row locked via `get(..., for_update=True)` or
        `get_by_code(..., for_update=True)`.
        """
        if certificate.status is GiftCertificateStatus.REVOKED:
            return False
        certificate.status = GiftCertificateStatus.REVOKED
        certificate.revoked_at = datetime.now(UTC)
        # Flushed: the unit is free from here on, whatever the session's autoflush does.
        await self._session.flush()
        return True

    async def revoke_by_admin(self, certificate: GiftCertificate, *, remainder: bool) -> bool:
        """The owner takes one certificate back from the register.

        Idempotent: an already revoked one is left as it is (False). A certificate spent
        from raises `CertificatePartiallyUsedError` unless `remainder` is set - the owner's
        explicit «отозвать остаток», which forfeits whatever is left of it. The row must be
        locked by the caller (`get(..., for_update=True)`).

        A certificate an open order holds a reservation on (`RESERVED`) is refused either way
        with `CertificateReservedError`: releasing the reservation from here would mean
        locking the holding order after the certificate, against the lock order (orders
        first, certificate last), and would quietly raise that customer's bill. The owner
        revokes once the order is paid (the spent part stays spent, only the rest is
        forfeited) or cancelled.
        """
        if certificate.status is GiftCertificateStatus.REVOKED:
            return False
        if await self._is_reserved(certificate):
            raise CertificateReservedError
        if not remainder and await self._is_used(certificate):
            raise CertificatePartiallyUsedError([certificate])
        return await self.revoke(certificate)

    async def extend(self, certificate: GiftCertificate, last_day: date) -> None:
        """Make the certificate valid through the end of `last_day` (shop time).

        Clears `reminded_at`, so the buyer is reminded about the new date. Refuses a revoked
        certificate, a day already over, and one more than `MAX_EXTENSION` away. A day
        earlier than the current validity is allowed (the owner may shorten it). The row
        must be locked by the caller.

        Shortening below a live reservation is allowed and leaves it alone: the order was
        promised that amount before the date moved, so `settle` never grows it afterwards
        and the payment still turns it `USED`, but no new order can reserve the code.
        """
        if certificate.status is GiftCertificateStatus.REVOKED:
            raise CertificateRevokedError
        certificate.valid_until = chosen_valid_until(last_day, datetime.now(UTC))
        certificate.reminded_at = None
        await self._session.flush()

    async def on_unpaid(self, order: Order) -> list[GiftCertificate]:
        """The order stops being paid (cancelled, or taken back to PENDING): revoke its codes.

        Locks the order's ACTIVE certificates by `source_order_id` - not by line id, since
        removing a line nulls `source_order_item_id` - and revokes the unused ones. All or
        nothing: when any of them is used, nothing is revoked and
        `CertificatePartiallyUsedError` names them, so the caller's transition is refused as
        a whole. Returns the certificates revoked now; REVOKED ones are left alone, so a
        repeat call (cancel, then back to PENDING) does nothing. The caller holds the
        order's row lock and commits.
        """
        active = (
            await self._session.scalars(
                select(GiftCertificate)
                .where(
                    GiftCertificate.source_order_id == order.id,
                    GiftCertificate.status == GiftCertificateStatus.ACTIVE,
                )
                .order_by(GiftCertificate.id)
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        ).all()
        used = [c for c in active if await self._is_used(c)]
        if used:
            raise CertificatePartiallyUsedError(used)
        revoked: list[GiftCertificate] = []
        for certificate in active:
            if await self.revoke(certificate):
                revoked.append(certificate)
        return revoked

    async def has_active_for_order(self, order_id: uuid.UUID) -> bool:
        """Whether the order holds any ACTIVE certificate (live codes issued by it)."""
        found = await self._session.scalar(
            select(
                exists().where(
                    GiftCertificate.source_order_id == order_id,
                    GiftCertificate.status == GiftCertificateStatus.ACTIVE,
                )
            )
        )
        return bool(found)

    async def _is_reserved(self, certificate: GiftCertificate) -> bool:
        """Whether an open order holds a reservation (`RESERVED` row) on the certificate."""
        found = await self._session.scalar(
            select(
                exists().where(
                    OrderCertificate.certificate_id == certificate.id,
                    OrderCertificate.status == OrderCertificateStatus.RESERVED,
                )
            )
        )
        return bool(found)

    async def _is_used(self, certificate: GiftCertificate) -> bool:
        """Whether anything was spent from, or is held against, the certificate: any
        `order_certificates` row that is not RELEASED.

        A reservation counts: revoking underneath an open order would leave it promising
        money the code no longer has, so `on_unpaid` and the admin's plain revoke refuse.
        """
        found = await self._session.scalar(
            select(
                exists().where(
                    OrderCertificate.certificate_id == certificate.id,
                    OrderCertificate.status != OrderCertificateStatus.RELEASED,
                )
            )
        )
        return bool(found)

    # --- Reading --------------------------------------------------------------------------

    async def balance(self, certificate: GiftCertificate, *, reserved: bool = True) -> int:
        """What is left to spend on the certificate, in cents.

        `face_value_cents` minus the amounts of its USED and RESERVED rows in
        `order_certificates` (RELEASED ones give it back); computed here and never stored.
        `reserved=False` counts only USED rows: what is really spent, which is what the
        expiry reminder goes by - a reservation may be released, and a code reminded about
        as empty would then never be reminded at all.
        """
        return (await self.balances([certificate], reserved=reserved))[certificate.id]

    async def balances(
        self, certificates: list[GiftCertificate], *, reserved: bool = True
    ) -> dict[uuid.UUID, int]:
        """What is left to spend on each certificate, in cents, keyed by id (one GROUP BY
        over all of them, so a list never costs a query per row). Never below zero."""
        if not certificates:
            return {}
        counted = (
            [OrderCertificateStatus.USED, OrderCertificateStatus.RESERVED]
            if reserved
            else [OrderCertificateStatus.USED]
        )
        rows = await self._session.execute(
            select(OrderCertificate.certificate_id, func.sum(OrderCertificate.amount_cents))
            .where(
                OrderCertificate.certificate_id.in_([c.id for c in certificates]),
                OrderCertificate.status.in_(counted),
            )
            .group_by(OrderCertificate.certificate_id)
        )
        taken = {certificate_id: int(total or 0) for certificate_id, total in rows.all()}
        return {c.id: max(0, c.face_value_cents - taken.get(c.id, 0)) for c in certificates}

    async def uses_for(
        self, certificate_ids: list[uuid.UUID], *, viewer_id: uuid.UUID | None
    ) -> dict[uuid.UUID, list[CertificateUseResponse]]:
        """Redemption history per certificate id, newest first (one IN query).

        The live rows of `order_certificates` (`RESERVED`, `USED`); a `RELEASED` one is the
        order's business, not the certificate's. The order is the customer's own only when
        `viewer_id` placed it; for anyone else's (the recipient spending a code the viewer
        bought) `order_id` is null, so the buyer learns a date, an amount and a status and
        nothing that identifies the order. A use whose order was deleted has no owner left
        and counts as someone else's. `viewer_id=None` is the admin register: every order
        is theirs to open.
        """
        uses: dict[uuid.UUID, list[CertificateUseResponse]] = {c: [] for c in certificate_ids}
        if not certificate_ids:
            return uses
        rows = await self._session.execute(
            select(OrderCertificate, Order.user_id)
            .outerjoin(Order, Order.id == OrderCertificate.order_id)
            .where(
                OrderCertificate.certificate_id.in_(certificate_ids),
                OrderCertificate.status != OrderCertificateStatus.RELEASED,
            )
            .order_by(OrderCertificate.created_at.desc(), OrderCertificate.id.desc())
            .execution_options(populate_existing=True)
        )
        for row, owner_id in rows.tuples():
            own = row.order_id is not None and (viewer_id is None or owner_id == viewer_id)
            uses[row.certificate_id].append(
                CertificateUseResponse(
                    order_id=row.order_id if own else None,
                    is_own_order=own,
                    amount_cents=row.amount_cents,
                    status=CertificateUseStatus(row.status.value),
                    created_at=row.created_at,
                )
            )
        return uses

    @staticmethod
    def _taken_cents() -> ScalarSelect[int]:
        """SQL: what live `order_certificates` rows hold against the certificate, the same sum
        `balances` takes (correlated to `gift_certificates`)."""
        return (
            select(func.coalesce(func.sum(OrderCertificate.amount_cents), 0))
            .where(
                OrderCertificate.certificate_id == GiftCertificate.id,
                OrderCertificate.status != OrderCertificateStatus.RELEASED,
            )
            .scalar_subquery()
        )

    async def expiring(self, now: datetime, limit: int = REMINDER_BATCH) -> list[GiftCertificate]:
        """Certificates to remind their buyers about: ACTIVE, not reminded yet, with a buyer
        to tell, still valid, running out within `EXPIRY_REMINDER_LEAD` and older than
        `EXPIRY_REMINDER_MIN_AGE`. Soonest first.

        Read-only; stamping `reminded_at` is the sweep's business, once the message is settled.
        Extending a validity (the admin register) must set `reminded_at` back to NULL, or the
        buyer is never reminded about the new date.
        """
        rows = await self._session.scalars(
            select(GiftCertificate)
            .where(
                GiftCertificate.status == GiftCertificateStatus.ACTIVE,
                GiftCertificate.reminded_at.is_(None),
                GiftCertificate.buyer_id.is_not(None),
                GiftCertificate.valid_until > now,
                GiftCertificate.valid_until <= now + EXPIRY_REMINDER_LEAD,
                GiftCertificate.created_at <= now - EXPIRY_REMINDER_MIN_AGE,
            )
            .order_by(GiftCertificate.valid_until, GiftCertificate.id)
            .limit(limit)
        )
        return list(rows)

    async def get(
        self, certificate_id: uuid.UUID, *, for_update: bool = False
    ) -> GiftCertificate | None:
        """One certificate by id; `for_update` locks the row."""
        query = select(GiftCertificate).where(GiftCertificate.id == certificate_id)
        if for_update:
            query = query.with_for_update().execution_options(populate_existing=True)
        certificate: GiftCertificate | None = await self._session.scalar(query)
        return certificate

    async def get_by_code(self, raw: str, *, for_update: bool = False) -> GiftCertificate | None:
        """The certificate a customer typed, however it was typed; None when there is none.

        `for_update` locks the row, for the redeeming that follows.
        """
        code = normalize_certificate_code(raw)
        if code is None:
            return None
        query = select(GiftCertificate).where(GiftCertificate.code == code)
        if for_update:
            query = query.with_for_update().execution_options(populate_existing=True)
        certificate: GiftCertificate | None = await self._session.scalar(query)
        return certificate

    async def list_for_buyer(self, user_id: uuid.UUID) -> list[GiftCertificate]:
        """Everything the customer holds, bought or granted, newest first (revoked ones
        included); the units of one order come out in unit order (0, 1, 2)."""
        rows = await self._session.scalars(
            select(GiftCertificate)
            .where(GiftCertificate.buyer_id == user_id)
            .order_by(
                GiftCertificate.created_at.desc(),
                GiftCertificate.source_order_id,
                GiftCertificate.unit_index,
                GiftCertificate.id,
            )
        )
        return list(rows)

    # --- The admin register ----------------------------------------------------------------

    async def list_register(
        self,
        *,
        state: str | None,
        buyer_id: uuid.UUID | None,
        buyer: str | None,
        code: str | None,
        page: int,
        page_size: int,
        now: datetime,
    ) -> tuple[list[GiftCertificate], int]:
        """One page of the register, newest first, and the total behind the filters.

        `state` is the derived state, in SQL: ACTIVE = stored ACTIVE and not expired,
        EXPIRED = stored ACTIVE and `valid_until <= now`, REVOKED = stored REVOKED, SPENT =
        stored ACTIVE, not expired, with no balance left (reservations count, as in
        `certificate_state`); ACTIVE is the same with a balance. `buyer` is a text search over
        the buyer's name and phone; `code` is an exact match when it normalises to a
        certificate code, else a part of one.
        """
        query = select(GiftCertificate).outerjoin(User, User.id == GiftCertificate.buyer_id)
        spent = GiftCertificate.face_value_cents - self._taken_cents() <= 0
        if state == "ACTIVE":
            query = query.where(
                GiftCertificate.status == GiftCertificateStatus.ACTIVE,
                GiftCertificate.valid_until > now,
                ~spent,
            )
        elif state == "EXPIRED":
            query = query.where(
                GiftCertificate.status == GiftCertificateStatus.ACTIVE,
                GiftCertificate.valid_until <= now,
            )
        elif state == "REVOKED":
            query = query.where(GiftCertificate.status == GiftCertificateStatus.REVOKED)
        elif state == "SPENT":
            query = query.where(
                GiftCertificate.status == GiftCertificateStatus.ACTIVE,
                GiftCertificate.valid_until > now,
                spent,
            )
        if buyer_id is not None:
            query = query.where(GiftCertificate.buyer_id == buyer_id)
        if buyer and buyer.strip():
            pattern = _like(buyer)
            query = query.where(
                or_(User.name.ilike(pattern, escape="\\"), User.phone.ilike(pattern, escape="\\"))
            )
        if code and code.strip():
            exact = normalize_certificate_code(code)
            if exact is not None:
                query = query.where(GiftCertificate.code == exact)
            else:
                # A part of a code, typed with or without the hyphens.
                part = fold_code_chars(code)
                if part:
                    query = query.where(
                        func.replace(GiftCertificate.code, "-", "").ilike(_like(part), escape="\\")
                    )
        total = await self._session.scalar(select(func.count()).select_from(query.subquery())) or 0
        rows = await self._session.scalars(
            query.order_by(
                GiftCertificate.created_at.desc(),
                GiftCertificate.source_order_id,
                GiftCertificate.unit_index,
                GiftCertificate.id.desc(),
            )
            .limit(page_size)
            .offset((page - 1) * page_size)
            .execution_options(populate_existing=True)
        )
        return list(rows), total

    async def outstanding(self, now: datetime) -> tuple[int, int]:
        """(count, balance total in cents) of the live certificates: ACTIVE, not expired and
        with a balance left.

        The money the shop still owes in goods. The balance is the face value less the
        `RESERVED` and `USED` rows, the figure `balances` gives, so a code held by an open
        order is not counted twice and a spent one is not counted at all.
        """
        balance = GiftCertificate.face_value_cents - self._taken_cents()
        row = (
            await self._session.execute(
                select(func.count(), func.coalesce(func.sum(balance), 0))
                .select_from(GiftCertificate)
                .where(
                    GiftCertificate.status == GiftCertificateStatus.ACTIVE,
                    GiftCertificate.valid_until > now,
                    balance > 0,
                )
            )
        ).one()
        return int(row[0]), int(row[1])

    async def people(self, certificates: list[GiftCertificate]) -> dict[uuid.UUID, User]:
        """The buyers and granting admins of the given certificates by user id (erased
        accounts included), in one query."""
        ids = {i for c in certificates for i in (c.buyer_id, c.granted_by_id) if i is not None}
        if not ids:
            return {}
        rows = await self._session.scalars(select(User).where(User.id.in_(ids)))
        return {user.id: user for user in rows}

    async def design_names(self, product_ids: set[uuid.UUID]) -> dict[uuid.UUID, str]:
        """Names of the designs the certificates were sold as (archived ones included)."""
        if not product_ids:
            return {}
        rows = await self._session.execute(
            select(Product.id, Product.name).where(Product.id.in_(product_ids))
        )
        return {row.id: row.name for row in rows}

    async def list_for_order(self, order_id: uuid.UUID) -> list[GiftCertificate]:
        """What the order paid for: grouped by line (no particular line order), units
        ascending, a re-issued unit after its revoked predecessor (revoked included)."""
        rows = await self._session.scalars(
            select(GiftCertificate)
            .where(GiftCertificate.source_order_id == order_id)
            .order_by(
                GiftCertificate.source_order_item_id,
                GiftCertificate.unit_index,
                GiftCertificate.created_at,
                GiftCertificate.id,
            )
            .execution_options(populate_existing=True)
        )
        return list(rows)


async def issue_missing_certificates(session: AsyncSession) -> list[GiftCertificate]:
    """Sweep entry point (the scheduler's certificate sweep): issue the codes paid orders
    missed. The returned certificates are the ones to tell their buyers about, after the commit."""
    return await CertificatesService(session).issue_missing()
