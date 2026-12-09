import uuid
from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, Integer, String, Text
from sqlalchemy import text as sql_text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.common.mixins import TimestampMixin, UUIDPrimaryKeyMixin
from app.db import Base


class Article(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """An article of the `/guides` section (`SEO_PLAN.md`, phase 7).

    The owner writes it in the admin; code never fills `title`, `lead` or `body` (plan
    rule 2). The body is plain text with a markup the owner can type without a toolbar —
    a blank line between paragraphs, `## ` opening a subheading, `- ` opening a list
    item — stored as typed and turned into elements by the site, never into HTML.

    `published_at` is stamped the first time the article is published and kept through
    any later unpublish and republish: it is the date the article first appeared, which
    is what `datePublished` means. `updated_at` (the mixin) moves only when the article
    or its links actually change — see `ArticleService.update`.

    Linked products and categories are side tables (`article_products`,
    `article_categories`) with a position, so the owner's order is the page's order.
    A product withdrawn later keeps its link row; the public page simply leaves it out.
    """

    __tablename__ = "articles"

    # Lower-case latin, `SLUG_PATTERN`: the page is `/guides/<slug>`. No history — a
    # renamed article's old address is a 404, like a renamed category.
    slug: Mapped[str] = mapped_column(String(255), unique=True, index=True)
    title: Mapped[str] = mapped_column(String(255))
    # One or two sentences: under the title on the hub and the source of the meta
    # description. Empty while the article is a draft.
    lead: Mapped[str] = mapped_column(Text, default="", server_default=sql_text("''"))
    body: Mapped[str] = mapped_column(Text, default="", server_default=sql_text("''"))
    is_published: Mapped[bool] = mapped_column(default=False, server_default=sql_text("false"))
    published_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    product_links: Mapped[list["ArticleProduct"]] = relationship(
        order_by="ArticleProduct.position",
        cascade="all, delete-orphan",
        passive_deletes=True,
        lazy="selectin",
    )
    category_links: Mapped[list["ArticleCategory"]] = relationship(
        order_by="ArticleCategory.position",
        cascade="all, delete-orphan",
        passive_deletes=True,
        lazy="selectin",
    )


class ArticleProduct(Base):
    """A product an article links to, in the owner's order.

    `ON DELETE CASCADE` on both sides, though products are only ever soft-deleted: the
    link of a withdrawn product stays and is filtered out when the page is built, so a
    product the import revives comes back into the article by itself.
    """

    __tablename__ = "article_products"

    article_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("articles.id", ondelete="CASCADE"), primary_key=True
    )
    product_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("products.id", ondelete="CASCADE"), primary_key=True, index=True
    )
    position: Mapped[int] = mapped_column(Integer)


class ArticleCategory(Base):
    """A category an article links to. Categories are deleted for real, and their link goes
    with them (`ON DELETE CASCADE`)."""

    __tablename__ = "article_categories"

    article_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("articles.id", ondelete="CASCADE"), primary_key=True
    )
    category_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("categories.id", ondelete="CASCADE"), primary_key=True, index=True
    )
    position: Mapped[int] = mapped_column(Integer)
