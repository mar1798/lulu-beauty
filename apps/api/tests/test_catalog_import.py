import io

import openpyxl
import pytest

from app.catalog.import_service import (
    ImportFileError,
    ImportRowError,
    category_name_from_slug,
    normalize_header,
    parse_alt_names,
    parse_csv_rows,
    parse_in_stock,
    parse_price_cents,
    parse_rows,
    parse_volume_ml,
    parse_xlsx_rows,
    slugify,
    validate_headers,
)


def test_normalize_header_lowercases_and_joins_spaces_and_hyphens() -> None:
    assert normalize_header(" In Stock ") == "in_stock"
    assert normalize_header("In-Stock") == "in_stock"
    assert normalize_header("Category") == "category"
    assert normalize_header(None) == ""


@pytest.mark.parametrize(
    ("raw", "expected_cents"),
    [("25.50", 2550), ("0", 0), ("10", 1000), ("10.005", 1001)],
)
def test_parse_price_cents_valid(raw: str, expected_cents: int) -> None:
    assert parse_price_cents(raw) == expected_cents


@pytest.mark.parametrize("raw", [None, "", "  ", "-5", "not-a-number"])
def test_parse_price_cents_rejects_invalid(raw: str | None) -> None:
    with pytest.raises(ImportRowError):
        parse_price_cents(raw)


@pytest.mark.parametrize("raw", ["nan", "NaN", "inf", "Infinity", "-inf", "1e30"])
def test_parse_price_cents_rejects_values_decimal_accepts_but_the_column_cannot(
    raw: str,
) -> None:
    """Decimal() parses all of these. Left to reach the end of the function they raise
    (InvalidOperation on the NaN comparison, OverflowError on int(Infinity)) or overflow
    the 32-bit column at flush — none of which is an ImportRowError, so a single such
    cell would 500 the whole upload instead of being reported as one bad line."""
    with pytest.raises(ImportRowError):
        parse_price_cents(raw)


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("50", 50),
        ("50 мл", 50),
        ("500ml", 500),
        ("50,5", 51),
        ("", None),
        (None, None),
    ],
)
def test_parse_volume_ml_reads_what_a_price_list_actually_writes(
    raw: str | None, expected: int | None
) -> None:
    """Единицы в ячейке, запятая вместо точки и пустая ячейка — три способа записи,
    которые встречаются в одном и том же прайсе."""
    assert parse_volume_ml(raw) == expected


@pytest.mark.parametrize("raw", ["0", "-50", "abc", "nan", "inf", "999999"])
def test_parse_volume_ml_rejects_what_would_be_a_lie_on_the_card(raw: str) -> None:
    """«0 мл» на карточке — утверждение, а не пропуск: пропуск — это пустая ячейка."""
    with pytest.raises(ImportRowError):
        parse_volume_ml(raw)


def test_volume_header_aliases_meet_at_one_column() -> None:
    """Прайс называет колонку как ему удобно; в строку она должна прийти одной."""
    assert normalize_header("Volume") == "volume"
    assert normalize_header("volume_ml") == "volume"
    assert normalize_header("Объём") == "volume"


@pytest.mark.parametrize("raw", ["true", "1", "yes", "y", "да", "TRUE", " Yes "])
def test_parse_in_stock_truthy(raw: str) -> None:
    assert parse_in_stock(raw) is True


@pytest.mark.parametrize("raw", ["false", "0", "no", "n", "нет", "FALSE"])
def test_parse_in_stock_falsy(raw: str) -> None:
    assert parse_in_stock(raw) is False


def test_parse_in_stock_defaults_true_when_blank() -> None:
    assert parse_in_stock(None) is True
    assert parse_in_stock("") is True
    assert parse_in_stock("   ") is True


def test_parse_in_stock_rejects_garbage() -> None:
    with pytest.raises(ImportRowError):
        parse_in_stock("maybe")


def test_parse_csv_rows_normalizes_headers_and_numbers_from_two() -> None:
    csv_text = "Name,Slug,Price,In Stock\nRose Serum,rose-serum,25.50,true\nBad Row,bad-row,,\n"
    rows = parse_csv_rows(csv_text.encode("utf-8"))

    assert [row_number for row_number, _ in rows] == [2, 3]
    assert rows[0][1] == {
        "name": "Rose Serum",
        "slug": "rose-serum",
        "price": "25.50",
        "in_stock": "true",
    }


def test_parse_csv_rows_empty_file_has_no_rows() -> None:
    assert parse_csv_rows(b"") == []


def _build_xlsx(headers: list[str], data_rows: list[list[object]]) -> bytes:
    workbook = openpyxl.Workbook()
    sheet = workbook.active
    assert sheet is not None
    sheet.append(headers)
    for row in data_rows:
        sheet.append(row)
    buffer = io.BytesIO()
    workbook.save(buffer)
    return buffer.getvalue()


def test_parse_xlsx_rows_normalizes_headers() -> None:
    content = _build_xlsx(
        ["Name", "Slug", "Price", "Category"],
        [["Rose Serum", "rose-serum", 25.5, "skincare"]],
    )

    rows = parse_xlsx_rows(content)

    assert rows == [
        (2, {"name": "Rose Serum", "slug": "rose-serum", "price": "25.5", "category": "skincare"})
    ]


def test_parse_xlsx_rows_skips_fully_blank_rows() -> None:
    content = _build_xlsx(
        ["Name", "Slug", "Price"],
        [["Rose Serum", "rose-serum", 25.5], [None, None, None]],
    )

    rows = parse_xlsx_rows(content)

    assert len(rows) == 1


def test_parse_rows_dispatches_by_extension() -> None:
    csv_content = b"Name,Slug,Price\nA,a,1\n"
    assert parse_rows("products.csv", csv_content) == parse_csv_rows(csv_content)


def test_parse_rows_rejects_unsupported_extension() -> None:
    with pytest.raises(ImportFileError):
        parse_rows("products.txt", b"whatever")


def test_validate_headers_reports_missing_columns() -> None:
    rows = [(2, {"name": "A", "slug": "a"})]  # missing "price"
    error = validate_headers(rows)
    assert error is not None
    assert "price" in error


def test_validate_headers_accepts_a_file_without_brand_and_category_columns() -> None:
    """Both are optional per row, so a file that never mentions them is a valid file."""
    rows = [(2, {"name": "A", "slug": "a", "price": "1"})]
    assert validate_headers(rows) is None


def test_validate_headers_passes_when_required_columns_present() -> None:
    rows = [(2, {"name": "A", "slug": "a", "price": "1", "brand": "Round Lab"})]
    assert validate_headers(rows) is None


def test_validate_headers_none_for_empty_rows() -> None:
    assert validate_headers([]) is None


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("Уход за глазами", "uhod-za-glazami"),
        ("Beauty of Joseon", "beauty-of-joseon"),
        ("  Тонеры / лосьоны  ", "tonery-losony"),
        ("eye-cream", "eye-cream"),
        ("!!!", ""),
    ],
)
def test_slugify_matches_the_slug_pattern_the_backend_requires(raw: str, expected: str) -> None:
    assert slugify(raw) == expected


def test_category_name_from_slug_is_readable_in_the_admin_list() -> None:
    assert category_name_from_slug("eye-cream") == "Eye Cream"
    assert category_name_from_slug("toner") == "Toner"


def test_normalize_header_accepts_the_camel_case_spelling_the_admin_panel_documents() -> None:
    """ "inStock" has no space or dash to normalize, so it used to land as "instock" and
    miss `row["in_stock"]` entirely — every row silently imported as in stock."""
    assert normalize_header("inStock") == "in_stock"
    assert normalize_header("InStock") == "in_stock"


def test_search_name_header_aliases_meet_at_one_column() -> None:
    """The export writes `searchName`; a hand-made file may use the form's caption."""
    assert normalize_header("searchName") == "search_name"
    assert normalize_header("search_name") == "search_name"
    assert normalize_header("Название для поиска") == "search_name"


def test_xlsx_rows_carry_every_header_even_when_a_row_is_short() -> None:
    """Which columns the file has is what decides whether an absent value means "leave it
    alone" or "clear it", so a short row must not look like a file without the column."""
    workbook = openpyxl.Workbook()
    sheet = workbook.active
    assert sheet is not None
    sheet.append(["name", "slug", "price", "brand"])
    sheet.append(["Serum", "serum", "10"])
    buffer = io.BytesIO()
    workbook.save(buffer)

    rows = parse_xlsx_rows(buffer.getvalue())

    assert len(rows) == 1
    assert set(rows[0][1]) == {"name", "slug", "price", "brand"}
    assert rows[0][1]["brand"] == ""


def test_alt_names_header_aliases_meet_at_one_column() -> None:
    """The export writes `altNames`; a hand-made file may use the form's caption."""
    assert normalize_header("altNames") == "alt_names"
    assert normalize_header("alt_names") == "alt_names"
    assert normalize_header("Как ещё называют") == "alt_names"
    assert normalize_header("Как еще называют") == "alt_names"


def test_alt_names_cell_splits_on_commas_and_semicolons() -> None:
    assert parse_alt_names(" тонер 9:1 ;тонер  би лаб, ,") == ["тонер 9:1", "тонер би лаб"]
    assert parse_alt_names("") == []
    # One entry per spelling: case and punctuation do not make a second one.
    assert parse_alt_names("Тонер 9:1, тонер 9-1") == ["Тонер 9:1"]


def test_alt_names_cell_refuses_a_fourth_or_a_long_one() -> None:
    with pytest.raises(ImportRowError):
        parse_alt_names("a, b, c, d")
    with pytest.raises(ImportRowError):
        parse_alt_names("x" * 61)
