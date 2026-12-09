"""Articles of the `/guides` section (SEO_PLAN.md, phase 7): drafts and publishing, the
ordered links to products and categories, and what the public endpoints let through."""

import uuid
from datetime import UTC, datetime

import pytest
from sqlalchemy import delete, insert, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.articles.models import Article, ArticleProduct
from app.articles.router import page_response
from app.articles.service import (
    ArticleCategoryNotFoundError,
    ArticleDraft,
    ArticleIncompleteError,
    ArticleNotFoundError,
    ArticleProductNotFoundError,
    ArticleService,
    ArticleSlugTakenError,
)
from app.catalog.models import Category, Product
from tests.integration.factories import make_product


def _draft(**fields: object) -> ArticleDraft:
    values: dict[str, object] = {
        "slug": "spf",
        "title": "SPF круглый год",
        "lead": "Коротко о главном.",
        "body": "Абзац.\n\n## Подзаголовок\n- пункт",
        "is_published": False,
        "product_ids": [],
        "category_ids": [],
        **fields,
    }
    return ArticleDraft(**values)  # type: ignore[arg-type]


async def _category(session: AsyncSession, slug: str) -> Category:
    category = Category(name=slug.capitalize(), slug=slug)
    session.add(category)
    await session.flush()
    return category


async def test_a_draft_is_invisible_to_the_public(db_session: AsyncSession) -> None:
    service = ArticleService(db_session)
    created = await service.create(_draft())

    assert created.article.is_published is False
    assert created.article.published_at is None
    assert await service.published() == []
    assert await service.page("spf") is None


async def test_links_keep_the_owner_order_and_the_page_drops_withdrawn_products(
    db_session: AsyncSession,
) -> None:
    serum = await make_product(db_session, name="Serum", slug="serum")
    toner = await make_product(db_session, name="Toner", slug="toner")
    gone = await make_product(db_session, name="Gone", slug="gone", deleted_at=datetime.now(UTC))
    faces = await _category(db_session, "face")
    sun = await _category(db_session, "sun")

    service = ArticleService(db_session)
    created = await service.create(
        _draft(
            is_published=True,
            product_ids=[toner.id, gone.id, serum.id],
            category_ids=[sun.id, faces.id],
        )
    )
    await db_session.commit()

    # The admin sees every link, the withdrawn one marked.
    assert [product.slug for product in created.products] == ["toner", "gone", "serum"]
    assert [category.slug for category in created.categories] == ["sun", "face"]

    [listed] = await service.published()
    assert (listed.product_count, listed.category_count) == (2, 2)

    page = await service.page("spf")
    assert page is not None
    response = page_response(page)
    assert [product.slug for product in response.products] == ["toner", "serum"]
    assert [category.slug for category in response.categories] == ["sun", "face"]
    assert response.body == "Абзац.\n\n## Подзаголовок\n- пункт"


async def test_first_publish_is_stamped_once(db_session: AsyncSession) -> None:
    service = ArticleService(db_session)
    created = await service.create(_draft())
    article_id = created.article.id

    published = await service.update(article_id, _draft(is_published=True))
    first = published.article.published_at
    assert first is not None

    await service.update(article_id, _draft(is_published=False))
    again = await service.update(article_id, _draft(is_published=True, title="Новое имя"))
    assert again.article.published_at == first


async def test_an_untouched_save_does_not_move_updated_at(db_session: AsyncSession) -> None:
    product = await make_product(db_session, slug="one")
    service = ArticleService(db_session)
    created = await service.create(_draft(product_ids=[product.id]))
    await db_session.commit()
    before = created.article.updated_at

    same = await service.update(created.article.id, _draft(product_ids=[product.id]))
    assert same.article.updated_at == before

    other = await make_product(db_session, slug="two")
    relinked = await service.update(created.article.id, _draft(product_ids=[other.id, product.id]))
    assert relinked.article.updated_at > before
    rows = await db_session.scalars(
        select(ArticleProduct.product_id)
        .where(ArticleProduct.article_id == created.article.id)
        .order_by(ArticleProduct.position)
    )
    assert list(rows.all()) == [other.id, product.id]


async def test_publishing_needs_a_title_a_lead_and_a_body(db_session: AsyncSession) -> None:
    service = ArticleService(db_session)

    with pytest.raises(ArticleIncompleteError):
        await service.create(_draft(is_published=True, body=""))
    with pytest.raises(ArticleIncompleteError):
        await service.create(_draft(is_published=True, lead=""))

    # A draft may be empty: the owner writes it over several sittings.
    draft = await service.create(_draft(lead="", body=""))
    assert draft.article.body == ""


async def test_slugs_are_unique_and_links_must_exist(db_session: AsyncSession) -> None:
    service = ArticleService(db_session)
    first = await service.create(_draft())
    second = await service.create(_draft(slug="pdrn"))

    with pytest.raises(ArticleSlugTakenError):
        await service.create(_draft())
    with pytest.raises(ArticleSlugTakenError):
        await service.update(second.article.id, _draft(slug="spf"))
    # Keeping its own slug is not a collision.
    await service.update(first.article.id, _draft(title="Другое"))

    with pytest.raises(ArticleProductNotFoundError):
        await service.create(_draft(slug="x", product_ids=[uuid.uuid4()]))
    with pytest.raises(ArticleCategoryNotFoundError):
        await service.create(_draft(slug="y", category_ids=[uuid.uuid4()]))


async def test_a_published_article_is_not_modified_before_it_was_published(
    db_session: AsyncSession,
) -> None:
    created = await ArticleService(db_session).create(_draft(is_published=True))
    await db_session.commit()
    await db_session.refresh(created.article)

    assert created.article.published_at is not None
    assert created.article.updated_at >= created.article.published_at


def _race_after_check(
    monkeypatch: pytest.MonkeyPatch, session: AsyncSession, statement: object
) -> None:
    """Runs `statement` right after `_check` passes, as another tab saving at that moment."""
    check = ArticleService._check

    async def racing(
        self: ArticleService, draft: ArticleDraft, *, article_id: uuid.UUID | None
    ) -> None:
        await check(self, draft, article_id=article_id)
        await session.execute(statement)  # type: ignore[call-overload]

    monkeypatch.setattr(ArticleService, "_check", racing)


async def test_a_lost_race_for_the_slug_is_slug_taken(
    db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    service = ArticleService(db_session)
    other = await service.create(_draft(slug="other"))
    await db_session.commit()

    _race_after_check(
        monkeypatch,
        db_session,
        insert(Article).values(id=uuid.uuid4(), slug="spf", title="", lead="", body=""),
    )
    with pytest.raises(ArticleSlugTakenError):
        await service.create(_draft())
    with pytest.raises(ArticleSlugTakenError):
        await service.update(other.article.id, _draft(slug="spf"))


async def test_a_link_deleted_after_the_check_is_not_found(
    db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    category = await _category(db_session, "face")
    product = await make_product(db_session, slug="one")
    service = ArticleService(db_session)
    created = await service.create(_draft(slug="other"))
    await db_session.commit()

    _race_after_check(monkeypatch, db_session, delete(Category).where(Category.id == category.id))
    with pytest.raises(ArticleCategoryNotFoundError):
        await service.create(_draft(category_ids=[category.id]))

    monkeypatch.undo()
    _race_after_check(monkeypatch, db_session, delete(Product).where(Product.id == product.id))
    with pytest.raises(ArticleProductNotFoundError):
        await service.update(created.article.id, _draft(slug="other", product_ids=[product.id]))


async def test_published_articles_are_newest_first(db_session: AsyncSession) -> None:
    service = ArticleService(db_session)
    older = await service.create(_draft(slug="older", is_published=True))
    older.article.published_at = datetime(2026, 1, 1, tzinfo=UTC)
    await service.create(_draft(slug="newer", is_published=True))
    await db_session.flush()

    assert [entry.article.slug for entry in await service.published()] == ["newer", "older"]


async def test_delete_removes_the_article_and_its_links(db_session: AsyncSession) -> None:
    product = await make_product(db_session, slug="one")
    category = await _category(db_session, "face")
    service = ArticleService(db_session)
    created = await service.create(
        _draft(is_published=True, product_ids=[product.id], category_ids=[category.id])
    )
    await db_session.commit()

    await service.delete(created.article.id)
    await db_session.commit()

    assert await db_session.scalar(select(Article.id)) is None
    assert await db_session.scalar(select(ArticleProduct.product_id)) is None
    with pytest.raises(ArticleNotFoundError):
        await service.delete(created.article.id)


async def test_deleting_a_category_drops_its_link(db_session: AsyncSession) -> None:
    category = await _category(db_session, "face")
    service = ArticleService(db_session)
    created = await service.create(_draft(category_ids=[category.id]))
    article_id = created.article.id
    await db_session.commit()

    await db_session.delete(category)
    await db_session.commit()
    db_session.expire_all()

    reloaded = await service.get_admin(article_id)
    assert reloaded.categories == []
