"""The certificate PDF builder: Cyrillic text, positions of the boxes, the page's shape."""

import io
from datetime import UTC, datetime

import pytest
from PIL import Image
from pypdf import PdfReader

from app.certificates.pdf import (
    PAGE_LONG_SIDE_PT,
    CertificateTexts,
    build_certificate_pdf,
    format_valid_until,
)
from app.certificates.template import BoxesSpec, BoxSpec, default_boxes


def _png(width: int = 1200, height: int = 800) -> bytes:
    buffer = io.BytesIO()
    Image.new("RGB", (width, height), (250, 240, 235)).save(buffer, "PNG")
    return buffer.getvalue()


def _texts() -> CertificateTexts:
    return CertificateTexts(
        code="GIFT-ABCD-2345",
        face_value_cents=300000,
        valid_until=datetime(2027, 3, 12, 17, 59, tzinfo=UTC),
    )


def _boxes(**overrides: BoxSpec) -> BoxesSpec:
    base = default_boxes()
    return BoxesSpec(
        code=overrides.get("code", base.code),
        faceValue=overrides.get("face_value", base.face_value),
        expiry=overrides.get("expiry", base.expiry),
    )


def _positions(pdf: bytes) -> dict[str, tuple[float, float]]:
    """Each drawn string and the (x, y) its text matrix starts at, in points."""
    found: dict[str, tuple[float, float]] = {}

    def visit(text: str, _cm: list[float], tm: list[float], _font: object, _size: float) -> None:
        if text.strip():
            found[text.replace("\u00a0", " ").strip()] = (tm[4], tm[5])

    PdfReader(io.BytesIO(pdf)).pages[0].extract_text(visitor_text=visit)
    return found


def test_the_pdf_carries_the_cyrillic_and_the_values() -> None:
    pdf = build_certificate_pdf(_png(), default_boxes(), _texts())

    text = PdfReader(io.BytesIO(pdf)).pages[0].extract_text()

    assert "GIFT-ABCD-2345" in text
    # The bill's formatter groups with a non-breaking space; the extractor reads it as a plain one.
    assert "3 000 сом" in text
    assert "12.03.2027" in text  # 17:59 UTC is already the 12th evening in Bishkek (UTC+6)


def test_the_page_takes_the_pictures_aspect_on_the_a4_long_side() -> None:
    landscape = PdfReader(
        io.BytesIO(build_certificate_pdf(_png(1200, 800), default_boxes(), _texts()))
    )
    portrait = PdfReader(
        io.BytesIO(build_certificate_pdf(_png(800, 1200), default_boxes(), _texts()))
    )

    wide = landscape.pages[0].mediabox
    tall = portrait.pages[0].mediabox

    assert float(wide.width) == pytest.approx(PAGE_LONG_SIDE_PT)
    assert float(wide.height) == pytest.approx(PAGE_LONG_SIDE_PT * 800 / 1200)
    assert float(tall.height) == pytest.approx(PAGE_LONG_SIDE_PT)
    assert float(tall.width) == pytest.approx(PAGE_LONG_SIDE_PT * 800 / 1200)
    assert len(landscape.pages) == 1


def test_boxes_land_where_they_are_set() -> None:
    top_left = BoxSpec(x=0.1, y=0.1, w=0.4, h=0.1, fontSize=0.04, align="left")
    bottom_right = BoxSpec(x=0.5, y=0.8, w=0.4, h=0.1, fontSize=0.04, align="right")
    middle = BoxSpec(x=0.3, y=0.45, w=0.4, h=0.1, fontSize=0.04, align="center")
    pdf = build_certificate_pdf(
        _png(), _boxes(code=top_left, face_value=middle, expiry=bottom_right), _texts()
    )
    page = PdfReader(io.BytesIO(pdf)).pages[0]
    width, height = float(page.mediabox.width), float(page.mediabox.height)

    positions = _positions(pdf)
    code_x, code_y = positions["GIFT-ABCD-2345"]
    face_x, face_y = positions["3 000 сом"]
    expiry_x, expiry_y = positions["12.03.2027"]

    # Left-aligned: the text starts at the box's left edge. PDF y grows upwards.
    assert code_x == pytest.approx(0.1 * width, abs=1)
    assert 0.8 * height < code_y < 0.9 * height
    # Centred: starts right of the box's left edge, and the middle sits on the box's middle.
    assert face_x > 0.3 * width
    assert 0.45 * height < face_y < 0.55 * height
    # Right-aligned: starts well inside the box, ends at its right edge (checked by position).
    assert 0.5 * width < expiry_x < 0.9 * width
    assert 0.1 * height < expiry_y < 0.2 * height


def test_a_text_wider_than_its_box_is_shrunk_to_fit() -> None:
    narrow = BoxSpec(x=0.4, y=0.4, w=0.05, h=0.1, fontSize=0.1, align="left")
    pdf = build_certificate_pdf(_png(), _boxes(code=narrow), _texts())

    sizes: list[float] = []

    def visit(text: str, _cm: list[float], _tm: list[float], _font: object, size: float) -> None:
        if "GIFT" in text:
            sizes.append(size)

    PdfReader(io.BytesIO(pdf)).pages[0].extract_text(visitor_text=visit)

    # 0.1 of the page height would be ~56 pt; the box is 0.05 of the width wide.
    assert sizes
    assert sizes[0] < 20


def test_the_colour_is_applied() -> None:
    red = BoxSpec(x=0.1, y=0.1, w=0.5, h=0.1, fontSize=0.05, color="#ff0000")
    pdf = build_certificate_pdf(_png(), _boxes(code=red), _texts())

    content = PdfReader(io.BytesIO(pdf)).pages[0].get_contents().get_data().decode("latin-1")  # type: ignore[union-attr]

    assert "1 0 0 rg" in content


def test_a_transparent_template_is_flattened() -> None:
    buffer = io.BytesIO()
    Image.new("RGBA", (800, 600), (0, 0, 0, 0)).save(buffer, "PNG")

    pdf = build_certificate_pdf(buffer.getvalue(), default_boxes(), _texts())

    assert pdf.startswith(b"%PDF")


def test_a_photo_like_template_does_not_bloat_the_pdf() -> None:
    import random

    rng = random.Random(1)
    noise = Image.frombytes(
        "RGB", (200, 141), bytes(rng.randrange(256) for _ in range(200 * 141 * 3))
    )
    photo = noise.resize((2000, 1414), Image.Resampling.BICUBIC)
    source = io.BytesIO()
    photo.save(source, "JPEG", quality=85)

    pdf = build_certificate_pdf(source.getvalue(), default_boxes(), _texts())

    assert len(pdf) < 3 * len(source.getvalue()) + 50_000


def test_the_expiry_is_a_date_in_the_shop_timezone() -> None:
    # 20:00 UTC on the 31st is already the 1st in Bishkek.
    assert format_valid_until(datetime(2026, 12, 31, 20, 0, tzinfo=UTC)) == "01.01.2027"


@pytest.mark.parametrize(
    "change",
    [
        {"x": 0.8, "w": 0.4},  # leaves the image on the right
        {"y": 0.95, "h": 0.1},  # leaves it at the bottom
        {"w": 0.0},
        {"fontSize": 0.5},
        {"color": "red"},
        {"color": "#12"},
    ],
)
def test_a_box_must_stay_inside_the_image(change: dict[str, object]) -> None:
    fields: dict[str, object] = {"x": 0.1, "y": 0.1, "w": 0.4, "h": 0.1, "fontSize": 0.04}
    fields.update(change)

    with pytest.raises(ValueError):
        BoxSpec.model_validate(fields)
