import uuid
from datetime import datetime

from pydantic import Field, field_validator

from app.articles.text import normalize_body, normalize_lead
from app.catalog.schemas import SLUG_PATTERN, ProductResponse
from app.common.limits import (
    MAX_ARTICLE_BODY_LENGTH,
    MAX_ARTICLE_CATEGORIES,
    MAX_ARTICLE_LEAD_LENGTH,
    MAX_ARTICLE_PRODUCTS,
    MAX_ARTICLE_TITLE_LENGTH,
)
from app.common.schemas import CamelModel
from app.common.text import single_line


def _unique(ids: list[uuid.UUID]) -> list[uuid.UUID]:
    """The ids in their first-seen order, each once: a product picked twice is one card."""
    return list(dict.fromkeys(ids))


class ArticleWriteRequest(CamelModel):
    """`POST /admin/articles` and `PUT /admin/articles/{id}`: the whole article.

    A full replacement, like a news slide: the form always holds every field, and the
    lists are the links in their new order. The raw ceilings on `lead` and `body` only
    stop a pasted novel before it is tidied; the real limits are checked after tidying,
    counted in what a reader sees.
    """

    slug: str = Field(min_length=1, max_length=255, pattern=SLUG_PATTERN)
    title: str = Field(min_length=1, max_length=MAX_ARTICLE_TITLE_LENGTH * 2)
    lead: str = Field(default="", max_length=MAX_ARTICLE_LEAD_LENGTH * 2)
    body: str = Field(default="", max_length=MAX_ARTICLE_BODY_LENGTH * 2)
    is_published: bool = False
    product_ids: list[uuid.UUID] = Field(default_factory=list, max_length=MAX_ARTICLE_PRODUCTS * 2)
    category_ids: list[uuid.UUID] = Field(
        default_factory=list, max_length=MAX_ARTICLE_CATEGORIES * 2
    )

    @field_validator("title")
    @classmethod
    def _validate_title(cls, value: str) -> str:
        title = single_line(value)
        if title == "":
            raise ValueError("title: required")
        if len(title) > MAX_ARTICLE_TITLE_LENGTH:
            raise ValueError(f"title: at most {MAX_ARTICLE_TITLE_LENGTH} characters")
        return title

    @field_validator("lead")
    @classmethod
    def _validate_lead(cls, value: str) -> str:
        lead = normalize_lead(value)
        if len(lead) > MAX_ARTICLE_LEAD_LENGTH:
            raise ValueError(f"lead: at most {MAX_ARTICLE_LEAD_LENGTH} characters")
        return lead

    @field_validator("body")
    @classmethod
    def _validate_body(cls, value: str) -> str:
        body = normalize_body(value)
        if len(body) > MAX_ARTICLE_BODY_LENGTH:
            raise ValueError(f"body: at most {MAX_ARTICLE_BODY_LENGTH} characters")
        return body

    @field_validator("product_ids")
    @classmethod
    def _validate_products(cls, value: list[uuid.UUID]) -> list[uuid.UUID]:
        ids = _unique(value)
        if len(ids) > MAX_ARTICLE_PRODUCTS:
            raise ValueError(f"productIds: at most {MAX_ARTICLE_PRODUCTS}")
        return ids

    @field_validator("category_ids")
    @classmethod
    def _validate_categories(cls, value: list[uuid.UUID]) -> list[uuid.UUID]:
        ids = _unique(value)
        if len(ids) > MAX_ARTICLE_CATEGORIES:
            raise ValueError(f"categoryIds: at most {MAX_ARTICLE_CATEGORIES}")
        return ids


class ArticleProductLinkResponse(CamelModel):
    """A linked product as the admin form shows it: enough for a chip, withdrawn or not."""

    id: uuid.UUID
    name: str
    slug: str
    brand: str | None
    # Withdrawn products keep their link but are not on the public page.
    is_deleted: bool


class ArticleCategoryLinkResponse(CamelModel):
    id: uuid.UUID
    name: str
    slug: str


class ArticleAdminResponse(CamelModel):
    id: uuid.UUID
    slug: str
    title: str
    lead: str
    body: str
    is_published: bool
    published_at: datetime | None
    created_at: datetime
    updated_at: datetime
    products: list[ArticleProductLinkResponse]
    categories: list[ArticleCategoryLinkResponse]


class ArticleListItemResponse(CamelModel):
    """An article on the `/guides` hub and in the sitemap: published ones only."""

    slug: str
    title: str
    lead: str
    published_at: datetime
    updated_at: datetime
    # Live linked products and linked categories: the site's indexing rule needs them
    # (`docs/seo.md`, "Articles") without fetching every article.
    product_count: int
    category_count: int


class ArticleCategoryResponse(CamelModel):
    id: uuid.UUID
    name: str
    slug: str


class ArticlePageResponse(CamelModel):
    """A published article's page: the text, and the links as the page draws them."""

    slug: str
    title: str
    lead: str
    # Plain text with the owner's markup (`app/articles/text.py`), never HTML.
    body: str
    published_at: datetime
    updated_at: datetime
    # Live products only, in the owner's order, as the catalogue's cards.
    products: list[ProductResponse]
    categories: list[ArticleCategoryResponse]
