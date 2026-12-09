"""Articles of the `/guides` section (`SEO_PLAN.md`, phase 7): the owner's drafts, the
published pages and their links to products and categories.

The service never commits (the router does) and never writes a word of an article: every
text field arrives from the admin form.
"""

import uuid
from collections.abc import AsyncIterator, Sequence
from contextlib import asynccontextmanager
from dataclasses import dataclass
from datetime import UTC, datetime

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.articles.models import Article, ArticleCategory, ArticleProduct
from app.catalog.models import Category, Product

# SQLSTATEs asyncpg carries on the wrapped exception.
_UNIQUE_VIOLATION = "23505"
_FOREIGN_KEY_VIOLATION = "23503"


class ArticleNotFoundError(Exception):
    pass


class ArticleSlugTakenError(Exception):
    pass


class ArticleProductNotFoundError(Exception):
    """A linked product id that is no product at all (a withdrawn one is fine)."""


class ArticleCategoryNotFoundError(Exception):
    pass


class ArticleIncompleteError(Exception):
    """Publishing an article without a title, a lead or a body: the page would be empty."""


@dataclass(frozen=True)
class ArticleDraft:
    """What the admin form sends, already tidied by `ArticleWriteRequest`."""

    slug: str
    title: str
    lead: str
    body: str
    is_published: bool
    product_ids: Sequence[uuid.UUID]
    category_ids: Sequence[uuid.UUID]


@dataclass(frozen=True)
class AdminArticle:
    """An article with its links resolved, for the admin list and form."""

    article: Article
    # In the owner's order; withdrawn products included (`Product.deleted_at`).
    products: list[Product]
    categories: list[Category]


@dataclass(frozen=True)
class PublishedArticle:
    """A published article as the hub and the sitemap see it."""

    article: Article
    # Linked products that are not withdrawn.
    product_count: int
    category_count: int


@dataclass(frozen=True)
class ArticlePage:
    """A published article as its page draws it."""

    article: Article
    # Live products only, in the owner's order, loaded for `product_response`.
    products: list[Product]
    categories: list[Category]


def _in_order[T: (Product, Category)](rows: Sequence[T], ids: Sequence[uuid.UUID]) -> list[T]:
    """`rows` in the order of `ids`, the ones not found left out."""
    by_id = {row.id: row for row in rows}
    return [by_id[row_id] for row_id in ids if row_id in by_id]


class ArticleService:
    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    # --- admin -------------------------------------------------------------------------

    async def list_admin(self) -> list[AdminArticle]:
        """Every article, drafts included, the most recently edited first."""
        result = await self._session.execute(
            select(Article).order_by(Article.updated_at.desc(), Article.id)
        )
        return [await self._admin_view(article) for article in result.scalars().all()]

    async def get_admin(self, article_id: uuid.UUID) -> AdminArticle:
        return await self._admin_view(await self._get(article_id))

    async def create(self, draft: ArticleDraft) -> AdminArticle:
        await self._check(draft, article_id=None)
        now = datetime.now(UTC)
        article = Article(
            slug=draft.slug,
            title=draft.title,
            lead=draft.lead,
            body=draft.body,
            is_published=draft.is_published,
            published_at=now if draft.is_published else None,
            # Stamped from the same clock as `published_at`: the server default is the
            # transaction's start, earlier than `now`, and the page would claim it was
            # modified before it was published.
            updated_at=now,
            product_links=_product_links(draft.product_ids),
            category_links=_category_links(draft.category_ids),
        )
        async with self._conflict_as_error(draft, article_id=None):
            self._session.add(article)
            await self._session.flush()
        return await self._admin_view(article)

    async def update(self, article_id: uuid.UUID, draft: ArticleDraft) -> AdminArticle:
        """Replace the article and its links with the draft.

        `updated_at` — the page's `dateModified` and the sitemap's `lastmod` — moves only
        when something actually changed, links included: saving an untouched form must not
        tell a crawler the article was rewritten. `published_at` is stamped on the first
        publish and kept for good.
        """
        article = await self._get(article_id)
        await self._check(draft, article_id=article.id)

        product_ids = [link.product_id for link in article.product_links]
        category_ids = [link.category_id for link in article.category_links]
        changed = (
            article.slug != draft.slug
            or article.title != draft.title
            or article.lead != draft.lead
            or article.body != draft.body
            or article.is_published != draft.is_published
            or product_ids != list(draft.product_ids)
            or category_ids != list(draft.category_ids)
        )
        if not changed:
            return await self._admin_view(article)

        now = datetime.now(UTC)
        async with self._conflict_as_error(draft, article_id=article.id):
            article.slug = draft.slug
            article.title = draft.title
            article.lead = draft.lead
            article.body = draft.body
            article.is_published = draft.is_published
            if draft.is_published and article.published_at is None:
                article.published_at = now
            if product_ids != list(draft.product_ids):
                # Cleared and flushed first: the new rows share the primary key of the old ones.
                article.product_links.clear()
                await self._session.flush()
                article.product_links.extend(_product_links(draft.product_ids))
            if category_ids != list(draft.category_ids):
                article.category_links.clear()
                await self._session.flush()
                article.category_links.extend(_category_links(draft.category_ids))
            article.updated_at = now
            await self._session.flush()
        return await self._admin_view(article)

    async def delete(self, article_id: uuid.UUID) -> Article:
        """Delete for good, links with it. Nothing else points at an article — no order,
        no promotion — so there is nothing a soft delete would keep; the page becomes a
        404. Returns the deleted row so the caller can name the page to rebuild."""
        article = await self._get(article_id)
        await self._session.delete(article)
        await self._session.flush()
        return article

    # --- public --------------------------------------------------------------------------

    async def published(self) -> list[PublishedArticle]:
        """Published articles, newest first, with their live product and category counts."""
        result = await self._session.execute(
            select(Article)
            .where(Article.is_published.is_(True))
            .order_by(Article.published_at.desc(), Article.id)
        )
        articles = list(result.scalars().all())
        if not articles:
            return []
        counts = await self._session.execute(
            select(ArticleProduct.article_id, func.count())
            .join(Product, Product.id == ArticleProduct.product_id)
            .where(
                ArticleProduct.article_id.in_([article.id for article in articles]),
                Product.deleted_at.is_(None),
            )
            .group_by(ArticleProduct.article_id)
        )
        live = dict(counts.tuples().all())
        return [
            PublishedArticle(
                article=article,
                product_count=live.get(article.id, 0),
                category_count=len(article.category_links),
            )
            for article in articles
        ]

    async def page(self, slug: str) -> ArticlePage | None:
        """The published article at this address; None for a draft or an unknown slug."""
        article = await self._session.scalar(
            select(Article).where(Article.slug == slug, Article.is_published.is_(True))
        )
        if article is None:
            return None
        product_ids = [link.product_id for link in article.product_links]
        products: list[Product] = []
        if product_ids:
            result = await self._session.execute(
                select(Product)
                .where(Product.id.in_(product_ids), Product.deleted_at.is_(None))
                .options(selectinload(Product.images), selectinload(Product.variants))
            )
            products = _in_order(result.scalars().all(), product_ids)
        return ArticlePage(
            article=article,
            products=products,
            categories=await self._categories(
                [link.category_id for link in article.category_links]
            ),
        )

    # --- helpers -------------------------------------------------------------------------

    async def _get(self, article_id: uuid.UUID) -> Article:
        article = await self._session.get(Article, article_id)
        if article is None:
            raise ArticleNotFoundError
        return article

    async def _check(self, draft: ArticleDraft, *, article_id: uuid.UUID | None) -> None:
        if draft.is_published and not (draft.title and draft.lead and draft.body):
            raise ArticleIncompleteError
        await self._check_slug(draft, article_id=article_id)
        await self._check_links(draft)

    async def _check_slug(self, draft: ArticleDraft, *, article_id: uuid.UUID | None) -> None:
        taken = await self._session.scalar(
            select(Article.id).where(
                Article.slug == draft.slug,
                *([Article.id != article_id] if article_id is not None else []),
            )
        )
        if taken is not None:
            raise ArticleSlugTakenError

    async def _check_links(self, draft: ArticleDraft) -> None:
        if draft.product_ids:
            found = await self._session.scalars(
                select(Product.id).where(Product.id.in_(draft.product_ids))
            )
            if set(found.all()) != set(draft.product_ids):
                raise ArticleProductNotFoundError
        if draft.category_ids:
            found = await self._session.scalars(
                select(Category.id).where(Category.id.in_(draft.category_ids))
            )
            if set(found.all()) != set(draft.category_ids):
                raise ArticleCategoryNotFoundError

    @asynccontextmanager
    async def _conflict_as_error(
        self, draft: ArticleDraft, *, article_id: uuid.UUID | None
    ) -> AsyncIterator[None]:
        """Turns a write that lost a race after `_check` into the error the check gives.

        `_check` only narrows the window: another tab may take the slug, or delete a linked
        product or category, between the check and the flush. The savepoint keeps the
        request's transaction usable, so the same checks can run again and name the
        conflict; a violation they cannot explain is re-raised as it is.
        """
        try:
            async with self._session.begin_nested():
                yield
        except IntegrityError as error:
            sqlstate = getattr(error.orig, "sqlstate", None)
            if sqlstate == _UNIQUE_VIOLATION:
                await self._check_slug(draft, article_id=article_id)
            elif sqlstate == _FOREIGN_KEY_VIOLATION:
                await self._check_links(draft)
            raise

    async def _categories(self, ids: Sequence[uuid.UUID]) -> list[Category]:
        if not ids:
            return []
        result = await self._session.execute(select(Category).where(Category.id.in_(ids)))
        return _in_order(result.scalars().all(), ids)

    async def _admin_view(self, article: Article) -> AdminArticle:
        product_ids = [link.product_id for link in article.product_links]
        products: list[Product] = []
        if product_ids:
            result = await self._session.execute(select(Product).where(Product.id.in_(product_ids)))
            products = _in_order(result.scalars().all(), product_ids)
        return AdminArticle(
            article=article,
            products=products,
            categories=await self._categories(
                [link.category_id for link in article.category_links]
            ),
        )


def _product_links(ids: Sequence[uuid.UUID]) -> list[ArticleProduct]:
    return [
        ArticleProduct(product_id=product_id, position=index)
        for index, product_id in enumerate(ids)
    ]


def _category_links(ids: Sequence[uuid.UUID]) -> list[ArticleCategory]:
    return [
        ArticleCategory(category_id=category_id, position=index)
        for index, category_id in enumerate(ids)
    ]
