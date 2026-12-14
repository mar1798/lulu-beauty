"""Building the certificate PDF: the owner's picture with three texts drawn over it.

The page takes the picture's aspect (its longer side is A4's, 842 pt), the picture is drawn
over the whole page, and each text is fitted into its box. Pure functions over bytes: no
database, no storage, so a test can build a PDF from a few lines of Pillow.

Cyrillic needs a font with the glyphs, and the standard PDF fonts have none: DejaVu Sans is
shipped in `fonts/` next to this module (licence file beside it), so it works the same in
the image, under `uv run` and in tests, with nothing installed on the host.
"""

import io
from dataclasses import dataclass
from datetime import UTC, datetime
from functools import lru_cache
from pathlib import Path

from PIL import Image
from reportlab.lib.colors import HexColor
from reportlab.lib.utils import ImageReader
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen.canvas import Canvas

from app.certificates.service import certificate_valid_until, shop_zone
from app.certificates.template import BoxAlign, BoxesSpec, BoxSpec
from app.money import format_price

FONTS_DIR = Path(__file__).parent / "fonts"
REGULAR_FONT = "DejaVuSans"
BOLD_FONT = "DejaVuSans-Bold"
# The longer side of A4 in points: the page is this on its long side, the picture's aspect on
# the other, so a landscape card prints on a landscape sheet and a portrait one on a portrait.
PAGE_LONG_SIDE_PT = 842.0
# A text never shrinks below this, however narrow the box: unreadable is worse than overflowing.
MIN_FONT_PT = 6.0
# Where the middle of lower-case letters sits above the baseline, in ems, so text is centred
# in its box by what is seen rather than by the font's ascent and descent.
VISUAL_MIDDLE_EM = 0.36


@dataclass(frozen=True)
class CertificateTexts:
    code: str
    face_value_cents: int
    valid_until: datetime


@lru_cache(maxsize=1)
def _register_fonts() -> None:
    pdfmetrics.registerFont(TTFont(REGULAR_FONT, str(FONTS_DIR / "DejaVuSans.ttf")))
    pdfmetrics.registerFont(TTFont(BOLD_FONT, str(FONTS_DIR / "DejaVuSans-Bold.ttf")))


def format_valid_until(moment: datetime) -> str:
    """The last day the certificate works, a date in the shop's timezone: "31.12.2026"."""
    return moment.astimezone(shop_zone()).strftime("%d.%m.%Y")


def _page_size(width_px: int, height_px: int) -> tuple[float, float]:
    scale = PAGE_LONG_SIDE_PT / max(width_px, height_px)
    return width_px * scale, height_px * scale


def _draw_box(canvas: Canvas, text: str, box: BoxSpec, page_w: float, page_h: float) -> None:
    font = BOLD_FONT if box.bold else REGULAR_FONT
    box_w, box_h = box.w * page_w, box.h * page_h
    size = min(box.font_size * page_h, box_h)
    width = pdfmetrics.stringWidth(text, font, size)
    if width > box_w:
        size = max(size * box_w / width, MIN_FONT_PT)
        width = pdfmetrics.stringWidth(text, font, size)
    left = box.x * page_w
    if box.align is BoxAlign.CENTER:
        left += (box_w - width) / 2
    elif box.align is BoxAlign.RIGHT:
        left += box_w - width
    # PDF's origin is the bottom left, the boxes' is the top left.
    middle = page_h - (box.y * page_h + box_h / 2)
    canvas.setFillColor(HexColor(box.color))
    canvas.setFont(font, size)
    canvas.drawString(left, middle - size * VISUAL_MIDDLE_EM, text)


def build_certificate_pdf(image: bytes, boxes: BoxesSpec, texts: CertificateTexts) -> bytes:
    """The certificate as a one-page PDF. `image` is the stored template picture."""
    _register_fonts()
    with Image.open(io.BytesIO(image)) as source:
        width_px, height_px = source.size
        # Flattened onto white: a PDF viewer would otherwise show a transparent template
        # over whatever the printer driver feels like.
        rgba = source.convert("RGBA")
        flat = Image.new("RGB", rgba.size, (255, 255, 255))
        flat.paste(rgba, mask=rgba.getchannel("A"))

    page_w, page_h = _page_size(width_px, height_px)
    buffer = io.BytesIO()
    canvas = Canvas(buffer, pagesize=(page_w, page_h), pageCompression=1)
    canvas.setTitle("Подарочный сертификат")
    # JPEG so reportlab embeds the picture as DCT; a PIL image would be written as raw
    # Flate-compressed pixels, many times the size of the upload.
    jpeg = io.BytesIO()
    flat.save(jpeg, "JPEG", quality=90)
    jpeg.seek(0)
    canvas.drawImage(ImageReader(jpeg), 0, 0, width=page_w, height=page_h)
    _draw_box(canvas, texts.code, boxes.code, page_w, page_h)
    _draw_box(canvas, format_price(texts.face_value_cents), boxes.face_value, page_w, page_h)
    _draw_box(canvas, format_valid_until(texts.valid_until), boxes.expiry, page_w, page_h)
    canvas.showPage()
    canvas.save()
    return buffer.getvalue()


def sample_valid_until(now: datetime | None = None) -> datetime:
    """An expiry for the preview: what a certificate paid for today would carry."""
    return certificate_valid_until(now or datetime.now(UTC))


# The code the preview shows: well-formed, but not one that could ever be issued.
SAMPLE_CODE = "GIFT-XXXX-XXXX"
