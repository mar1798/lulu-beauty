"""Slugs from arbitrary text — shared by the import, the brand directory and its migration."""

import re

# Practical transliteration, not GOST: a slug has to be readable, not reversible.
# Mirrors packages/widgets/src/utils/slug.ts, which builds slugs for the same columns
# from the admin forms.
_TRANSLITERATION = {
    "а": "a", "б": "b", "в": "v", "г": "g", "д": "d", "е": "e", "ё": "e", "ж": "zh",
    "з": "z", "и": "i", "й": "y", "к": "k", "л": "l", "м": "m", "н": "n", "о": "o",
    "п": "p", "р": "r", "с": "s", "т": "t", "у": "u", "ф": "f", "х": "h", "ц": "ts",
    "ч": "ch", "ш": "sh", "щ": "sch", "ъ": "", "ы": "y", "ь": "", "э": "e", "ю": "yu",
    "я": "ya",
}  # fmt: skip


def slugify(value: str) -> str:
    """A `SLUG_PATTERN`-shaped slug from arbitrary text (may be empty if nothing survives)."""
    transliterated = "".join(_TRANSLITERATION.get(char, char) for char in value.lower())
    return re.sub(r"[^a-z0-9]+", "-", transliterated).strip("-")[:255].strip("-")
