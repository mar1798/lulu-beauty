"""Request and response shapes of the gift certificate designs (`/admin/certificates/designs`).

A design is a product with no brand, category, volume or shade, so it has schemas of its
own instead of a `ProductResponse` full of nulls. The requests refuse unknown fields
(`extra="forbid"`): a goods-only field such as `brand` is a 422 from pydantic, not
something silently ignored.
"""

import uuid
from datetime import datetime

from pydantic import ConfigDict, Field, field_validator

from app.catalog.schemas import (
    SLUG_PATTERN,
    ProductImageResponse,
    require_description_length,
    require_product_alt_names,
    require_search_name,
)
from app.common.limits import MAX_DESCRIPTION_HTML_LENGTH
from app.common.schemas import CamelModel, require_not_null


class FaceValueResponse(CamelModel):
    """One face value of a design: a variant whose price is the value itself."""

    id: uuid.UUID
    face_value_cents: int
    in_stock: bool


class FaceValueRequest(CamelModel):
    """One row of the owner's face value list.

    The amount is not bounded here: `ProductService` refuses a non-positive, oversized or
    fractional-som (not a multiple of 100 cents) one as `face_value_invalid`, a code the form
    can point at a row with. `id` only says "this existing value" - an id with another
    amount is `certificate_face_value_immutable`.
    """

    model_config = ConfigDict(extra="forbid")

    id: uuid.UUID | None = None
    face_value_cents: int
    in_stock: bool = True


class PublicCertificateResponse(CamelModel):
    """A design on sale, as `GET /certificates` returns it.

    The storefront's slice of `CertificateDesignResponse`: no search fields, no dates, no
    hidden photos. `face_values[].id` is the variant id the cart is told about.
    """

    id: uuid.UUID
    name: str
    slug: str
    description: str | None
    description_html: str | None
    price_cents: int
    in_stock: bool
    face_values: list[FaceValueResponse]
    images: list[ProductImageResponse]


class CertificateDesignResponse(CamelModel):
    id: uuid.UUID
    name: str
    slug: str
    description: str | None
    description_html: str | None
    search_name: str | None
    alt_names: list[str]
    # The cheapest face value, as for goods; `in_stock` is "any face value is".
    price_cents: int
    in_stock: bool
    face_values: list[FaceValueResponse]
    images: list[ProductImageResponse]
    # Set on an archived design; only the listing with `includeDeleted` returns one.
    deleted_at: datetime | None
    created_at: datetime
    updated_at: datetime


class CertificateDesignCreateRequest(CamelModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1, max_length=255)
    slug: str = Field(min_length=1, max_length=255, pattern=SLUG_PATTERN)
    description: str | None = None
    # As for goods: when present it wins and `description` is derived from it.
    description_html: str | None = Field(default=None, max_length=MAX_DESCRIPTION_HTML_LENGTH)
    search_name: str | None = None
    alt_names: list[str] = Field(default_factory=list, max_length=20)
    # Length is the service's to judge (`product_variants_empty`, `too_many_variants`).
    face_values: list[FaceValueRequest]

    @field_validator("search_name")
    @classmethod
    def _validate_search_name(cls, value: str | None) -> str | None:
        return require_search_name(value)

    @field_validator("alt_names")
    @classmethod
    def _validate_alt_names(cls, value: list[str]) -> list[str]:
        return require_product_alt_names(value)

    @field_validator("description_html")
    @classmethod
    def _validate_description_html(cls, value: str | None) -> str | None:
        return require_description_length(value)


class CertificateDesignUpdateRequest(CamelModel):
    """PATCH: an omitted field is left alone, `faceValues` is a full replacement."""

    model_config = ConfigDict(extra="forbid")

    name: str | None = Field(default=None, min_length=1, max_length=255)
    slug: str | None = Field(default=None, min_length=1, max_length=255, pattern=SLUG_PATTERN)
    description: str | None = None
    description_html: str | None = Field(default=None, max_length=MAX_DESCRIPTION_HTML_LENGTH)
    search_name: str | None = None
    alt_names: list[str] | None = Field(default=None, max_length=20)
    # `null` is "leave alone", as goods' `variants`; `[]` is `product_variants_empty`.
    face_values: list[FaceValueRequest] | None = None

    @field_validator("search_name")
    @classmethod
    def _validate_search_name(cls, value: str | None) -> str | None:
        return require_search_name(value)

    @field_validator("alt_names")
    @classmethod
    def _validate_alt_names(cls, value: list[str]) -> list[str]:
        return require_product_alt_names(value)

    @field_validator("description_html")
    @classmethod
    def _validate_description_html(cls, value: str | None) -> str | None:
        return require_description_length(value)

    @field_validator("name", "slug", "alt_names", mode="before")
    @classmethod
    def _reject_null(cls, value: object) -> object:
        return require_not_null(value)
