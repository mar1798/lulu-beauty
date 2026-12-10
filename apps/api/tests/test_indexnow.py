import json
import urllib.error
import uuid
from collections.abc import Iterator
from datetime import UTC, datetime
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from httpx import ASGITransport, AsyncClient

from app.auth.dependencies import CurrentUser, require_admin
from app.auth.models import Role
from app.catalog import indexnow
from app.catalog.indexnow import INDEXNOW_KEY, product_urls, site_host, submit_urls
from app.catalog.models import Product, ProductVariant
from app.catalog.shades import ShadeLabel
from app.config import settings
from app.db import get_session
from app.main import app

SITE = "https://sululu.store"

# The key file the engines fetch to confirm the site is ours. Absent in a checkout of the
# API alone (the Docker build context), present in the repository CI tests.
KEY_FILE = Path(__file__).resolve().parents[2] / "website" / "public" / f"{INDEXNOW_KEY}.txt"


@pytest.fixture
def production(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(settings, "environment", "production")
    monkeypatch.setattr(settings, "website_base_url", SITE)
    monkeypatch.setattr(settings, "indexnow_enabled", True)


def test_the_site_serves_the_key() -> None:
    """A mismatch is silent until Bing answers 403 to every submission."""
    if not KEY_FILE.parent.is_dir():
        pytest.skip("the website is not part of this checkout")
    assert KEY_FILE.read_text().strip() == INDEXNOW_KEY


@pytest.mark.usefixtures("production")
def test_production_on_a_public_https_site_submits() -> None:
    assert site_host() == "sululu.store"


@pytest.mark.parametrize(
    ("environment", "base_url", "enabled"),
    [
        ("development", SITE, True),
        ("test", SITE, True),
        ("production", "http://sululu.store", True),
        ("production", "https://localhost:3000", True),
        ("production", SITE, False),
    ],
)
def test_anything_else_submits_nothing(
    monkeypatch: pytest.MonkeyPatch, environment: str, base_url: str, enabled: bool
) -> None:
    monkeypatch.setattr(settings, "environment", environment)
    monkeypatch.setattr(settings, "website_base_url", base_url)
    monkeypatch.setattr(settings, "indexnow_enabled", enabled)
    assert site_host() is None


@pytest.mark.usefixtures("production")
def test_product_urls_are_absolute_once_each_and_skip_a_missing_slug() -> None:
    assert product_urls(["new", None, "old", "new"]) == [
        f"{SITE}/catalog/new",
        f"{SITE}/catalog/old",
    ]


@pytest.mark.usefixtures("production")
async def test_submission_names_the_host_the_key_and_where_it_lives() -> None:
    with patch.object(indexnow, "_post", return_value=200) as post:
        await submit_urls([f"{SITE}/catalog/a"])

    body = json.loads(post.call_args.args[0])
    assert body == {
        "host": "sululu.store",
        "key": INDEXNOW_KEY,
        "keyLocation": f"{SITE}/{INDEXNOW_KEY}.txt",
        "urlList": [f"{SITE}/catalog/a"],
    }


async def test_outside_production_nothing_is_sent() -> None:
    with patch.object(indexnow, "_post") as post:
        await submit_urls([f"{SITE}/catalog/a"])
    post.assert_not_called()


@pytest.mark.usefixtures("production")
async def test_nothing_to_submit_sends_nothing() -> None:
    with patch.object(indexnow, "_post") as post:
        await submit_urls([])
    post.assert_not_called()


@pytest.mark.usefixtures("production")
@pytest.mark.parametrize(
    "failure",
    [
        urllib.error.HTTPError(indexnow.ENDPOINT, 403, "Forbidden", {}, None),  # type: ignore[arg-type]
        urllib.error.URLError("no route"),
        TimeoutError(),
    ],
)
async def test_a_failure_is_logged_not_raised(failure: Exception) -> None:
    """The owner's save already succeeded; a search engine being down changes nothing."""
    with patch.object(indexnow, "_post", side_effect=failure):
        await submit_urls([f"{SITE}/catalog/a"])


# --- which saves submit ------------------------------------------------------------------


@pytest.fixture
def client() -> Iterator[AsyncClient]:
    app.dependency_overrides[get_session] = lambda: MagicMock(commit=AsyncMock())
    app.dependency_overrides[require_admin] = lambda: CurrentUser(id=uuid.uuid4(), role=Role.ADMIN)
    try:
        yield AsyncClient(transport=ASGITransport(app=app), base_url="http://test")
    finally:
        app.dependency_overrides.clear()


def _product(slug: str) -> Product:
    product = Product(
        id=uuid.uuid4(),
        name="Rose Serum",
        slug=slug,
        description=None,
        brand="Anua",
        price_cents=1000,
        volume_ml=30,
        category_id=None,
        in_stock=True,
        is_featured=False,
        shade_label=ShadeLabel.TONE,
        deleted_at=None,
    )
    product.images = []
    product.variants = [
        ProductVariant(id=uuid.uuid4(), volume_ml=30, price_cents=1000, in_stock=True)
    ]
    product.created_at = datetime.now(UTC)
    product.updated_at = datetime.now(UTC)
    return product


def _submitted(submit: AsyncMock) -> list[str]:
    submit.assert_awaited_once()
    urls: list[str] = submit.call_args.args[0]
    return urls


@pytest.mark.usefixtures("production")
async def test_a_renamed_product_is_submitted_at_both_addresses(client: AsyncClient) -> None:
    """The old address now redirects; telling the engine sooner moves its link along."""
    with (
        patch("app.catalog.router.ProductService") as service_cls,
        patch("app.catalog.router.OrdersService") as orders_cls,
        patch("app.catalog.router.submit_urls", new_callable=AsyncMock) as submit,
        patch("app.catalog.router.notify_orders_repriced", new_callable=AsyncMock),
        patch("app.catalog.router.notify_orders_item_dropped", new_callable=AsyncMock),
    ):
        service = service_cls.return_value
        service.get_by_id = AsyncMock(return_value=_product("old-serum"))
        service.variant_prices = AsyncMock(return_value={})
        service.variant_shades = AsyncMock(return_value={})
        service.live_variant_ids = AsyncMock(return_value=set())
        service.update = AsyncMock(return_value=_product("new-serum"))
        orders = orders_cls.return_value
        orders.rename_variants = AsyncMock()
        orders.reprice_variants = AsyncMock(return_value=[])
        orders.drop_variants = AsyncMock(return_value=[])
        response = await client.patch(f"/admin/products/{uuid.uuid4()}", json={"slug": "new-serum"})

    assert response.status_code == 200
    assert _submitted(submit) == [f"{SITE}/catalog/new-serum", f"{SITE}/catalog/old-serum"]


@pytest.mark.usefixtures("production")
async def test_a_withdrawn_product_is_submitted(client: AsyncClient) -> None:
    with (
        patch("app.catalog.router.ProductService") as service_cls,
        patch("app.catalog.router.OrdersService") as orders_cls,
        patch("app.catalog.router.submit_urls", new_callable=AsyncMock) as submit,
        patch("app.catalog.router.notify_orders_item_dropped", new_callable=AsyncMock),
    ):
        service_cls.return_value.soft_delete = AsyncMock(return_value=_product("gone"))
        orders_cls.return_value.drop_product = AsyncMock(return_value=[])
        response = await client.delete(f"/admin/products/{uuid.uuid4()}")

    assert response.status_code == 204
    assert _submitted(submit) == [f"{SITE}/catalog/gone"]


@pytest.mark.usefixtures("production")
async def test_a_restored_product_is_submitted(client: AsyncClient) -> None:
    with (
        patch("app.catalog.router.ProductService") as service_cls,
        patch("app.catalog.router.submit_urls", new_callable=AsyncMock) as submit,
    ):
        service_cls.return_value.restore = AsyncMock(return_value=_product("back"))
        response = await client.post(f"/admin/products/{uuid.uuid4()}/restore")

    assert response.status_code == 200
    assert _submitted(submit) == [f"{SITE}/catalog/back"]


@pytest.mark.usefixtures("production")
async def test_an_import_submits_every_product_it_touched(client: AsyncClient) -> None:
    with (
        patch("app.catalog.router.CatalogImportService") as import_cls,
        patch("app.catalog.router.submit_urls", new_callable=AsyncMock) as submit,
        patch("app.catalog.router.notify_orders_repriced", new_callable=AsyncMock),
    ):
        import_cls.return_value.import_file = AsyncMock(
            return_value=({"created": 1, "updated": 1, "errors": []}, [], ["a", "b"])
        )
        response = await client.post(
            "/admin/catalog/import", files={"file": ("c.csv", b"name,slug,price\n")}
        )

    assert response.status_code == 200
    assert _submitted(submit) == [f"{SITE}/catalog/a", f"{SITE}/catalog/b"]
