"""`GET /certificates` and the product page for a design, over HTTP, against the real database."""

import uuid
from collections.abc import AsyncIterator

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.models import Role
from app.auth.token_service import create_access_token
from app.cart.service import CartService
from app.catalog.models import ProductVariant
from app.db import get_session
from app.main import app
from tests.integration.factories import make_cycle, make_product, make_user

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


async def _headers(session: AsyncSession) -> dict[str, str]:
    user = await make_user(session, role=Role.ADMIN)
    return {"Authorization": f"Bearer {create_access_token(user.id, Role.ADMIN)}"}


async def _design(
    client: AsyncClient,
    headers: dict[str, str],
    slug: str = "gift",
    values: list[dict[str, object]] | None = None,
) -> dict:  # type: ignore[type-arg]
    response = await client.post(
        ADMIN,
        json={
            "name": f"Сертификат {slug}",
            "slug": slug,
            "descriptionHtml": "<p>Подарок</p>",
            "faceValues": values or [{"faceValueCents": 300000}, {"faceValueCents": 500000}],
        },
        headers=headers,
    )
    assert response.status_code == 201, response.text
    return response.json()  # type: ignore[no-any-return]


async def test_lists_only_live_designs_with_their_face_values(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _headers(db_session)
    await make_product(db_session, slug="krem")
    await _design(client, headers, "old")
    archived = await _design(client, headers, "archived")
    await client.delete(f"{ADMIN}/{archived['id']}", headers=headers)
    await _design(client, headers, "new", [{"faceValueCents": 100000, "inStock": False}])

    response = await client.get("/certificates")

    assert response.status_code == 200
    designs = response.json()
    assert [d["slug"] for d in designs] == ["new", "old"]
    new, old = designs
    assert new["inStock"] is False
    assert new["faceValues"][0]["inStock"] is False
    assert new["priceCents"] == 100000
    assert old["priceCents"] == 300000
    assert [v["faceValueCents"] for v in old["faceValues"]] == [300000, 500000]
    assert old["descriptionHtml"] == "<p>Подарок</p>"
    assert old["images"] == []
    assert "deletedAt" not in old and "searchName" not in old


async def test_a_design_with_no_live_face_value_is_not_listed(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _headers(db_session)
    design = await _design(client, headers)
    # Withdraw every value straight in the database: the API never leaves a design empty.
    result = await db_session.execute(
        select(ProductVariant).where(ProductVariant.product_id == uuid.UUID(design["id"]))
    )
    for variant in result.scalars():
        variant.deleted_at = variant.created_at
    await db_session.flush()

    assert (await client.get("/certificates")).json() == []


async def test_the_product_page_answers_for_a_design(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _headers(db_session)
    design = await _design(client, headers)

    page = (await client.get("/products/gift")).json()

    assert page["kind"] == "GIFT_CERTIFICATE"
    assert [v["faceValueCents"] for v in page["variants"]] == [300000, 500000]
    assert [v["priceCents"] for v in page["variants"]] == [300000, 500000]
    assert [v["id"] for v in page["variants"]] == [v["id"] for v in design["faceValues"]]


async def test_an_old_design_slug_redirects_as_for_goods(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _headers(db_session)
    design = await _design(client, headers)
    await client.patch(f"{ADMIN}/{design['id']}", json={"slug": "gift-2"}, headers=headers)

    moved = await client.get("/products/gift")

    assert moved.status_code == 404
    assert moved.json()["slug"] == "gift-2"


async def test_a_goods_page_is_a_product_without_a_face_value(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await make_product(db_session, slug="krem")

    page = (await client.get("/products/krem")).json()

    assert page["kind"] == "PRODUCT"
    assert page["variants"][0]["faceValueCents"] is None


async def test_a_face_value_goes_to_the_cart_with_or_without_a_cycle(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _headers(db_session)
    customer = await make_user(db_session)
    design = await _design(client, headers)
    face_value = uuid.UUID((await client.get("/certificates")).json()[0]["faceValues"][1]["id"])
    assert str(face_value) == design["faceValues"][1]["id"]

    # No cycle open: a certificate still goes into the cycle-less cart.
    between = await CartService(db_session).add_item(customer.id, face_value, 1)
    assert between.cycle_id is None
    assert [(i.quantity, i.product_face_value_cents) for i in between.items] == [(1, 500000)]

    await make_cycle(db_session)
    cart = await CartService(db_session).add_item(customer.id, face_value, 2)

    assert [(i.quantity, i.product_face_value_cents) for i in cart.items] == [(2, 500000)]


async def test_removed_face_value_leaves_the_storefront(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _headers(db_session)
    design = await _design(client, headers, "gift")
    keep = next(v for v in design["faceValues"] if v["faceValueCents"] == 300000)

    patched = await client.patch(
        f"{ADMIN}/{design['id']}",
        json={"faceValues": [{"id": keep["id"], "faceValueCents": 300000}]},
        headers=headers,
    )
    assert patched.status_code == 200, patched.text

    listed = await client.get("/certificates")
    product = await client.get(f"/products/{design['slug']}")

    assert [v["faceValueCents"] for v in listed.json()[0]["faceValues"]] == [300000]
    assert [v["priceCents"] for v in product.json()["variants"]] == [300000]


async def test_hidden_photo_is_not_served_and_primary_is_the_visible_one(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    from app.catalog.service import ProductService

    headers = await _headers(db_session)
    design = await _design(client, headers, "gift")
    service = ProductService(db_session)
    first = await service.add_image(uuid.UUID(design["id"]), "/uploads/a.jpg", "a", [], [])
    second = await service.add_image(uuid.UUID(design["id"]), "/uploads/b.jpg", "b", [], [])
    first.hidden = True
    await db_session.flush()

    images = (await client.get("/certificates")).json()[0]["images"]

    assert [i["url"] for i in images] == [second.url]
    assert images[0]["isPrimary"] is True
