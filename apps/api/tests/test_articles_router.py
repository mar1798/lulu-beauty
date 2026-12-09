import uuid
from collections.abc import Callable, Iterator
from datetime import UTC, datetime
from typing import Any
from unittest.mock import AsyncMock, patch

import pytest
from httpx import ASGITransport, AsyncClient

from app.articles.models import Article
from app.articles.service import (
    AdminArticle,
    ArticleCategoryNotFoundError,
    ArticleIncompleteError,
    ArticleNotFoundError,
    ArticleProductNotFoundError,
    ArticleSlugTakenError,
    PublishedArticle,
)
from app.auth.dependencies import CurrentUser, get_current_user
from app.auth.models import Role
from app.db import get_session
from app.main import app

NOW = datetime.now(UTC)
BODY: dict[str, Any] = {"slug": "spf", "title": "SPF круглый год"}
ADMIN_PATHS: list[tuple[str, str]] = [
    ("GET", "/admin/articles"),
    ("POST", "/admin/articles"),
    ("PUT", f"/admin/articles/{uuid.uuid4()}"),
    ("DELETE", f"/admin/articles/{uuid.uuid4()}"),
]


def _client_as(role: Role) -> Callable[[], Iterator[AsyncClient]]:
    def fixture() -> Iterator[AsyncClient]:
        session = AsyncMock()
        session.scalar.return_value = role
        app.dependency_overrides[get_session] = lambda: session
        app.dependency_overrides[get_current_user] = lambda: CurrentUser(id=uuid.uuid4(), role=role)
        try:
            yield AsyncClient(transport=ASGITransport(app=app), base_url="http://test")
        finally:
            app.dependency_overrides.clear()

    return fixture


owner = pytest.fixture(_client_as(Role.SUPER_ADMIN), name="owner")
admin = pytest.fixture(_client_as(Role.ADMIN), name="admin")
customer = pytest.fixture(_client_as(Role.CUSTOMER), name="customer")


@pytest.fixture(name="public")
def _public() -> Iterator[AsyncClient]:
    app.dependency_overrides[get_session] = lambda: AsyncMock()
    try:
        yield AsyncClient(transport=ASGITransport(app=app), base_url="http://test")
    finally:
        app.dependency_overrides.clear()


def _article(**fields: Any) -> Article:
    return Article(
        id=uuid.uuid4(),
        slug="spf",
        title="SPF круглый год",
        lead="Коротко.",
        body="Текст",
        is_published=True,
        published_at=NOW,
        created_at=NOW,
        updated_at=NOW,
        product_links=[],
        category_links=[],
        **fields,
    )


@pytest.mark.parametrize(("method", "path"), ADMIN_PATHS)
async def test_anonymous_callers_are_turned_away(method: str, path: str) -> None:
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        response = await client.request(method, path, json=BODY)
    assert response.status_code == 401


@pytest.mark.parametrize(("method", "path"), ADMIN_PATHS)
async def test_a_customer_is_turned_away(customer: AsyncClient, method: str, path: str) -> None:
    async with customer as client:
        response = await client.request(method, path, json=BODY)
    assert response.status_code == 403
    assert response.json()["detail"] == "admin_only"


async def test_an_admin_may_list_articles_like_the_brand_directory(admin: AsyncClient) -> None:
    with patch("app.articles.router.ArticleService") as service_cls:
        service_cls.return_value.list_admin = AsyncMock(
            return_value=[AdminArticle(article=_article(), products=[], categories=[])]
        )
        async with admin as client:
            response = await client.get("/admin/articles")
    assert response.status_code == 200
    [article] = response.json()
    assert article["slug"] == "spf"
    assert article["isPublished"] is True


async def test_the_hub_lists_published_articles_with_their_counts(public: AsyncClient) -> None:
    with patch("app.articles.router.ArticleService") as service_cls:
        service_cls.return_value.published = AsyncMock(
            return_value=[PublishedArticle(article=_article(), product_count=3, category_count=1)]
        )
        async with public as client:
            response = await client.get("/articles")
    assert response.status_code == 200
    assert response.json() == [
        {
            "slug": "spf",
            "title": "SPF круглый год",
            "lead": "Коротко.",
            "publishedAt": NOW.isoformat().replace("+00:00", "Z"),
            "updatedAt": NOW.isoformat().replace("+00:00", "Z"),
            "productCount": 3,
            "categoryCount": 1,
        }
    ]


async def test_a_draft_or_unknown_slug_is_not_found(public: AsyncClient) -> None:
    with patch("app.articles.router.ArticleService") as service_cls:
        service_cls.return_value.page = AsyncMock(return_value=None)
        async with public as client:
            response = await client.get("/articles/draft")
    assert response.status_code == 404
    assert response.json()["detail"] == "article_not_found"


@pytest.mark.parametrize(
    ("error", "status", "code"),
    [
        (ArticleSlugTakenError(), 409, "article_slug_taken"),
        (ArticleProductNotFoundError(), 422, "article_product_not_found"),
        (ArticleCategoryNotFoundError(), 422, "article_category_not_found"),
        (ArticleIncompleteError(), 422, "article_incomplete"),
    ],
)
async def test_create_refusals_are_codes(
    owner: AsyncClient, error: Exception, status: int, code: str
) -> None:
    with patch("app.articles.router.ArticleService") as service_cls:
        service_cls.return_value.create = AsyncMock(side_effect=error)
        async with owner as client:
            response = await client.post("/admin/articles", json=BODY)
    assert response.status_code == status
    assert response.json()["detail"] == code


async def test_editing_a_missing_article_is_not_found(owner: AsyncClient) -> None:
    with patch("app.articles.router.ArticleService") as service_cls:
        service_cls.return_value.update = AsyncMock(side_effect=ArticleNotFoundError())
        service_cls.return_value.delete = AsyncMock(side_effect=ArticleNotFoundError())
        async with owner as client:
            put = await client.put(f"/admin/articles/{uuid.uuid4()}", json=BODY)
            delete = await client.delete(f"/admin/articles/{uuid.uuid4()}")
    assert (put.status_code, put.json()["detail"]) == (404, "article_not_found")
    assert (delete.status_code, delete.json()["detail"]) == (404, "article_not_found")


async def test_a_bad_body_never_reaches_the_service(owner: AsyncClient) -> None:
    with patch("app.articles.router.ArticleService") as service_cls:
        async with owner as client:
            response = await client.post("/admin/articles", json={**BODY, "slug": "Статья"})
    assert response.status_code == 422
    service_cls.return_value.create.assert_not_called()
