"""The one way money is written in text: "1 250 сом", "3050 сом", "12,50 сом"."""

CENTS_IN_UNIT = 100
# U+00A0, the group separator ru-RU's Intl.NumberFormat uses on the site, so the bot
# and the page both render "1 250 сом" (see packages/widgets/src/atoms/price).
THOUSANDS_SEPARATOR = "\u00a0"
# The shop says "сом", not the ISO code in settings.currency (KGS) — that one is for
# the Excel export's column headers, where a machine-readable code is the point.
CURRENCY_LABEL = "сом"


def format_price(cents: int, *, grouped: bool = True) -> str:
    """`grouped=False` drops the thousands separator — "3050 сом", the way the bill writes it."""
    units, remainder = divmod(cents, CENTS_IN_UNIT)
    digits = f"{units:,}".replace(",", THOUSANDS_SEPARATOR) if grouped else str(units)
    if remainder == 0:
        return f"{digits} {CURRENCY_LABEL}"
    return f"{digits},{remainder:02d} {CURRENCY_LABEL}"
