"""The goods admin never shows or touches a certificate design, against the real database."""

from collections.abc import AsyncIterator
from datetime import UTC, datetime
from unittest.mock import AsyncMock, patch

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.models import Role
from app.auth.token_service import create_access_token
from app.catalog.results import FaceValueSpec
from app.catalog.service import ProductService
from app.db import get_session
from app.main import app
from tests.integration.factories import make_product, make_user

pytestmark = pytest.mark.usefixtures("certificates_on_sale")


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


async def _design(db_session: AsyncSession, *, slug: str = "gift", archived: bool = False) -> str:
    design = await ProductService(db_session).create_certificate(
        "Сертификат " + slug, slug, [_spec(300000)]
    )
    if archived:
        design.deleted_at = datetime.now(UTC)
    await db_session.flush()
    return str(design.id)


def _spec(cents: int) -> FaceValueSpec:
    return FaceValueSpec(face_value_cents=cents, in_stock=True)


async def test_admin_list_has_goods_only(client: AsyncClient, db_session: AsyncSession) -> None:
    headers = await _headers(db_session)
    goods = await make_product(db_session, slug="goods")
    archived = await make_product(db_session, slug="old", deleted_at=datetime.now(UTC))
    await _design(db_session)
    await _design(db_session, slug="gift-old", archived=True)

    for params, expected in (
        ({}, {goods.id}),
        ({"includeDeleted": "true"}, {goods.id, archived.id}),
    ):
        body = (await client.get("/admin/products", params=params, headers=headers)).json()
        assert {item["id"] for item in body["items"]} == {str(i) for i in expected}
        assert body["total"] == len(expected)


async def test_get_delete_restore_refuse_a_design(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _headers(db_session)
    live = await _design(db_session)
    archived = await _design(db_session, slug="gift-old", archived=True)

    with patch("app.catalog.router.submit_urls", new=AsyncMock()) as submit:
        got = await client.get(f"/admin/products/{live}", headers=headers)
        deleted = await client.delete(f"/admin/products/{live}", headers=headers)
        restored = await client.post(f"/admin/products/{archived}/restore", headers=headers)

    for response in (got, deleted, restored):
        assert response.status_code == 409
        assert response.json()["detail"] == "product_kind_mismatch"
    submit.assert_not_called()

    # Nothing changed: the live design is still on sale, the archived one still archived.
    assert (
        await client.get(f"/admin/certificates/designs/{live}", headers=headers)
    ).status_code == 200
    assert (
        await client.get(f"/admin/certificates/designs/{archived}", headers=headers)
    ).status_code == 404


async def test_goods_still_work(client: AsyncClient, db_session: AsyncSession) -> None:
    headers = await _headers(db_session)
    product = await make_product(db_session, slug="goods")
    url = f"/admin/products/{product.id}"

    with patch("app.catalog.router.submit_urls", new=AsyncMock()) as submit:
        assert (await client.get(url, headers=headers)).status_code == 200
        assert (await client.delete(url, headers=headers)).status_code == 204
        assert (await client.post(f"{url}/restore", headers=headers)).status_code == 200
    assert submit.call_count == 2


async def test_certificates_router_archives_and_restores_designs(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _headers(db_session)
    design = await _design(db_session)
    url = f"/admin/certificates/designs/{design}"

    assert (await client.delete(url, headers=headers)).status_code == 204
    restored = await client.post(f"{url}/restore", headers=headers)
    assert restored.status_code == 200
    assert restored.json()["deletedAt"] is None


async def test_goods_endpoints_for_unknown_id_stay_404(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _headers(db_session)
    missing = "00000000-0000-0000-0000-000000000001"
    assert (await client.get(f"/admin/products/{missing}", headers=headers)).status_code == 404
