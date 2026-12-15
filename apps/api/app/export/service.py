import functools
import io
import uuid
from dataclasses import dataclass
from urllib.parse import quote

import anyio.to_thread
from openpyxl import Workbook
from openpyxl.cell import Cell, WriteOnlyCell
from openpyxl.styles import Alignment, Font
from openpyxl.utils import get_column_letter
from sqlalchemy import ColumnElement, func, literal, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.catalog.labels import product_label
from app.catalog.models import GOODS_ONLY, Product, ProductVariant
from app.certificates.redemption import paid_by_certificates_cents
from app.config import settings
from app.cycles.models import OrderCycle
from app.orders.models import CANCELLED_STATUSES, Order, OrderItem, OrderStatus
from app.promotions.models import OrderGift
from app.promotions.rules import GiftKind

HEADER = [
    "Наименование товара",
    "Бренд",
    "Количество",
    f"Цена за штуку, {settings.currency}",
    f"Сумма, {settings.currency}",
]

# Money columns are optional: the same sheet is used both as the owner's own purchase list
# and as something handed to a supplier, and the latter has no business seeing what the shop
# charges. Dropping them is a column filter over the full row, so nothing else has to know.
MONEY_COLUMNS = (3, 4)

TOTAL_LABEL = "Итого"
# Under the total, when gift certificates paid part of the orders: what they paid, and what is
# left to transfer. A certificate is a payment, not a discount, so «Итого» itself is unchanged.
PAID_BY_CERTIFICATE_LABEL = "Оплачено сертификатом"
TO_TRANSFER_LABEL = "К переводу"

# What the "Бренд" cell says on a gift-certificate line. A certificate has no brand, and
# the cell is the one place the owner's eye already goes to sort goods from non-goods: the
# shop issues the certificate, there is nothing to buy or hand over. No column is added, so
# the layout (and every goods row) stays as it was. Certificate lines sort after all the
# goods, as a group (see `_export_rows`).
CERTIFICATE_MARK = "Сертификат"

MONEY_FORMAT = "#,##0.00"
QUANTITY_FORMAT = "#,##0"

# Excel's column width unit is about one character of the default font, so the widths below
# are derived from the longest rendered value in each column. Text columns stop growing at
# MAX_TEXT_WIDTH and wrap instead — an unbounded width would push the money columns off the
# screen on a single 255-character product name.
WIDTH_PADDING = 3
MAX_TEXT_WIDTH = 60
TEXT_COLUMNS = (0, 1)

CellValue = str | float | None


@dataclass(frozen=True)
class CustomGiftRow:
    """A free gift to put in the parcels — nothing to buy, a box to pack."""

    title: str
    image_url: str | None
    quantity: int


@dataclass(frozen=True)
class OrderExportRow:
    """One line of the purchase list: the same variant of the same product, summed.

    A *variant*, not a product: the shop buys 30 ml and 50 ml of one serum, or "01 Nude"
    and "05 Rose" of one lipstick, as separate things, and summing them onto one line
    would send the owner to the supplier with a number they cannot act on.
    """

    product_name: str
    volume_ml: int | None
    brand: str
    quantity: int
    unit_price_cents: int
    shade: str | None = None
    # A certificate line's face value: the sheet names it, "Сертификат, 3 000 сом".
    face_value_cents: int | None = None
    # The live catalogue slug — what the admin checklist links to. None when the product
    # row is gone (a hard delete); the sheet does not use it.
    product_slug: str | None = None

    @property
    def total_cents(self) -> int:
        return self.unit_price_cents * self.quantity

    @property
    def label(self) -> str:
        """What goes in the name cell: the product, and the variant when it has one.

        In the name rather than in a column of its own because this sheet is read as a
        shopping list, one line at a time — "Помада Velvet, 05 Rose" is the thing to pick
        off the shelf, and the shade in a far-right column is one the eye has to travel
        to on every row.
        """
        return product_label(self.product_name, self.volume_ml, self.shade, self.face_value_cents)


def _money(cents: int) -> float:
    return cents / 100


def _rendered_width(value: CellValue, number_format: str | None) -> int:
    """Length of the text Excel will actually paint in the cell."""
    if isinstance(value, float) and number_format == MONEY_FORMAT:
        return len(f"{value:,.2f}")
    if isinstance(value, int) and number_format == QUANTITY_FORMAT:
        return len(f"{value:,}")
    return len(str(value))


def _visible[T](values: list[T], *, include_prices: bool) -> list[T]:
    """Drops the unit-price and line-total cells when the export is asked for without money.

    Generic on purpose: the same filter runs over the header, the number formats and every
    body row, so the money columns are described in exactly one place (MONEY_COLUMNS).
    """
    if include_prices:
        return values
    return [value for index, value in enumerate(values) if index not in MONEY_COLUMNS]


def build_orders_workbook(
    rows: list[OrderExportRow],
    *,
    include_prices: bool = True,
    paid_by_certificate_cents: int = 0,
    to_transfer_cents: int = 0,
) -> bytes:
    """Serializes the purchase list to xlsx bytes. Blocking CPU — call it off the event loop.

    write_only, because the default Workbook keeps every cell as a Python object until
    save() and then walks the lot: on a full-catalogue export (100k lines) that was ~7.6s
    of the request, against ~2.3s of actual SQL. In write-only mode openpyxl streams each
    row to the underlying archive as it is appended, which is both far faster and flat in
    memory. The trade-off is that the sheet cannot be read back or re-ordered afterwards,
    which no caller here does — hence the column widths being computed up front, before the
    first append, rather than measured while writing.

    `to_transfer_cents` is passed in, not derived from «Итого»: that is the gross of the
    lines, before order-level discounts and promo codes, while what is left to transfer is
    over the orders' own `total_cents`.
    """
    workbook = Workbook(write_only=True)
    sheet = workbook.create_sheet(title="Заказ")

    all_formats: list[str | None] = [None, None, QUANTITY_FORMAT, MONEY_FORMAT, MONEY_FORMAT]
    formats = _visible(all_formats, include_prices=include_prices)
    header = _visible(HEADER, include_prices=include_prices)
    total_quantity = sum(row.quantity for row in rows)
    total_cents = sum(row.total_cents for row in rows)

    body: list[list[CellValue]] = [
        _visible(
            [
                row.label,
                row.brand,
                row.quantity,
                _money(row.unit_price_cents),
                _money(row.total_cents),
            ],
            include_prices=include_prices,
        )
        for row in rows
    ]
    footer: list[CellValue] = _visible(
        [TOTAL_LABEL, "", total_quantity, "", _money(total_cents)],
        include_prices=include_prices,
    )
    # Money only, and only when a certificate paid something: a sheet without one is unchanged.
    certificate_footer: list[list[CellValue]] = (
        [
            _visible(
                [PAID_BY_CERTIFICATE_LABEL, "", "", "", _money(paid_by_certificate_cents)],
                include_prices=True,
            ),
            _visible(
                [TO_TRANSFER_LABEL, "", "", "", _money(to_transfer_cents)],
                include_prices=True,
            ),
        ]
        if include_prices and paid_by_certificate_cents
        else []
    )

    widths = [len(str(title)) for title in header]
    for values in (*body, footer, *certificate_footer):
        for index, value in enumerate(values):
            widths[index] = max(widths[index], _rendered_width(value, formats[index]))

    for index, width in enumerate(widths):
        limit = MAX_TEXT_WIDTH if index in TEXT_COLUMNS else width
        letter = get_column_letter(index + 1)
        sheet.column_dimensions[letter].width = min(width, limit) + WIDTH_PADDING

    def cell(value: CellValue, *, index: int, bold: bool = False) -> Cell:
        written = WriteOnlyCell(sheet, value=value)
        # A product name is text, and openpyxl infers otherwise: it writes any string
        # starting with "=" as a real <f> formula. Product names come from the catalog
        # import, and this sheet is explicitly meant to be forwarded to a supplier — so a
        # row named "=1+1" (or something that reads a cell, or worse) would arrive as a
        # live formula in somebody else's Excel. Declaring the type keeps the text exactly
        # as typed, with none of the leading apostrophe the usual workaround leaves behind.
        # Only "=" is affected: "+", "-" and "@" are already written as strings, and in
        # xlsx — unlike csv — Excel does not re-interpret those.
        if isinstance(value, str):
            written.data_type = "s"
        written.alignment = Alignment(
            wrap_text=index in TEXT_COLUMNS,
            vertical="center",
            horizontal="left" if index in TEXT_COLUMNS else "right",
        )
        number_format = formats[index]
        if number_format is not None:
            written.number_format = number_format
        if bold:
            written.font = Font(bold=True)
        return written

    sheet.append(
        [cell(title, index=index, bold=True) for index, title in enumerate(header)],
    )
    for values in body:
        sheet.append([cell(value, index=index) for index, value in enumerate(values)])
    sheet.append([cell(value, index=index, bold=True) for index, value in enumerate(footer)])
    for values in certificate_footer:
        sheet.append([cell(value, index=index, bold=True) for index, value in enumerate(values)])

    buffer = io.BytesIO()
    workbook.save(buffer)
    return buffer.getvalue()


def sanitize_filename_label(label: str) -> str:
    """ASCII-only, filename-safe rendering of a label.

    str.isalnum() is True for Cyrillic, so an earlier version let non-ASCII through into
    Content-Disposition, where Starlette encodes headers as latin-1 — any Russian cycle
    label turned the export into a 500. Non-ASCII is dropped here and the readable name is
    carried separately by the RFC 5987 filename* parameter (see content_disposition).
    """
    return "".join(
        char if (char.isascii() and char.isalnum()) or char in "-_" else "-" for char in label
    )


def readable_filename_label(label: str) -> str:
    """Keeps letters of any alphabet, drops only what is unsafe inside a filename."""
    unsafe = set('/\\:*?"<>|') | {chr(code) for code in range(32)}
    return "".join("-" if char in unsafe or char == " " else char for char in label)


def content_disposition(filename: str) -> str:
    """attachment header with an ASCII fallback plus the UTF-8 name (RFC 5987).

    Old clients read filename=; anything current prefers filename*, so the owner still
    downloads "orders-Июнь-2030.xlsx" rather than a row of dashes.
    """
    stem, _, extension = filename.rpartition(".")
    if stem:
        ascii_name = f"{sanitize_filename_label(stem)}.{extension}"
    else:
        ascii_name = sanitize_filename_label(filename)
    return f"attachment; filename=\"{ascii_name}\"; filename*=UTF-8''{quote(filename, safe='')}"


class ExportService:
    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def export_orders(
        self,
        cycle_id: uuid.UUID | None,
        status: OrderStatus | None = None,
        *,
        include_prices: bool = True,
        without_cycle: bool = False,
    ) -> tuple[bytes, str]:
        rows = await self._export_rows(
            cycle_id, status, include_prices=include_prices, without_cycle=without_cycle
        )

        # In a worker thread: everything above is I/O the event loop can interleave, but
        # the xlsx serialization is pure CPU, and on a full export it ran long enough
        # (seconds) to stall every other request in the process — the API is single-
        # threaded, so a blocking call here is downtime for the whole shop, not just for
        # the owner waiting on their download.
        paid_by_certificate = 0
        to_transfer = 0
        if include_prices:
            paid_by_certificate = await self._paid_by_certificate(
                cycle_id, status, without_cycle=without_cycle
            )
            to_transfer = await self._to_transfer(cycle_id, status, without_cycle=without_cycle)
        content = await anyio.to_thread.run_sync(
            functools.partial(
                build_orders_workbook,
                rows,
                include_prices=include_prices,
                paid_by_certificate_cents=paid_by_certificate,
                to_transfer_cents=to_transfer,
            ),
        )
        filename = await self._filename(cycle_id, without_cycle=without_cycle)
        return content, filename

    @staticmethod
    def _order_scope(
        cycle_id: uuid.UUID | None, status: OrderStatus | None, without_cycle: bool = False
    ) -> list[ColumnElement[bool]]:
        """The orders the sheet's payment figures cover: its cycle and status scope, never
        a cancelled order (it is owed nothing, and its certificate rows are released)."""
        conditions: list[ColumnElement[bool]] = [Order.status.not_in(CANCELLED_STATUSES)]
        if cycle_id is not None:
            conditions.append(Order.cycle_id == cycle_id)
        if without_cycle:
            conditions.append(Order.cycle_id.is_(None))
        if status is not None:
            conditions.append(Order.status == status)
        return conditions

    async def _paid_by_certificate(
        self,
        cycle_id: uuid.UUID | None,
        status: OrderStatus | None,
        *,
        without_cycle: bool = False,
    ) -> int:
        """What gift certificates paid on the orders the sheet covers (the same scope as its
        rows, cancelled ones apart); live `RESERVED`/`USED` rows only."""
        return await paid_by_certificates_cents(
            self._session, *self._order_scope(cycle_id, status, without_cycle)
        )

    async def _to_transfer(
        self,
        cycle_id: uuid.UUID | None,
        status: OrderStatus | None,
        *,
        without_cycle: bool = False,
    ) -> int:
        """Σ `Order.total_cents` (after discounts and promo codes) of those orders, less what
        certificates paid on them: what the customers still owe by transfer."""
        conditions = self._order_scope(cycle_id, status, without_cycle)
        total = await self._session.scalar(
            select(func.coalesce(func.sum(Order.total_cents), 0)).where(*conditions)
        )
        return max(
            int(total or 0) - await paid_by_certificates_cents(self._session, *conditions), 0
        )

    async def _export_rows(
        self,
        cycle_id: uuid.UUID | None,
        status: OrderStatus | None = None,
        *,
        include_prices: bool = True,
        exclude_cancelled: bool = False,
        exclude_certificates: bool = False,
        without_cycle: bool = False,
    ) -> list[OrderExportRow]:
        """The purchase list: every ordered product summed across the orders in scope.

        Grouped in SQL rather than in Python, so the sheet is one row per variant no matter
        how many customers asked for it — and the volume and shade are in the key for the
        same reason the name is: two volumes of one serum, or two shades of one lipstick,
        are two things to buy. The grouping key
        includes the snapshotted price as well:
        order items keep the price they were bought at, and two orders placed either side of
        a price change are genuinely two lines on the supplier's list, not one line with an
        invented average.

        That last part only holds while the price is on the sheet. With include_prices off
        the price drops out of the grouping key too — otherwise the same volume bought at
        two prices would come out as two visually identical lines, which reads as a bug to
        whoever gets the file. The price then stays 0 on the row: it is not written anywhere,
        and carrying one of the two real prices would make the row quietly wrong.

        Certificate lines come last, as a group; the goods keep their brand / name order.

        Brand is not snapshotted on the item, so it comes from a LEFT JOIN on products —
        soft-deleted products keep their row, but an item whose product_id went NULL (a hard
        delete) still belongs on the list, with the same "—" the admin listing shows.
        """
        quantity = func.sum(OrderItem.quantity)
        price = OrderItem.product_price_cents if include_prices else literal(0)
        query = (
            select(
                OrderItem.product_name,
                OrderItem.product_volume_ml,
                OrderItem.product_shade,
                OrderItem.product_face_value_cents,
                Product.brand,
                Product.slug,
                price.label("unit_price_cents"),
                quantity,
            )
            .select_from(OrderItem)
            .join(Order, Order.id == OrderItem.order_id)
            .outerjoin(Product, Product.id == OrderItem.product_id)
            .group_by(
                OrderItem.product_name,
                OrderItem.product_volume_ml,
                OrderItem.product_shade,
                OrderItem.product_face_value_cents,
                Product.brand,
                Product.slug,
            )
            .order_by(
                # Certificate lines go last, as a group: issued, not bought, so the goods
                # keep their brand order and the owner's eye reaches them at the bottom.
                OrderItem.product_face_value_cents.is_not(None),
                Product.brand.nulls_last(),
                OrderItem.product_name,
                OrderItem.product_volume_ml.nulls_first(),
                OrderItem.product_shade.nulls_first(),
                OrderItem.product_face_value_cents.nulls_first(),
            )
        )
        if include_prices:
            # Lines of one product at two prices are two rows; the price orders them, or
            # Postgres would hand them back in whatever order its aggregation produced.
            query = query.group_by(OrderItem.product_price_cents).order_by(
                OrderItem.product_price_cents
            )
        if cycle_id is not None:
            query = query.where(Order.cycle_id == cycle_id)
        if without_cycle:
            query = query.where(Order.cycle_id.is_(None))
        if status is not None:
            query = query.where(Order.status == status)
        if exclude_cancelled:
            query = query.where(Order.status.not_in(CANCELLED_STATUSES))
        if exclude_certificates:
            query = query.where(OrderItem.product_face_value_cents.is_(None))

        result = await self._session.execute(query)
        return [
            OrderExportRow(
                product_name=product_name,
                volume_ml=volume_ml,
                shade=shade,
                face_value_cents=face_value_cents,
                brand=(
                    CERTIFICATE_MARK if face_value_cents is not None else (brand if brand else "-")
                ),
                quantity=int(total_quantity),
                unit_price_cents=unit_price_cents,
                product_slug=product_slug,
            )
            for (
                product_name,
                volume_ml,
                shade,
                face_value_cents,
                brand,
                product_slug,
                unit_price_cents,
                total_quantity,
            ) in result.all()
        ]

    async def checklist_rows(self, cycle_id: uuid.UUID) -> list[OrderExportRow]:
        """The purchase list of one cycle as the admin checklist shows it.

        The same rows as the xlsx with prices, minus cancelled orders: the checklist has no
        status filter of its own, and a withdrawn request is nothing to buy. Catalogue gifts
        (`order_gifts`) are on it too — the shop buys them like anything else — summed into
        the row of the same variant when an order asks for it as well, priced at the
        catalogue's price for it (what the shop pays is the shop's own number, and the
        nearest the order knows). The xlsx is not changed: it is the customers' orders.

        Gift certificates are not on it, as order lines or as gifts: the shop issues them,
        it does not buy them from a supplier. The xlsx keeps them.
        """
        rows = await self._export_rows(cycle_id, exclude_cancelled=True, exclude_certificates=True)

        gift_result = await self._session.execute(
            select(
                OrderGift.title,
                OrderGift.quantity,
                Product.name,
                Product.brand,
                Product.slug,
                ProductVariant.volume_ml,
                ProductVariant.shade,
                ProductVariant.face_value_cents,
                ProductVariant.price_cents,
            )
            .join(Order, Order.id == OrderGift.order_id)
            .outerjoin(ProductVariant, ProductVariant.id == OrderGift.variant_id)
            .outerjoin(Product, Product.id == ProductVariant.product_id)
            .where(
                Order.cycle_id == cycle_id,
                Order.status.not_in(CANCELLED_STATUSES),
                OrderGift.kind == GiftKind.PRODUCT,
                # A gone variant (outer join, no product) is still a gift to buy.
                or_(Product.id.is_(None), GOODS_ONLY),
                ProductVariant.face_value_cents.is_(None),
            )
        )
        gifts = gift_result.all()
        if not gifts:
            return rows
        merged: dict[tuple[str, int | None, str | None, int | None, str, int], OrderExportRow] = {
            (
                r.product_name,
                r.volume_ml,
                r.shade,
                r.face_value_cents,
                r.brand,
                r.unit_price_cents,
            ): r
            for r in rows
        }
        for (
            title,
            quantity,
            name,
            brand,
            slug,
            volume_ml,
            shade,
            face_value_cents,
            price_cents,
        ) in gifts:
            # The variant is gone: the gift is still to be handed out, under the name it
            # was given with.
            row = OrderExportRow(
                product_name=name if name is not None else title,
                volume_ml=volume_ml,
                brand=brand if brand else "-",
                quantity=quantity,
                unit_price_cents=price_cents if price_cents is not None else 0,
                shade=shade,
                face_value_cents=face_value_cents,
                product_slug=slug,
            )
            key = (
                row.product_name,
                row.volume_ml,
                row.shade,
                row.face_value_cents,
                row.brand,
                row.unit_price_cents,
            )
            known = merged.get(key)
            merged[key] = (
                row
                if known is None
                else OrderExportRow(
                    product_name=known.product_name,
                    volume_ml=known.volume_ml,
                    brand=known.brand,
                    quantity=known.quantity + row.quantity,
                    unit_price_cents=known.unit_price_cents,
                    shade=known.shade,
                    face_value_cents=known.face_value_cents,
                    product_slug=known.product_slug,
                )
            )
        return sorted(
            merged.values(),
            key=lambda r: (
                r.brand == "-",
                r.brand,
                r.product_name,
                r.volume_ml is not None,
                r.volume_ml or 0,
                r.shade is not None,
                r.shade or "",
                r.face_value_cents or 0,
                r.unit_price_cents,
            ),
        )

    async def checklist_custom_gifts(self, cycle_id: uuid.UUID) -> list[CustomGiftRow]:
        """The free gifts of the cycle's live orders, the same one summed — a separate block
        on the checklist, since there is nothing to buy for them."""
        result = await self._session.execute(
            select(OrderGift.title, OrderGift.image_url, func.sum(OrderGift.quantity))
            .join(Order, Order.id == OrderGift.order_id)
            .where(
                Order.cycle_id == cycle_id,
                Order.status.not_in(CANCELLED_STATUSES),
                OrderGift.kind == GiftKind.CUSTOM,
            )
            .group_by(OrderGift.title, OrderGift.image_url)
            .order_by(OrderGift.title)
        )
        return [
            CustomGiftRow(title=title, image_url=image_url, quantity=int(total))
            for title, image_url, total in result.tuples()
        ]

    async def _filename(self, cycle_id: uuid.UUID | None, *, without_cycle: bool = False) -> str:
        if without_cycle:
            return "orders-without-cycle.xlsx"
        if cycle_id is None:
            return "orders-all-cycles.xlsx"

        cycle = await self._session.get(OrderCycle, cycle_id)
        label = cycle.label if cycle is not None and cycle.label else str(cycle_id)
        return f"orders-{readable_filename_label(label)}.xlsx"
