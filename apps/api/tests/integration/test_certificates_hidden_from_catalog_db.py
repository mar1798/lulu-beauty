"""A certificate design is not a good: it stays out of the listing, search and brand counts."""

from collections.abc import AsyncIterator

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.models import Role
from app.auth.token_service import create_access_token
from app.catalog.brands import BrandService
from app.catalog.models import Product, ProductKind
from app.catalog.service import ProductService
from app.common.limits import MAX_FEATURED_PRODUCTS
from app.db import get_session
from app.main import app
from tests.integration.factories import make_category, make_product, make_user

pytestmark = pytest.mark.usefixtures("certificates_on_sale")

ADMIN = "/admin/certificates/designs"


@pytest.fixture
async def client(db_session: AsyncSession) -> AsyncIterator[AsyncClient]:
    async def _session() -> AsyncIterator[AsyncSession]:
        yield db_session

    app.dependency_overrides[get_session] = _session
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as http:
            yield http
    finally:
        app.dependency_overrides.clear()


async def _design(client: AsyncClient, db_session: AsyncSession) -> None:
    user = await make_user(db_session, role=Role.ADMIN)
    headers = {"Authorization": f"Bearer {create_access_token(user.id, Role.ADMIN)}"}
    response = await client.post(
        ADMIN,
        json={
            "name": "Подарочный сертификат",
            "slug": "gift-card",
            "descriptionHtml": "<p>Подарок</p>",
            "faceValues": [{"faceValueCents": 100}, {"faceValueCents": 500000}],
        },
        headers=headers,
    )
    assert response.status_code == 201, response.text


async def test_listing_search_and_suggest_skip_the_design(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await make_product(db_session, slug="krem", name="Крем", price_cents=200000)
    await _design(client, db_session)

    for params in (
        {},
        {"sort": "price_asc"},
        {"sort": "price_desc"},
        {"in_stock": "true"},
        {"q": "Подарочный"},
        {"q": "сертификат"},
        {"featured": "false"},
    ):
        body = (await client.get("/products", params=params)).json()
        slugs = [item["slug"] for item in body["items"]]
        assert "gift-card" not in slugs, params
        assert body["total"] == len(slugs), params

    listing = (await client.get("/products", params={"sort": "price_asc"})).json()
    # The design's cheapest face value (1 сом) would otherwise lead the price sort.
    assert [item["slug"] for item in listing["items"]] == ["krem"]
    assert listing["total"] == 1

    suggestions = (await client.get("/search/suggest", params={"q": "Подарочный"})).json()
    assert suggestions["products"] == []


async def test_the_product_page_still_serves_the_design(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await _design(client, db_session)

    response = await client.get("/products/gift-card")

    assert response.status_code == 200
    assert response.json()["kind"] == "GIFT_CERTIFICATE"


async def _as_designs(db_session: AsyncSession, *products: Product) -> None:
    for product in products:
        product.kind = ProductKind.GIFT_CERTIFICATE
    await db_session.flush()


async def test_brand_counts_are_goods_only(client: AsyncClient, db_session: AsyncSession) -> None:
    await make_product(db_session, slug="a", brand="Bloom")
    d1 = await make_product(db_session, slug="gift-1", brand="Giftco")
    d2 = await make_product(db_session, slug="gift-2", brand="Bloom")
    d3 = await make_product(db_session, slug="gift-3", brand="Oldgift", legacy_brand=True)
    await _as_designs(db_session, d1, d2, d3)

    service = BrandService(db_session)
    assert await service.names() == ["Bloom"]
    directory = await service.public_directory()
    assert [(entry.brand.name, entry.product_count) for entry in directory] == [("Bloom", 1)]

    assert (await client.get("/brands/bloom")).json()["productCount"] == 1
    giftco = await client.get("/brands/giftco")
    assert giftco.status_code == 200
    assert giftco.json()["productCount"] == 0
    pages = (await client.get("/brand-pages")).json()
    assert "Giftco" not in [page["name"] for page in pages]
    for q in ("Giftco", "Oldgift"):
        suggestions = (await client.get("/search/suggest", params={"q": q})).json()
        assert suggestions["brands"] == [], q


async def test_a_design_is_not_found_through_featured_category_or_brand(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    cat = await make_category(db_session, slug="podarki", name="Подарки")
    sub = await make_category(db_session, parent_id=cat.id, slug="mini", name="Мини")
    other = await make_category(db_session, slug="care", name="Уход")
    await make_product(db_session, slug="krem", category_id=other.id)
    design = await make_product(
        db_session, slug="gift-card", category_id=sub.id, brand="Giftco", is_featured=True
    )
    await _as_designs(db_session, design)

    for params in (
        {"featured": "true"},
        {"category": "mini"},
        {"category": "podarki"},
        {"brand": "giftco"},
    ):
        body = (await client.get("/products", params=params)).json()
        slugs = [item["slug"] for item in body["items"]]
        assert "gift-card" not in slugs, params
        assert body["total"] == len(slugs), params
    for q in ("Мини", "Подарки"):
        suggestions = (await client.get("/search/suggest", params={"q": q})).json()
        assert suggestions["categories"] == [], q


async def test_a_pinned_design_does_not_hold_a_featured_slot(db_session: AsyncSession) -> None:
    design = await make_product(db_session, slug="gift-card", is_featured=True)
    await _as_designs(db_session, design)
    for index in range(MAX_FEATURED_PRODUCTS - 1):
        await make_product(db_session, slug=f"pinned-{index}", is_featured=True)
    extra = await make_product(db_session, slug="extra")

    saved = await ProductService(db_session).update(extra.id, {"is_featured": True})

    assert saved.is_featured is True
