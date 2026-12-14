"""A design's PDF template over HTTP: the picture, the boxes, the preview, who may."""

import io
import uuid
from collections.abc import AsyncIterator
from pathlib import Path

import pytest
from httpx import ASGITransport, AsyncClient
from PIL import Image
from pypdf import PdfReader
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.models import Role
from app.auth.token_service import create_access_token
from app.db import get_session
from app.main import app
from app.storage.service import LocalDiskStorage
from tests.integration.factories import make_product, make_user

BASE = "/admin/certificates/designs"
BOXES = {
    "code": {"x": 0.1, "y": 0.1, "w": 0.5, "h": 0.1, "fontSize": 0.05, "align": "left"},
    "faceValue": {"x": 0.1, "y": 0.4, "w": 0.5, "h": 0.1, "fontSize": 0.06, "color": "#aa0000"},
    "expiry": {"x": 0.1, "y": 0.8, "w": 0.5, "h": 0.1, "fontSize": 0.03, "align": "right"},
}


@pytest.fixture(autouse=True)
def storage(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> LocalDiskStorage:
    """Uploads go to a temporary directory, never to the dev `uploads` volume."""
    local = LocalDiskStorage(tmp_path, "http://test/files")
    monkeypatch.setattr("app.certificates.template_router.storage_service", local)
    monkeypatch.setattr("app.storage.service.storage_service", local)
    return local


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


async def _design(client: AsyncClient, headers: dict[str, str]) -> str:
    response = await client.post(
        BASE,
        json={
            "name": "Подарочный сертификат",
            "slug": f"gift-{uuid.uuid4().hex[:8]}",
            "faceValues": [{"faceValueCents": 500000}, {"faceValueCents": 300000}],
        },
        headers=headers,
    )
    assert response.status_code == 201, response.text
    return response.json()["id"]  # type: ignore[no-any-return]


def _image(width: int = 1200, height: int = 800, fmt: str = "PNG") -> bytes:
    buffer = io.BytesIO()
    Image.new("RGB", (width, height), (240, 230, 220)).save(buffer, fmt)
    return buffer.getvalue()


async def _upload(
    client: AsyncClient,
    headers: dict[str, str],
    design: str,
    content: bytes | None = None,
    content_type: str = "image/png",
) -> object:
    return await client.put(
        f"{BASE}/{design}/template",
        files={"file": ("t.png", content if content is not None else _image(), content_type)},
        headers=headers,
    )


async def test_upload_creates_the_template_with_default_boxes(
    client: AsyncClient, db_session: AsyncSession, storage: LocalDiskStorage
) -> None:
    headers = await _headers(db_session)
    design = await _design(client, headers)

    response = await _upload(client, headers, design)

    assert response.status_code == 200, response.text  # type: ignore[attr-defined]
    body = response.json()  # type: ignore[attr-defined]
    assert (body["widthPx"], body["heightPx"]) == (1200, 800)
    assert set(body["boxes"]) == {"code", "faceValue", "expiry"}
    stored = await storage.read_by_url(body["imageUrl"])
    assert stored is not None
    shown = await client.get(f"{BASE}/{design}/template", headers=headers)
    assert shown.json() == body


async def test_replacing_the_picture_keeps_the_boxes_and_drops_the_old_file(
    client: AsyncClient, db_session: AsyncSession, storage: LocalDiskStorage
) -> None:
    headers = await _headers(db_session)
    design = await _design(client, headers)
    first = (await _upload(client, headers, design)).json()  # type: ignore[attr-defined]
    saved = await client.put(f"{BASE}/{design}/template/boxes", json=BOXES, headers=headers)
    assert saved.status_code == 200, saved.text

    second = (
        await _upload(client, headers, design, _image(900, 1200, "JPEG"), "image/jpeg")
    ).json()  # type: ignore[attr-defined]

    assert second["imageUrl"] != first["imageUrl"]
    assert (second["widthPx"], second["heightPx"]) == (900, 1200)
    assert second["boxes"]["faceValue"]["color"] == "#aa0000"
    assert await storage.read_by_url(first["imageUrl"]) is None
    assert await storage.read_by_url(second["imageUrl"]) is not None


@pytest.mark.parametrize(
    ("content", "content_type", "status", "code"),
    [
        (b"%PDF-1.4 not a picture", "application/pdf", 415, "unsupported_image_type"),
        (b"definitely not a png", "image/png", 400, "image_unreadable"),
    ],
)
async def test_upload_validation_carries_machine_codes(
    client: AsyncClient,
    db_session: AsyncSession,
    content: bytes,
    content_type: str,
    status: int,
    code: str,
) -> None:
    headers = await _headers(db_session)
    design = await _design(client, headers)

    response = await _upload(client, headers, design, content, content_type)

    assert response.status_code == status  # type: ignore[attr-defined]
    assert response.json()["detail"] == code  # type: ignore[attr-defined]
    assert (await client.get(f"{BASE}/{design}/template", headers=headers)).status_code == 404


async def test_a_picture_that_is_too_small_is_refused(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _headers(db_session)
    design = await _design(client, headers)

    response = await _upload(client, headers, design, _image(300, 200))

    assert response.status_code == 422  # type: ignore[attr-defined]
    assert response.json()["detail"] == "template_image_too_small"  # type: ignore[attr-defined]


async def test_an_oversized_upload_is_refused(
    client: AsyncClient, db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr("app.common.uploads.MAX_IMAGE_BYTES", 1000)
    headers = await _headers(db_session)
    design = await _design(client, headers)

    response = await _upload(client, headers, design, _image(1200, 800))

    assert response.status_code == 413  # type: ignore[attr-defined]
    assert response.json()["detail"] == "image_too_large"  # type: ignore[attr-defined]


async def test_boxes_are_validated_into_one_machine_code(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _headers(db_session)
    design = await _design(client, headers)
    await _upload(client, headers, design)

    outside = {**BOXES, "code": {**BOXES["code"], "x": 0.8}}
    bad_colour = {**BOXES, "expiry": {**BOXES["expiry"], "color": "red"}}
    missing = {"code": BOXES["code"]}
    for body in (outside, bad_colour, missing, [], "text", None):
        response = await client.put(f"{BASE}/{design}/template/boxes", json=body, headers=headers)
        assert response.status_code == 422
        assert response.json()["detail"] == "template_boxes_invalid"


async def test_boxes_need_a_template(client: AsyncClient, db_session: AsyncSession) -> None:
    headers = await _headers(db_session)
    design = await _design(client, headers)

    response = await client.put(f"{BASE}/{design}/template/boxes", json=BOXES, headers=headers)

    assert response.status_code == 404
    assert response.json()["detail"] == "template_not_found"


async def test_delete_removes_the_row_and_the_file(
    client: AsyncClient, db_session: AsyncSession, storage: LocalDiskStorage
) -> None:
    headers = await _headers(db_session)
    design = await _design(client, headers)
    url = (await _upload(client, headers, design)).json()["imageUrl"]  # type: ignore[attr-defined]

    deleted = await client.delete(f"{BASE}/{design}/template", headers=headers)

    assert deleted.status_code == 204
    assert (await client.get(f"{BASE}/{design}/template", headers=headers)).status_code == 404
    assert await storage.read_by_url(url) is None
    again = await client.delete(f"{BASE}/{design}/template", headers=headers)
    assert again.status_code == 404


async def test_an_archived_design_keeps_its_template_readable_but_not_writable(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _headers(db_session)
    design = await _design(client, headers)
    await _upload(client, headers, design)
    archived = await client.delete(f"{BASE}/{design}", headers=headers)
    assert archived.status_code == 204, archived.text

    shown = await client.get(f"{BASE}/{design}/template", headers=headers)
    preview = await client.get(f"{BASE}/{design}/preview.pdf", headers=headers)
    saved = await client.put(f"{BASE}/{design}/template/boxes", json=BOXES, headers=headers)

    assert shown.status_code == 200, shown.text
    assert preview.status_code == 200, preview.text
    assert preview.headers["content-type"] == "application/pdf"
    assert saved.status_code == 404
    assert saved.json()["detail"] == "product_not_found"


async def test_preview_is_a_pdf_with_the_sample_code_and_the_first_face_value(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _headers(db_session)
    design = await _design(client, headers)
    await _upload(client, headers, design)

    response = await client.get(f"{BASE}/{design}/preview.pdf", headers=headers)

    assert response.status_code == 200, response.text
    assert response.headers["content-type"] == "application/pdf"
    text = PdfReader(io.BytesIO(response.content)).pages[0].extract_text()
    assert "GIFT-XXXX-XXXX" in text
    # The designs's values are 5 000 and 3 000: the first in display order is 5 000.
    assert "5 000 сом" in text.replace(" ", " ")


async def test_preview_without_a_template_is_404(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _headers(db_session)
    design = await _design(client, headers)

    response = await client.get(f"{BASE}/{design}/preview.pdf", headers=headers)

    assert response.status_code == 404
    assert response.json()["detail"] == "template_not_found"


async def test_a_goods_id_is_a_kind_mismatch_and_an_unknown_one_is_404(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _headers(db_session)
    goods = await make_product(db_session)

    mismatch = await client.get(f"{BASE}/{goods.id}/preview.pdf", headers=headers)
    upload = await _upload(client, headers, str(goods.id))
    unknown = await client.get(f"{BASE}/{uuid.uuid4()}/template", headers=headers)

    assert mismatch.status_code == 409
    assert upload.status_code == 409  # type: ignore[attr-defined]
    assert unknown.status_code == 404
    assert unknown.json()["detail"] == "product_not_found"


async def test_only_an_admin_may_touch_templates(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    admin = await _headers(db_session)
    design = await _design(client, admin)
    await _upload(client, admin, design)
    customer = await _headers(db_session, Role.CUSTOMER)

    for method, path in (
        ("GET", f"{BASE}/{design}/template"),
        ("DELETE", f"{BASE}/{design}/template"),
        ("GET", f"{BASE}/{design}/preview.pdf"),
    ):
        assert (await client.request(method, path, headers=customer)).status_code == 403
        assert (await client.request(method, path)).status_code == 401
    assert (await _upload(client, customer, design)).status_code == 403  # type: ignore[attr-defined]
    put_boxes = await client.put(f"{BASE}/{design}/template/boxes", json=BOXES, headers=customer)
    assert put_boxes.status_code == 403
