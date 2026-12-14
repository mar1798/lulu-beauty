"""Gift certificate code strings: `GIFT-XXXX-XXXX`.

Eight random characters from the promo codes' 32-letter alphabet (upper-case letters and
digits without the look-alikes 0/O and 1/I), grouped in fours behind a fixed `GIFT-` prefix.
The prefix is what tells a certificate from a promo code at a glance, and the owner may not
type it into a promo code of their own.
"""

import secrets
import unicodedata

from app.promotions.codes import CODE_ALPHABET

PREFIX = "GIFT"
GROUP_LENGTH = 4
BODY_LENGTH = 2 * GROUP_LENGTH
_CYRILLIC_LOOKALIKES = str.maketrans("АВЕКМНРСТХУ", "ABEKMHPCTXY")


def generate_certificate_code() -> str:
    body = "".join(secrets.choice(CODE_ALPHABET) for _ in range(BODY_LENGTH))
    return format_code(body)


def format_code(body: str) -> str:
    return f"{PREFIX}-{body[:GROUP_LENGTH]}-{body[GROUP_LENGTH:]}"


def fold_code_chars(raw: str) -> str:
    """Upper-cased alphanumerics of `raw`, full-width and Cyrillic look-alikes mapped to Latin.

    The shared first step of an exact lookup and a partial search, so both read «сахa» alike.
    """
    text = unicodedata.normalize("NFKC", raw).upper().translate(_CYRILLIC_LOOKALIKES)
    return "".join(ch for ch in text if ch.isalnum())


def normalize_certificate_code(raw: str) -> str | None:
    """What the customer typed, as the stored `GIFT-XXXX-XXXX`; None when it cannot be one.

    The `GIFT` prefix is required. Case, spaces and any separators are ignored
    (`giftabcdefgh`, ` GIFT ABCD EFGH `, `GIFT.ABCD.EFGH`), and full-width and Cyrillic
    look-alike letters are mapped to Latin. A character outside the alphabet makes it None.
    Without the prefix it is never a certificate, so it is never confused with a promo code.
    """
    cleaned = fold_code_chars(raw)
    if len(cleaned) != len(PREFIX) + BODY_LENGTH or not cleaned.startswith(PREFIX):
        return None
    body = cleaned[len(PREFIX) :]
    if any(ch not in CODE_ALPHABET for ch in body):
        return None
    return format_code(body)
