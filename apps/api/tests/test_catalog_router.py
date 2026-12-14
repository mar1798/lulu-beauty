import uuid
from collections.abc import Iterator
from datetime import UTC, datetime
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from httpx import ASGITransport, AsyncClient

from app.auth.dependencies import CurrentUser, require_admin
from app.auth.models import Role
from app.catalog.brands import PublicBrand
from app.catalog.models import (
    Brand,
    Category,
    Product,
    ProductImage,
    ProductKind,
    ProductVariant,
)
from app.catalog.results import CatalogSuggestions
from app.catalog.service import (
    CategoryNotFoundError,
    FeaturedLimitError,
    ProductKindMismatchError,
    SlugInHistoryError,
)
from app.catalog.shades import ShadeLabel
from app.catalog.sorting import DEFAULT_ORDER, ProductOrder, SortDirection, SortField
from app.db import get_session
from app.main import app


@pytest.fixture
def client() -> Iterator[AsyncClient]:
    app.dependency_overrides[get_session] = lambda: None
    try:
        yield AsyncClient(transport=ASGITransport(app=app), base_url="http://test")
    finally:
        app.dependency_overrides.clear()


def _product(*, deleted_at: datetime | None = None) -> Product:
    product = Product(
        id=uuid.uuid4(),
        name="Rose Serum",
        slug="rose-serum",
        description=None,
        brand="Anua",
        price_cents=1000,
        volume_ml=30,
        category_id=None,
        in_stock=True,
        kind=ProductKind.PRODUCT,
        is_featured=False,
        shade_label=ShadeLabel.TONE,
        deleted_at=deleted_at,
    )
    product.images = []
    # A product always has at least one variant — the storefront reads its price and its
    # stock off that row, not off the product's own columns.
    product.variants = [
        ProductVariant(id=uuid.uuid4(), volume_ml=30, price_cents=1000, in_stock=True)
    ]
    product.created_at = datetime.now(UTC)
    product.updated_at = datetime.now(UTC)
    return product


def _service(
    mock_service_cls: MagicMock, product: Product | None, moved_to: Product | None = None
) -> MagicMock:
    service = mock_service_cls.return_value
    service.get_by_slug = AsyncMock(return_value=product)
    service.moved_to = AsyncMock(return_value=moved_to)
    return service


async def test_unknown_slug_is_not_found(client: AsyncClient) -> None:
    with patch("app.catalog.router.ProductService") as mock_service_cls:
        _service(mock_service_cls, None)
        response = await client.get("/products/never-existed")

    assert response.status_code == 404
    assert response.json()["detail"] == "product_not_found"


async def test_withdrawn_product_is_gone_not_missing(client: AsyncClient) -> None:
    """A withdrawn product keeps its address; the site redirects rather than 404s.

    The distinction is the whole point of the endpoint looking past the soft-delete
    filter: the two answers lead to different pages (`docs/seo.md`).
    """
    with patch("app.catalog.router.ProductService") as mock_service_cls:
        service = _service(mock_service_cls, _product(deleted_at=datetime.now(UTC)))
        response = await client.get("/products/rose-serum")

    assert service.get_by_slug.await_args.kwargs == {"include_deleted": True}
    assert response.status_code == 410
    assert response.json()["detail"] == "product_gone"


async def test_former_slug_answers_with_the_current_one(client: AsyncClient) -> None:
    """A renamed product: its own code, and the slug the site redirects to permanently."""
    with patch("app.catalog.router.ProductService") as mock_service_cls:
        service = _service(mock_service_cls, None, moved_to=_product())
        response = await client.get("/products/old-rose-serum")

    service.moved_to.assert_awaited_once_with("old-rose-serum")
    assert response.status_code == 404
    assert response.json() == {"detail": "product_moved", "slug": "rose-serum"}


async def test_former_slug_of_a_withdrawn_product_is_gone(client: AsyncClient) -> None:
    """Withdrawn behind an old slug answers as behind the current one — no detour via it."""
    with patch("app.catalog.router.ProductService") as mock_service_cls:
        _service(mock_service_cls, None, moved_to=_product(deleted_at=datetime.now(UTC)))
        response = await client.get("/products/old-rose-serum")

    assert response.status_code == 410
    assert response.json() == {"detail": "product_gone"}


async def test_live_product_carries_its_modification_time(client: AsyncClient) -> None:
    """`updatedAt` is what the sitemap writes as `<lastmod>` — it has to be in the payload."""
    product = _product()
    with patch("app.catalog.router.ProductService") as mock_service_cls:
        _service(mock_service_cls, product)
        response = await client.get("/products/rose-serum")

    assert response.status_code == 200
    body = response.json()
    assert body["slug"] == "rose-serum"
    # The envelope writes UTC as `Z`, `datetime.isoformat` as `+00:00` — same instant.
    assert datetime.fromisoformat(body["updatedAt"]) == product.updated_at


def _listing(mock_service_cls: MagicMock, method: str) -> AsyncMock:
    listing = AsyncMock(return_value=([_product()], 1))
    setattr(mock_service_cls.return_value, method, listing)
    return listing


async def test_catalog_lists_newest_first_by_default(client: AsyncClient) -> None:
    with patch("app.catalog.router.ProductService") as mock_service_cls:
        listing = _listing(mock_service_cls, "list_public")
        response = await client.get("/products")

    assert response.status_code == 200
    assert listing.await_args.args[-1] == DEFAULT_ORDER
    assert "createdAt" in response.json()["items"][0]


async def test_catalog_sorts_by_price_on_request(client: AsyncClient) -> None:
    with patch("app.catalog.router.ProductService") as mock_service_cls:
        listing = _listing(mock_service_cls, "list_public")
        response = await client.get("/products", params={"sort": "price_desc"})

    assert response.status_code == 200
    assert listing.await_args.args[-1] == ProductOrder(SortField.PRICE, SortDirection.DESC)


async def test_catalog_refuses_an_unknown_sort(client: AsyncClient) -> None:
    """A buyer has no "by name" and no direction of their own — only the three choices."""
    for sort in ["name", "created", "bogus"]:
        response = await client.get("/products", params={"sort": sort})
        assert response.status_code == 422, sort


async def test_admin_list_takes_a_column_and_a_direction(client: AsyncClient) -> None:
    app.dependency_overrides[require_admin] = lambda: CurrentUser(id=uuid.uuid4(), role=Role.ADMIN)
    with patch("app.catalog.router.ProductService") as mock_service_cls:
        listing = _listing(mock_service_cls, "list_admin")
        default = await client.get("/admin/products")
        by_price = await client.get("/admin/products", params={"sort": "price", "order": "asc"})

    assert (default.status_code, by_price.status_code) == (200, 200)
    first, second = listing.await_args_list
    assert first.args[-1] == DEFAULT_ORDER
    assert second.args[-1] == ProductOrder(SortField.PRICE, SortDirection.ASC)


async def test_suggest_refuses_an_empty_query(client: AsyncClient) -> None:
    """A single letter is a question; nothing at all asks for the whole catalogue."""
    response = await client.get("/search/suggest", params={"q": ""})

    assert response.status_code == 422


async def test_suggest_answers_a_single_character(client: AsyncClient) -> None:
    with patch("app.catalog.router.ProductService") as mock_service_cls:
        mock_service_cls.return_value.suggest = AsyncMock(
            return_value=CatalogSuggestions(categories=[], brands=[], products=[])
        )

        response = await client.get("/search/suggest", params={"q": "т"})

    assert response.status_code == 200


async def test_suggest_returns_the_three_groups(client: AsyncClient) -> None:
    category = Category(id=uuid.uuid4(), name="Тонеры", slug="toners", sort_order=0)
    product = _product()
    product.images = [
        ProductImage(
            id=uuid.uuid4(),
            product_id=product.id,
            url="http://x/1.jpg",
            alt="Роза",
            sort_order=0,
            is_primary=True,
        )
    ]

    with patch("app.catalog.router.ProductService") as mock_service_cls:
        mock_service_cls.return_value.suggest = AsyncMock(
            return_value=CatalogSuggestions(
                categories=[category], brands=["Anua"], products=[product]
            )
        )

        response = await client.get("/search/suggest", params={"q": "ро"})

    assert response.status_code == 200
    assert response.json() == {
        "categories": [{"name": "Тонеры", "slug": "toners"}],
        "brands": ["Anua"],
        "products": [
            {
                "id": str(product.id),
                "name": "Rose Serum",
                "slug": "rose-serum",
                "brand": "Anua",
                "priceCents": 1000,
                "variantCount": 1,
                "priceVaries": False,
                "inStock": True,
                "imageUrl": "http://x/1.jpg",
                "imageAlt": "Роза",
            }
        ],
    }


async def test_catalog_passes_the_featured_filter_through(client: AsyncClient) -> None:
    with patch("app.catalog.router.ProductService") as mock_service_cls:
        listing = _listing(mock_service_cls, "list_public")
        plain = await client.get("/products")
        featured = await client.get("/products", params={"featured": "true"})

    assert (plain.status_code, featured.status_code) == (200, 200)
    first, second = listing.await_args_list
    assert first.kwargs["featured"] is None
    assert second.kwargs["featured"] is True
    assert featured.json()["items"][0]["isFeatured"] is False


async def test_a_pin_past_the_limit_is_a_conflict(client: AsyncClient) -> None:
    app.dependency_overrides[require_admin] = lambda: CurrentUser(id=uuid.uuid4(), role=Role.ADMIN)
    with patch("app.catalog.router.ProductService") as mock_service_cls:
        service = mock_service_cls.return_value
        service.variant_prices = AsyncMock(return_value={})
        service.variant_shades = AsyncMock(return_value={})
        service.live_variant_ids = AsyncMock(return_value=set())
        service.get_by_id = AsyncMock(return_value=_product())
        service.update = AsyncMock(side_effect=FeaturedLimitError)
        response = await client.patch(f"/admin/products/{uuid.uuid4()}", json={"isFeatured": True})

    assert response.status_code == 409
    assert response.json()["detail"] == "featured_limit_reached"


def _png() -> bytes:
    from io import BytesIO

    from PIL import Image

    buffer = BytesIO()
    Image.new("RGB", (8, 8), "white").save(buffer, format="PNG")
    return buffer.getvalue()


async def test_a_photo_shade_is_measured_once_normalised(client: AsyncClient) -> None:
    # Spaces the form would trim do not count against the limit; the name itself does.
    from app.catalog.service import ProductService

    app.dependency_overrides[require_admin] = lambda: CurrentUser(id=uuid.uuid4(), role=Role.ADMIN)
    product = _product()
    with (
        patch("app.catalog.router.ProductService") as mock_service_cls,
        patch("app.catalog.router.storage_service") as storage,
    ):
        mock_service_cls.require_known_tags = ProductService.require_known_tags
        mock_service_cls.return_value.get_by_id = AsyncMock(return_value=product)
        storage.save = AsyncMock()
        padded = await client.post(
            f"/admin/products/{product.id}/images",
            files={"file": ("photo.png", _png(), "image/png")},
            data={"shades": "05 Rose" + " " * 80},
        )
        too_long = await client.post(
            f"/admin/products/{product.id}/images",
            files={"file": ("photo.png", _png(), "image/png")},
            data={"shades": "x" * 65},
        )

    # Past the length check: refused for naming a shade the product has none of.
    assert padded.json()["detail"] == "image_variant_unknown"
    assert too_long.status_code == 422
    assert too_long.json()["detail"] == "shade_too_long"
    storage.save.assert_not_called()


async def test_an_unknown_photo_tag_is_refused_before_the_file_is_stored(
    client: AsyncClient,
) -> None:
    # A refusal after the write would leave a file on disk for the request to clean up;
    # the tag is known up front, so it is checked up front.
    from app.catalog.service import ProductService

    app.dependency_overrides[require_admin] = lambda: CurrentUser(id=uuid.uuid4(), role=Role.ADMIN)
    product = _product()
    with (
        patch("app.catalog.router.ProductService") as mock_service_cls,
        patch("app.catalog.router.storage_service") as storage,
    ):
        mock_service_cls.require_known_tags = ProductService.require_known_tags
        mock_service_cls.return_value.get_by_id = AsyncMock(return_value=product)
        storage.save = AsyncMock()
        response = await client.post(
            f"/admin/products/{product.id}/images",
            files={"file": ("photo.png", _png(), "image/png")},
            data={"shades": "05 Rose"},
        )

    assert response.status_code == 409
    assert response.json()["detail"] == "image_variant_unknown"
    storage.save.assert_not_called()


async def test_gallery_save_passes_alt_only_for_photos_that_send_one(
    client: AsyncClient,
) -> None:
    # Absent means "keep": an older tab saving only the order must not wipe the captions.
    app.dependency_overrides[require_admin] = lambda: CurrentUser(id=uuid.uuid4(), role=Role.ADMIN)
    app.dependency_overrides[get_session] = lambda: MagicMock(commit=AsyncMock())
    product_id, captioned, untouched = uuid.uuid4(), uuid.uuid4(), uuid.uuid4()
    with patch("app.catalog.router.ProductService") as mock_service_cls:
        mock_service_cls.return_value.arrange_images = AsyncMock(return_value=[])
        response = await client.put(
            f"/admin/products/{product_id}/images",
            json={
                "images": [
                    {"id": str(captioned), "alt": "  Tube, front  "},
                    {"id": str(untouched)},
                ]
            },
        )

    assert response.status_code == 200
    arrangement = mock_service_cls.return_value.arrange_images.call_args.args[1]
    assert (arrangement[0].alt, arrangement[0].alt_given) == ("Tube, front", True)
    assert (arrangement[1].alt, arrangement[1].alt_given) == (None, False)


async def test_a_former_slug_of_another_product_is_a_conflict(client: AsyncClient) -> None:
    """Its own code, not `slug_already_exists`: the form says whose address it was."""
    app.dependency_overrides[require_admin] = lambda: CurrentUser(id=uuid.uuid4(), role=Role.ADMIN)
    with patch("app.catalog.router.ProductService") as mock_service_cls:
        service = mock_service_cls.return_value
        service.variant_prices = AsyncMock(return_value={})
        service.variant_shades = AsyncMock(return_value={})
        service.live_variant_ids = AsyncMock(return_value=set())
        service.get_by_id = AsyncMock(return_value=_product())
        service.update = AsyncMock(side_effect=SlugInHistoryError)
        response = await client.patch(f"/admin/products/{uuid.uuid4()}", json={"slug": "old-one"})

    assert response.status_code == 409
    assert response.json()["detail"] == "slug_in_history"


async def test_a_certificate_through_the_goods_endpoint_is_a_conflict(
    client: AsyncClient,
) -> None:
    app.dependency_overrides[require_admin] = lambda: CurrentUser(id=uuid.uuid4(), role=Role.ADMIN)
    with patch("app.catalog.router.ProductService") as mock_service_cls:
        service = mock_service_cls.return_value
        service.variant_prices = AsyncMock(return_value={})
        service.variant_shades = AsyncMock(return_value={})
        service.live_variant_ids = AsyncMock(return_value=set())
        service.get_by_id = AsyncMock(return_value=_product())
        service.update = AsyncMock(side_effect=ProductKindMismatchError)
        response = await client.patch(f"/admin/products/{uuid.uuid4()}", json={"name": "Gift"})

    assert response.status_code == 409
    assert response.json()["detail"] == "product_kind_mismatch"


# --- public brand pages ------------------------------------------------------------------


def _brand_entry(product_count: int = 2, description: str | None = "Текст.") -> PublicBrand:
    brand = Brand(
        id=uuid.uuid4(),
        name="B:Lab",
        name_key="blab",
        slug="b-lab",
        alt_names=["Б Лаб"],
        aliases=["BLab"],
        former_slugs=["blab"],
        description=description,
    )
    return PublicBrand(brand=brand, product_count=product_count)


async def test_brand_hub_lists_brands_without_their_aliases(client: AsyncClient) -> None:
    with patch("app.catalog.router.BrandService") as mock_service_cls:
        mock_service_cls.return_value.public_directory = AsyncMock(
            return_value=[_brand_entry(), _brand_entry(product_count=1, description=None)]
        )
        response = await client.get("/brand-pages")

    assert response.status_code == 200
    assert response.json() == [
        {
            "name": "B:Lab",
            "slug": "b-lab",
            "altNames": ["Б Лаб"],
            "productCount": 2,
            "hasDescription": True,
        },
        {
            "name": "B:Lab",
            "slug": "b-lab",
            "altNames": ["Б Лаб"],
            "productCount": 1,
            "hasDescription": False,
        },
    ]


async def test_brand_page_carries_the_description(client: AsyncClient) -> None:
    with patch("app.catalog.router.BrandService") as mock_service_cls:
        mock_service_cls.return_value.by_slug = AsyncMock(return_value=_brand_entry())
        response = await client.get("/brands/b-lab")

    assert response.status_code == 200
    assert response.json() == {
        "name": "B:Lab",
        "slug": "b-lab",
        "altNames": ["Б Лаб"],
        "description": "Текст.",
        "productCount": 2,
    }


async def test_former_brand_slug_answers_with_the_current_one(client: AsyncClient) -> None:
    entry = _brand_entry()
    with patch("app.catalog.router.BrandService") as mock_service_cls:
        mock_service_cls.return_value.by_slug = AsyncMock(return_value=None)
        mock_service_cls.return_value.moved_to = AsyncMock(return_value=entry.brand)
        response = await client.get("/brands/blab")

    assert response.status_code == 404
    assert response.json() == {"detail": "brand_moved", "slug": "b-lab"}


async def test_unknown_brand_slug_is_not_found(client: AsyncClient) -> None:
    with patch("app.catalog.router.BrandService") as mock_service_cls:
        mock_service_cls.return_value.by_slug = AsyncMock(return_value=None)
        mock_service_cls.return_value.moved_to = AsyncMock(return_value=None)
        response = await client.get("/brands/never-existed")

    assert response.status_code == 404
    assert response.json()["detail"] == "brand_not_found"


async def test_brand_names_list_keeps_its_shape(client: AsyncClient) -> None:
    """`GET /brands` stays a list of names: the catalogue filter and the old release read it."""
    with patch("app.catalog.router.ProductService") as mock_service_cls:
        mock_service_cls.return_value.list_brands = AsyncMock(return_value=["Anua", "B:Lab"])
        response = await client.get("/brands")

    assert response.json() == ["Anua", "B:Lab"]


def _category(description: str | None = "Тонер - второй шаг.") -> Category:
    return Category(
        id=uuid.uuid4(),
        name="Тонер",
        slug="toner",
        sort_order=0,
        parent_id=None,
        description=description,
    )


async def test_category_list_leaves_the_text_out(client: AsyncClient) -> None:
    """Every page carries `GET /categories` in its HTML; the text belongs to one page."""
    with patch("app.catalog.router.CategoryService") as mock_service_cls:
        mock_service_cls.return_value.list = AsyncMock(return_value=[_category()])
        response = await client.get("/categories")

    assert response.status_code == 200
    assert "description" not in response.json()[0]


async def test_category_page_carries_the_description(client: AsyncClient) -> None:
    category = _category()
    with patch("app.catalog.router.CategoryService") as mock_service_cls:
        mock_service_cls.return_value.get_by_slug = AsyncMock(return_value=category)
        response = await client.get("/categories/toner")

    assert response.status_code == 200
    assert response.json() == {
        "id": str(category.id),
        "name": "Тонер",
        "slug": "toner",
        "sortOrder": 0,
        "parentId": None,
        "description": "Тонер - второй шаг.",
    }


async def test_unknown_category_slug_is_not_found(client: AsyncClient) -> None:
    with patch("app.catalog.router.CategoryService") as mock_service_cls:
        mock_service_cls.return_value.get_by_slug = AsyncMock(side_effect=CategoryNotFoundError)
        response = await client.get("/categories/never-existed")

    assert response.status_code == 404
    assert response.json()["detail"] == "category_not_found"


async def test_admin_category_list_requires_an_admin(client: AsyncClient) -> None:
    response = await client.get("/admin/categories")

    assert response.status_code == 401


async def test_category_text_update_passes_an_empty_text_through(client: AsyncClient) -> None:
    """ "" erases the text; the service turns it into NULL."""
    app.dependency_overrides[require_admin] = lambda: CurrentUser(id=uuid.uuid4(), role=Role.ADMIN)
    app.dependency_overrides[get_session] = lambda: MagicMock(commit=AsyncMock())
    with patch("app.catalog.router.CategoryService") as mock_service_cls:
        update = AsyncMock(return_value=_category(None))
        mock_service_cls.return_value.update = update
        response = await client.patch(
            f"/admin/categories/{uuid.uuid4()}", json={"description": "  \n\n "}
        )

    assert response.status_code == 200
    assert update.await_args is not None
    assert update.await_args.args[1] == {"description": ""}
    assert response.json()["description"] is None


@pytest.mark.parametrize("body", [{"description": None}, {"description": "а" * 2001}])
async def test_category_text_update_refuses_null_and_overlong(
    client: AsyncClient, body: dict[str, object]
) -> None:
    app.dependency_overrides[require_admin] = lambda: CurrentUser(id=uuid.uuid4(), role=Role.ADMIN)
    response = await client.patch(f"/admin/categories/{uuid.uuid4()}", json=body)

    assert response.status_code == 422
