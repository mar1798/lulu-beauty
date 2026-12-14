"""`/admin/certificates/designs` over HTTP, against the real database."""

import uuid
from collections.abc import AsyncIterator
from unittest.mock import AsyncMock, patch

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.models import Role
from app.auth.token_service import create_access_token
from app.cart.service import CartService
from app.db import get_session
from app.export.service import ExportService
from app.main import app
from app.orders.models import OrderStatus
from app.orders.service import OrdersService
from app.telegram import messages
from tests.integration.factories import make_cycle, make_product, make_user, variant_id

pytestmark = pytest.mark.usefixtures("certificates_on_sale")

BASE = "/admin/certificates/designs"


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


async def _headers(session: AsyncSession, role: Role = Role.ADMIN) -> dict[str, str]:
    user = await make_user(session, role=role)
    return {"Authorization": f"Bearer {create_access_token(user.id, role)}"}


def _body(**extra: object) -> dict[str, object]:
    body: dict[str, object] = {
        "name": "Подарочный сертификат",
        "slug": "gift",
        "descriptionHtml": "<p>Подарок</p>",
        "faceValues": [{"faceValueCents": 300000}, {"faceValueCents": 500000, "inStock": False}],
    }
    body.update(extra)
    return body


async def _create(client: AsyncClient, headers: dict[str, str], **extra: object) -> dict:  # type: ignore[type-arg]
    response = await client.post(BASE, json=_body(**extra), headers=headers)
    assert response.status_code == 201, response.text
    return response.json()  # type: ignore[no-any-return]


def _values(design: dict) -> dict[int, dict]:  # type: ignore[type-arg]
    return {value["faceValueCents"]: value for value in design["faceValues"]}


async def test_create_returns_the_design_with_its_face_values(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _headers(db_session)

    design = await _create(client, headers)

    assert design["slug"] == "gift"
    assert design["priceCents"] == 300000
    assert design["inStock"] is True
    assert design["deletedAt"] is None
    assert design["images"] == []
    assert [v["faceValueCents"] for v in design["faceValues"]] == [300000, 500000]
    assert [v["inStock"] for v in design["faceValues"]] == [True, False]
    assert "brand" not in design and "categoryId" not in design


async def test_create_refusals_carry_machine_codes(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _headers(db_session)
    await _create(client, headers)

    async def code(status: int, **extra: object) -> str:
        response = await client.post(BASE, json=_body(**extra), headers=headers)
        assert response.status_code == status, response.text
        return response.json()["detail"]  # type: ignore[no-any-return]

    assert await code(409) == "slug_already_exists"
    assert await code(409, slug="other", faceValues=[]) == "product_variants_empty"
    assert await code(422, slug="other", faceValues=[{"faceValueCents": 0}]) == "face_value_invalid"
    fractional = [{"faceValueCents": 300050}]
    assert await code(422, slug="other", faceValues=fractional) == "face_value_invalid"
    assert (
        await code(422, slug="other", faceValues=[{"faceValueCents": 100}, {"faceValueCents": 100}])
        == "duplicate_face_value"
    )
    too_many = [{"faceValueCents": 100 * (n + 1)} for n in range(101)]
    assert await code(409, slug="other", faceValues=too_many) == "too_many_variants"


async def test_goods_only_fields_are_refused_by_the_schema(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _headers(db_session)

    created = await client.post(BASE, json=_body(brand="Anua"), headers=headers)
    design = await _create(client, headers)
    patched = await client.patch(
        f"{BASE}/{design['id']}", json={"categoryId": str(uuid.uuid4())}, headers=headers
    )

    assert created.status_code == 422
    assert patched.status_code == 422


async def test_list_hides_archived_designs_and_goods(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _headers(db_session)
    await make_product(db_session, name="Крем", slug="krem")
    kept = await _create(client, headers)
    gone = await _create(client, headers, slug="gone", name="Старый")
    assert (await client.delete(f"{BASE}/{gone['id']}", headers=headers)).status_code == 204

    live = (await client.get(BASE, headers=headers)).json()
    everything = (await client.get(BASE, params={"includeDeleted": "true"}, headers=headers)).json()

    assert [d["id"] for d in live] == [kept["id"]]
    # Live designs first, the archived one after them.
    assert [d["id"] for d in everything] == [kept["id"], gone["id"]]
    assert everything[1]["deletedAt"] is not None


async def test_get_one(client: AsyncClient, db_session: AsyncSession) -> None:
    headers = await _headers(db_session)
    design = await _create(client, headers)

    found = await client.get(f"{BASE}/{design['id']}", headers=headers)
    missing = await client.get(f"{BASE}/{uuid.uuid4()}", headers=headers)

    assert found.status_code == 200 and found.json() == design
    assert missing.status_code == 404 and missing.json()["detail"] == "product_not_found"


async def test_update_adds_removes_and_revives_face_values(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _headers(db_session)
    design = await _create(client, headers)
    old = _values(design)
    url = f"{BASE}/{design['id']}"

    # 3000 is kept (by id), 5000 withdrawn, 10000 added.
    patched = await client.patch(
        url,
        json={
            "name": "Сертификат",
            "faceValues": [
                {"id": old[300000]["id"], "faceValueCents": 300000, "inStock": False},
                {"faceValueCents": 1000000},
            ],
        },
        headers=headers,
    )
    assert patched.status_code == 200, patched.text
    after = patched.json()
    assert after["name"] == "Сертификат"
    assert _values(after)[300000]["id"] == old[300000]["id"]
    assert sorted(_values(after)) == [300000, 1000000]
    assert after["priceCents"] == 300000
    assert _values(after)[300000]["inStock"] is False

    # 5000 comes back as the very same variant.
    revived = (
        await client.patch(
            url,
            json={"faceValues": [{"faceValueCents": 500000}, {"faceValueCents": 300000}]},
            headers=headers,
        )
    ).json()
    assert _values(revived)[500000]["id"] == old[500000]["id"]
    assert sorted(_values(revived)) == [300000, 500000]

    # Omitting faceValues leaves them alone.
    untouched = (await client.patch(url, json={"slug": "gift-2"}, headers=headers)).json()
    assert untouched["slug"] == "gift-2"
    assert sorted(_values(untouched)) == [300000, 500000]

    # The answer lists the values in the order they were sent, not the order they had.
    reordered = await client.patch(
        url,
        json={
            "faceValues": [
                {"faceValueCents": 1000000},
                {"faceValueCents": 300000},
                {"faceValueCents": 700000},
            ]
        },
        headers=headers,
    )
    assert reordered.status_code == 200, reordered.text
    assert [v["faceValueCents"] for v in reordered.json()["faceValues"]] == [
        1000000,
        300000,
        700000,
    ]


async def test_a_face_value_cannot_be_edited_in_place(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _headers(db_session)
    design = await _create(client, headers)
    first = design["faceValues"][0]

    response = await client.patch(
        f"{BASE}/{design['id']}",
        json={"faceValues": [{"id": first["id"], "faceValueCents": 400000}]},
        headers=headers,
    )

    assert response.status_code == 409
    assert response.json()["detail"] == "certificate_face_value_immutable"


async def test_update_refusals(client: AsyncClient, db_session: AsyncSession) -> None:
    headers = await _headers(db_session)
    design = await _create(client, headers)
    await _create(client, headers, slug="taken")
    url = f"{BASE}/{design['id']}"

    async def detail(body: dict[str, object], status: int) -> str:
        response = await client.patch(url, json=body, headers=headers)
        assert response.status_code == status, response.text
        return response.json()["detail"]  # type: ignore[no-any-return]

    assert await detail({"slug": "taken"}, 409) == "slug_already_exists"
    assert await detail({"faceValues": []}, 409) == "product_variants_empty"
    assert await detail({"faceValues": [{"faceValueCents": -5}]}, 422) == "face_value_invalid"
    assert await detail({"faceValues": [{"faceValueCents": 300050}]}, 422) == "face_value_invalid"
    duplicated = [{"faceValueCents": 100}, {"faceValueCents": 100}]
    assert await detail({"faceValues": duplicated}, 422) == "duplicate_face_value"
    unknown = await client.patch(f"{BASE}/{uuid.uuid4()}", json={"name": "x"}, headers=headers)
    assert unknown.status_code == 404


async def test_a_withdrawn_face_value_leaves_pending_orders(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _headers(db_session)
    customer = await make_user(db_session)
    await make_cycle(db_session)
    design = await _create(
        client, headers, faceValues=[{"faceValueCents": 300000}, {"faceValueCents": 500000}]
    )
    values = _values(design)
    cart = CartService(db_session)
    await cart.add_item(customer.id, uuid.UUID(values[300000]["id"]), 1)
    await cart.add_item(customer.id, uuid.UUID(values[500000]["id"]), 2)
    order = await OrdersService(db_session).checkout(customer.id, note=None)

    with patch(
        "app.catalog.certificates_router.notify_orders_item_dropped", new_callable=AsyncMock
    ) as notify:
        response = await client.patch(
            f"{BASE}/{design['id']}",
            json={"faceValues": [{"faceValueCents": 500000}]},
            headers=headers,
        )

    assert response.status_code == 200, response.text
    assert [item.quantity for item in order.items] == [2]
    assert order.items[0].variant_id == uuid.UUID(values[500000]["id"])
    assert order.status is OrderStatus.PENDING
    notify.assert_awaited_once()
    (drops,) = notify.await_args.args
    assert len(drops) == 1
    assert drops[0].is_cancelled is False
    assert drops[0].product_face_value_cents == 300000
    text = messages.orders_items_dropped(drops)
    assert "Подарочный сертификат, 3\u00a0000 сом" in text
    # The snapshot stays on the surviving line too.
    assert order.items[0].product_face_value_cents == 500000


async def test_archive_drops_pending_lines_cancels_an_emptied_order_and_restore_brings_it_back(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _headers(db_session)
    customer = await make_user(db_session)
    await make_cycle(db_session)
    design = await _create(client, headers)
    await CartService(db_session).add_item(customer.id, uuid.UUID(design["faceValues"][0]["id"]), 1)
    order = await OrdersService(db_session).checkout(customer.id, note=None)

    with patch(
        "app.catalog.certificates_router.notify_orders_item_dropped", new_callable=AsyncMock
    ) as notify:
        archived = await client.delete(f"{BASE}/{design['id']}", headers=headers)
    assert archived.status_code == 204
    notify.assert_awaited_once()
    assert order.status is OrderStatus.CANCELLED_BY_OWNER

    assert (await client.get(f"{BASE}/{design['id']}", headers=headers)).status_code == 404
    seen = await client.get(f"{BASE}/{design['id']}?includeDeleted=true", headers=headers)
    assert seen.status_code == 200 and seen.json()["deletedAt"] is not None
    again = await client.delete(f"{BASE}/{design['id']}", headers=headers)
    assert again.status_code == 404

    restored = await client.post(f"{BASE}/{design['id']}/restore", headers=headers)
    assert restored.status_code == 200
    assert restored.json()["deletedAt"] is None
    assert sorted(_values(restored.json())) == [300000, 500000]
    assert (await client.get(f"{BASE}/{design['id']}", headers=headers)).status_code == 200


async def test_goods_ids_are_a_kind_mismatch_on_every_route(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _headers(db_session)
    goods = await make_product(db_session, name="Крем", slug="krem")
    url = f"{BASE}/{goods.id}"

    responses = [
        await client.get(url, headers=headers),
        await client.get(f"{url}?includeDeleted=true", headers=headers),
        await client.patch(url, json={"name": "x"}, headers=headers),
        await client.delete(url, headers=headers),
        await client.post(f"{url}/restore", headers=headers),
    ]

    for response in responses:
        assert response.status_code == 409, response.text
        assert response.json()["detail"] == "product_kind_mismatch"
    await db_session.refresh(goods)
    assert goods.deleted_at is None


async def test_photos_go_through_the_product_image_endpoints(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    from app.catalog.service import ProductService

    headers = await _headers(db_session)
    design = await _create(client, headers)
    product = await ProductService(db_session).get_certificate(uuid.UUID(design["id"]))
    image = await ProductService(db_session).add_image(product.id, "/uploads/x.jpg", "alt", [], [])
    await db_session.flush()

    arranged = await client.put(
        f"/admin/products/{design['id']}/images",
        json={"images": [{"id": str(image.id)}]},
        headers=headers,
    )
    shown = await client.get(f"{BASE}/{design['id']}", headers=headers)

    assert arranged.status_code == 200, arranged.text
    assert [i["url"] for i in shown.json()["images"]] == ["/uploads/x.jpg"]


async def test_only_admins_get_in(client: AsyncClient, db_session: AsyncSession) -> None:
    customer = await _headers(db_session, Role.CUSTOMER)
    admin_url = f"{BASE}/{uuid.uuid4()}"

    for method, url, kwargs in [
        ("GET", BASE, {}),
        ("POST", BASE, {"json": _body()}),
        ("GET", admin_url, {}),
        ("PATCH", admin_url, {"json": {"name": "x"}}),
        ("DELETE", admin_url, {}),
        ("POST", f"{admin_url}/restore", {}),
    ]:
        anonymous = await client.request(method, url, **kwargs)
        forbidden = await client.request(method, url, headers=customer, **kwargs)
        assert anonymous.status_code == 401, (method, url)
        assert forbidden.status_code == 403, (method, url)


async def test_a_super_admin_gets_in(client: AsyncClient, db_session: AsyncSession) -> None:
    headers = await _headers(db_session, Role.SUPER_ADMIN)

    assert (await client.get(BASE, headers=headers)).status_code == 200


async def test_checkout_snapshots_the_face_value_and_the_export_names_it(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _headers(db_session)
    customer = await make_user(db_session)
    await make_cycle(db_session)
    design = await _create(
        client, headers, faceValues=[{"faceValueCents": 300000}, {"faceValueCents": 500000}]
    )
    values = _values(design)
    goods = await make_product(db_session, name="Крем", slug="krem")
    cart = CartService(db_session)
    await cart.add_item(customer.id, uuid.UUID(values[300000]["id"]), 1)
    await cart.add_item(customer.id, uuid.UUID(values[500000]["id"]), 1)
    await cart.add_item(customer.id, variant_id(goods), 1)
    order = await OrdersService(db_session).checkout(customer.id, note=None)

    by_name = {(item.product_name, item.product_face_value_cents) for item in order.items}
    assert by_name == {
        ("Подарочный сертификат", 300000),
        ("Подарочный сертификат", 500000),
        ("Крем", None),
    }

    rows = await ExportService(db_session)._export_rows(None)
    labels = sorted(row.label for row in rows)
    assert labels == [
        "Крем",
        "Подарочный сертификат, 3 000 сом",
        "Подарочный сертификат, 5 000 сом",
    ]
