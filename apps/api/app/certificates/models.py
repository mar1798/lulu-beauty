import enum
import uuid
from datetime import datetime

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    UniqueConstraint,
    text,
)
from sqlalchemy import Enum as SAEnum
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.common.mixins import TimestampMixin, UUIDPrimaryKeyMixin
from app.db import Base


class GiftCertificateStatus(enum.StrEnum):
    ACTIVE = "ACTIVE"
    # Taken back by the owner, or because the order that paid for it was cancelled.
    # Expiry is not a status: it is `valid_until` in the past, so it needs no sweep.
    REVOKED = "REVOKED"


class GiftCertificate(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """A gift certificate code: issued for one paid-for unit of a certificate order line, or
    granted by an admin as a gift.

    The row is self-contained: `code` and `face_value_cents` are all that redeeming needs,
    so every link back to the shop's own records is nullable and `SET NULL`, and the
    certificate outlives whatever it points at:

    - `product_id` / `variant_id`: the design and face value it was sold as. Designs are
      archived, not deleted, but a hard delete must not take a code the customer paid for.
    - `source_order_id` / `source_order_item_id`: the order that paid for it. An order (or
      a line of it) may be deleted by the admin; the code stays, like `promo_codes`.
      Account erasure keeps orders (it anonymises the user), so it never triggers this.
    - `buyer_id`: who bought it. Erasure anonymises the user row rather than deleting it,
      so the link survives and shows the nameless account; `SET NULL` only matters if a
      user row is ever removed outright.

    The three links that one cascading delete can cut (`buyer_id`, `source_order_id`,
    `source_order_item_id`) are `DEFERRABLE INITIALLY DEFERRED`. The reachable path is
    `CyclesService.delete`: deleting a cycle cascades orders -> order_items in one
    statement (a cancelled order that was once paid, with no receipt, does not block it),
    so two SET NULL actions hit one certificate row and, without deferral, the second
    check still sees the old key and Postgres refuses. The app never runs `DELETE FROM
    users` (erasure anonymises); `buyer_id` is deferred only for the same reason.

    The balance is never stored: it is `face_value_cents` minus the live
    `order_certificates` rows, so a cancel or a restore cannot leave it wrong.

    `unit_index` makes issuing idempotent: a line with quantity 3 gets units 0, 1, 2, and
    the partial unique index below refuses a second live certificate for the same unit, so
    `on_paid` and the sweep may race or repeat. A revoked one frees its unit, so paying
    the order again issues a fresh code.

    A granted one (`CertificatesService.grant`) has no order behind it and no money: the
    source columns are NULL, `unit_index` is 0 (NULL item ids never collide in the unique
    index), `buyer_id` is the recipient, and `request_id` is set. Only granted rows have a
    `request_id`, so it also tells a gift from a code whose order was deleted. `grant_note`
    and `gift_message` are free text and are cleared when the holder's account is erased.

    The code is `GIFT-XXXX-XXXX` (14 characters, upper case, no look-alikes). It is unique
    here; uniqueness across `promo_codes.code` and `promotions.code` is checked in
    application code (`code_string_taken`), not by the database.
    """

    __tablename__ = "gift_certificates"
    __table_args__ = (
        CheckConstraint("valid_until > valid_from", name="ck_gift_certificates_window"),
        CheckConstraint("face_value_cents > 0", name="ck_gift_certificates_face_value"),
        CheckConstraint("unit_index >= 0", name="ck_gift_certificates_unit_index"),
        UniqueConstraint("request_id", name="uq_gift_certificates_request_id"),
        # One live certificate per unit of an order line. NULL item ids (a deleted line)
        # never collide, and a revoked certificate no longer counts.
        Index(
            "uq_gift_certificates_live_unit",
            "source_order_item_id",
            "unit_index",
            unique=True,
            postgresql_where=text("status <> 'REVOKED'"),
        ),
        # The expiry reminder sweep looks for live certificates running out.
        Index(
            "ix_gift_certificates_active_expiry",
            "valid_until",
            postgresql_where=text("status = 'ACTIVE'"),
        ),
    )

    # Same column type as `promo_codes.code`.
    code: Mapped[str] = mapped_column(String(16), unique=True)
    product_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("products.id", ondelete="SET NULL")
    )
    variant_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("product_variants.id", ondelete="SET NULL")
    )
    source_order_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("orders.id", ondelete="SET NULL", deferrable=True, initially="DEFERRED"),
        index=True,
    )
    source_order_item_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("order_items.id", ondelete="SET NULL", deferrable=True, initially="DEFERRED")
    )
    # Which unit of the line (0..quantity-1) this code was issued for.
    unit_index: Mapped[int] = mapped_column(Integer)
    buyer_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL", deferrable=True, initially="DEFERRED"),
        index=True,
    )
    face_value_cents: Mapped[int] = mapped_column(Integer)
    valid_from: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    valid_until: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    status: Mapped[GiftCertificateStatus] = mapped_column(
        SAEnum(GiftCertificateStatus, name="gift_certificate_status"),
        default=GiftCertificateStatus.ACTIVE,
        server_default=GiftCertificateStatus.ACTIVE.value,
    )
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # Stamped once the "сертификат скоро сгорит" reminder went out.
    reminded_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # The draft key of a manual grant, like `orders.request_id`: a repeat issues no second code.
    request_id: Mapped[uuid.UUID | None] = mapped_column()
    # The admin who granted it. Deferred like `buyer_id`.
    granted_by_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL", deferrable=True, initially="DEFERRED")
    )
    # Why it was granted: for the admin register only, never for the holder.
    grant_note: Mapped[str | None] = mapped_column(String(300))
    # The admin's words to the recipient (bot message, «Мои сертификаты»).
    gift_message: Mapped[str | None] = mapped_column(String(300))


class OrderCertificateStatus(enum.StrEnum):
    # Held against the certificate's balance while the order is open.
    RESERVED = "RESERVED"
    # Spent: the order was paid or confirmed.
    USED = "USED"
    # Given back: the order was cancelled, edited, or the certificate was taken off.
    RELEASED = "RELEASED"


class OrderCertificate(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """The part of one order paid with one gift certificate.

    A certificate's balance is `face_value_cents` minus the `amount_cents` of its live
    (`RESERVED` or `USED`) rows here; it is never stored.

    - `order_id` is `SET NULL`, deferred like `GiftCertificate.source_order_id` (a cycle delete
      removes its orders in one statement, and the owner can delete a single order too). The
      row outlives the order as spend history: a `USED` row still counts against the balance, so
      deleting a paid order never gives the spent amount back. NULLs are distinct in the
      partial unique index, so orphaned rows never collide.
    - `certificate_id` is `NO ACTION`: certificates are never deleted, and a hard delete of
      one that was spent against must fail loudly instead of silently restoring a balance.

    One live row per order: an order holds at most one certificate. A `RELEASED` row stays
    as history and frees the slot.
    """

    __tablename__ = "order_certificates"
    __table_args__ = (
        CheckConstraint("amount_cents > 0", name="ck_order_certificates_amount"),
        Index(
            "uq_order_certificates_live_order",
            "order_id",
            unique=True,
            postgresql_where=text("status <> 'RELEASED'"),
        ),
    )

    order_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("orders.id", ondelete="SET NULL", deferrable=True, initially="DEFERRED")
    )
    certificate_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("gift_certificates.id", ondelete="NO ACTION"), index=True
    )
    amount_cents: Mapped[int] = mapped_column(Integer)
    status: Mapped[OrderCertificateStatus] = mapped_column(
        SAEnum(OrderCertificateStatus, name="order_certificate_status"),
        default=OrderCertificateStatus.RESERVED,
        server_default=OrderCertificateStatus.RESERVED.value,
    )
    # Set on a row the order's cancellation released (`RESERVED` or `USED`), so the owner's
    # or the customer's restore knows which `RELEASED` row to take again; a certificate the
    # customer took off by hand never comes back with a restore. Cleared once consumed.
    released_by_cancel: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default=text("false")
    )


class GiftCertificateTemplate(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """The picture a design's PDF is printed on, and where the three texts go on it.

    One row per design (`product_id` is unique); a design without a row has no PDF. The
    image is a stored upload (`image_url`, re-encoded like a product photo), and `width_px` x
    `height_px` are kept so the admin editor lays out the aspect ratio without loading the
    picture, and for the size check at upload; the PDF builder reads the size from the
    decoded picture.

    `boxes` is `{"code": {...}, "faceValue": {...}, "expiry": {...}}`, each box the shape of
    `app.certificates.template.BoxSpec`: `x`, `y`, `w`, `h` as fractions of the image (origin
    top left), `fontSize` as a fraction of the image height, `color`, `align`, `bold`.
    A document rather than three sets of columns, because the three are always read and
    written together and never queried; the API validates every write.
    """

    __tablename__ = "gift_certificate_templates"
    __table_args__ = (
        CheckConstraint(
            "width_px > 0 AND height_px > 0", name="ck_gift_certificate_templates_size"
        ),
    )

    product_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("products.id", ondelete="CASCADE"), unique=True
    )
    image_url: Mapped[str] = mapped_column(String(2048))
    width_px: Mapped[int] = mapped_column(Integer)
    height_px: Mapped[int] = mapped_column(Integer)
    boxes: Mapped[dict[str, dict[str, object]]] = mapped_column(JSONB)
