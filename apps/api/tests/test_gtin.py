"""`catalog/gtin.py` — the variant's barcode, checked and normalised (SEO_PLAN.md, 8.4)."""

import pytest

from app.catalog.gtin import InvalidGtinError, gs1_check_digit, gtin_key, normalize_gtin


@pytest.mark.parametrize(
    "barcode",
    [
        "4006381333931",  # EAN-13
        "96385074",  # EAN-8
        "036000291452",  # UPC-A
        "10036000291459",  # GTIN-14
        "8809598454385",  # a Korean EAN-13 (prefix 880)
    ],
)
def test_accepts_every_gtin_length_with_a_valid_check_digit(barcode: str) -> None:
    assert normalize_gtin(barcode) == barcode


def test_strips_the_spaces_and_dashes_a_price_list_puts_between_groups() -> None:
    assert normalize_gtin(" 4 006381-333931 ") == "4006381333931"


def test_drops_the_point_zero_a_spreadsheet_adds_to_a_number_cell() -> None:
    assert normalize_gtin("4006381333931.0") == "4006381333931"


@pytest.mark.parametrize("blank", [None, "", "   ", " - "])
def test_blank_is_none(blank: str | None) -> None:
    assert normalize_gtin(blank) is None


@pytest.mark.parametrize(
    "barcode",
    [
        "4006381333932",  # wrong check digit
        "40063813339",  # 11 digits
        "123456789012345",  # 15 digits
        "4.00638E+12",  # a spreadsheet's scientific notation: digits are gone
        "40063813339З1",  # a Cyrillic letter among the digits
        "٤٠٠٦٣٨١٣٣٣٩٣١",  # Arabic-Indic digits pass `isdigit` but are not a barcode
        "1" * 40,
    ],
)
def test_refuses_anything_that_is_not_a_barcode(barcode: str) -> None:
    with pytest.raises(InvalidGtinError):
        normalize_gtin(barcode)


def test_check_digit_follows_gs1() -> None:
    assert gs1_check_digit("400638133393") == 1
    assert gs1_check_digit("9638507") == 4


def test_upc_and_its_zero_led_ean_are_one_item() -> None:
    assert gtin_key("036000291452") == gtin_key("0036000291452") == "00036000291452"
