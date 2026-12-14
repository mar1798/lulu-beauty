"""The PDF template of a design: the boxes the three texts are placed in, and their rules.

Geometry is kept in fractions of the image, origin at the top left, so the same numbers
describe the picture at any resolution and an editor on the site can drag boxes over a
scaled-down preview without converting anything.
"""

import enum
import re
from typing import Self

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.common.schemas import CamelModel

# Hex colour only: "#RGB" is refused so that one spelling reaches the builder.
COLOR_PATTERN = re.compile(r"^#[0-9a-fA-F]{6}$")
# Font size as a fraction of the image height. 0.2 is a fifth of the page, already far past
# any sensible text; the floor keeps a typo from producing an invisible one.
MIN_FONT_SIZE = 0.005
MAX_FONT_SIZE = 0.2
# Boxes narrower than this are not usable and are almost always a drag that went wrong.
MIN_BOX_SIDE = 0.01


class BoxAlign(enum.StrEnum):
    LEFT = "left"
    CENTER = "center"
    RIGHT = "right"


class BoxSpec(CamelModel):
    """Where one text goes and how it looks. `x`, `y`, `w`, `h` are fractions of the image."""

    model_config = ConfigDict(extra="forbid", alias_generator=None, populate_by_name=True)

    x: float = Field(ge=0, le=1)
    y: float = Field(ge=0, le=1)
    w: float = Field(ge=MIN_BOX_SIDE, le=1)
    h: float = Field(ge=MIN_BOX_SIDE, le=1)
    # Fraction of the image height; the builder shrinks it when the text is wider than the box.
    font_size: float = Field(ge=MIN_FONT_SIZE, le=MAX_FONT_SIZE, alias="fontSize")
    color: str = "#000000"
    align: BoxAlign = BoxAlign.CENTER
    bold: bool = False

    @model_validator(mode="after")
    def _inside_the_image(self) -> Self:
        # A small tolerance for float noise from a drag handle at the very edge.
        if self.x + self.w > 1.0001 or self.y + self.h > 1.0001:
            raise ValueError("box leaves the image")
        if not COLOR_PATTERN.match(self.color):
            raise ValueError("colour must be #RRGGBB")
        return self


class BoxesSpec(BaseModel):
    """The three boxes of a template, as written to `gift_certificate_templates.boxes`."""

    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    code: BoxSpec
    face_value: BoxSpec = Field(alias="faceValue")
    expiry: BoxSpec


def default_boxes() -> BoxesSpec:
    """A starting layout for a freshly uploaded image: three centred lines, one under another.

    Only a starting point - the owner moves them onto the right places of the picture.
    """
    return BoxesSpec(
        code=BoxSpec(x=0.2, y=0.55, w=0.6, h=0.1, fontSize=0.05, bold=True),
        faceValue=BoxSpec(x=0.2, y=0.4, w=0.6, h=0.1, fontSize=0.06, bold=True),
        expiry=BoxSpec(x=0.2, y=0.7, w=0.6, h=0.06, fontSize=0.03),
    )
