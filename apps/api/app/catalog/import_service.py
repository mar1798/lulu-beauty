import csv
import io
import re
import uuid
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation
from pathlib import Path
from typing import cast

import anyio.to_thread
import openpyxl
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.catalog.brands import BrandIndex, normalize_names
from app.catalog.gtin import InvalidGtinError, gtin_key, normalize_gtin
from app.catalog.models import (
    GOODS_ONLY,
    Brand,
    Category,
    Product,
    ProductSlugHistory,
    ProductVariant,
)
from app.catalog.schemas import (
    SLUG_PATTERN,
    ImportRowErrorResponse,
    ImportSummaryResponse,
    normalize_search_name,
)
from app.catalog.service import UNIQUE_VIOLATION, ProductService
from app.catalog.shades import SHADE_LABEL_NAMES, normalize_shade, parse_shade_label, shade_key
from app.catalog.slugs import slugify
from app.common.limits import (
    MAX_ALT_NAME_LENGTH,
    MAX_PRICE_CENTS,
    MAX_PRODUCT_ALT_NAMES,
    MAX_PRODUCT_VARIANTS,
    MAX_SEARCH_NAME_LENGTH,
    MAX_SHADE_LENGTH,
    MAX_VOLUME_ML,
)
from app.orders.service import OrderPriceChange, OrdersService

REQUIRED_HEADERS = {"name", "slug", "price"}
# `normalize_header` only lowercases and turns spaces/dashes into underscores, so the
# camelCase spelling the admin panel documents ("inStock") arrives as "instock" and used
# to miss `row["in_stock"]` entirely — every row silently imported as in stock.
# `volume_ml`/`объем` are what a supplier's price list actually calls the column the
# admin panel documents as "volume" — all three mean the same millilitres.
HEADER_ALIASES = {
    "instock": "in_stock",
    "volume_ml": "volume",
    "объем": "volume",
    "объём": "volume",
    # A shade column under any of the names a Russian price list gives it.
    "тон": "shade",
    "оттенок": "shade",
    # What the shades are called on the page — the export's camelCase `shadeLabel`.
    "shadelabel": "shade_label",
    # The short name for search results — the export's camelCase `searchName`, or the
    # caption the admin form gives the field.
    "searchname": "search_name",
    "название_для_поиска": "search_name",
    # "Как ещё называют" — the export's camelCase `altNames`, or the form's caption.
    "altnames": "alt_names",
    "как_ещё_называют": "alt_names",
    "как_еще_называют": "alt_names",
    # The variant's barcode — the export writes `gtin`; a price list says it in Russian,
    # or by the name printed under the bars.
    "штрихкод": "gtin",
    "штрих_код": "gtin",
    "штрихкод_(ean)": "gtin",
    "ean": "gtin",
    "ean13": "gtin",
    "ean_13": "gtin",
    "barcode": "gtin",
}
# The columns are String(255) in the database; past that the row failed at flush, which is
# a 500 for the whole upload rather than one reported line.
MAX_TEXT_LENGTH = 255
# Ceiling on a cell's decimal exponent, checked before the value is turned into an int.
# Well above any real price or volume (both are bounded far lower a few lines later) and
# far below the point where `int()` on a Decimal becomes a denial of service.
_MAX_DECIMAL_EXPONENT = 18
# A file may be well under MAX_IMPORT_BYTES and still be enormous: xlsx is deflate, and a
# 4 MB upload of 300 000 rows expands to ~150 MB of parsed rows alone, before the ORM
# objects. Rows are refused as a file error, like an unreadable file — there is no useful
# per-row report to give for "this file is too big".
MAX_IMPORT_ROWS = 50_000
# How many bad rows the report carries back. A file that is wrong in every line would
# otherwise put a message per line into one JSON response.
MAX_REPORTED_ERRORS = 200
# How many slugs are looked up per round-trip when resolving a file against the catalogue.
_SLUG_CHUNK = 5000
# The columns of a row that describe the *variant* rather than the product. A file carries
# one row per variant, repeating the slug, so these are the only ones two rows of one
# product are expected to disagree about.
_VARIANT_FIELDS = ("price_cents", "volume_ml", "in_stock", "shade", "gtin")
TRUTHY_VALUES = {"true", "1", "yes", "y", "да"}
FALSY_VALUES = {"false", "0", "no", "n", "нет"}


class ImportFileError(Exception):
    pass


class ImportRowError(Exception):
    pass


def normalize_header(raw: str | None) -> str:
    normalized = (raw or "").strip().lower().replace(" ", "_").replace("-", "_")
    return HEADER_ALIASES.get(normalized, normalized)


def category_name_from_slug(slug: str) -> str:
    """`"eye-cream"` → `"Eye Cream"` — a placeholder name for a category the file invented.

    The file only carries a slug, and a category has to be named something the owner can
    recognise in the admin list; it is renamed there in one field if this reads badly.
    """
    return " ".join(word.capitalize() for word in slug.split("-"))


def parse_price_cents(raw: str | None) -> int:
    text = (raw or "").strip()
    if not text:
        raise ImportRowError("не указана цена")
    try:
        value = Decimal(text)
    except InvalidOperation as error:
        raise ImportRowError(f"цена не распознана: {raw!r}") from error
    # Decimal() happily parses "nan" and "inf". Both then blow up further down —
    # NaN raises on the comparison, Infinity on int() — and an exception here is not a
    # row error: it escapes import_file() and turns the whole upload into a 500, losing
    # every valid row in the file along with the report of what was wrong.
    if not value.is_finite():
        raise ImportRowError(f"цена не распознана: {raw!r}")
    if value < 0:
        raise ImportRowError("цена не может быть отрицательной")
    # Checked on the exponent, *before* any arithmetic: `Decimal("1E+1000000")` is finite
    # and non-negative, so it passes both guards above — and then `int()` on it spends
    # forty seconds materialising a million digits on the event loop before raising
    # `decimal.Overflow`, which is not an ImportRowError and takes the whole upload down
    # as a 500. `adjusted()` is the decimal exponent and costs nothing to read.
    if value.adjusted() > _MAX_DECIMAL_EXPONENT:
        raise ImportRowError(f"слишком большая цена: {raw!r}")

    cents = int((value * 100).to_integral_value(rounding=ROUND_HALF_UP))
    # price_cents is a 32-bit column; past that the row fails at flush, i.e. again as a
    # 500 for the whole file rather than as one reported line.
    if cents > MAX_PRICE_CENTS:
        raise ImportRowError(f"слишком большая цена: {raw!r}")
    return cents


def parse_volume_ml(raw: str | None) -> int | None:
    """`"50"`, `"50 мл"`, `"50,5"` → millilitres, or None for an empty cell.

    Rounded rather than refused: a price list writes 50.5 ml as often as 50, and the
    volume is a caption on a card, not money. Zero and negatives *are* refused — «0 мл»
    on a card says something false, and the empty cell already means "unknown".
    """
    text = (raw or "").strip().lower().removesuffix("мл").removesuffix("ml").strip()
    if not text:
        return None
    try:
        value = Decimal(text.replace(",", "."))
    except InvalidOperation as error:
        raise ImportRowError(f"объём не распознан: {raw!r}") from error
    if not value.is_finite():
        raise ImportRowError(f"объём не распознан: {raw!r}")
    # Same trap as in `parse_price_cents`, same reason — see the note there.
    if value.adjusted() > _MAX_DECIMAL_EXPONENT:
        raise ImportRowError(f"слишком большой объём: {raw!r}")

    millilitres = int(value.to_integral_value(rounding=ROUND_HALF_UP))
    if millilitres <= 0:
        raise ImportRowError(f"объём должен быть больше нуля: {raw!r}")
    if millilitres > MAX_VOLUME_ML:
        raise ImportRowError(f"слишком большой объём: {raw!r}")
    return millilitres


def parse_alt_names(raw: str | None) -> list[str]:
    """`"тонер 9:1, тонер би лаб"` → the product's "как ещё называют", tidied.

    Comma- or semicolon-separated, the way the export writes it and the form shows it. An
    empty cell is an empty list — it clears the field, like an empty `searchName`.
    """
    names = normalize_names(re.split(r"[,;]", raw or ""))
    if len(names) > MAX_PRODUCT_ALT_NAMES:
        raise ImportRowError(f"«как ещё называют»: не больше {MAX_PRODUCT_ALT_NAMES} вариантов")
    if any(len(name) > MAX_ALT_NAME_LENGTH for name in names):
        raise ImportRowError(
            f"«как ещё называют»: каждый вариант не длиннее {MAX_ALT_NAME_LENGTH} символов"
        )
    return names


def parse_in_stock(raw: str | None) -> bool:
    text = (raw or "").strip().lower()
    if not text:
        return True
    if text in TRUTHY_VALUES:
        return True
    if text in FALSY_VALUES:
        return False
    raise ImportRowError(f"непонятное значение в колонке «в наличии»: {raw!r}")


def parse_csv_rows(content: bytes) -> list[tuple[int, dict[str, str]]]:
    try:
        text = content.decode("utf-8-sig")
    except UnicodeDecodeError as error:
        raise ImportFileError("файл не в кодировке UTF-8") from error

    reader = csv.DictReader(io.StringIO(text))
    rows: list[tuple[int, dict[str, str]]] = []
    # `csv.Error` is raised lazily, from the iteration rather than the constructor, and the
    # likeliest cause is mundane: one unclosed quote in a price list makes the reader
    # swallow the rest of the file as a single field and trip the 128k field limit. That
    # is a bad file, not a 500.
    try:
        if reader.fieldnames is None:
            return []
        for row_number, row in enumerate(reader, start=2):
            if len(rows) >= MAX_IMPORT_ROWS:
                raise _too_many_rows()
            rows.append((row_number, {normalize_header(k): (v or "") for k, v in row.items()}))
    except csv.Error as error:
        raise ImportFileError(f"не удалось прочитать csv-файл: {error}") from error
    return rows


def parse_xlsx_rows(content: bytes) -> list[tuple[int, dict[str, str]]]:
    # The whole body is inside the guard, not just `load_workbook`: `read_only=True` means
    # the sheet's XML is parsed lazily, during `iter_rows`, so a corrupt sheet in an
    # otherwise valid archive opened fine and then raised `ParseError` from the loop —
    # past the point where it could still become the reported "не удалось прочитать".
    try:
        return _read_xlsx_rows(content)
    except ImportFileError:
        raise
    except Exception as error:  # noqa: BLE001 - openpyxl raises various errors for a corrupt file
        raise ImportFileError(f"не удалось прочитать xlsx-файл: {error}") from error


def _read_xlsx_rows(content: bytes) -> list[tuple[int, dict[str, str]]]:
    workbook = openpyxl.load_workbook(io.BytesIO(content), read_only=True, data_only=True)

    sheet = workbook.active
    if sheet is None:
        return []

    rows_iter = sheet.iter_rows(values_only=True)
    try:
        header_row = next(rows_iter)
    except StopIteration:
        return []
    headers = [normalize_header(str(h) if h is not None else "") for h in header_row]

    rows: list[tuple[int, dict[str, str]]] = []
    for row_number, values in enumerate(rows_iter, start=2):
        # Seeded with every header, so a short row still reports which columns the *file*
        # has. Which columns are present is what decides whether an absent value means
        # "leave it alone" or "clear it" (see `_validate_row`), and csv.DictReader answers
        # the same question the same way — a missing cell is a key with an empty value.
        row = dict.fromkeys(headers, "")
        row.update(
            {
                headers[i]: ("" if v is None else str(v))
                for i, v in enumerate(values)
                if i < len(headers)
            }
        )
        if any(value for value in row.values()):
            if len(rows) >= MAX_IMPORT_ROWS:
                raise _too_many_rows()
            rows.append((row_number, row))
    return rows


def _too_many_rows() -> ImportFileError:
    return ImportFileError(
        f"в файле больше {MAX_IMPORT_ROWS} строк - разделите его на несколько файлов"
    )


def parse_rows(filename: str, content: bytes) -> list[tuple[int, dict[str, str]]]:
    suffix = Path(filename).suffix.lower()
    if suffix == ".csv":
        return parse_csv_rows(content)
    if suffix in (".xlsx", ".xlsm"):
        return parse_xlsx_rows(content)
    raise ImportFileError(f"неподдерживаемый тип файла: {suffix or 'без расширения'}")


def validate_headers(rows: list[tuple[int, dict[str, str]]]) -> str | None:
    if not rows:
        return None
    missing = REQUIRED_HEADERS - set(rows[0][1].keys())
    if missing:
        return f"в файле нет обязательных колонок: {', '.join(sorted(missing))}"
    return None


class CategoryIndex:
    """The catalogue's categories, plus the ones the file invents as it is read.

    A file is written by a supplier or by hand, not against the category list, so a
    `category` cell naming something the shop does not have yet used to fail the whole
    row. It now creates the category instead: the column stays optional, and an empty
    cell still means "no category".
    """

    def __init__(self, session: AsyncSession, categories: list[Category]) -> None:
        self._session = session
        self._by_slug = {category.slug: category for category in categories}
        self._by_name = {category.name.strip().lower(): category for category in categories}
        # New categories land after everything the owner has already ordered by hand.
        highest = max((category.sort_order for category in categories), default=-1)
        self._next_sort_order = highest + 1

    def resolve(self, raw: str) -> Category | None:
        """The category for a `category` cell, creating it when the catalogue has none."""
        text = raw.strip()
        if not text:
            return None

        # The cell is a slug when it looks like one, and a name otherwise — files come
        # both ways, and a Russian name is never a valid slug.
        slug = text if re.fullmatch(SLUG_PATTERN, text) else slugify(text)
        existing = self._by_slug.get(slug) or self._by_name.get(text.lower())
        if existing is not None:
            return existing
        if not slug:
            raise ImportRowError(f"категория не распознана: {text!r}")

        # `slugify` truncates, the pass-through branch does not — and `categories.slug` is
        # String(255), so a 300-character cell that happens to *look* like a slug reached
        # the flush and came back as StringDataRightTruncationError: a 500 with no machine
        # code, the whole file rolled back, and no line number to point at.
        if len(slug) > MAX_TEXT_LENGTH:
            raise ImportRowError(f"категория длиннее {MAX_TEXT_LENGTH} символов")

        name = text if slug != text else category_name_from_slug(slug)
        category = Category(name=name[:255], slug=slug, sort_order=self._next_sort_order)
        self._next_sort_order += 1
        self._session.add(category)
        self._by_slug[slug] = category
        self._by_name[name.lower()] = category
        return category


class CatalogImportService:
    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def import_file(
        self, filename: str, content: bytes
    ) -> tuple[ImportSummaryResponse, list[OrderPriceChange], list[str]]:
        """Applies a price list, and reports the orders its prices moved.

        The price changes come back rather than being announced here: the customers are
        told over Telegram, which must not happen until the transaction the caller owns
        has actually committed. So do the slugs of the products the file created or
        updated, for IndexNow, after that same commit.
        """
        try:
            # Off the event loop: openpyxl parsing a multi-megabyte upload is seconds of
            # blocking CPU, and the API is single-threaded — see export/service.py.
            rows = await anyio.to_thread.run_sync(parse_rows, filename, content)
        except ImportFileError as error:
            return (
                ImportSummaryResponse(
                    created=0, updated=0, errors=[ImportRowErrorResponse(row=0, message=str(error))]
                ),
                [],
                [],
            )

        header_error = validate_headers(rows)
        if header_error is not None:
            return (
                ImportSummaryResponse(
                    created=0,
                    updated=0,
                    errors=[ImportRowErrorResponse(row=0, message=header_error)],
                ),
                [],
                [],
            )

        categories = CategoryIndex(self._session, await self._load_categories())
        brands = BrandIndex(self._session, await self._load_brands())
        # Which columns the file actually carries. An absent column must leave the existing
        # value alone: a supplier price list is name/slug/price and nothing else, and
        # writing the defaults for everything it omits wiped the brand, description and
        # category off every product it touched — and put them all back in stock.
        columns = set(rows[0][1]) if rows else set()

        created = 0
        updated = 0

        # Off the event loop, like the parsing above. The loop is pure CPU over every row
        # of the file, and this process serves the shop, the bot and the scheduler from
        # one thread — a big price list held all three for as long as validation took.
        validated, errors = await anyio.to_thread.run_sync(
            self._validate_rows, rows, columns, categories, brands
        )

        # Every product the file could touch, in one query rather than one per row. The
        # per-row SELECT also forced an autoflush each time, so a 2 000-row upload cost
        # ~4 000 round-trips and grew linearly (2.2s, and a full catalogue far worse).
        existing = await self._load_products_by_slug(
            [str(fields["slug"]) for _, fields in validated]
        )
        # Slugs the file would create that are a renamed product's former address. The
        # import is keyed by slug and never renames, so such a row can only mean a price
        # list written before the rename — creating a product there would put a twin of
        # the renamed one on the old URL and take its redirect away (`SlugInHistoryError`).
        former = await self._load_moved_slugs(
            [str(fields["slug"]) for _, fields in validated if str(fields["slug"]) not in existing]
        )
        # Slugs the file would create that a gift-certificate design holds (current or
        # former): the import never touches those.
        certificate_slugs = await self._load_certificate_slugs(
            [str(fields["slug"]) for _, fields in validated if str(fields["slug"]) not in existing]
        )

        # Taken before `_upsert` overwrites them: after the loop the ORM objects carry the
        # file's prices, and "did this row change anything" is no longer answerable.
        # Keyed by variant, because that is what holds a price now — and what a pending
        # order line points at.
        previous_prices = {
            variant.id: variant.price_cents
            for product in existing.values()
            for variant in product.variants
        }
        # The shades, for the same reason: a row can respell a shade ("05 rose" for
        # "05 Rose") or give a nameless variant its first one, and the pending orders
        # holding that variant follow it (`OrdersService.rename_variants`).
        previous_shades = {
            variant.id: variant.shade
            for product in existing.values()
            for variant in product.variants
        }

        # A file carries one row per volume and repeats the slug, so the counters count
        # *products*: two rows for one serum are one product created, not one created and
        # one updated.
        touched: dict[str, Product] = {}
        # Whether the file says which volume and which shade each row is about. Without a
        # column, a row speaks for every variant along that axis — see `_upsert_variant`.
        has_volume_column = "volume" in columns
        has_shade_column = "shade" in columns
        seen_variants: set[tuple[str, int | None, str | None]] = set()
        # The price each volume of each product was given by this file, so that two
        # shades of one volume priced differently are caught at the second row rather
        # than settled by whichever came last.
        volume_prices: dict[tuple[str, int | None], int] = {}
        # The last row each product was applied from — where a remark about the product
        # as a whole is filed. Not row 0: that one means "the whole file was refused", and
        # the page says exactly that over a file whose rows have in fact been applied.
        last_rows: dict[str, int] = {}
        # Who holds each barcode, so that one is never on two live variants (see
        # `GtinTakenError`). Kept current as the rows apply: a variant created by this
        # file joins it, and one whose barcode a row changed simply stops matching.
        # Loaded even for a file without a `gtin` column: a row can revive a withdrawn
        # variant, which comes back with the barcode it had, and someone may have taken
        # that barcode while it was withdrawn (see the check after `_upsert`).
        gtin_holders = await self._load_gtin_holders()

        for row_number, fields in validated:
            slug = str(fields["slug"])
            if slug in certificate_slugs:
                self._report(
                    errors,
                    row_number,
                    f"slug {slug} - адрес занят подарочным сертификатом, укажите другой",
                )
                continue
            if slug in former:
                self._report(
                    errors,
                    row_number,
                    f"slug {slug} - прежний адрес товара {former[slug]}, он ведёт на "
                    f"этот товар; укажите в файле {former[slug]}",
                )
                continue
            raw_volume = fields.get("volume_ml")
            volume_ml = raw_volume if isinstance(raw_volume, int) else None
            raw_shade = fields.get("shade")
            shade = raw_shade if isinstance(raw_shade, str) else None
            # Only when the file names variants: without either column a repeated slug is
            # the long-standing "last line wins", and files that relied on it still work.
            names_variants = has_volume_column or has_shade_column
            variant_key = (slug, volume_ml, shade_key(shade))
            price = cast(int, fields["price_cents"])
            if names_variants:
                if variant_key in seen_variants:
                    self._report(errors, row_number, "этот вариант товара уже был выше в файле")
                    continue
                known_price = volume_prices.get((slug, volume_ml))
                if known_price is not None and known_price != price:
                    self._report(
                        errors,
                        row_number,
                        "у всех тонов одного объёма цена одна - выше в файле у этого объёма "
                        "другая цена",
                    )
                    continue

            raw_gtin = fields.get("gtin")
            if isinstance(raw_gtin, str):
                holder = self._gtin_holder(
                    gtin_holders,
                    raw_gtin,
                    slug,
                    volume_ml,
                    shade,
                    has_volume_column=has_volume_column,
                    has_shade_column=has_shade_column,
                )
                if holder is not None:
                    self._report(
                        errors,
                        row_number,
                        f"штрихкод {raw_gtin} уже указан у товара {holder} (возможно, снятого "
                        "с продажи) - один штрихкод у одного варианта",
                    )
                    continue

            was_known = slug in existing
            try:
                product, variant = self._upsert(
                    existing, fields, has_volume_column, has_shade_column
                )
            except ImportRowError as error:
                self._report(errors, row_number, str(error))
                continue
            if variant is not None and variant.gtin is not None:
                # A row that gives a barcode was checked above, so a clash here is a
                # withdrawn variant this row revived with its old barcode, which another
                # variant took in the meantime (a withdrawn variant frees it). Left as is,
                # one barcode would sit on two live variants: nothing but the services
                # keeps it unique (see `ProductVariant.gtin`). The revived variant gives
                # the barcode up instead, and the report says so.
                taken = gtin_holders.get(gtin_key(variant.gtin))
                if (
                    taken is not None
                    and taken[0] is not variant
                    and taken[0].deleted_at is None
                    and taken[0].gtin is not None
                    and gtin_key(taken[0].gtin) == gtin_key(variant.gtin)
                ):
                    self._report(
                        errors,
                        row_number,
                        f"вариант вернулся в продажу без штрихкода {variant.gtin}: пока он "
                        f"был снят, этот штрихкод указали у товара {taken[1]} - один "
                        "штрихкод у одного варианта",
                    )
                    variant.gtin = None
                else:
                    gtin_holders[gtin_key(variant.gtin)] = (variant, slug)
            last_rows[slug] = row_number
            # Remembered only once the row is applied: a refused row neither names a
            # variant nor prices a volume, and holding it against the next row would
            # refuse a correct line for a mistake that was already reported.
            if names_variants:
                seen_variants.add(variant_key)
                volume_prices.setdefault((slug, volume_ml), price)

            if slug not in touched:
                touched[slug] = product
                if was_known:
                    updated += 1
                else:
                    created += 1

        # A product comes in shades or it does not (`ProductService._require_specs`). A file
        # can leave one half-way — shades for 30 ml, the 50 ml row not in this file — and
        # nothing in a single row can tell; so it is said once, per product, at the end,
        # against the product's last row in the file.
        # The rows are kept: the owner finishes the job in the form, which refuses to save
        # the mix and so points straight at it.
        for slug, product in touched.items():
            if len({variant.shade is None for variant in product.live_variants}) > 1:
                self._report(
                    errors,
                    last_rows[slug],
                    f"у товара {slug} тон указан не у всех вариантов - допишите его в файле "
                    "или в карточке товара",
                )

        # The three display columns on the product follow its variants — see
        # `ProductService.refresh_display_fields`. Done for the whole file at once, after
        # the last row that could move them.
        for product in touched.values():
            ProductService.refresh_display_fields(product)

        # A brand this file invented for a row that was refused after all (a former slug,
        # a repeated variant, a conflicting price) is no brand of any product: it would
        # stay in the directory as "0 товаров", which only a merge can clear.
        await brands.discard_unused(existing.values())

        try:
            await self._session.flush()
        except IntegrityError as error:
            # A slug this file creates can be created by hand in another tab a moment
            # earlier — `_slug_conflict_as_error` describes exactly this race for the
            # single-product path. Reported as a line in the summary rather than as a 500.
            if getattr(error.orig, "sqlstate", None) != UNIQUE_VIOLATION:
                raise
            # The whole file goes: the flush is one statement batch, and everything it
            # queued is still pending in the session — the router's commit would simply
            # replay the same conflict. A savepoint would not help for the same reason.
            await self._session.rollback()
            return (
                ImportSummaryResponse(
                    created=0,
                    updated=0,
                    errors=[
                        ImportRowErrorResponse(
                            row=0,
                            message=(
                                "во время импорта кто-то создал товар, сертификат или категорию "
                                "с таким же slug - повторите импорт"
                            ),
                        )
                    ],
                ),
                [],
                [],
            )

        # A price list is not only a catalog edit. Orders still awaiting confirmation
        # quote these volumes, and until this ran, the mass path silently left them on
        # the old price while the hand-edit path (`PATCH /admin/products/{id}`) pulled it
        # through — the owner paid one number and saw another. Only prices that actually
        # moved, and only for variants that existed before this file: a volume the file
        # has just invented cannot be in anybody's order.
        moved: dict[uuid.UUID, int] = {}
        for product in touched.values():
            for variant in product.live_variants:
                was = previous_prices.get(variant.id)
                if was is None or was == variant.price_cents:
                    continue
                moved[variant.id] = variant.price_cents

        # One call for the whole file, not one per product: a price list moves thousands
        # of prices, and a round trip each would hold this process — which also runs the
        # bot and the scheduler — for the length of the import.
        orders = OrdersService(self._session)
        # Renamed before repriced, so a price notice quotes the shade as the file spells it.
        await orders.rename_variants(
            {
                variant.id: variant.shade
                for product in touched.values()
                for variant in product.live_variants
                if variant.id in previous_shades and previous_shades[variant.id] != variant.shade
            }
        )
        changes = await orders.reprice_variants(moved)

        return (
            ImportSummaryResponse(created=created, updated=updated, errors=errors),
            changes,
            list(touched),
        )

    def _validate_rows(
        self,
        rows: list[tuple[int, dict[str, str]]],
        columns: set[str],
        categories: CategoryIndex,
        brands: BrandIndex,
    ) -> tuple[list[tuple[int, dict[str, object]]], list[ImportRowErrorResponse]]:
        """Every row's fields with the line it came from, and the report for the rest.

        The line number travels with the fields because the upsert that follows can fail
        per row too — on a repeated volume, or on a price list that cannot tell which
        volume of a multi-volume product it means — and an error without a line number is
        one the owner cannot act on.

        The error list is capped: a file whose every line is wrong (a mis-mapped column,
        a price list in another currency) would otherwise put one message per line into a
        single JSON response. The tail is summarised rather than dropped silently.
        """
        validated: list[tuple[int, dict[str, object]]] = []
        errors: list[ImportRowErrorResponse] = []
        suppressed = 0

        for row_number, row in rows:
            try:
                validated.append((row_number, self._validate_row(row, columns, categories, brands)))
            except ImportRowError as error:
                if len(errors) < MAX_REPORTED_ERRORS:
                    errors.append(ImportRowErrorResponse(row=row_number, message=str(error)))
                else:
                    suppressed += 1

        if suppressed:
            errors.append(
                ImportRowErrorResponse(row=0, message=f"…и ещё {suppressed} строк с ошибками")
            )
        return validated, errors

    def _validate_row(
        self,
        row: dict[str, str],
        columns: set[str],
        categories: CategoryIndex,
        brands: BrandIndex,
    ) -> dict[str, object]:
        """The fields one line writes — only the ones its file actually has a column for.

        `columns` is what keeps a partial file partial: `_upsert` assigns whatever comes
        back from here, so a key present with a default is indistinguishable from a value
        the owner meant to set.
        """
        name = row.get("name", "").strip()
        if not name:
            raise ImportRowError("не указано название")
        if len(name) > MAX_TEXT_LENGTH:
            raise ImportRowError(f"название длиннее {MAX_TEXT_LENGTH} символов")

        # Lower-cased, not rejected: `SLUG_PATTERN` allows only lower-case latin, and a
        # file exported from a supplier's system routinely titles its slugs
        # ("Celimax-Dual-Barrier-Toner"). The slug is the upsert key, so the whole file
        # has to agree on one spelling — casing it here is what makes it agree.
        slug = row.get("slug", "").strip().lower()
        if not slug:
            raise ImportRowError("не указан slug")
        if len(slug) > MAX_TEXT_LENGTH:
            raise ImportRowError(f"slug длиннее {MAX_TEXT_LENGTH} символов")
        if not re.fullmatch(SLUG_PATTERN, slug):
            raise ImportRowError(f"недопустимый slug: {slug!r} - только латиница, цифры и дефис")

        fields: dict[str, object] = {
            "name": name,
            "slug": slug,
            "price_cents": parse_price_cents(row.get("price")),
        }

        if "volume" in columns:
            fields["volume_ml"] = parse_volume_ml(row.get("volume"))
        if "shade" in columns:
            shade = normalize_shade(row.get("shade"))
            if shade is not None and len(shade) > MAX_SHADE_LENGTH:
                raise ImportRowError(f"тон длиннее {MAX_SHADE_LENGTH} символов")
            fields["shade"] = shade
        if "shade_label" in columns:
            # An empty cell leaves the label alone rather than resetting it to "Тон": the
            # export leaves it empty for a product without shades, where nothing shows it,
            # and the round trip must not undo a choice the owner made for later.
            raw_label = row.get("shade_label", "").strip()
            if raw_label:
                label = parse_shade_label(raw_label)
                if label is None:
                    allowed = ", ".join(SHADE_LABEL_NAMES.values())
                    raise ImportRowError(
                        f"неизвестное название тона: {raw_label!r} - одно из: {allowed}"
                    )
                fields["shade_label"] = label
        if "in_stock" in columns:
            fields["in_stock"] = parse_in_stock(row.get("in_stock"))
        if "gtin" in columns:
            # Per variant, like stock. An empty cell clears it — the export writes the
            # column, so a blank is something the owner erased — and a file without the
            # column leaves every barcode alone.
            try:
                fields["gtin"] = normalize_gtin(row.get("gtin"))
            except InvalidGtinError as error:
                raise ImportRowError(
                    f"штрихкод не распознан: {row.get('gtin', '')!r} - нужен EAN из 8, 12, 13 "
                    "или 14 цифр, как под штрихами на упаковке"
                ) from error
        if "description" in columns:
            fields["description"] = row.get("description", "").strip() or None
            # The file's text replaces the one written in the admin editor, formatting
            # and all: left in place, the old HTML would go on showing on the product
            # page over the description the file has just put in (see `rich_text.py`).
            fields["description_html"] = None

        if "search_name" in columns:
            # An empty cell clears it, as it does the description and the brand: the export
            # writes the column out, so a blank is something the owner erased, and the title
            # goes back to brand and name. A file without the column leaves it alone.
            search_name = normalize_search_name(row.get("search_name"))
            if search_name is not None and len(search_name) > MAX_SEARCH_NAME_LENGTH:
                raise ImportRowError(
                    f"название для поиска длиннее {MAX_SEARCH_NAME_LENGTH} символов"
                )
            fields["search_name"] = search_name

        if "alt_names" in columns:
            # The same rule as `searchName`: an empty cell clears it, no column leaves it.
            fields["alt_names"] = parse_alt_names(row.get("alt_names"))

        if "category" in columns:
            # Last, so a row rejected further up never leaves a category behind with no
            # products in it. The relationship rather than `category_id`: a category this
            # file has just invented has no id until flush.
            fields["category"] = categories.resolve(row.get("category", ""))

        if "brand" in columns:
            # Optional, unlike in the product form: a file is what the shop is stocked
            # from, and one nameless brand is not a reason to reject the row it sits on.
            # Such a product is invisible to the catalog's brand filter until the brand
            # is filled in.
            raw_brand = " ".join(row.get("brand", "").split()) or None
            if raw_brand is not None and len(raw_brand) > MAX_TEXT_LENGTH:
                raise ImportRowError(f"бренд длиннее {MAX_TEXT_LENGTH} символов")
            # The directory's brand, matched by name, former name or Russian spelling —
            # "round lab", "ROUNDLAB" and "Роунд Лаб" (once the owner has given it that
            # spelling) all land on "Round Lab". An unknown one is created, and the rows
            # after it in the same file find it. After the category, the last check that
            # can refuse the row here; a row refused later, in `run`, can still have
            # created one, and `BrandIndex.discard_unused` drops it before the flush.
            entry = brands.resolve(raw_brand) if raw_brand is not None else None
            # The string follows the brand's name: the previous release reads only it.
            fields["brand"] = entry.name if entry is not None else None
            fields["brand_entry"] = entry

        return fields

    @staticmethod
    def _report(errors: list[ImportRowErrorResponse], row: int, message: str) -> None:
        """One more line in the report, under the same cap `_validate_rows` honours."""
        if len(errors) < MAX_REPORTED_ERRORS:
            errors.append(ImportRowErrorResponse(row=row, message=message))

    def _upsert(
        self,
        existing: dict[str, Product],
        fields: dict[str, object],
        has_volume_column: bool,
        has_shade_column: bool,
    ) -> tuple[Product, ProductVariant | None]:
        """Applies one row: the product it names, and the volume that row is about.

        Returns the variant the row landed on too, or None when it priced several shades
        at once — the caller keeps its barcode index by it.

        A row is a *volume*, and a file repeats the slug once per volume — that is how a
        supplier's price list is already written, and how the export writes it back.
        So the product-level columns (name, description, brand, category) come from the
        first row of a slug and are simply reasserted by the rest, while price, volume
        and stock land on a variant of their own.

        `existing` is both the lookup table and the record of what this file has already
        created: a slug repeated inside one upload has to update the row the earlier line
        produced, not insert a second one against a UNIQUE column.

        Volumes the file does not mention are left alone rather than withdrawn. A price
        list is usually partial — half the catalogue, one brand, one supplier — and
        reading silence as "take it off the shelf" would empty the shop from a file that
        was only ever meant to move a few numbers. Taking a volume off is done in the
        admin form, where it is visibly one product's list.
        """
        slug = str(fields["slug"])
        product_fields = {
            field: value for field, value in fields.items() if field not in _VARIANT_FIELDS
        }
        variant_fields = {
            field: value for field, value in fields.items() if field in _VARIANT_FIELDS
        }
        product = existing.get(slug)

        if product is None:
            # price_cents on the product is a display field filled from the variants once
            # the file is through (`refresh_display_fields`); the column is NOT NULL, so
            # it needs *some* value now, and this row's price is the truest one available.
            product = Product(
                **product_fields, price_cents=cast(int, variant_fields["price_cents"])
            )
            self._session.add(product)
            existing[slug] = product
        else:
            for field, value in product_fields.items():
                setattr(product, field, value)
            # Re-importing revives a previously discontinued product.
            product.deleted_at = None

        variant = self._upsert_variant(product, variant_fields, has_volume_column, has_shade_column)
        return product, variant

    @staticmethod
    def _upsert_variant(
        product: Product,
        variant_fields: dict[str, object],
        has_volume_column: bool,
        has_shade_column: bool,
    ) -> ProductVariant | None:
        """The variant this row is about, created or updated in place — and returned.

        Matched by (volume, shade), and updated rather than replaced, because a variant's
        id is what carts and pending orders hold: a price list that replaced the rows
        would empty every cart in the shop on its way through.

        A file without one of the two columns speaks for every variant along that axis,
        as far as that is answerable:

        - Without `volume` the row is a price for "the product", which is only answerable
          while the product is sold in one volume. For a product sold in several it is
          refused per row instead of guessed — writing one price onto every volume would
          quietly undo the split, and picking one of them at random is worse.
        - Without `shade` the row prices every shade of its volume at once, which is what
          a price is anyway: the shades of one volume share it. Stock is not shared, so a
          row that also sets stock for a product in several shades is refused.

        An empty cell is refused where it would *create* a variant beside named ones: "no
        volume" and "no shade" are real variants, so an empty cell in a file that names
        them would add a nameless one next to 30 ml and 50 ml, or next to "01 Nude" — a
        button with nothing on it, out of what is in practice a missed cell. A nameless
        variant the product already has is still updated, and one gets its first shade
        in place, keeping the carts that point at it.

        Whatever the row prices, every shade of the same volume gets the same price.
        """
        raw_volume = variant_fields.get("volume_ml")
        volume_ml = raw_volume if isinstance(raw_volume, int) else None
        raw_shade = variant_fields.get("shade")
        shade = raw_shade if isinstance(raw_shade, str) else None
        key = shade_key(shade)
        price_cents = cast(int, variant_fields["price_cents"])
        live = product.live_variants

        if not has_volume_column and len({row.volume_ml for row in live}) > 1:
            raise ImportRowError("у товара несколько объёмов - добавьте в файл колонку «объём»")

        def fits(row: ProductVariant) -> bool:
            if has_volume_column and row.volume_ml != volume_ml:
                return False
            return not has_shade_column or shade_key(row.shade) == key

        candidates = [row for row in live if fits(row)]

        if len(candidates) > 1:
            # Only reachable without a shade column: the shades of one volume.
            if "in_stock" in variant_fields:
                raise ImportRowError(
                    "у товара несколько тонов - наличие указывается для каждого тона, "
                    "добавьте в файл колонку «тон»"
                )
            # A barcode is a shade's own, like stock. An empty cell here names no variant,
            # so it clears nothing rather than every shade's barcode at once.
            if variant_fields.get("gtin") is not None:
                raise ImportRowError(
                    "у товара несколько тонов - штрихкод указывается для каждого тона, "
                    "добавьте в файл колонку «тон»"
                )
            for row in candidates:
                row.price_cents = price_cents
            return None

        variant = candidates[0] if candidates else None
        if variant is None:
            if (
                has_volume_column
                and volume_ml is None
                and any(row.volume_ml is not None for row in live)
            ):
                raise ImportRowError("у товара есть объёмы - укажите объём в строке")
            if any(row.shade is not None for row in live):
                if not has_shade_column:
                    raise ImportRowError("у товара есть тона - добавьте в файл колонку «тон»")
                if key is None:
                    raise ImportRowError("у товара есть тона - укажите тон в строке")
            if not has_volume_column:
                volume_ml = live[0].volume_ml if live else None
            if key is not None:
                # The product's nameless variant of this volume takes the shade, rather
                # than standing beside it: that is the product going from "one lipstick"
                # to "this lipstick in shades", and its carts follow the first shade.
                variant = next(
                    (row for row in live if row.shade is None and row.volume_ml == volume_ml),
                    None,
                )
            if variant is None and len(live) >= MAX_PRODUCT_VARIANTS:
                # The form's ceiling (`ProductService._require_specs`) holds for a file
                # too: a price list is the likelier of the two to grow a page without end.
                raise ImportRowError(
                    f"у товара уже {MAX_PRODUCT_VARIANTS} вариантов - больше не добавить"
                )
            if variant is None:
                # A variant withdrawn earlier comes back as itself, so the carts and
                # pending orders still pointing at it start working again.
                variant = next(
                    (
                        row
                        for row in product.variants
                        if row.deleted_at is not None
                        and row.volume_ml == volume_ml
                        and shade_key(row.shade) == key
                    ),
                    None,
                )
                if variant is not None:
                    variant.deleted_at = None
            if variant is None:
                variant = ProductVariant(
                    volume_ml=volume_ml,
                    shade=shade,
                    price_cents=price_cents,
                    in_stock=True,
                    sort_order=len(product.variants),
                )
                product.variants.append(variant)

        variant.price_cents = price_cents
        if "in_stock" in variant_fields:
            variant.in_stock = bool(variant_fields["in_stock"])
        if "gtin" in variant_fields:
            raw_gtin = variant_fields["gtin"]
            variant.gtin = raw_gtin if isinstance(raw_gtin, str) else None
        if has_volume_column:
            variant.volume_ml = volume_ml
        if has_shade_column:
            variant.shade = shade
        for row in product.live_variants:
            if row.volume_ml == variant.volume_ml:
                row.price_cents = price_cents
        return variant

    @staticmethod
    def _gtin_holder(
        holders: dict[str, tuple[ProductVariant, str]],
        gtin: str,
        slug: str,
        volume_ml: int | None,
        shade: str | None,
        *,
        has_volume_column: bool,
        has_shade_column: bool,
    ) -> str | None:
        """The slug of another variant that holds this barcode now, or None if it is free.

        "Another" is judged the way `_upsert_variant` matches a row to its variant: the
        same product, and the same volume and shade where the file names them. A holder
        whose barcode an earlier row of this file changed holds it no longer.
        """
        found = holders.get(gtin_key(gtin))
        if found is None:
            return None
        variant, holder_slug = found
        if (
            variant.deleted_at is not None
            or variant.gtin is None
            or gtin_key(variant.gtin) != gtin_key(gtin)
        ):
            return None
        same = (
            holder_slug == slug
            and (not has_volume_column or variant.volume_ml == volume_ml)
            and (not has_shade_column or shade_key(variant.shade) == shade_key(shade))
        )
        return None if same else holder_slug

    async def _load_products_by_slug(self, slugs: list[str]) -> dict[str, Product]:
        """The products these rows will update, keyed by slug — chunked, not one big IN.

        A bind parameter per slug against a file that may carry tens of thousands of rows
        would run into the driver's parameter ceiling; the chunk size is well under it.
        """
        products: dict[str, Product] = {}
        unique = list(dict.fromkeys(slugs))
        for start in range(0, len(unique), _SLUG_CHUNK):
            result = await self._session.execute(
                select(Product)
                .where(GOODS_ONLY, Product.slug.in_(unique[start : start + _SLUG_CHUNK]))
                # Eagerly, because `_upsert_variant` walks them row by row and a lazy load
                # inside the loop is a MissingGreenlet in an async session, not a query.
                .options(selectinload(Product.variants))
            )
            products.update({product.slug: product for product in result.scalars().all()})
        return products

    async def _load_gtin_holders(self) -> dict[str, tuple[ProductVariant, str]]:
        """Every live variant with a barcode, keyed by `gtin_key`, with its product's slug.

        The whole catalogue rather than the file's products: a barcode is unique across
        it. Tens or hundreds of rows. The variants are the session's own objects, so a
        product this file also touches sees its rows' edits through them.
        """
        result = await self._session.execute(
            select(ProductVariant, Product.slug)
            .join(Product, Product.id == ProductVariant.product_id)
            .where(ProductVariant.gtin.is_not(None), ProductVariant.deleted_at.is_(None))
        )
        return {
            gtin_key(variant.gtin): (variant, slug)
            for variant, slug in result.tuples().all()
            if variant.gtin is not None
        }

    async def _load_certificate_slugs(self, slugs: list[str]) -> set[str]:
        """Of these slugs, the ones a gift-certificate design holds, live or archived.

        Counts a design's former slugs too: they redirect to it, so a product there would
        take the redirect away. The import never updates or revives a design.
        """
        taken: set[str] = set()
        unique = list(dict.fromkeys(slugs))
        for start in range(0, len(unique), _SLUG_CHUNK):
            chunk = unique[start : start + _SLUG_CHUNK]
            current = await self._session.execute(
                select(Product.slug).where(~GOODS_ONLY, Product.slug.in_(chunk))
            )
            taken.update(current.scalars().all())
            history = await self._session.execute(
                select(ProductSlugHistory.slug)
                .join(Product, Product.id == ProductSlugHistory.product_id)
                .where(~GOODS_ONLY, ProductSlugHistory.slug.in_(chunk))
            )
            taken.update(history.scalars().all())
        return taken

    async def _load_moved_slugs(self, slugs: list[str]) -> dict[str, str]:
        """Former slugs among these, each mapped to its product's current slug."""
        moved: dict[str, str] = {}
        unique = list(dict.fromkeys(slugs))
        for start in range(0, len(unique), _SLUG_CHUNK):
            result = await self._session.execute(
                select(ProductSlugHistory.slug, Product.slug)
                .join(Product, Product.id == ProductSlugHistory.product_id)
                .where(
                    GOODS_ONLY,
                    ProductSlugHistory.slug.in_(unique[start : start + _SLUG_CHUNK]),
                )
            )
            moved.update({old: current for old, current in result.tuples().all()})
        return moved

    async def _load_categories(self) -> list[Category]:
        result = await self._session.execute(select(Category))
        return list(result.scalars().all())

    async def _load_brands(self) -> list[Brand]:
        """The whole brand directory — tens of rows, matched in memory per row."""
        result = await self._session.execute(select(Brand))
        return list(result.scalars().all())
