import uuid
from collections.abc import Callable, Collection, Iterable, Mapping, Sequence
from dataclasses import dataclass, replace
from datetime import UTC, datetime

from sqlalchemy import Select, delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.auth.models import User
from app.cart.models import Cart, CartItem
from app.catalog.images import variant_image_url
from app.catalog.models import Category, Product, ProductKind, ProductVariant
from app.catalog.service import ProductKindMismatchError
from app.certificates.codes import normalize_certificate_code
from app.certificates.models import GiftCertificate, OrderCertificateStatus
from app.certificates.redemption import CertificateRedemptionService, OrderHasCertificateError
from app.certificates.service import CertificatesService
from app.cycles.models import CycleStatus, OrderCycle
from app.cycles.service import CyclesService
from app.orders.discounts import (
    anchor_discounts,
    clear_discount,
    is_certificates_only,
    line_discount_cents,
    order_totals,
    settle_amounts,
)
from app.orders.models import (
    ADMIN_EDITABLE_STATUSES,
    ADMIN_ORDER_WINDOW,
    ALLOWED_TRANSITIONS,
    CANCELLED_STATUSES,
    DISCOUNTABLE_STATUSES,
    OPEN_STATUSES,
    PURCHASE_WINDOW,
    UNFULFILLED_AFTER,
    DiscountKind,
    Order,
    OrderItem,
    OrderStatus,
    PendingStage,
)
from app.orders.schemas import MAX_ITEM_QUANTITY
from app.promotions.code_errors import OrderHasPromoCodeError
from app.promotions.codes import OrderCodes, PromoCodesService
from app.promotions.models import PromoCode
from app.promotions.orders import (
    OrderPromotionsService,
    PromotionDelta,
    is_code_participation,
)
from app.promotions.owner_codes import resolve_code

# How many product ids go into one `IN (...)` when a price list reprices in bulk.
# Same reasoning as `_SLUG_CHUNK` in the import service: whole file in one round trip is
# the point, but not in one statement.
_PRODUCT_CHUNK = 1000


class NoActiveCycleError(Exception):
    pass


class EmptyCartError(Exception):
    pass


class OrderNotFoundError(Exception):
    pass


class OrderNotEditableError(Exception):
    """The customer's window has closed: the cycle deadline passed, or the owner moved

    the order out of PENDING and has already started buying against it.
    """


class OrderItemNotFoundError(Exception):
    pass


class OrderChangedError(Exception):
    """The order's lines moved since the page that sends the change read them (`Order.revision`).

    The customer edited it, a catalogue change repriced or trimmed it, an admin gave a
    discount or saved first. The change was decided on lines that are no longer there —
    in the panel a draft that would write over them, on the customer's page a warning
    about the discounts an edit takes off that was worked out without the newest one.
    """


class OrderNotDiscountableError(Exception):
    """The order is past the payment, or off: a discount there changes no money that is due."""


class DiscountExceedsTotalError(Exception):
    """An amount bigger than what it is taken from — the line, or the order after its lines.

    Refused when it is set rather than silently capped: the admin typed a number, and a
    discount that quietly came out smaller than that is not the one they confirmed. Later
    changes to the lines cap it instead (`app/orders/discounts.py`) — nobody is there to ask.
    """


class OrderDiscountNoRoomError(Exception):
    """A line's new discount leaves the order's own amount more than there is to take it from.

    Apart from `DiscountExceedsTotalError`, which is about the discount being set: here
    that one is fine, and it is the order's discount, set earlier, that no longer fits.
    The admin is told to make that one smaller first rather than this one.
    """


class DiscountRoundsToZeroError(Exception):
    """A percent so small of so little that, rounded to whole сом, it takes nothing off.

    Saved, it would be a discount the customer is told about and does not get.
    """


class LineNotDiscountableError(Exception):
    """A gift certificate is paid at its face value: nothing to take a discount from.

    Raised for a discount on a certificate line, and for the order's own discount on an
    order that holds certificates only (it is taken from the goods, and there are none).
    """


class OrderHasReceiptError(Exception):
    """The customer already sent a receipt for the bill, and it is waiting for a verdict.

    The money has moved even though the status has not: a discount now would tell them
    to pay a sum they no longer can, and taking one back would leave the receipt short.
    Settle the receipt first.
    """


class OrderHasCertificatesError(Exception):
    """The order holds live gift certificates: cancel it first (codes are revoked), then delete."""


class LastOrderItemError(Exception):
    """Removing the only line would leave an order with nothing in it — cancel it instead."""


class CertificateLineFrozenError(Exception):
    """The order is paid, and the edit would change a gift-certificate line.

    The codes are issued per paid unit: a raised quantity would let the sweep issue codes
    nobody paid for, and a lower or removed line leaves issued ones behind — that goes
    through revocation, not through the composition edit.
    """


class OrderWithoutCycleError(Exception):
    """The order belongs to no cycle (a gift-certificate order placed between cycles).

    A product can't be added to it: goods are bought only inside a cycle, and the order's
    certificate lines are frozen anyway.
    """


class ProductNotFoundError(Exception):
    """No live product behind the id — it was soft-deleted between the search and the click."""


def _refuse_certificates(rows: Iterable[tuple[ProductVariant, Product]]) -> None:
    """A gift certificate is bought through the cart only: refuse it before anything is written.

    Adding to a placed order (the customer's, or the owner's create and edit) takes goods.
    A certificate line already in the order stays editable by quantity, which does not
    come through here.
    """
    for variant, product in rows:
        if product.kind != ProductKind.PRODUCT or variant.face_value_cents is not None:
            raise ProductKindMismatchError


class CustomerNotFoundError(Exception):
    """No live account behind the id — never existed, or erased since the owner picked it."""


class NoCycleForOrderError(Exception):
    """Nothing collecting and nothing closed within `ADMIN_ORDER_WINDOW` to put an order in."""


class OrderCycleUnavailableError(Exception):
    """The cycle the owner picked no longer takes orders on a customer's behalf.

    Gone, or closed longer than `ADMIN_ORDER_WINDOW` ago — the form was open across the
    boundary. Not the same as having no cycle at all: here another one may still fit.
    """


class OrderNotRestorableError(Exception):
    """Nothing to undo, or the window to undo it in has closed.

    The order isn't cancelled by the customer themselves — the owner's cancellation is
    the owner's to undo — or its cycle closed so long ago that the order was plainly
    never taken into a purchase, and there is nothing left for it to go back into.
    """


class StatusNotAssignableError(Exception):
    """The owner tried to set a status that is not theirs to set.

    CANCELLED_BY_CUSTOMER is a statement about what the customer did; the owner putting
    it on an order would be putting words in their mouth. Theirs is CANCELLED_BY_OWNER.
    """


class StatusTransitionError(Exception):
    """That status is real, but not reachable from the one the order is in.

    Only the target used to be checked, so every pair was legal: a cancelled order could
    be walked back into CONFIRMED, at which point the bot told the customer their
    withdrawn request was accepted, `customer_flags` locked them out of editing *and*
    restoring it, and the line reappeared in the tally and the purchase sheet — with no
    way back, since CANCELLED_BY_CUSTOMER is not the owner's to assign.
    """


@dataclass(frozen=True)
class OrderFlags:
    """What the customer may still do with an order, and how it reads while they wait.

    Every answer hangs off the same fact — where the cycle behind the order stands
    against the clock — so they're computed together, from one query, and travel to the
    UI together.
    """

    is_editable: bool
    is_restorable: bool
    # Withdrawing is not editing, and tying them to one flag made a closed cycle take
    # both. PENDING means nothing has been bought yet, so an order in it costs the shop
    # nothing to let go of, deadline or no deadline — while the purchase list froze on
    # the deadline, which is why the composition still does. The far end is the one
    # exception: at `UNFULFILLED` there is nothing left to withdraw from.
    is_cancellable: bool
    # Only ever set for a PENDING order: elsewhere the status already says everything,
    # and a stage under "Выдана" would be answering a question nobody asked.
    pending_stage: PendingStage | None


@dataclass(frozen=True)
class _CycleClock:
    """The one fact every flag is derived from: where this order's cycle stands now.

    `closed_since` is `closed_at` when the owner or the sweep stamped it, and the
    deadline otherwise — a cycle whose deadline passed minutes before the sweep ran is
    closed to the customer whether or not a job has caught up with it yet.
    """

    is_open: bool
    closed_since: datetime

    def stage(self, now: datetime) -> PendingStage:
        if self.is_open:
            return PendingStage.COLLECTING

        elapsed = now - self.closed_since
        if elapsed < PURCHASE_WINDOW:
            return PendingStage.PURCHASING
        if elapsed < UNFULFILLED_AFTER:
            return PendingStage.DELAYED
        return PendingStage.UNFULFILLED


# An order whose cycle is gone from under it — nothing to compute a stage from. Treated
# as long closed rather than open: the alternative offers an edit the API would refuse.
_LOST_CYCLE = _CycleClock(is_open=False, closed_since=datetime.min.replace(tzinfo=UTC))


@dataclass(frozen=True)
class AdminOrderCycle:
    """A cycle the owner may put an order into on a customer's behalf.

    `customer_order_ids` are that customer's open orders already in it — the form warns
    about them, since a second заявка in the same cycle is usually a mistake, but not one
    the API refuses: the customer may well have asked for a separate one.
    """

    cycle: OrderCycle
    is_open: bool
    customer_order_ids: list[uuid.UUID]


def _snapshot_line(product: Product, variant: ProductVariant, quantity: int) -> OrderItem:
    """An order line as the catalogue stands now — the one place the snapshot is taken.

    Checkout, adding to a placed order and the owner's order for a customer all agree on
    what a line remembers; a field added to one of three copies is a line that renders
    differently depending on how it got into the order.
    """
    return OrderItem(
        product_id=product.id,
        variant_id=variant.id,
        product_name=product.name,
        product_slug=product.slug,
        # The variant's own photo when it has one: the line is "05 Rose", and the order
        # page and the owner's table should show that colour, not the first one shot.
        product_image_url=variant_image_url(product.images, variant.volume_ml, variant.shade),
        product_price_cents=variant.price_cents,
        product_volume_ml=variant.volume_ml,
        product_shade=variant.shade,
        product_face_value_cents=variant.face_value_cents,
        quantity=quantity,
    )


@dataclass(frozen=True)
class ProductTags:
    """The descriptive labels a product carries: brand and category.

    Not snapshotted onto the order line the way name and price are. Those two are what
    the customer agreed to and must never move under them; these two only describe the
    thing, so the current catalog is the better source — and it also gives the labels to
    orders placed before they existed.

    The volume used to be read from here too, and cannot be any more: it is what the
    customer *chose* between, so once a product is sold in two of them the product row
    no longer knows which one a line was. It is snapshotted onto the line instead
    (`OrderItem.product_volume_ml`), next to the price it goes with.
    """

    brand: str | None
    category_name: str | None


@dataclass(frozen=True)
class OrderPriceChange:
    """A pending order whose line was repriced by a catalog edit.

    Travels by value for the same reason `DeletedOrder` does: the notification runs after
    the commit, and the price the customer has to be told about — the old one — is exactly
    what the row no longer holds.
    """

    order_id: uuid.UUID
    user_id: uuid.UUID
    product_name: str
    # The volume travels with the name for the same reason it is on the line at all: a
    # price moves on one volume, and an order holding both would otherwise get two
    # messages about "Сыворотка" quoting two different numbers.
    product_volume_ml: int | None
    product_shade: str | None
    product_face_value_cents: int | None
    old_price_cents: int
    new_price_cents: int
    total_cents: int


@dataclass(frozen=True)
class OrderItemDrop:
    """A pending order that lost a line because the product or the volume left the catalog."""

    order_id: uuid.UUID
    user_id: uuid.UUID
    product_name: str
    # Which volume and shade are gone — the whole news when only one was taken off.
    product_volume_ml: int | None
    product_shade: str | None
    product_face_value_cents: int | None
    total_cents: int
    # The dropped line was the only one: an order with nothing in it is not an order, so
    # it is cancelled rather than left empty — and that is different news for the customer.
    is_cancelled: bool


@dataclass(frozen=True)
class DiscountChange:
    """A discount set or taken back, for the message after the commit.

    By value, like `OrderPriceChange`: by the time the notification runs another admin may
    have changed the discount again, and the message must describe the change it is about.
    `kind`, `value` and `note` are the new discount — all None when it was taken back;
    `previous_kind` and `previous_value` the one it replaced — None when there was none.
    """

    previous_total_cents: int
    previous_kind: DiscountKind | None
    previous_value: int | None
    kind: DiscountKind | None
    value: int | None
    note: str | None


@dataclass(frozen=True)
class DiscountLoss:
    """A customer's own edit that took a discount off, for the owner's message after the commit.

    By value, like `DiscountChange`: the line may be gone (a removal), and the discounts
    are already cleared from the row by the time anyone reads it. The product is the line
    the customer touched; `line_discount` is that line's own, the only line discount an
    edit can take. Quantities are 0 for a line that was not there before (added) or is not
    there after (removed).
    """

    product_name: str
    product_volume_ml: int | None
    product_shade: str | None
    product_face_value_cents: int | None
    quantity_before: int
    quantity_after: int
    order_discount: tuple[DiscountKind, int] | None
    line_discount: tuple[DiscountKind, int] | None


@dataclass(frozen=True)
class LostDiscount:
    """A discount an admin's edit of the composition took off, for the customer's message.

    The product is None for the order's own discount. By value: the row no longer holds it.
    """

    kind: DiscountKind
    value: int
    product_name: str | None = None
    product_volume_ml: int | None = None
    product_shade: str | None = None
    product_face_value_cents: int | None = None


@dataclass(frozen=True)
class CertificateDiscountLoss:
    """Admin discounts a customer's gift certificate took off, for the owner's message.

    By value (the rows are cleared): the order's own discount first, then every line's.
    """

    lost: tuple[LostDiscount, ...]


@dataclass(frozen=True)
class AdminEdit:
    """An admin's edit that changed the composition — what the customer is told about."""

    # The discounts it took off: the order's own, and those of the lines it changed and kept.
    lost_discounts: tuple[LostDiscount, ...]


def _discount_of(holder: Order | OrderItem) -> tuple[DiscountKind, int] | None:
    if holder.discount_kind is None or holder.discount_value is None:
        return None
    return holder.discount_kind, holder.discount_value


@dataclass(frozen=True)
class PromotionImpact:
    """What a customer's edit would do to the promotions an order holds, and its sum.

    `(promotion id, title)` pairs, by value: the edit was rolled back and the rows are gone.
    """

    lost: list[tuple[uuid.UUID, str]]
    gained: list[tuple[uuid.UUID, str]]
    total_cents: int
    # What a gift certificate would cover of the order, for a preview of putting one on;
    # None for every other edit.
    certificate_cents: int | None = None


@dataclass(frozen=True)
class DeletedOrder:
    """Who to notify about a deletion, and what the order was at the moment of it.

    Every other order notification re-reads its row after the commit; this one can't —
    the row is the thing that was deleted. So the few facts the message needs travel out
    of the transaction by value instead.
    """

    order_id: uuid.UUID
    user_id: uuid.UUID
    status: OrderStatus


class OrdersService:
    def __init__(self, session: AsyncSession) -> None:
        self._session = session
        self._cycles = CyclesService(session)
        self._promos = OrderPromotionsService(session)
        self._codes = PromoCodesService(session)
        self._certificates = CertificatesService(session)
        self._redeem = CertificateRedemptionService(session)
        # The promo codes the last status change issued (an order marked paid by hand): the
        # caller notifies their owners after the commit, as `ReviewedReceipt.issued_codes`
        # does for a receipt. Empty until something is issued.
        self.issued_codes: list[PromoCode] = []
        # Likewise the gift certificates it issued.
        self.issued_certificates: list[GiftCertificate] = []
        # Whether the last `update_status` was the payment itself (the status the order ends
        # on may be COMPLETED, or the owner's «Принять» may have paid it outright): the
        # callers' notification says «оплата получена» instead of sending a bill.
        self.paid_now = False
        # ...and that a gift certificate alone paid it (PENDING → CONFIRMED).
        self.paid_by_certificate = False

    async def checkout(
        self,
        user_id: uuid.UUID,
        note: str | None,
        promo_code: str | None = None,
        *,
        certificate_code: str | None = None,
    ) -> Order:
        """Turn the cart into a PENDING order, with the promotions it qualifies for.

        `promo_code` is a code the customer entered, one issued to them or an owner's; it must be
        theirs to use, unused and inside its dates, and the lines must meet its conditions — a
        `PromoCodeError` otherwise, and no order. It is reserved for this order (`RESERVED`)
        and counted in the total.

        `certificate_code` is a gift certificate to pay with: reserved through the
        redemption core (the same refusals, `CertificateError`) once the lines are in, and
        the order then gets no promotions, only the promo code. The customer types one
        field, so a `promo_code` that reads as a certificate's code (`GIFT` prefix) is
        moved to this slot; with a certificate already named there it is
        `OrderHasCertificateError`. A string without the prefix is never a certificate.
        """
        if promo_code and normalize_certificate_code(promo_code) is not None:
            if certificate_code:
                raise OrderHasCertificateError
            promo_code, certificate_code = None, promo_code
        # No open cycle is not a refusal for gift certificates: they are bought at any time,
        # and the order then belongs to no cycle (`cycle_id` NULL), from the cycle-less cart.
        cycle = await self._cycles.get_active_cycle()
        cycle_id = cycle.id if cycle is not None else None

        # Locked, because the cart row is what makes a checkout unique. Two clicks on
        # "оформить" (a double tap, a retry on a slow response) are two transactions that
        # both read the same lines and both write a full-price order out of them — the
        # customer gets one list, the owner gets two identical заявки and buys twice.
        # The second transaction now waits here, and by the time it reads the items the
        # winner has already emptied them, so it raises EmptyCartError instead.
        result = await self._session.execute(
            select(Cart)
            .where(
                Cart.user_id == user_id,
                Cart.cycle_id.is_(None) if cycle_id is None else Cart.cycle_id == cycle_id,
            )
            .with_for_update()
        )
        cart = result.scalar_one_or_none()
        if cart is None:
            raise EmptyCartError

        # Same filter as the cart response: a product discontinued — or taken out of
        # stock — between the last look at the cart and this click is not in the cart the
        # customer is looking at, and add_item refuses to put one into an order, so
        # checkout must not be the one way in.
        result = await self._session.execute(
            select(CartItem, Product, ProductVariant)
            .join(Product, Product.id == CartItem.product_id)
            .join(ProductVariant, ProductVariant.id == CartItem.variant_id)
            .where(
                CartItem.cart_id == cart.id,
                Product.deleted_at.is_(None),
                # Stock is the variant's now, and it is the variant's that decides: the
                # product is "in stock" as long as *any* volume is, so checking the
                # product alone would carry a sold-out 30 ml into the order on the back
                # of a 50 ml that is still on the shelf.
                ProductVariant.deleted_at.is_(None),
                ProductVariant.in_stock.is_(True),
            )
            .options(selectinload(Product.images))
        )
        rows = result.all()
        if not rows:
            raise EmptyCartError
        if cycle_id is None and any(
            product.kind != ProductKind.GIFT_CERTIFICATE for _, product, _ in rows
        ):
            # The cycle-less cart only ever holds certificates; goods in it would be a
            # bug, and must not become an order outside every cycle.
            raise NoActiveCycleError

        # Locked before anything is written. An issued code's row is locked: of two checkouts
        # holding it the second waits here, then finds it RESERVED and is refused. An owner's
        # code locks the customer's row instead: the second checkout of one customer then
        # finds the first one's participation.
        code = (
            await resolve_code(
                self._session, user_id, promo_code, cycle_id=cycle_id, for_update=True
            )
            if promo_code
            else None
        )

        # Collections started empty: a new order has no promotions yet, and a collection
        # never loaded would be fetched lazily — which an async session cannot do.
        order = Order(
            user_id=user_id,
            cycle_id=cycle_id,
            status=OrderStatus.PENDING,
            note=note,
            promotions=[],
            gifts=[],
        )
        for cart_item, product, variant in rows:
            order.items.append(_snapshot_line(product, variant, cart_item.quantity))
        if code is not None:
            # Refused before anything is written: no order, and the cart stays as it is.
            await self._promos.check_code(order, code)
        # Counted again below, once the promotions the lines qualify for are attached.
        order.total_cents = sum(item.product_price_cents * item.quantity for item in order.items)

        self._session.add(order)
        # Only the lines that went into the order. A line hidden from the cart (its
        # product discontinued or out of stock) is still the customer's choice, and it
        # comes back to the cart the moment the product does; wiping the whole cart took
        # it with the order it never joined. A second checkout still finds nothing to
        # order — the remaining lines are exactly the ones the filter above skips.
        ordered_ids = [cart_item.id for cart_item, _, _ in rows]
        await self._session.execute(delete(CartItem).where(CartItem.id.in_(ordered_ids)))
        await self._session.flush()
        if certificate_code:
            # Before the promotions: with the reservation in, they ask again and keep only
            # the codes. A refusal raises with nothing committed, the cart included.
            await self._redeem.reserve(order, certificate_code)
        # The promotions the cart qualified for join the order here, at its price: the same
        # engine and the same arithmetic as the cart's preview.
        await self._promos.refresh(order)
        if code is not None:
            # After the promotions, so the code is counted on what they left. Its
            # conditions are checked against the lines as the order now has them.
            if isinstance(code, PromoCode):
                await self._promos.attach_code(order, code)
            else:
                await self._promos.attach_owner_code(order, code)
        order.total_cents = order_totals(order).total_cents
        # The amount follows the total the promo code left.
        await self._redeem.settle(order)
        await self._session.flush()
        # The lines went in in whatever order the cart rows came back; read them back
        # in `Order.items` order, the one every later fetch of this order has.
        await self._session.refresh(order, attribute_names=["items"])
        return order

    async def admin_order_cycles(self, user_id: uuid.UUID | None = None) -> list[AdminOrderCycle]:
        """The cycles an order placed by the owner may go into, the default one first.

        The open cycle, and every cycle that closed within `ADMIN_ORDER_WINDOW`: someone
        who missed yesterday's deadline is usually meant for yesterday's purchase, which
        is still under way, even when the next cycle has already opened. The open one is
        still the default — it is the one nothing about the order would surprise.

        One condition covers both, on purpose: an open cycle has no `closed_at` and a
        deadline ahead, so `coalesce(closed_at, deadline_at)` is in the future for it.
        The fallback to the deadline is the same one `_CycleClock` makes, for a cycle the
        sweep has not stamped yet.
        """
        now = datetime.now(UTC)
        closed_since = func.coalesce(OrderCycle.closed_at, OrderCycle.deadline_at)
        result = await self._session.execute(
            select(OrderCycle).where(closed_since > now - ADMIN_ORDER_WINDOW)
        )
        cycles = list(result.scalars().all())

        def is_open(cycle: OrderCycle) -> bool:
            return cycle.deadline_at > now and cycle.status != CycleStatus.CLOSED

        def since(cycle: OrderCycle) -> datetime:
            return cycle.closed_at if cycle.closed_at is not None else cycle.deadline_at

        cycles.sort(key=lambda cycle: (not is_open(cycle), -since(cycle).timestamp()))

        existing: dict[uuid.UUID, list[uuid.UUID]] = {}
        if user_id is not None and cycles:
            rows = await self._session.execute(
                select(Order.cycle_id, Order.id)
                .where(
                    Order.user_id == user_id,
                    Order.cycle_id.in_([cycle.id for cycle in cycles]),
                    Order.status.in_(OPEN_STATUSES),
                )
                .order_by(Order.created_at)
            )
            for cycle_id, order_id in rows.all():
                existing.setdefault(cycle_id, []).append(order_id)

        return [
            AdminOrderCycle(
                cycle=cycle,
                is_open=is_open(cycle),
                customer_order_ids=existing.get(cycle.id, []),
            )
            for cycle in cycles
        ]

    async def create_for_customer(
        self,
        admin_id: uuid.UUID,
        request_id: uuid.UUID,
        user_id: uuid.UUID,
        cycle_id: uuid.UUID | None,
        lines: Sequence[tuple[uuid.UUID, int]],
        note: str | None,
    ) -> tuple[Order, bool]:
        """An order the owner places on a customer's behalf, straight from the catalogue.

        A PENDING order like any other from here on — repriced, trimmed by `drop_product`,
        cancellable by the customer — and the customer's cart is left alone: it is what
        they are putting together themselves, not the material for this order.

        `cycle_id` None means the default from `admin_order_cycles`. The lines go in at
        today's prices, under the same rule `add_item` has: a discontinued or sold-out
        volume is refused, not silently left out — the owner is looking at the list they
        built, and an order that quietly came out shorter is the worse surprise.

        Idempotent by `request_id`: a repeat returns the order the first request made, and
        False for "created" so the caller does not announce it twice. The customer's row
        is locked first, so a repeat sent while the first is still running waits for it
        and then finds its order, rather than both passing the check and the second
        failing on the unique constraint.
        """
        customer = await self._session.scalar(
            select(User).where(User.id == user_id, User.deleted_at.is_(None)).with_for_update()
        )
        if customer is None:
            raise CustomerNotFoundError

        placed = await self._session.scalar(
            select(Order)
            .options(selectinload(Order.items))
            .where(Order.request_id == request_id, Order.user_id == customer.id)
        )
        if placed is not None:
            return placed, False

        targets = await self.admin_order_cycles()
        if cycle_id is None:
            if not targets:
                raise NoCycleForOrderError
            cycle = targets[0].cycle
        else:
            match = next((target for target in targets if target.cycle.id == cycle_id), None)
            if match is None:
                raise OrderCycleUnavailableError
            cycle = match.cycle

        # The same volume twice in the request is one line, as it is in a cart.
        quantities: dict[uuid.UUID, int] = {}
        for variant_id, quantity in lines:
            quantities[variant_id] = min(
                quantities.get(variant_id, 0) + quantity, MAX_ITEM_QUANTITY
            )

        result = await self._session.execute(
            select(ProductVariant, Product)
            .join(Product, Product.id == ProductVariant.product_id)
            .where(
                ProductVariant.id.in_(quantities),
                ProductVariant.deleted_at.is_(None),
                ProductVariant.in_stock.is_(True),
                Product.deleted_at.is_(None),
            )
            .options(selectinload(Product.images))
        )
        found = {variant.id: (variant, product) for variant, product in result.all()}
        if not quantities or found.keys() != quantities.keys():
            raise ProductNotFoundError
        _refuse_certificates(found.values())

        order = Order(
            user_id=customer.id,
            cycle_id=cycle.id,
            status=OrderStatus.PENDING,
            note=note,
            created_by_id=admin_id,
            request_id=request_id,
            promotions=[],
            gifts=[],
        )
        # In the order the owner added them, which is the order they will read them back in.
        for variant_id, quantity in quantities.items():
            variant, product = found[variant_id]
            order.items.append(_snapshot_line(product, variant, quantity))
        order.total_cents = 0

        self._session.add(order)
        await self._session.flush()
        await self._recount(order)
        await self._session.flush()
        return order, True

    async def edit_by_admin(
        self,
        order_id: uuid.UUID,
        revision: int,
        kept: Mapping[uuid.UUID, int],
        added: Sequence[tuple[uuid.UUID, int]],
    ) -> tuple[Order, AdminEdit | None]:
        """The owner rewrites what an order holds, whoever placed it.

        The whole composition arrives at once, as the panel's draft has it: `kept` maps the
        order's own lines to their new quantities, a line left out of it is removed, and
        `added` are volumes from the catalogue. One request rather than the customer's
        call per change, so the order is never left half-edited and the customer hears
        about it once.

        A kept line keeps its snapshot — the price is the one the order was taken or paid
        at, and a line whose product has since left the catalogue may stay. An added one is
        taken at today's price under the same rule as `create_for_customer`: a
        discontinued or sold-out volume refuses the whole edit. A volume already on a kept
        line joins that line, as it does in `add_item`.

        Discounts go the way a customer's edit takes them (`_customer_changed`): the
        order's own comes off on any change, and a line's own when that line's quantity
        changed or it was removed. Lines left as they were keep theirs. The panel warns
        before saving, and the customer's message names what came off.

        A certificate line of a paid order is frozen: any change to its quantity, or its
        removal, is `CertificateLineFrozenError` (see there). Goods lines stay editable.

        `ADMIN_EDITABLE_STATUSES` only, and the status does not move: a paid order stays
        paid, and the customer is only told. `revision` is the one the panel read the
        order at — anything else is `OrderChangedError`.

        Returns the order and the edit, or None when nothing changed: a save that left the
        lines as they were is not news to send.
        """
        result = await self._session.execute(
            select(Order)
            .options(selectinload(Order.items))
            .where(Order.id == order_id)
            .with_for_update(of=Order)
            .execution_options(populate_existing=True)
        )
        order = result.scalar_one_or_none()
        if order is None:
            raise OrderNotFoundError
        if order.status not in ADMIN_EDITABLE_STATUSES:
            raise OrderNotEditableError
        if order.revision != revision:
            raise OrderChangedError
        if order.cycle_id is None and added:
            raise OrderWithoutCycleError
        if not kept.keys() <= {item.id for item in order.items}:
            raise OrderItemNotFoundError
        if order.paid_at is not None and any(
            item.product_face_value_cents is not None and kept.get(item.id) != item.quantity
            for item in order.items
        ):
            raise CertificateLineFrozenError

        quantities: dict[uuid.UUID, int] = {}
        for variant_id, quantity in added:
            quantities[variant_id] = min(
                quantities.get(variant_id, 0) + quantity, MAX_ITEM_QUANTITY
            )
        if not kept and not quantities:
            raise LastOrderItemError

        found: dict[uuid.UUID, tuple[ProductVariant, Product]] = {}
        if quantities:
            variants = await self._session.execute(
                select(ProductVariant, Product)
                .join(Product, Product.id == ProductVariant.product_id)
                .where(
                    ProductVariant.id.in_(quantities),
                    ProductVariant.deleted_at.is_(None),
                    ProductVariant.in_stock.is_(True),
                    Product.deleted_at.is_(None),
                )
                .options(selectinload(Product.images))
            )
            found = {variant.id: (variant, product) for variant, product in variants.all()}
            if found.keys() != quantities.keys():
                raise ProductNotFoundError
            _refuse_certificates(found.values())

        before = {item.id: item.quantity for item in order.items}
        for item in list(order.items):
            if item.id in kept:
                item.quantity = kept[item.id]
            else:
                clear_discount(item)
                order.items.remove(item)

        lines = {item.variant_id: item for item in order.items if item.variant_id is not None}
        for variant_id, quantity in quantities.items():
            existing = lines.get(variant_id)
            if existing is not None:
                existing.quantity = min(existing.quantity + quantity, MAX_ITEM_QUANTITY)
            else:
                variant, product = found[variant_id]
                order.items.append(_snapshot_line(product, variant, quantity))

        # Compared after the merge, not by what was sent: a volume added to a line already
        # at the ceiling leaves it as it was, and a kept line sent at its own quantity is
        # not a change either.
        changed = [
            item for item in order.items if item.id in before and item.quantity != before[item.id]
        ]
        # A new line has no id until the flush, so it is never in `before`.
        same_lines = len(order.items) == len(before) and all(
            item.id in before for item in order.items
        )
        if same_lines and not changed:
            return order, None

        lost: list[LostDiscount] = []
        order_discount = _discount_of(order)
        if order_discount is not None:
            lost.append(LostDiscount(*order_discount))
        for item in changed:
            line_discount = _discount_of(item)
            if line_discount is not None:
                lost.append(
                    LostDiscount(
                        *line_discount,
                        product_name=item.product_name,
                        product_volume_ml=item.product_volume_ml,
                        product_shade=item.product_shade,
                        product_face_value_cents=item.product_face_value_cents,
                    )
                )
            clear_discount(item)
        clear_discount(order)

        # PENDING only: from the bill on the promotions are frozen (`OrderPromotionsService`).
        await self._recount(order)
        await self._session.flush()
        # New lines went in last; read them back in `Order.items` order, as `add_item` does.
        await self._session.refresh(order, attribute_names=["items"])
        return order, AdminEdit(lost_discounts=tuple(lost))

    async def list_for_user(
        self,
        user_id: uuid.UUID,
        page: int = 1,
        page_size: int = 20,
        statuses: Collection[OrderStatus] | None = None,
    ) -> tuple[list[Order], int]:
        """One page of the customer's own orders, newest first, plus the total.

        Paginated because nothing bounded this: a customer who has ordered in every cycle
        for a year got the lot — with every line item of every order — in one response.
        The total comes back so the caller can say how much more there is (the bot's
        "…и ещё N" line, the site's pager) without asking for the rest.

        `statuses` narrows both the page and the total — they have to agree, or "…и ещё N"
        counts rows the caller has just decided not to show. None means the whole history,
        which is what the site asks for; the bot passes `OPEN_STATUSES`.
        """
        conditions = [Order.user_id == user_id]
        if statuses is not None:
            conditions.append(Order.status.in_(list(statuses)))
        total = (
            await self._session.scalar(select(func.count()).select_from(Order).where(*conditions))
            or 0
        )
        result = await self._session.execute(
            select(Order)
            .options(selectinload(Order.items))
            .where(*conditions)
            # `id` breaks the tie: `created_at` is a server default, so orders placed in
            # the same tick share it, and Postgres is free to order them differently for
            # each page — which shows one order twice and hides another entirely.
            .order_by(Order.created_at.desc(), Order.id.desc())
            .offset((page - 1) * page_size)
            .limit(page_size)
        )
        return list(result.scalars().all()), total

    async def get_for_user(
        self, user_id: uuid.UUID, order_id: uuid.UUID, *, for_update: bool = False
    ) -> Order:
        """The customer's own order, or `OrderNotFoundError`.

        `for_update` locks the row for the paths that change it. Without the lock the
        customer's cancel and the owner's confirm could each read PENDING, each pass its
        own check, and the later commit would win — a confirmed order could end up
        CANCELLED_BY_CUSTOMER for good. `update_status` takes the same lock, so the
        second of the two now waits and re-checks against what the first one wrote.
        """
        query = (
            select(Order)
            .options(selectinload(Order.items))
            .where(Order.id == order_id, Order.user_id == user_id)
        )
        if for_update:
            query = query.with_for_update(of=Order).execution_options(populate_existing=True)
        result = await self._session.execute(query)
        order = result.scalar_one_or_none()
        if order is None:
            raise OrderNotFoundError
        return order

    async def load_codes(self, orders: list[Order]) -> dict[uuid.UUID, OrderCodes]:
        """The promo code each order holds and the ones it earned, for the responses."""
        codes = await self._codes.for_orders(orders)
        # The gift certificate each order pays with rides in the same envelope.
        for order_id, certificate in (await self._redeem.for_orders(orders)).items():
            codes[order_id] = replace(codes.get(order_id) or OrderCodes(), certificate=certificate)
        return codes

    async def load_item_tags(self, orders: list[Order]) -> dict[uuid.UUID, ProductTags]:
        """Labels for every product behind these orders' lines — one query, keyed by product id.

        Batched like `load_customers`: a page of orders is twenty orders' worth of lines,
        and reading the catalog per line would be that many round trips.

        Soft-deleted products are included on purpose — their rows survive precisely so an
        order stays renderable, and the labels are as valid as the name next to them.
        """
        product_ids = {
            item.product_id
            for order in orders
            for item in order.items
            if item.product_id is not None
        }
        if not product_ids:
            return {}

        result = await self._session.execute(
            select(Product.id, Product.brand, Category.name)
            .outerjoin(Category, Category.id == Product.category_id)
            .where(Product.id.in_(product_ids))
        )
        return {
            product_id: ProductTags(brand=brand, category_name=category_name)
            for product_id, brand, category_name in result.all()
        }

    async def _cycle_clocks(self, orders: list[Order]) -> dict[uuid.UUID, _CycleClock]:
        """Where each of these orders' cycles stands right now — one query per page."""
        cycle_ids = {order.cycle_id for order in orders if order.cycle_id is not None}
        if not cycle_ids:
            return {}

        now = datetime.now(UTC)
        result = await self._session.execute(
            select(
                OrderCycle.id, OrderCycle.status, OrderCycle.deadline_at, OrderCycle.closed_at
            ).where(OrderCycle.id.in_(cycle_ids))
        )
        return {
            cycle_id: _CycleClock(
                # Closed early by the owner counts as closed: the deadline hasn't arrived,
                # but the shopping list has already been drawn up, and editing an order
                # against it now would change what the owner is out buying.
                is_open=deadline_at > now and status != CycleStatus.CLOSED,
                closed_since=closed_at if closed_at is not None else deadline_at,
            )
            for cycle_id, status, deadline_at, closed_at in result.all()
        }

    async def customer_flags(self, orders: list[Order]) -> dict[uuid.UUID, OrderFlags]:
        """What the customer may still do with each of these orders — one query per page.

        The rules live here, not in the frontend: they need the cycle's dates, which the
        order itself doesn't carry, and the API guards and the UI must agree on them.
        """
        clocks = await self._cycle_clocks(orders)
        now = datetime.now(UTC)

        flags: dict[uuid.UUID, OrderFlags] = {}
        for order in orders:
            if order.cycle_id is None:
                flags[order.id] = self._cycleless_flags(order)
                continue
            clock = clocks.get(order.cycle_id) if order.cycle_id is not None else None
            stage = (clock or _LOST_CYCLE).stage(now)
            is_pending = order.status == OrderStatus.PENDING
            # Billed but unpaid: nothing of the customer's is spent yet, so backing out
            # stays theirs to do — and the purchase window says nothing about it, since
            # the owner has already answered this order with the bill.
            is_billed = order.status == OrderStatus.AWAITING_PAYMENT

            flags[order.id] = OrderFlags(
                is_editable=is_pending and stage is PendingStage.COLLECTING,
                # Their own cancellation only: an order the owner took off is the owner's
                # to put back (CANCELLED_BY_OWNER → PENDING in `ALLOWED_TRANSITIONS`).
                # Letting the customer undo it would walk an order the owner has already
                # decided against straight back into the purchase list, silently.
                #
                # `order.items` too: an order cancelled because its last product left the
                # catalog (see `drop_product`) has nothing to come back to, and offering
                # the button would only earn a 409.
                #
                # The window is the mirror of `is_cancellable`: withdrawing an order the
                # owner has not answered has to be undoable for as long as it is doable,
                # or the one dead end is simply replaced by another one press further on.
                is_restorable=order.status == OrderStatus.CANCELLED_BY_CUSTOMER
                and stage is not PendingStage.UNFULFILLED
                and bool(order.items),
                # Both stop at UNFULFILLED. Past that the order is one the purchase went
                # by, and neither button means what it says any more: "отменить" would
                # promise the customer they are calling off something still in motion,
                # and "вернуть" would drop a months-old request into the owner's panel
                # as if it were new. What the order needs there is the shop's answer —
                # the owner is nudged for one (`stale_order_sweep`), and the page says
                # where to write meanwhile.
                is_cancellable=(is_pending and stage is not PendingStage.UNFULFILLED) or is_billed,
                pending_stage=stage if is_pending else None,
            )

        return flags

    @staticmethod
    def _cycleless_flags(order: Order) -> OrderFlags:
        """Flags of an order that belongs to no cycle (certificates bought between cycles).

        There is no clock to read: no collecting stage and no purchase window, so the
        lines never change (a further certificate is a new order), cancelling and putting
        back are open for as long as the status allows, and no stage is shown.
        """
        return OrderFlags(
            is_editable=False,
            is_restorable=order.status == OrderStatus.CANCELLED_BY_CUSTOMER and bool(order.items),
            is_cancellable=order.status in (OrderStatus.PENDING, OrderStatus.AWAITING_PAYMENT),
            pending_stage=None,
        )

    async def _flags_for(self, order: Order) -> OrderFlags:
        return (await self.customer_flags([order]))[order.id]

    async def _get_editable(
        self, user_id: uuid.UUID, order_id: uuid.UUID, revision: int | None = None
    ) -> Order:
        """The customer's order, locked, if they may still change it.

        `revision` is the one their page read the order at, for the edits that can take a
        discount off: the page warned about the discounts it could see, and one given since
        would come off without a word (`OrderChangedError`). The note touches no money and
        sends none.
        """
        order = await self.get_for_user(user_id, order_id, for_update=True)
        if not (await self._flags_for(order)).is_editable:
            raise OrderNotEditableError
        if revision is not None and order.revision != revision:
            raise OrderChangedError
        return order

    async def _get_cancellable(self, user_id: uuid.UUID, order_id: uuid.UUID) -> Order:
        """The wider gate: PENDING whatever the cycle is doing, up to `UNFULFILLED`, and
        AWAITING_PAYMENT whenever.

        Same error as editing when it refuses — from the customer's side both are "this
        request is already past the point where you decide", and the site picks the
        wording from the action, not from the code.
        """
        order = await self.get_for_user(user_id, order_id, for_update=True)
        if not (await self._flags_for(order)).is_cancellable:
            raise OrderNotEditableError
        return order

    async def _recount(self, order: Order) -> PromotionDelta:
        """The lines of an order changed: ask the promotions again, then count the total.

        The promotions are asked only while the order is PENDING — `refresh` is a no-op
        otherwise — so an edit after the bill goes out recounts the money against the
        promotions the order already holds and attaches or releases none.
        """
        delta = await self._promos.refresh(order)
        self._recalculate_total(order)
        # The certificate covers `min(balance, total)`, so it follows the total.
        await self._redeem.settle(order)
        return delta

    @staticmethod
    def _recalculate_total(order: Order) -> None:
        """Every change to the lines comes through here, so the revision moves with it.

        Discounts are re-counted with the lines against their anchors, and an amount the
        lines have shrunk is stored as what it now comes to (`settle_amounts`).
        """
        settle_amounts(order)
        order.total_cents = order_totals(order).total_cents
        order.revision = (order.revision or 0) + 1

    @staticmethod
    def _find_item(order: Order, item_id: uuid.UUID) -> OrderItem:
        for item in order.items:
            if item.id == item_id:
                return item
        raise OrderItemNotFoundError

    async def add_item(
        self,
        user_id: uuid.UUID,
        order_id: uuid.UUID,
        variant_id: uuid.UUID,
        quantity: int,
        *,
        revision: int | None = None,
    ) -> tuple[Order, DiscountLoss | None]:
        """Add a volume of a product to an order that's already been placed.

        The snapshot is taken now, from the current catalog — this line joins the order
        today, so today's price is the one the customer is agreeing to. Lines that were
        already there keep the price they were checked out with.

        `revision` is the one the customer's page read the order at (`_get_editable`); the
        router always sends it.

        The customer changing the order takes the order's discount off, and a line's own
        when the volume joins a line that had one (`_customer_changed`). Returns the order
        and what that took off, None when it took nothing.
        """
        order = await self._get_editable(user_id, order_id, revision)

        result = await self._session.execute(
            select(ProductVariant, Product)
            .join(Product, Product.id == ProductVariant.product_id)
            .where(
                ProductVariant.id == variant_id,
                ProductVariant.deleted_at.is_(None),
                ProductVariant.in_stock.is_(True),
                Product.deleted_at.is_(None),
            )
            .options(selectinload(Product.images))
        )
        row = result.first()
        if row is None:
            raise ProductNotFoundError
        variant, product = row
        _refuse_certificates([(variant, product)])

        # One line per *volume*: two volumes of one serum are two things to buy, and
        # collapsing them onto the product would put one price on both.
        existing = next((item for item in order.items if item.variant_id == variant.id), None)
        if existing is not None:
            before = existing.quantity
            # The clamp is a ceiling, not a rule worth an error — nobody means 1000 of
            # anything here.
            existing.quantity = min(existing.quantity + quantity, MAX_ITEM_QUANTITY)
            line = existing
        else:
            before = 0
            line = _snapshot_line(product, variant, quantity)
            order.items.append(line)
        loss = self._customer_changed(order, line, before, line.quantity)

        await self._recount(order)
        await self._session.flush()
        # The append put the new line last; read the lines back so the response already
        # has them in `Order.items` order instead of moving the line on the next fetch.
        await self._session.refresh(order, attribute_names=["items"])
        return order, loss

    async def set_item_quantity(
        self,
        user_id: uuid.UUID,
        order_id: uuid.UUID,
        item_id: uuid.UUID,
        quantity: int,
        *,
        revision: int | None = None,
    ) -> tuple[Order, DiscountLoss | None]:
        order = await self._get_editable(user_id, order_id, revision)
        item = self._find_item(order, item_id)
        if item.quantity == quantity:
            return order, None

        loss = self._customer_changed(order, item, item.quantity, quantity)
        item.quantity = quantity
        await self._recount(order)
        await self._session.flush()
        return order, loss

    async def remove_item(
        self,
        user_id: uuid.UUID,
        order_id: uuid.UUID,
        item_id: uuid.UUID,
        *,
        revision: int | None = None,
    ) -> tuple[Order, DiscountLoss | None]:
        order = await self._get_editable(user_id, order_id, revision)
        item = self._find_item(order, item_id)
        if len(order.items) == 1:
            raise LastOrderItemError

        loss = self._customer_changed(order, item, item.quantity, 0)
        order.items.remove(item)
        await self._recount(order)
        await self._session.flush()
        return order, loss

    async def add_promo_code(
        self, user_id: uuid.UUID, order_id: uuid.UUID, code: str, *, revision: int | None = None
    ) -> Order:
        """Put a promo code on an order that's already been placed, by checkout's own rules.

        The gate is the one every edit of the customer's has (`_get_editable`), the code is
        checked like at checkout (`resolve_code`, then the order's lines against the
        conditions), and a `PromoCodeError` leaves the order as it was. One code per order:
        another is refused until the held one is taken off. The once-per-cycle rule of an
        owner's code reads the order's own cycle.

        The lines do not change, so neither the owner's discounts come off
        (`_customer_changed` is about the composition) nor are the promotions asked again:
        the customer typed a code, and must not lose a promotion to it without a warning.
        """
        order = await self._get_editable(user_id, order_id, revision)
        if any(p.released_at is None and is_code_participation(p) for p in order.promotions):
            raise OrderHasPromoCodeError
        found = await resolve_code(
            self._session, user_id, code, cycle_id=order.cycle_id, for_update=True
        )
        if isinstance(found, PromoCode):
            await self._promos.attach_code(order, found)
        else:
            await self._promos.attach_owner_code(order, found)
        self._recalculate_total(order)
        await self._redeem.settle(order)
        await self._session.flush()
        return order

    async def remove_promo_code(
        self, user_id: uuid.UUID, order_id: uuid.UUID, *, revision: int | None = None
    ) -> Order:
        """Take the promo code off an order; it goes back to the customer.

        An order without a code is left as it is, revision included.
        """
        order = await self._get_editable(user_id, order_id, revision)
        if await self._promos.release_codes(order):
            self._recalculate_total(order)
            await self._redeem.settle(order)
            await self._session.flush()
        return order

    async def add_certificate(
        self, user_id: uuid.UUID, order_id: uuid.UUID, code: str, *, revision: int | None = None
    ) -> tuple[Order, CertificateDiscountLoss | None]:
        """Pay an order that's already been placed with a gift certificate.

        The gate is the one every edit of the customer's has (`_get_editable`); the refusals
        are `CertificateError`s (`CertificateRedemptionService.reserve`), and one leaves the
        order as it was. The customer's promo code stays. What goes: every promotion the
        order held, with its gifts, and every discount the owner gave (the order's own and
        the lines') - an order paid with a certificate gets neither. The site warns about it
        first (`preview_customer_edit` with a certificate code).

        Amount: `min(balance, total after the promo code)`, worked out once the promotions
        are gone. `total_cents` itself is never lowered: a certificate is a payment.

        Returns the order and the discounts that came off (None when there were none), for
        the owner's message after the commit, like every customer edit that takes one off.
        """
        order = await self._get_editable(user_id, order_id, revision)
        await self._redeem.reserve(order, code)
        lost: list[LostDiscount] = []
        order_discount = _discount_of(order)
        if order_discount is not None:
            lost.append(LostDiscount(kind=order_discount[0], value=order_discount[1]))
        clear_discount(order)
        for item in order.items:
            line_discount = _discount_of(item)
            if line_discount is not None:
                lost.append(
                    LostDiscount(
                        kind=line_discount[0],
                        value=line_discount[1],
                        product_name=item.product_name,
                        product_volume_ml=item.product_volume_ml,
                        product_shade=item.product_shade,
                        product_face_value_cents=item.product_face_value_cents,
                    )
                )
            clear_discount(item)
        # The reservation is in, so the promotions ask again and keep only the codes.
        await self._promos.refresh(order)
        self._recalculate_total(order)
        await self._redeem.settle(order)
        await self._session.flush()
        return order, CertificateDiscountLoss(tuple(lost)) if lost else None

    async def remove_certificate(
        self, user_id: uuid.UUID, order_id: uuid.UUID, *, revision: int | None = None
    ) -> Order:
        """Take the certificate off an order; its balance is the code's again.

        The promotions are asked again like for any PENDING order, so the ones the order
        qualifies for come back; the owner's discounts do not. An order without a
        certificate is left as it is, revision included.
        """
        order = await self._get_editable(user_id, order_id, revision)
        if await self._redeem.release(order):
            await self._recount(order)
            await self._session.flush()
        return order

    @staticmethod
    def _customer_changed(
        order: Order, item: OrderItem, quantity_before: int, quantity_after: int
    ) -> DiscountLoss | None:
        """The customer changed the order: the discounts the change touches come off whole.

        A discount is the admin's answer to the order as it stood; a composition the
        customer has since rewritten is not the one it was given on, and scaling it to the
        new one would be guessing what the admin meant. So the order's discount comes off on
        any change, and a line's when that line is the one changed (a removed line takes
        its own with it). The website says so before the change is sent. Other lines keep
        theirs — they are as the admin saw them.

        Returns what came off, for the owner: the discount was their decision, and it is
        gone without them having done anything. None when the change touched no discount.
        """
        order_discount = _discount_of(order)
        line_discount = _discount_of(item)
        clear_discount(order)
        clear_discount(item)
        if order_discount is None and line_discount is None:
            return None
        return DiscountLoss(
            product_name=item.product_name,
            product_volume_ml=item.product_volume_ml,
            product_shade=item.product_shade,
            product_face_value_cents=item.product_face_value_cents,
            quantity_before=quantity_before,
            quantity_after=quantity_after,
            order_discount=order_discount,
            line_discount=line_discount,
        )

    async def preview_customer_edit(
        self,
        user_id: uuid.UUID,
        order_id: uuid.UUID,
        *,
        revision: int,
        item_id: uuid.UUID | None,
        variant_id: uuid.UUID | None,
        quantity: int | None = None,
        certificate_code: str | None = None,
    ) -> PromotionImpact:
        """Make the customer's edit and report what it did to the promotions — **the caller
        rolls back**, nothing here is meant to be committed.

        It is the edit itself that runs (`add_item`, `set_item_quantity`, `remove_item`,
        `add_certificate`), so the answer cannot drift from what the real edit then does,
        refusals included. A certificate code asks what putting that certificate on would
        cost: the promotions it takes off, and the amount it would cover.
        """

        def held(order: Order) -> dict[uuid.UUID, str]:
            return {
                p.promotion_id: p.title
                for p in order.promotions
                if p.released_at is None and p.promotion_id is not None
            }

        order = await self.get_for_user(user_id, order_id)
        before = held(order)
        certificate_cents: int | None = None
        if certificate_code is not None:
            order, _ = await self.add_certificate(
                user_id, order_id, certificate_code, revision=revision
            )
            row = await self._redeem.live_row(order.id)
            certificate_cents = row.amount_cents if row is not None else 0
        elif quantity is None:
            raise ValueError("a line or a volume is previewed with a quantity")
        elif variant_id is not None:
            order, _ = await self.add_item(
                user_id, order_id, variant_id, quantity, revision=revision
            )
        elif item_id is not None and quantity == 0:
            order, _ = await self.remove_item(user_id, order_id, item_id, revision=revision)
        elif item_id is not None:
            order, _ = await self.set_item_quantity(
                user_id, order_id, item_id, quantity, revision=revision
            )
        after = held(order)
        return PromotionImpact(
            lost=[(key, title) for key, title in before.items() if key not in after],
            gained=[(key, title) for key, title in after.items() if key not in before],
            total_cents=order.total_cents,
            certificate_cents=certificate_cents,
        )

    async def set_discount(
        self,
        order_id: uuid.UUID,
        revision: int,
        item_id: uuid.UUID | None,
        discount: tuple[DiscountKind, int] | None,
        note: str | None,
    ) -> tuple[Order, DiscountChange | None]:
        """An admin gives a discount on one line (`item_id`) or the whole order, or takes it back.

        `discount` None removes the one there is. Setting replaces whatever the target had —
        one discount per line and one on the order, never stacked. Every discount on the
        order is then re-anchored to the sums as they stand (`anchor_discounts`): the admin
        is looking at the order now.

        Refused, with nothing changed:
        - outside `DISCOUNTABLE_STATUSES` (`OrderNotDiscountableError`), or with a receipt on
          the current bill waiting for a verdict (`OrderHasReceiptError`);
        - setting a discount (not removing one) on an order that holds a live gift
          certificate, `RESERVED` or `USED` (`OrderHasCertificateError`);
        - `revision` other than the order's (`OrderChangedError`): the admin confirmed a sum
          computed from the lines they saw;
        - an amount larger than what it is taken from (`DiscountExceedsTotalError`) — and
          the order's own amount, which a new line discount leaves less to come off, larger
          than what is left for it (`OrderDiscountNoRoomError`);
        - a discount that rounds to nothing (`DiscountRoundsToZeroError`);
        - a discount on a gift certificate line, or on the whole order when it holds
          certificates only (`LineNotDiscountableError`) — before anything is written.

        Returns the order and the change, or None when nothing changed — the same discount
        set again, or one removed that was not there, is not news to send.
        """
        result = await self._session.execute(
            select(Order)
            .options(selectinload(Order.items))
            .where(Order.id == order_id)
            .with_for_update(of=Order)
            .execution_options(populate_existing=True)
        )
        order = result.scalar_one_or_none()
        if order is None:
            raise OrderNotFoundError
        if order.status not in DISCOUNTABLE_STATUSES:
            raise OrderNotDiscountableError
        if order.revision != revision:
            raise OrderChangedError
        if order.status is OrderStatus.AWAITING_PAYMENT:
            # Imported here: the payments service imports order models, and a module-level
            # import would tie the two packages together for this one check.
            from app.payments.service import PaymentsService

            if await PaymentsService(self._session).orders_with_receipts([order.id]):
                raise OrderHasReceiptError
        # The certificate was counted on the total as it stood: a discount now would be
        # taken off money it already covers. Taking a discount back stays allowed.
        if discount is not None and await self._redeem.live_row(order.id) is not None:
            raise OrderHasCertificateError

        target: Order | OrderItem = order
        if item_id is not None:
            target = self._find_item(order, item_id)
        if discount is not None:
            if isinstance(target, OrderItem):
                if target.product_face_value_cents is not None:
                    raise LineNotDiscountableError
            elif is_certificates_only(order):
                raise LineNotDiscountableError

        kind, value = discount if discount is not None else (None, None)
        note = note if discount is not None else None
        if (target.discount_kind, target.discount_value, target.discount_note) == (
            kind,
            value,
            note,
        ):
            return order, None

        # Tried on the rows and put back on refusal: the checks need the order counted
        # with the new discount in place and every anchor moved, which is what saving does.
        holders: list[Order | OrderItem] = [order, *order.items]
        saved = [
            (h.discount_kind, h.discount_value, h.discount_note, h.discount_base_cents)
            for h in holders
        ]
        previous_total = order.total_cents
        previous = _discount_of(target)
        target.discount_kind = kind
        target.discount_value = value
        target.discount_note = note
        anchor_discounts(order)
        try:
            self._check_discounts(order, target)
        except (DiscountExceedsTotalError, OrderDiscountNoRoomError, DiscountRoundsToZeroError):
            for holder, (k, v, n, b) in zip(holders, saved, strict=True):
                holder.discount_kind = k
                holder.discount_value = v
                holder.discount_note = n
                holder.discount_base_cents = b
            raise

        self._recalculate_total(order)
        # A held certificate covers the total as it now stands (a removal raises it).
        await self._redeem.settle(order)
        await self._session.flush()
        return order, DiscountChange(
            previous_total_cents=previous_total,
            previous_kind=previous[0] if previous is not None else None,
            previous_value=previous[1] if previous is not None else None,
            kind=kind,
            value=value,
            note=note,
        )

    @staticmethod
    def _check_discounts(order: Order, target: Order | OrderItem) -> None:
        """The order, freshly anchored, holds the discounts as the admin typed them."""
        totals = order_totals(order)
        if target.discount_kind is not None:
            taken = (
                line_discount_cents(target)
                if isinstance(target, OrderItem)
                else totals.order_discount_cents
            )
            if taken == 0:
                raise DiscountRoundsToZeroError
        # Every amount, not just the target's: a line discount leaves the order's own amount
        # less to come off, and capping it silently would change a number nobody retyped.
        for item in order.items:
            if (
                item.discount_kind is DiscountKind.AMOUNT
                and item.discount_value is not None
                and line_discount_cents(item) < item.discount_value
            ):
                raise DiscountExceedsTotalError
        if (
            order.discount_kind is DiscountKind.AMOUNT
            and order.discount_value is not None
            and totals.order_discount_cents < order.discount_value
        ):
            raise DiscountExceedsTotalError if target is order else OrderDiscountNoRoomError

    async def update_note(self, user_id: uuid.UUID, order_id: uuid.UUID, note: str | None) -> Order:
        order = await self._get_editable(user_id, order_id)
        order.note = note
        await self._session.flush()
        return order

    async def cancel(self, user_id: uuid.UUID, order_id: uuid.UUID) -> Order:
        """Customer-side "delete": the owner keeps seeing the order, marked as cancelled
        *by the customer* — which is the whole difference from the owner dropping it.

        Available while the order is PENDING or AWAITING_PAYMENT, and deliberately not tied
        to the cycle the way editing is. A bill unpaid is a customer who has not committed
        any money yet, and refusing them the button would only move "я передумал" into a
        message to the owner. Nothing is bought against a PENDING order, so letting it go costs
        the owner a notification; the deadline it used to be tied to guards the purchase
        list, which a withdrawal shortens and never rewrites. Before that, an order left
        unanswered in a closed cycle had no action on it at all — the customer sat in
        front of "Ожидает подтверждения" with nothing to press.

        It ends at `PendingStage.UNFULFILLED`. An order the purchase went by is not one
        the customer is still holding up, so "я передумал" would be a claim about a
        decision that is no longer theirs to make — and it would file the shop's own
        failure to answer under the customer changing their mind, where neither the owner
        nor a later count of unfulfilled requests would ever find it again. From there
        the order is the shop's to answer.
        """
        order = await self._get_cancellable(user_id, order_id)
        was_status = order.status
        order.status = OrderStatus.CANCELLED_BY_CUSTOMER
        await self._promos.release_all(order, was_status=was_status)
        # The balance it held goes back to the certificate.
        await self._redeem.release(order, cancelled=True)
        await self._session.flush()
        return order

    async def restore(self, user_id: uuid.UUID, order_id: uuid.UUID) -> Order:
        """Undo a cancellation, for as long as making one is still possible.

        Cancelling is something the customer does to themselves, and nothing is bought
        against a cancelled order — so putting it back costs the owner nothing while the
        order is one the owner has still not answered. The window is exactly the one
        `cancel` has, ending where it ends (`PendingStage.UNFULFILLED`): a narrower one
        would turn a misclick into a dead end one press further on, and a wider one would
        let an order come back from a purchase that is long over. The order returns to
        PENDING exactly as it was: cancelling never touched the lines or their snapshot
        prices.

        Their own cancellation only. `CANCELLED_BY_OWNER` means the owner decided against
        this order — usually "не смогла достать" — and the customer quietly putting it
        back would return it to the tally and the purchase sheet with nobody told. That
        one is undone the same way it was made, from the owner's panel.
        """
        order = await self.get_for_user(user_id, order_id, for_update=True)
        if not (await self._flags_for(order)).is_restorable:
            raise OrderNotRestorableError
        # Nothing left to restore: the cancellation came from `drop_product` taking the
        # order's last line out of the catalog, and an empty PENDING order is a state
        # neither the site nor the owner's list can do anything with.
        if not order.items:
            raise OrderNotRestorableError

        order.status = OrderStatus.PENDING
        # Cancelled from AWAITING_PAYMENT, it comes back unbilled: in PENDING it is
        # repriced again, so the bill it had no longer holds, and the owner taking it
        # again sends a fresh one.
        order.confirmed_at = None
        # Back in PENDING, it asks the promotions again like any other PENDING order: the
        # ones it let go are taken again if they still hold and are still the customer's.
        # The certificate it let go is held again if it still can be.
        await self._redeem.reattach(order)
        await self._recount(order)
        await self._session.flush()
        return order

    async def delete(self, order_id: uuid.UUID) -> DeletedOrder:
        """Owner-side delete — really removes the order; items cascade with it.

        Returns what the customer has to be told, because after the commit there is
        nothing left to look it up from (see `DeletedOrder`).
        """
        order = await self._session.get(Order, order_id, with_for_update=True)
        if order is None:
            raise OrderNotFoundError
        # Deleting would orphan the live codes (`source_order_id` goes NULL) beyond the
        # owner's reach to revoke them with the order; cancelling revokes them first.
        if await self._certificates.has_active_for_order(order.id):
            raise OrderHasCertificatesError

        deleted = DeletedOrder(order_id=order.id, user_id=order.user_id, status=order.status)
        # A code reserved by this order goes back to its owner: the participation that
        # pointed at it is deleted with the order, and the code would be RESERVED for good.
        await self._promos.release_codes_of(order)
        # An unpaid order takes its reservation with it: left behind it would hold the
        # certificate's balance for good, with no order to release it. A USED row is
        # history (the money was spent) and stays, its `order_id` going NULL.
        await self._redeem.release(order)
        await self._session.delete(order)
        return deleted

    async def _pending_orders_with(self, product_id: uuid.UUID) -> list[Order]:
        """Orders still awaiting confirmation that contain the product."""
        return await self._pending_orders_with_any([product_id])

    async def _pending_orders_with_variants(self, variant_ids: Sequence[uuid.UUID]) -> list[Order]:
        """Orders still awaiting confirmation that contain any of these volumes.

        The variant-keyed twin of `_pending_orders_with_any`, and the same shape for the
        same reasons — see it for why the subquery, the chunking and the sort are what
        they are. Kept apart rather than parameterised because the two callers mean
        different things: a price moves on one volume, a soft-delete takes the whole
        product off every list.
        """
        found: dict[uuid.UUID, Order] = {}

        for start in range(0, len(variant_ids), _PRODUCT_CHUNK):
            chunk = variant_ids[start : start + _PRODUCT_CHUNK]
            result = await self._session.execute(
                select(Order)
                .options(selectinload(Order.items))
                .where(
                    Order.status == OrderStatus.PENDING,
                    Order.id.in_(select(OrderItem.order_id).where(OrderItem.variant_id.in_(chunk))),
                )
                .order_by(Order.id)
                .with_for_update(of=Order)
                .execution_options(populate_existing=True)
            )
            for order in result.scalars().all():
                found.setdefault(order.id, order)

        return sorted(found.values(), key=lambda order: order.created_at, reverse=True)

    async def _pending_orders_with_any(self, product_ids: Sequence[uuid.UUID]) -> list[Order]:
        """Orders still awaiting confirmation that contain any of these products.

        PENDING only, whatever cycle they belong to: past that status the owner has
        already bought against the list, and a catalog edit made afterwards must not
        rewrite what was agreed. A subquery rather than a join so `selectinload` still
        gets whole orders — the totals are recomputed from *all* of their lines.

        Takes a set rather than one id because a price list reprices in bulk: asking per
        product turned one import into a query per changed row, on the event loop this
        process shares with the bot and the scheduler. Chunked, since the same file may
        carry thousands of them and one enormous `IN` is its own kind of problem.

        Locks the orders it returns, like every other path that rewrites an order's lines
        (`get_for_user(for_update=True)`, `edit_by_admin`). Without it a customer's or the
        owner's edit committed between this read and the flush is overwritten: the total
        is summed from the stale lines and `revision` lands where the edit already put it,
        so the panel's next draft passes a check it should fail. Same query, no extra round
        trip — the cost is that an edit of one of these orders waits for the catalogue
        change to commit. Postgres re-checks the PENDING filter on a row it waited for, so
        an order confirmed or cancelled meanwhile drops out instead of being repriced.
        Locked in id order within a chunk, so two bulk changes take shared rows in one order.
        """
        found: dict[uuid.UUID, Order] = {}

        for start in range(0, len(product_ids), _PRODUCT_CHUNK):
            chunk = product_ids[start : start + _PRODUCT_CHUNK]
            result = await self._session.execute(
                select(Order)
                .options(selectinload(Order.items))
                .where(
                    Order.status == OrderStatus.PENDING,
                    Order.id.in_(select(OrderItem.order_id).where(OrderItem.product_id.in_(chunk))),
                )
                .order_by(Order.id)
                .with_for_update(of=Order)
                .execution_options(populate_existing=True)
            )
            for order in result.scalars().all():
                found.setdefault(order.id, order)

        # Newest first, like every other listing: the notification that follows lists the
        # affected orders, and it should read in the order the customer's own order list
        # shows them. Sorted here rather than in SQL — an order may come back from any
        # chunk, so per-query ordering would not survive the merge.
        return sorted(found.values(), key=lambda order: order.created_at, reverse=True)

    async def reprice_variant(
        self, variant_id: uuid.UUID, price_cents: int
    ) -> list[OrderPriceChange]:
        """Pulls one catalog price change through every order still awaiting confirmation."""
        return await self.reprice_variants({variant_id: price_cents})

    async def reprice_variants(self, prices: Mapping[uuid.UUID, int]) -> list[OrderPriceChange]:
        """Pulls catalog price changes through every order still awaiting confirmation.

        Lines are snapshots on purpose (`OrderItem` denormalises name and price at
        checkout), and that stays true for everything the owner has already confirmed.
        But while an order is PENDING nothing has been bought yet, and the owner charging one
        price while the customer's order shows another is the worse inconsistency.

        Whole map at once rather than a call per product: the hand-edit path moves one
        price, but a price list moves thousands, and one round trip each is not a shape
        this process can carry.

        Returns what each affected customer has to be told; the caller commits first and
        notifies after (see `app/telegram/notify.py`).
        """
        if not prices:
            return []

        changes: list[OrderPriceChange] = []

        for order in await self._pending_orders_with_variants(list(prices)):
            # Applied first, totalled after: one order may hold several repriced lines,
            # and every notice about it has to quote the same final total — the one the
            # customer will see on the site.
            repriced: list[tuple[OrderItem, int]] = []

            for item in order.items:
                # A line whose variant row is gone keeps the price it was bought at —
                # there is no catalog entry left to pull a new one from.
                if item.variant_id is None:
                    continue

                # A gift certificate is paid at its face value, which is never edited
                # (`certificate_face_value_immutable`): its line is not repriced even if a
                # caller names its variant.
                if item.product_face_value_cents is not None:
                    continue

                price_cents = prices.get(item.variant_id)
                if price_cents is None or item.product_price_cents == price_cents:
                    continue

                repriced.append((item, item.product_price_cents))
                item.product_price_cents = price_cents

            if not repriced:
                continue

            await self._recount(order)
            changes.extend(
                OrderPriceChange(
                    order_id=order.id,
                    user_id=order.user_id,
                    product_name=item.product_name,
                    product_volume_ml=item.product_volume_ml,
                    product_shade=item.product_shade,
                    product_face_value_cents=item.product_face_value_cents,
                    old_price_cents=old_price_cents,
                    new_price_cents=item.product_price_cents,
                    total_cents=order.total_cents,
                )
                for item, old_price_cents in repriced
            )

        if changes:
            await self._session.flush()
        return changes

    async def rename_variants(self, shades: Mapping[uuid.UUID, str | None]) -> None:
        """Pulls a renamed shade through every order still awaiting confirmation.

        The same reasoning as `reprice_variants`: a PENDING order has bought nothing yet,
        so its lines follow the catalogue, while a confirmed one keeps what was agreed. A
        rename keeps the variant (`ProductService._apply_specs` matches it by id), so the
        customer's cart already shows the new name — and without this the bill, the bot
        and the purchase list would go on quoting the old one, the purchase list even
        splitting "Rosee" and "Rose" into two lines of one tube.

        No notice: the customer chose the same tube, and a corrected spelling is not news.
        """
        if not shades:
            return

        changed = False
        for order in await self._pending_orders_with_variants(list(shades)):
            for item in order.items:
                if item.variant_id is None or item.variant_id not in shades:
                    continue
                # A certificate variant has no shade to rename.
                if item.product_face_value_cents is not None:
                    continue
                shade = shades[item.variant_id]
                if item.product_shade != shade:
                    item.product_shade = shade
                    changed = True

        if changed:
            await self._session.flush()

    async def drop_product(self, product_id: uuid.UUID) -> list[OrderItemDrop]:
        """Takes a product out of every order still awaiting confirmation.

        Follows a soft-delete in the catalog: the owner isn't going to buy the thing, so
        leaving the line in would have them reconciling a list they can't fulfil.
        Confirmed and later orders keep their lines — those are a record of what was
        agreed, and the product row itself survives the soft-delete to back them.

        An order left with no lines is cancelled rather than kept at zero: an empty order
        is not something the customer can act on, and the site has no state for it.
        """
        return await self._drop_lines(
            await self._pending_orders_with(product_id),
            lambda item: item.product_id == product_id,
        )

    async def drop_variants(self, variant_ids: Sequence[uuid.UUID]) -> list[OrderItemDrop]:
        """Takes single volumes out of every order still awaiting confirmation.

        The variant-keyed twin of `drop_product`, and the same news for the customer: the
        owner has stopped selling the 30 ml, so an order waiting for an answer cannot be
        answered with one. Only the lines for these volumes go — the 50 ml of the same
        product stays, which is exactly why this is not `drop_product` with extra steps.

        Without it a withdrawn volume sat in pending orders forever: the cart dropped it
        silently, the storefront stopped offering it, and the owner was left reconciling
        a line for something no longer on the shelf.
        """
        if not variant_ids:
            return []

        wanted = set(variant_ids)
        return await self._drop_lines(
            await self._pending_orders_with_variants(list(wanted)),
            lambda item: item.variant_id in wanted,
        )

    async def _drop_lines(
        self, orders: list[Order], matches: Callable[[OrderItem], bool]
    ) -> list[OrderItemDrop]:
        """The half `drop_product` and `drop_variants` share: remove, retotal, cancel.

        Which lines go is the callers' difference and their only one — everything after
        that ("an emptied order is cancelled, and every dropped line is news") is the
        same rule whether the owner took away a product or one of its volumes.
        """
        drops: list[OrderItemDrop] = []

        for order in orders:
            dropped = [item for item in order.items if matches(item)]
            if not dropped:
                continue

            for item in dropped:
                order.items.remove(item)

            is_cancelled = not order.items
            if is_cancelled:
                # The owner's doing, even though nobody pressed "cancel": they took the
                # product out of the catalog, and the order went with it.
                was_status = order.status
                order.status = OrderStatus.CANCELLED_BY_OWNER
                # The lines went, so the revision moves, as with any change to them. A bill
                # (or a paid order) keeps its total: it is the sum that was billed, and
                # emptying the lines does not rewrite it — only a PENDING order is re-counted.
                if was_status is OrderStatus.PENDING:
                    self._recalculate_total(order)
                else:
                    order.revision = (order.revision or 0) + 1
                await self._promos.release_all(order, was_status=was_status)
                await self._redeem.release(order, cancelled=True)
            else:
                await self._recount(order)

            drops.extend(
                OrderItemDrop(
                    order_id=order.id,
                    user_id=order.user_id,
                    product_name=item.product_name,
                    product_volume_ml=item.product_volume_ml,
                    product_shade=item.product_shade,
                    product_face_value_cents=item.product_face_value_cents,
                    total_cents=order.total_cents,
                    is_cancelled=is_cancelled,
                )
                for item in dropped
            )

        if drops:
            await self._session.flush()
        return drops

    def _admin_query(
        self,
        cycle_id: uuid.UUID | None,
        status: OrderStatus | None,
        without_cycle: bool = False,
    ) -> Select[tuple[Order]]:
        # Tie broken by id, for the same reason the customer listing breaks it: this
        # query is paginated, and equal timestamps otherwise make the page boundary
        # arbitrary. The export reads the same ordering and simply benefits from it.
        query = (
            select(Order)
            .options(selectinload(Order.items))
            .order_by(Order.created_at.desc(), Order.id.desc())
        )
        if cycle_id is not None:
            query = query.where(Order.cycle_id == cycle_id)
        if without_cycle:
            query = query.where(Order.cycle_id.is_(None))
        if status is not None:
            query = query.where(Order.status == status)
        return query

    async def list_admin(
        self,
        cycle_id: uuid.UUID | None,
        status: OrderStatus | None = None,
        *,
        without_cycle: bool = False,
    ) -> list[Order]:
        """Unpaginated admin listing — the Excel export needs every matching order.

        `without_cycle` narrows it to the orders that belong to no cycle; combined with
        `cycle_id` it matches nothing, and the routers refuse that pair up front.
        """
        result = await self._session.execute(self._admin_query(cycle_id, status, without_cycle))
        return list(result.scalars().all())

    async def admin_summary(
        self,
        cycle_id: uuid.UUID | None,
        status: OrderStatus | None,
        *,
        without_cycle: bool = False,
    ) -> tuple[int, int]:
        """Unit count and money total across every order the admin filters match.

        Same scope as the listing and the export, cancelled orders included when the
        status filter lets them in — the footer has to add up to what the table and the
        sheet show. Two aggregates rather than one join: summing `Order.total_cents`
        over a join with its items would count each order once per line.
        """
        filters = []
        if cycle_id is not None:
            filters.append(Order.cycle_id == cycle_id)
        if without_cycle:
            filters.append(Order.cycle_id.is_(None))
        if status is not None:
            filters.append(Order.status == status)

        total_cents = await self._session.scalar(
            select(func.coalesce(func.sum(Order.total_cents), 0)).where(*filters)
        )
        item_count = await self._session.scalar(
            select(func.coalesce(func.sum(OrderItem.quantity), 0))
            .join(Order, Order.id == OrderItem.order_id)
            .where(*filters)
        )
        return int(item_count or 0), int(total_cents or 0)

    async def list_admin_page(
        self,
        cycle_id: uuid.UUID | None,
        status: OrderStatus | None,
        page: int,
        page_size: int,
        *,
        without_cycle: bool = False,
    ) -> tuple[list[Order], int]:
        query = self._admin_query(cycle_id, status, without_cycle)
        total = (
            await self._session.scalar(
                select(func.count()).select_from(
                    self._admin_query(cycle_id, status, without_cycle).order_by(None).subquery()
                )
            )
            or 0
        )

        result = await self._session.execute(query.offset((page - 1) * page_size).limit(page_size))
        return list(result.scalars().all()), total

    async def load_customers(self, orders: list[Order]) -> dict[uuid.UUID, User]:
        """Batch-load the users behind a set of orders (one query, not one per order).

        An erased account is not among them, like everywhere a profile is read
        (`UsersService.get`, `recipients.get_users`): an order outlives the person who
        placed it, and the row left behind holds a placeholder name and a filled-in phone
        that exist precisely so nobody reads them back. The map simply has no entry for
        that order's `user_id`, and the caller draws a dash — which is the same thing it
        already does for an id it cannot find.
        """
        user_ids = {order.user_id for order in orders}
        if not user_ids:
            return {}

        result = await self._session.execute(
            select(User).where(User.id.in_(user_ids), User.deleted_at.is_(None))
        )
        return {user.id: user for user in result.scalars().all()}

    async def load_creators(self, orders: list[Order]) -> dict[uuid.UUID, User]:
        """The admins who placed any of these orders for their customers, by id.

        Most pages have none — checkout leaves `created_by_id` empty — and then there is
        no query at all. An erased account is left out as in `load_customers`; the order
        still says it came from the panel, it just cannot say from whom.
        """
        creator_ids = {order.created_by_id for order in orders if order.created_by_id is not None}
        if not creator_ids:
            return {}

        result = await self._session.execute(
            select(User).where(User.id.in_(creator_ids), User.deleted_at.is_(None))
        )
        return {user.id: user for user in result.scalars().all()}

    async def _fully_covered(self, order: Order) -> bool:
        """The order holds a certificate that pays all of it: nothing to transfer.

        A reservation is never above the total (`settle`), so it is equal to it. An order
        with no total (every line gone) is not "covered" - it has no bill to skip either.
        """
        row = await self._redeem.live_row(order.id)
        return (
            row is not None
            and row.status is OrderCertificateStatus.RESERVED
            and order.total_cents > 0
            and row.amount_cents >= order.total_cents
        )

    async def update_status(
        self, order_id: uuid.UUID, new_status: OrderStatus
    ) -> tuple[Order, bool]:
        """Returns the order and whether the status actually moved.

        An order a gift certificate pays in full goes straight from PENDING to CONFIRMED
        (paid, no bill, no receipt) when the owner accepts it, whether they pressed
        «Принять» (AWAITING_PAYMENT) or named CONFIRMED; `paid_now` tells the caller.

        The owner's UI lets them press the status they're already on, and re-sending
        "готова к выдаче" to the customer every time they do would train them to ignore
        the bot. Only the service can tell — the caller never sees the previous value.
        """
        # Locked for the same race `get_for_user(for_update=True)` closes from the
        # customer's side: the transition check below must see the committed status.
        result = await self._session.execute(
            select(Order)
            .options(selectinload(Order.items))
            .where(Order.id == order_id)
            .with_for_update(of=Order)
            .execution_options(populate_existing=True)
        )
        order = result.scalar_one_or_none()
        if order is None:
            raise OrderNotFoundError

        if new_status is OrderStatus.CANCELLED_BY_CUSTOMER:
            raise StatusNotAssignableError

        self.paid_now = False
        self.paid_by_certificate = False
        if order.status is OrderStatus.PENDING and new_status in (
            OrderStatus.AWAITING_PAYMENT,
            OrderStatus.CONFIRMED,
        ):
            # Last chance to bring the certificate to what the order costs: past this
            # point the amount is frozen (`settle` is a no-op beyond PENDING). Once only,
            # right before the bill or the payment, whichever the owner pressed.
            await self._redeem.settle(order)
            covered = await self._fully_covered(order)
            if new_status is OrderStatus.AWAITING_PAYMENT and covered:
                # «Принять» on an order the certificate pays whole: no bill, no receipt.
                new_status = OrderStatus.CONFIRMED
            elif new_status is OrderStatus.CONFIRMED and not covered:
                # PENDING → CONFIRMED exists for the covered order alone; any other goes
                # through the bill.
                raise StatusTransitionError

        # Re-pressing the current status is not a transition and stays allowed: the UI
        # shows it next to the assignable ones, and refusing it would turn a harmless
        # tap into an error message.
        allowed = ALLOWED_TRANSITIONS[order.status]
        if order.status is OrderStatus.COMPLETED and is_certificates_only(order):
            # Nothing was handed over, so the owner can still take it back (the payment
            # that finished it may have been a mistake).
            allowed = allowed | {OrderStatus.CANCELLED_BY_OWNER}
        if new_status is not order.status and new_status not in allowed:
            raise StatusTransitionError

        # The owner undoing their cancellation on an order that `drop_product` emptied:
        # every line's product left the catalog, so there is nothing to bring back and an
        # empty PENDING order is a state neither the site nor the purchase sheet can do
        # anything with. Same refusal the customer's own restore gives, for the same reason.
        if new_status is OrderStatus.PENDING and not order.items:
            raise StatusTransitionError

        changed = order.status != new_status
        was_status = order.status
        order.status = new_status
        self.issued_codes = []
        self.issued_certificates = []
        if changed and new_status is OrderStatus.AWAITING_PAYMENT:
            order.confirmed_at = datetime.now(UTC)
        if changed and new_status is OrderStatus.CONFIRMED and order.paid_at is None:
            # Marked paid by hand: the money came some other way than a receipt in the bot.
            order.paid_at = datetime.now(UTC)
            self.paid_now = True
            self.paid_by_certificate = was_status is OrderStatus.PENDING
            # The code it used is spent, and the codes it earns are issued.
            await self._redeem.mark_used(order)
            self.issued_codes = await self._codes.on_paid(order)
            self.issued_certificates = await self._certificates.on_paid(order)
        if new_status is OrderStatus.PENDING:
            # Back in PENDING the order is repriced and loses lines like any other, so a
            # payment taken against its old total no longer covers it. Taking it again
            # sends a fresh bill, and the owner settles the earlier money with the customer.
            order.paid_at = None
            order.confirmed_at = None
        if changed and new_status in CANCELLED_STATUSES:
            await self._promos.release_all(order, was_status=was_status)
            # Withdrawn for good, a paid order too: the certificate is given back.
            await self._redeem.release(order, cancelled=True)
        if changed and (new_status in CANCELLED_STATUSES or new_status is OrderStatus.PENDING):
            # The order stops being paid: its unused certificates are taken back. A partly
            # spent one (`CertificatePartiallyUsedError`) refuses the whole transition: both
            # callers drop the session without committing, so the writes above vanish and
            # no notification is queued before the raise. Last on purpose - lock order is
            # orders first, certificate last, never an order after a certificate. Keyed on
            # the order, not on `paid_at` or the old status: a repeat finds nothing live.
            await self._certificates.on_unpaid(order)
        if changed and new_status is OrderStatus.PENDING:
            # Undoing the owner's cancellation: the code the cancel gave back is taken
            # again if it is still free and valid, then the promotions are asked again.
            await self._promos.reattach_codes(order)
            # The certificate likewise (a paid order's spent one included): held again if
            # it is still active, unexpired and has the balance, otherwise dropped. The
            # recount settles the amount to the new total and asks the promotions again.
            await self._redeem.reattach(order)
            await self._recount(order)
        await self._session.flush()
        return order, changed
