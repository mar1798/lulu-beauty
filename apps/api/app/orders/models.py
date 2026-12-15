import enum
import uuid
from datetime import datetime, timedelta
from typing import TYPE_CHECKING, Any

from sqlalchemy import (
    BigInteger,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    select,
    text,
)
from sqlalchemy import Enum as SAEnum
from sqlalchemy.orm import Mapped, mapped_column, relationship
from sqlalchemy.sql.elements import ColumnElement

from app.common.mixins import TimestampMixin, UUIDPrimaryKeyMixin
from app.db import Base

if TYPE_CHECKING:
    from app.promotions.models import OrderGift, OrderPromotion


class OrderStatus(enum.StrEnum):
    PENDING = "PENDING"
    # The owner took the order and the bill went out; the money hasn't come in yet.
    AWAITING_PAYMENT = "AWAITING_PAYMENT"
    # Paid for: the owner accepted a receipt, or marked the payment in the panel.
    CONFIRMED = "CONFIRMED"
    READY = "READY"
    COMPLETED = "COMPLETED"
    # Cancellation says who did it. One CANCELLED left both sides guessing: the customer
    # couldn't tell "я передумал" from "владелец не смог достать", and the owner couldn't
    # tell an order they'd dropped themselves from one that walked away.
    CANCELLED_BY_CUSTOMER = "CANCELLED_BY_CUSTOMER"
    CANCELLED_BY_OWNER = "CANCELLED_BY_OWNER"


# Everything that means "this order is off". Membership, not equality, is the test —
# a cancelled order is cancelled whoever ended it.
CANCELLED_STATUSES = frozenset({OrderStatus.CANCELLED_BY_CUSTOMER, OrderStatus.CANCELLED_BY_OWNER})

# Everything the customer is still waiting on. The complement of "off" plus COMPLETED:
# a handed-over order is as finished as a cancelled one, it just ended well. Used where
# a short list has room only for what still needs the person's attention (the bot's
# "Мои заявки"), never on the site — there the full history is the point.
OPEN_STATUSES = frozenset(
    {
        OrderStatus.PENDING,
        OrderStatus.AWAITING_PAYMENT,
        OrderStatus.CONFIRMED,
        OrderStatus.READY,
    }
)

# Where the customer is asked to pay and may send a receipt: taking the order is the
# message that carries the amount and the requisites, and the money moves it on to
# CONFIRMED. PENDING has nothing to pay for yet — its total still moves with the catalog
# price — and from CONFIRMED on the order is paid for.
PAYABLE_STATUSES = frozenset({OrderStatus.AWAITING_PAYMENT})

# Where the owner may still change what an order holds (`OrdersService.edit_by_admin`).
# Up to and including the payment: the goods are bought against these, and a line the
# shop could not get, or one the customer asked to add, is corrected here. From READY on
# the goods are on the shelf or handed over, and a cancelled order is the record of one
# that is off — those stay as they are. The status itself never moves on an edit, and
# nothing is asked of the customer: they are told the new composition and that is all.
ADMIN_EDITABLE_STATUSES = frozenset(
    {OrderStatus.PENDING, OrderStatus.AWAITING_PAYMENT, OrderStatus.CONFIRMED}
)

# Where an admin may give or take back a discount (`OrdersService.set_discount`). Narrower
# than the editable set on purpose: a discount changes nothing but the money, and once the
# order is paid the money has already moved — a discount there would be a refund the
# shop promises in a bot message and settles by hand. Up to the payment the customer
# simply pays the new sum.
DISCOUNTABLE_STATUSES = frozenset({OrderStatus.PENDING, OrderStatus.AWAITING_PAYMENT})


# A percent discount is whole percent, 1-100. Lives here, next to `DiscountKind`, because the
# promotions rules and the order arithmetic both read it and neither may import the other.
MAX_DISCOUNT_PERCENT = 100


class DiscountKind(enum.StrEnum):
    """How a discount's value reads: a share of the price, or a sum off it."""

    # `discount_value` is whole percent, 1–100.
    PERCENT = "PERCENT"
    # `discount_value` is cents off — never more than what it is taken from.
    AMOUNT = "AMOUNT"


# Where an order may go from where it is. The owner's panel used to accept any target at
# all, so a promise about an order — "подтверждена", "готова к выдаче" — could be made
# about one the customer had already withdrawn, and a finished order could be walked back
# into the purchase list.
#
# Cancelling stays available from every live status: it is the answer to "не смогла
# достать", which can happen at any point up to handover.
#
# AWAITING_PAYMENT → CONFIRMED is the payment. Accepting a receipt in the bot makes it
# (`PaymentsService.review`); the owner makes it by hand from the panel when the money
# came some other way. Nothing reaches READY unpaid.
#
# A cancellation is undone by whoever made it, and by nobody else. The owner's own goes
# back to PENDING from here; the customer's is theirs to take back, through
# `OrdersService.restore`, and never appears in this table — the owner reviving an order
# the customer withdrew would put them back in a queue they chose to leave. COMPLETED
# leads nowhere: it is a statement about goods already handed over. The one exception
# is an order of certificates only, which `OrdersService.update_status` lets the owner
# cancel (→ CANCELLED_BY_OWNER, then PENDING): nothing physical was handed over, and
# that exception is deliberately not in this table.
ALLOWED_TRANSITIONS: dict[OrderStatus, frozenset[OrderStatus]] = {
    # PENDING → CONFIRMED is for an order a gift certificate pays in full: «Принять» takes it
    # straight to paid, with no bill. `OrdersService.update_status` refuses it for any other.
    OrderStatus.PENDING: frozenset(
        {OrderStatus.AWAITING_PAYMENT, OrderStatus.CONFIRMED, OrderStatus.CANCELLED_BY_OWNER}
    ),
    OrderStatus.AWAITING_PAYMENT: frozenset(
        {OrderStatus.CONFIRMED, OrderStatus.CANCELLED_BY_OWNER}
    ),
    OrderStatus.CONFIRMED: frozenset({OrderStatus.READY, OrderStatus.CANCELLED_BY_OWNER}),
    OrderStatus.READY: frozenset({OrderStatus.COMPLETED, OrderStatus.CANCELLED_BY_OWNER}),
    OrderStatus.COMPLETED: frozenset(),
    OrderStatus.CANCELLED_BY_CUSTOMER: frozenset(),
    OrderStatus.CANCELLED_BY_OWNER: frozenset({OrderStatus.PENDING}),
}


class PendingStage(enum.StrEnum):
    """Where a PENDING order stands against the cycle's clock.

    `PENDING` says one thing only — nothing has been bought against this order yet — and
    that single word covered two situations the customer reads very differently: an order
    in a cycle still collecting, which they may still rewrite, and one in a cycle that
    closed weeks ago, which they could neither change nor understand. The badge stayed
    "Ожидает подтверждения" for both and the page went silent for the second.

    The stage is not a status and never reaches the database: it is derived from the
    cycle behind the order, so it moves on its own as time passes and no sweep has to
    walk the table to keep it true. Only the copy branches on it — every rule about what
    the customer may *do* still hangs off the status.
    """

    # The cycle is still collecting: the order is editable, like it was at checkout.
    COLLECTING = "COLLECTING"
    # The cycle closed and the owner is out buying against the list this order is on.
    PURCHASING = "PURCHASING"
    # Past the shopping window, still unanswered. Nothing is wrong yet — a supplier can
    # be slow — but the shop owes the customer a word, and the page says so.
    DELAYED = "DELAYED"
    # Long past it. In practice this order was never taken into the purchase: saying so
    # is honest, and leaving it saying "ожидает подтверждения" is not.
    UNFULFILLED = "UNFULFILLED"


# How long after a cycle closes the owner is normally still buying. Measured from
# `closed_at` — the cycle's own deadline is when it stopped taking orders, and the
# shopping starts there, so counting from the deadline would be counting the wrong thing
# for a cycle the owner closed early.
PURCHASE_WINDOW = timedelta(days=5)

# When an order still sitting in PENDING stops being "slow" and starts being one that
# never made it into the purchase. Deliberately a good deal wider than the window above:
# the first number is what the shop aims for, this one is what it admits to.
UNFULFILLED_AFTER = timedelta(days=10)

# How long after a cycle closes the owner may still put an order into it on a customer's
# behalf — someone who missed the deadline while the shopping is still going on. Kept
# inside `PURCHASE_WINDOW` on purpose: an order added later would greet its customer with
# "Закупка идёт дольше обычного" on the day it was made.
ADMIN_ORDER_WINDOW = timedelta(days=3)


class Order(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    __tablename__ = "orders"
    # Every listing of orders — the owner's, the customer's, the export — is newest-first,
    # and the owner's is usually narrowed to one cycle. Without these the admin table sorted
    # the entire orders table on each page request.
    __table_args__ = (
        Index("ix_orders_created_at", text("created_at DESC")),
        Index("ix_orders_cycle_created", "cycle_id", text("created_at DESC")),
        UniqueConstraint("request_id", name="uq_orders_request_id"),
    )

    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True
    )
    # NULL: a gift-certificate request placed while no cycle was open.
    cycle_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("order_cycles.id", ondelete="CASCADE"), index=True
    )
    status: Mapped[OrderStatus] = mapped_column(
        SAEnum(OrderStatus, name="order_status"), default=OrderStatus.PENDING
    )
    # 64-bit, unlike the per-line columns: this one is a sum. A single line stays inside
    # int4 because MAX_PRICE_CENTS is set just under it, but MAX_PRICE_CENTS × quantity —
    # let alone across lines — passes it easily, and the overflow landed as a 500 at flush
    # on checkout, with no way for the customer to get past it.
    total_cents: Mapped[int] = mapped_column(BigInteger)
    note: Mapped[str | None] = mapped_column(Text)
    # When the order went AWAITING_PAYMENT → CONFIRMED: the owner pressed «Оплата
    # получена» under a receipt, or marked the payment in the panel. The status says
    # whether the order is paid; this says when, and survives READY and COMPLETED.
    paid_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # The last time the order went PENDING → AWAITING_PAYMENT, i.e. when its bill went
    # out. Named for the time that step was itself called confirmation. The bot offers
    # only recently billed orders when it has to ask which one a receipt pays for;
    # `created_at` would not do, since a cycle collects for weeks before any of its
    # orders is taken.
    confirmed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # The admin who placed this order for its customer (`OrdersService.create_for_customer`);
    # NULL for the customer's own checkout. With several admins, "where did this заявка
    # come from" otherwise has no answer. SET NULL rather than CASCADE: the order is the
    # customer's, and it outlives whoever typed it in.
    created_by_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL")
    )
    # The key the admin panel sends with an order it places (one per draft), unique so a
    # retry — a double click, a resend after a dropped response — finds the order it
    # already made instead of making a second one. Checkout needs none: the cart row is
    # its key. NULL for every checkout, and Postgres lets NULLs repeat under UNIQUE.
    request_id: Mapped[uuid.UUID | None] = mapped_column()
    # Moves on every change to the lines (`OrdersService._recalculate_total`). The admin
    # panel sends back the one it opened its edit with, so a draft built on lines the
    # customer, a catalogue edit or another admin has since changed is refused instead of
    # quietly writing over them. `updated_at` would not do: a change that leaves the total
    # where it was never touches the order row.
    revision: Mapped[int] = mapped_column(Integer, default=0, server_default=text("0"))
    # A discount on the whole order, given by an admin from the panel (`set_discount`).
    # Stored as the admin set it — kind and value — with the sum it was taken from
    # (`discount_base_cents`), rather than as cents: the cents are computed in
    # `app/orders/discounts.py` each time the total is, and only the total is stored. A
    # PENDING order still changes under the customer's hand and the catalogue's, and
    # against that anchor the discount can shrink with it but never grow. Taken off what is
    # left after the lines' own discounts. NULL together when there is no discount.
    discount_kind: Mapped[DiscountKind | None] = mapped_column(
        SAEnum(DiscountKind, name="discount_kind")
    )
    discount_value: Mapped[int | None] = mapped_column(BigInteger)
    # What the discount was taken from when an admin last set it or edited the order —
    # its anchor (`app/orders/discounts.py`). Against it a customer's edit or a catalogue
    # change can only shrink the discount, never grow it. NULL with no discount.
    discount_base_cents: Mapped[int | None] = mapped_column(BigInteger)
    # Why the discount was given, in the admin's words. The customer is shown it too —
    # in the bot message and on the order page — so it is written to them.
    discount_note: Mapped[str | None] = mapped_column(Text)

    items: Mapped[list["OrderItem"]] = relationship(
        back_populates="order", cascade="all, delete-orphan", order_by=lambda: _item_order()
    )
    # The promotions this order took part in, released ones included as history, and the
    # gifts going out with it (`app/promotions/models.py`). Loaded with the order — every
    # response draws them, and `order_totals` reads the live ones — and left to the
    # database to cascade on delete.
    promotions: Mapped[list["OrderPromotion"]] = relationship(
        lazy="selectin",
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by=lambda: _promotion_order(),
    )
    gifts: Mapped[list["OrderGift"]] = relationship(
        lazy="selectin",
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by=lambda: _gift_order(),
    )


class OrderItem(UUIDPrimaryKeyMixin, Base):
    __tablename__ = "order_items"

    order_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("orders.id", ondelete="CASCADE"), index=True
    )
    product_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("products.id", ondelete="SET NULL"), index=True
    )
    # Which volume was ordered. Nullable for the same reason product_id is — the row
    # outlives what it points at — and, like it, the line stays readable without it
    # because product_volume_ml below is a snapshot.
    variant_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("product_variants.id", ondelete="SET NULL"), index=True
    )
    product_name: Mapped[str] = mapped_column(String(255))
    # Snapshotted alongside name/price so an order stays renderable (thumbnail + link to the
    # catalog page) after the product is edited or soft-deleted — product_id goes NULL then.
    product_slug: Mapped[str] = mapped_column(String(255), default="")
    product_image_url: Mapped[str | None] = mapped_column(String(2048))
    product_price_cents: Mapped[int] = mapped_column(Integer)
    # Snapshotted rather than read from the catalog with the other labels (brand,
    # category — see `OrdersService._product_tags`). Those describe the product and are
    # the same for every line of it; the volume is the thing the customer *chose*, and
    # once a product has several, the product row no longer knows which one this was.
    product_volume_ml: Mapped[int | None] = mapped_column(Integer)
    # The shade, snapshotted for the same reason as the volume: it is the other half of
    # what the customer chose, and "Помада Velvet" alone does not say which one to buy.
    product_shade: Mapped[str | None] = mapped_column(String(64))
    # A certificate line's face value, snapshotted like the volume: the variant may be
    # withdrawn, and "Подарочный сертификат" alone does not say which one was ordered.
    # NULL for goods.
    product_face_value_cents: Mapped[int | None] = mapped_column(Integer)
    quantity: Mapped[int] = mapped_column(Integer)
    # A discount on this line alone, like the order's own above: kind and value as the
    # admin set them, computed against price × quantity every time the total is. An
    # amount is off the whole line, not per unit. NULL together when there is none.
    discount_kind: Mapped[DiscountKind | None] = mapped_column(
        SAEnum(DiscountKind, name="discount_kind")
    )
    discount_value: Mapped[int | None] = mapped_column(BigInteger)
    # The line's price × quantity when an admin last anchored the discount, as on `Order`.
    discount_base_cents: Mapped[int | None] = mapped_column(BigInteger)
    discount_note: Mapped[str | None] = mapped_column(Text)

    order: Mapped["Order"] = relationship(back_populates="items")


def _item_order() -> list[ColumnElement[Any]]:
    """The cart's order — by name, then the volumes the way the owner sorted them.

    Without an ORDER BY the lines came back in heap order, and Postgres writes an
    UPDATE as a new row version elsewhere in the table, so changing a quantity moved
    the line. The variant's position is looked up rather than snapshotted: it is the
    owner's to change, and a line whose variant is gone sorts last within its name.
    The id breaks the remaining ties so the order never depends on the heap.
    """
    from app.catalog.models import ProductVariant

    variant_position = (
        select(ProductVariant.sort_order)
        .where(ProductVariant.id == OrderItem.variant_id)
        .scalar_subquery()
    )
    return [OrderItem.product_name.asc(), variant_position.asc().nulls_last(), OrderItem.id.asc()]


def _promotion_order() -> list[ColumnElement[Any]]:
    from app.promotions.models import OrderPromotion

    return [
        OrderPromotion.sort_order.asc(),
        OrderPromotion.created_at.asc(),
        OrderPromotion.id.asc(),
    ]


def _gift_order() -> list[ColumnElement[Any]]:
    from app.promotions.models import OrderGift

    return [OrderGift.title.asc(), OrderGift.id.asc()]


# Last, so that the relationships above resolve whoever imports first: the promotions
# models name `Order`, and `Order` names them.
import app.promotions.models  # noqa: E402, F401
