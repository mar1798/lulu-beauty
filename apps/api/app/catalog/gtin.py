"""A variant's barcode — its GTIN (EAN-13 on most packages) — checked and normalised.

The barcode belongs to the variant, not to the product: 30 ml and 50 ml of one serum, or
two shades of one lipstick, are two trade items with two barcodes. It is the strongest key
Google has for "this product is that product" — in Lens, Shopping and merchant listings —
which is why the product page writes it into the structured data (`docs/seo.md`).

Stored as the digits the owner typed off the package, without the spaces or dashes a
price list may carry: 8, 12, 13 or 14 of them (EAN-8, UPC-A, EAN-13, GTIN-14), with a
valid GS1 check digit. The length is kept rather than padded to 14, because the markup
names the property by it (`gtin13` for an EAN-13). Two spellings of one item — a UPC-A
and the same number as a zero-led EAN-13 — are compared by `gtin_key`, which pads them.
"""

import re

GTIN_LENGTHS = (8, 12, 13, 14)
# The longest raw value worth looking at: 14 digits plus the separators a price list may
# put between groups of them. Anything longer is refused before it is parsed.
MAX_RAW_GTIN_LENGTH = 32
_SEPARATORS = re.compile(r"[\s\-]")


class InvalidGtinError(ValueError):
    """Not a barcode: wrong length, not digits, or the check digit does not add up."""


def gs1_check_digit(body: str) -> int:
    """The GS1 check digit for every digit but the last one.

    Weights 3 and 1 alternate from the right — the digit next to the check digit is
    weighted 3 — which is the same rule for every GTIN length.
    """
    total = sum(
        int(digit) * (3 if index % 2 == 0 else 1) for index, digit in enumerate(reversed(body))
    )
    return (10 - total % 10) % 10


def normalize_gtin(raw: str | None) -> str | None:
    """The barcode as it is stored, None for a blank value; `InvalidGtinError` otherwise.

    A spreadsheet that took the barcode for a number hands it over as `4006381333931.0`;
    the `.0` is dropped. One in scientific notation (`4.00638E+12`) has lost digits and is
    refused like any other wrong barcode — the check digit catches what the length does not.
    """
    text = _SEPARATORS.sub("", raw or "")
    if not text:
        return None
    if len(text) > MAX_RAW_GTIN_LENGTH:
        raise InvalidGtinError("barcode is too long")
    text = text.removesuffix(".0")
    if not text.isascii() or not text.isdigit() or len(text) not in GTIN_LENGTHS:
        raise InvalidGtinError("a barcode is 8, 12, 13 or 14 digits")
    if gs1_check_digit(text[:-1]) != int(text[-1]):
        raise InvalidGtinError("the check digit does not match")
    return text


def gtin_key(gtin: str) -> str:
    """What makes two barcodes one: the GTIN-14 form, zero-padded on the left.

    A UPC-A `012345678905` and the EAN-13 `0012345678905` are the same item, and so is the
    GTIN-14 `00012345678905`. Mirrored in SQL as `lpad(gtin, 14, '0')`.
    """
    return gtin.zfill(14)
