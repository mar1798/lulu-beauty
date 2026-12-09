"""The `/guides` section: the owner's articles (`SEO_PLAN.md`, phase 7).

Public: `GET /articles` (the hub, published only) and `GET /articles/{slug}` (one published
article with its live products and its categories). Owner-only: the list, create, replace
and delete under `/admin/articles`, with the same `require_admin` as the brand directory.
"""

import uuid

from fastapi import APIRouter, Depends, HTTPException, Response, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.articles.schemas import (
    ArticleAdminResponse,
    ArticleCategoryLinkResponse,
    ArticleCategoryResponse,
    ArticleListItemResponse,
    ArticlePageResponse,
    ArticleProductLinkResponse,
    ArticleWriteRequest,
)
from app.articles.service import (
    AdminArticle,
    ArticleCategoryNotFoundError,
    ArticleDraft,
    ArticleIncompleteError,
    ArticleNotFoundError,
    ArticlePage,
    ArticleProductNotFoundError,
    ArticleService,
    ArticleSlugTakenError,
    PublishedArticle,
)
from app.auth.dependencies import CurrentUser, require_admin
from app.catalog.serializers import product_response
from app.db import get_session

router = APIRouter(tags=["articles"])


def admin_response(entry: AdminArticle) -> ArticleAdminResponse:
    article = entry.article
    return ArticleAdminResponse(
        id=article.id,
        slug=article.slug,
        title=article.title,
        lead=article.lead,
        body=article.body,
        is_published=article.is_published,
        published_at=article.published_at,
        created_at=article.created_at,
        updated_at=article.updated_at,
        products=[
            ArticleProductLinkResponse(
                id=product.id,
                name=product.name,
                slug=product.slug,
                brand=product.brand,
                is_deleted=product.deleted_at is not None,
            )
            for product in entry.products
        ],
        categories=[
            ArticleCategoryLinkResponse(id=category.id, name=category.name, slug=category.slug)
            for category in entry.categories
        ],
    )


def list_item_response(entry: PublishedArticle) -> ArticleListItemResponse:
    article = entry.article
    # A published article always has its first-publish date; the fallback only keeps
    # the type honest for a row an older code path could have left without one.
    return ArticleListItemResponse(
        slug=article.slug,
        title=article.title,
        lead=article.lead,
        published_at=article.published_at or article.created_at,
        updated_at=article.updated_at,
        product_count=entry.product_count,
        category_count=entry.category_count,
    )


def page_response(entry: ArticlePage) -> ArticlePageResponse:
    article = entry.article
    return ArticlePageResponse(
        slug=article.slug,
        title=article.title,
        lead=article.lead,
        body=article.body,
        published_at=article.published_at or article.created_at,
        updated_at=article.updated_at,
        products=[product_response(product) for product in entry.products],
        categories=[
            ArticleCategoryResponse(id=category.id, name=category.name, slug=category.slug)
            for category in entry.categories
        ],
    )


def _draft(body: ArticleWriteRequest) -> ArticleDraft:
    return ArticleDraft(
        slug=body.slug,
        title=body.title,
        lead=body.lead,
        body=body.body,
        is_published=body.is_published,
        product_ids=body.product_ids,
        category_ids=body.category_ids,
    )


_ERRORS = (
    ArticleNotFoundError,
    ArticleSlugTakenError,
    ArticleProductNotFoundError,
    ArticleCategoryNotFoundError,
    ArticleIncompleteError,
)


def _error(error: Exception) -> HTTPException:
    if isinstance(error, ArticleNotFoundError):
        return HTTPException(status.HTTP_404_NOT_FOUND, "article_not_found")
    if isinstance(error, ArticleSlugTakenError):
        return HTTPException(status.HTTP_409_CONFLICT, "article_slug_taken")
    if isinstance(error, ArticleProductNotFoundError):
        return HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "article_product_not_found")
    if isinstance(error, ArticleCategoryNotFoundError):
        return HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "article_category_not_found")
    assert isinstance(error, ArticleIncompleteError)
    return HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "article_incomplete")


@router.get("/articles", response_model=list[ArticleListItemResponse])
async def list_articles(
    session: AsyncSession = Depends(get_session),
) -> list[ArticleListItemResponse]:
    """The `/guides` hub: published articles, newest first."""
    return [list_item_response(entry) for entry in await ArticleService(session).published()]


@router.get("/articles/{slug}", response_model=ArticlePageResponse)
async def get_article(
    slug: str, session: AsyncSession = Depends(get_session)
) -> ArticlePageResponse:
    """A published article. A draft is a 404 like an unknown slug: the site must not be
    able to tell one from the other."""
    entry = await ArticleService(session).page(slug)
    if entry is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "article_not_found")
    return page_response(entry)


@router.get("/admin/articles", response_model=list[ArticleAdminResponse])
async def list_admin_articles(
    session: AsyncSession = Depends(get_session),
    _admin: CurrentUser = Depends(require_admin),
) -> list[ArticleAdminResponse]:
    return [admin_response(entry) for entry in await ArticleService(session).list_admin()]


@router.post(
    "/admin/articles",
    response_model=ArticleAdminResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_article(
    body: ArticleWriteRequest,
    session: AsyncSession = Depends(get_session),
    _admin: CurrentUser = Depends(require_admin),
) -> ArticleAdminResponse:
    try:
        entry = await ArticleService(session).create(_draft(body))
    except _ERRORS as error:
        raise _error(error) from error
    response = admin_response(entry)
    await session.commit()
    return response


@router.put("/admin/articles/{article_id}", response_model=ArticleAdminResponse)
async def update_article(
    article_id: uuid.UUID,
    body: ArticleWriteRequest,
    session: AsyncSession = Depends(get_session),
    _admin: CurrentUser = Depends(require_admin),
) -> ArticleAdminResponse:
    try:
        entry = await ArticleService(session).update(article_id, _draft(body))
    except _ERRORS as error:
        raise _error(error) from error
    response = admin_response(entry)
    await session.commit()
    return response


@router.delete("/admin/articles/{article_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_article(
    article_id: uuid.UUID,
    session: AsyncSession = Depends(get_session),
    _admin: CurrentUser = Depends(require_admin),
) -> Response:
    try:
        await ArticleService(session).delete(article_id)
    except _ERRORS as error:
        raise _error(error) from error
    await session.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
