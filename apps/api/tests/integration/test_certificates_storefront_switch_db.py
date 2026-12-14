"""`GIFT_CERTIFICATES_ON_SALE`: with the switch off (the default) the storefront is dark."""

import uuid
from collections.abc import AsyncIterator

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.models import Role
from app.auth.token_service import create_access_token
from app.cart.models import CartItem
from app.cart.service import CartService
from app.catalog.certificate_sale import CertificatesNotOnSaleError
from app.config import settings
from app.db import get_session
from app.main import app
from tests.integration.factories import make_cycle, make_product, make_user, variant_id

ADMIN = "/admin/certificates/designs"
CODE = "certificates_not_on_sale"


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


def _bearer(user_id: uuid.UUID, role: Role) -> dict[str, str]:
    return {"Authorization": f"Bearer {create_access_token(user_id, role)}"}


async def _design(client: AsyncClient, session: AsyncSession) -> tuple[dict, dict[str, str]]:  # type: ignore[type-arg]
    admin = await make_user(session, role=Role.ADMIN)
    headers = _bearer(admin.id, Role.ADMIN)
    created = await client.post(
        ADMIN,
        json={"name": "Сертификат", "slug": "gift", "faceValues": [{"faceValueCents": 300000}]},
        headers=headers,
    )
    assert created.status_code == 201, created.text
    return created.json(), headers


def test_the_switch_is_off_by_default() -> None:
    assert settings.gift_certificates_on_sale is False


async def test_off_the_list_and_the_design_page_are_404(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    design, headers = await _design(client, db_session)
    await client.patch(f"{ADMIN}/{design['id']}", json={"slug": "gift-2"}, headers=headers)

    listed = await client.get("/certificates")
    page = await client.get("/products/gift-2")
    old = await client.get("/products/gift")

    assert (listed.status_code, listed.json()["detail"]) == (404, CODE)
    assert (page.status_code, page.json()["detail"]) == (404, "product_not_found")
    # A former slug is the same plain 404, not `product_moved`.
    assert (old.status_code, old.json()["detail"]) == (404, "product_not_found")

    await client.delete(f"{ADMIN}/{design['id']}", headers=headers)
    archived = await client.get("/products/gift-2")
    assert (archived.status_code, archived.json()["detail"]) == (404, "product_not_found")


async def test_off_the_admin_still_works(client: AsyncClient, db_session: AsyncSession) -> None:
    design, headers = await _design(client, db_session)

    listed = await client.get(ADMIN, headers=headers)
    one = await client.get(f"{ADMIN}/{design['id']}", headers=headers)

    assert [d["id"] for d in listed.json()] == [design["id"]]
    assert one.status_code == 200


async def test_off_goods_are_unaffected(client: AsyncClient, db_session: AsyncSession) -> None:
    await make_product(db_session, slug="krem")

    assert (await client.get("/products/krem")).status_code == 200


async def test_off_the_cart_refuses_adding_a_face_value_and_hides_it_elsewhere(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    design, _ = await _design(client, db_session)
    product = await make_product(db_session, slug="krem")
    customer = await make_user(db_session)
    headers = _bearer(customer.id, Role.CUSTOMER)
    await make_cycle(db_session)
    face_value = design["faceValues"][0]["id"]
    goods = str(variant_id(product))
    body = {
        "items": [
            {"variantId": face_value, "quantity": 1},
            {"variantId": goods, "quantity": 1},
        ]
    }

    added = await client.post(
        "/cart/items", json={"variantId": face_value, "quantity": 1}, headers=headers
    )
    preview = await client.post("/cart/preview", json=body)
    merged = await client.post("/cart/merge", json=body, headers=headers)

    assert (added.status_code, added.json()["detail"]) == (409, CODE)
    for response in (preview, merged):
        assert response.status_code == 200, response.text
        assert [i["variantId"] for i in response.json()["items"]] == [goods]
    stored = (await client.get("/cart", headers=headers)).json()["items"]
    assert [i["variantId"] for i in stored] == [goods]


async def test_off_a_goods_line_still_goes_through_every_cart_path(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    product = await make_product(db_session, slug="krem")
    customer = await make_user(db_session)
    headers = _bearer(customer.id, Role.CUSTOMER)
    await make_cycle(db_session)
    line = {"variantId": str(variant_id(product)), "quantity": 1}

    assert (await client.post("/cart/items", json=line, headers=headers)).status_code == 200
    assert (await client.post("/cart/preview", json={"items": [line]})).status_code == 200
    assert (
        await client.post("/cart/merge", json={"items": [line]}, headers=headers)
    ).status_code == 200


@pytest.mark.usefixtures("certificates_on_sale")
async def test_on_everything_works_as_before(client: AsyncClient, db_session: AsyncSession) -> None:
    design, _ = await _design(client, db_session)
    customer = await make_user(db_session)
    headers = _bearer(customer.id, Role.CUSTOMER)
    await make_cycle(db_session)
    face_value = design["faceValues"][0]["id"]
    body = {"items": [{"variantId": face_value, "quantity": 1}]}

    assert [d["slug"] for d in (await client.get("/certificates")).json()] == ["gift"]
    assert (await client.get("/products/gift")).status_code == 200
    assert (await client.post("/cart/preview", json=body)).status_code == 200
    assert (await client.post("/cart/merge", json=body, headers=headers)).status_code == 200
    added = await client.post(
        "/cart/items", json={"variantId": face_value, "quantity": 1}, headers=headers
    )
    assert added.status_code == 200
    checkout = await client.post("/orders/checkout", json={}, headers=headers)
    assert checkout.status_code == 201, checkout.text


async def test_a_certificate_left_in_the_cart_is_hidden_and_skipped_once_the_switch_is_off(
    client: AsyncClient, db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    design, _ = await _design(client, db_session)
    product = await make_product(db_session, slug="krem")
    customer = await make_user(db_session)
    headers = _bearer(customer.id, Role.CUSTOMER)
    await make_cycle(db_session)
    face_value = uuid.UUID(design["faceValues"][0]["id"])
    monkeypatch.setattr("app.config.settings.gift_certificates_on_sale", True)
    await CartService(db_session).add_item(customer.id, face_value, 1)
    await CartService(db_session).add_item(customer.id, variant_id(product), 1)
    monkeypatch.setattr("app.config.settings.gift_certificates_on_sale", False)

    cart = await client.get("/cart", headers=headers)
    assert [i["variantId"] for i in cart.json()["items"]] == [str(variant_id(product))]
    checkout = await client.post("/orders/checkout", json={}, headers=headers)
    assert checkout.status_code == 201, checkout.text
    assert [i["productSlug"] for i in checkout.json()["items"]] == ["krem"]
    rows = await db_session.scalars(select(CartItem.variant_id))
    assert list(rows) == [face_value]

    # Only the hidden certificate is left: nothing to order.
    again = await client.post("/orders/checkout", json={}, headers=headers)
    assert (again.status_code, again.json()["detail"]) == (409, "cart_is_empty")


async def test_the_hidden_certificate_comes_back_once_the_switch_is_on(
    client: AsyncClient, db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    design, _ = await _design(client, db_session)
    customer = await make_user(db_session)
    headers = _bearer(customer.id, Role.CUSTOMER)
    await make_cycle(db_session)
    face_value = design["faceValues"][0]["id"]
    monkeypatch.setattr("app.config.settings.gift_certificates_on_sale", True)
    await CartService(db_session).add_item(customer.id, uuid.UUID(face_value), 1)
    monkeypatch.setattr("app.config.settings.gift_certificates_on_sale", False)
    assert (await client.get("/cart", headers=headers)).json()["items"] == []

    monkeypatch.setattr("app.config.settings.gift_certificates_on_sale", True)

    cart = await client.get("/cart", headers=headers)
    assert [i["variantId"] for i in cart.json()["items"]] == [face_value]


async def test_the_service_raises_off(client: AsyncClient, db_session: AsyncSession) -> None:
    design, _ = await _design(client, db_session)
    customer = await make_user(db_session)
    await make_cycle(db_session)

    with pytest.raises(CertificatesNotOnSaleError):
        await CartService(db_session).add_item(
            customer.id, uuid.UUID(design["faceValues"][0]["id"]), 1
        )
