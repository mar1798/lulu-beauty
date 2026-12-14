"""Certificate code strings: format, alphabet, normalisation."""

import re

import pytest

from app.certificates.codes import generate_certificate_code, normalize_certificate_code
from app.promotions.codes import CODE_ALPHABET

SHAPE = re.compile(rf"^GIFT-[{CODE_ALPHABET}]{{4}}-[{CODE_ALPHABET}]{{4}}$")


def test_the_alphabet_is_thirty_two_letters_without_lookalikes() -> None:
    assert len(set(CODE_ALPHABET)) == 32
    assert not set("01OI") & set(CODE_ALPHABET)


def test_a_generated_code_has_the_certificate_shape() -> None:
    codes = {generate_certificate_code() for _ in range(200)}

    assert all(SHAPE.fullmatch(code) for code in codes)
    assert all(len(code) == 14 for code in codes)
    assert len(codes) > 190  # random, not constant


@pytest.mark.parametrize(
    "raw",
    [
        "GIFT-ABCD-EFGH",
        "GIFTABCDEFGH",
        "gift-abcd-efgh",
        "  gift abcd efgh ",
        "GIFT–ABCD–EFGH",
        "GIFT.ABCD.EFGH",
        "G I F T abcd efgh",
        "ＧＩＦＴ-ＡＢＣＤ-ＥＦＧＨ",
    ],
)
def test_a_typed_code_is_normalised(raw: str) -> None:
    assert normalize_certificate_code(raw) == "GIFT-ABCD-EFGH"


def test_cyrillic_lookalikes_are_mapped_to_latin() -> None:
    # Cyrillic А, В, С, Е in the first group.
    assert normalize_certificate_code("GIFT-АВСЕ-EFGH") == "GIFT-ABCE-EFGH"
    assert normalize_certificate_code("ГИФТ-ABCD-EFGH") is None


@pytest.mark.parametrize(
    "raw",
    [
        "abcd-efgh",
        "ABCDEFGH",
        "abcd efgh\n",
        "ABCD-EFGH",
        "GIFT-ABCD-ЕFGО",  # Cyrillic О has no Latin mapping and is not in the alphabet
        "",
        "GIFT",
        "GIFT-ABCD",
        "GIFT-ABCD-EFGHJ",
        "ABCDEFG",
        "GIFT-ABCD-EFG0",
        "GIFT-ABCD-EFGI",
        "SULU-AB3CD",
    ],
)
def test_something_that_cannot_be_a_certificate_is_none(raw: str) -> None:
    assert normalize_certificate_code(raw) is None


def test_fold_code_chars_maps_lookalikes_and_drops_separators() -> None:
    from app.certificates.codes import fold_code_chars

    assert fold_code_chars("сахa-2 ") == "CAXA2"
