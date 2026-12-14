"""The buyer's PDF: the endpoint (own certificates only), `pdfAvailable`, and the bot's document."""

import io
import uuid
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta
from pathlib import Path
from unittest.mock import AsyncMock

import pytest
from httpx import ASGITransport, AsyncClient
from PIL import Image
from pypdf import PdfReader
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.models import Role
from app.auth.token_service import create_access_token
from app.cart.service import CartService
from app.catalog.models import Product
from app.catalog.results import FaceValueSpec
from app.catalog.service import ProductService
from app.certificates.models import GiftCertificate, GiftCertificateTemplate
from app.certificates.service import CertificatesService
from app.certificates.template import default_boxes
from app.db import get_session
from app.main import app
from app.orders.service import OrdersService
from app.storage.service import LocalDiskStorage
from app.telegram.notify import notify_certificates_issued
from app.telegram.service import Delivery
from tests.integration.factories import make_cycle, make_user

pytestmark = pytest.mark.usefixtures("certificates_on_sale")

NOW = datetime.now(UTC)
FACE = 500_000
CHAT = 777


@pytest.fixture
def storage(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> LocalDiskStorage:
    local = LocalDiskStorage(tmp_path, "http://test/files")
    monkeypatch.setattr("app.certificates.pdf_service.storage_service", local)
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


def _auth(user_id: uuid.UUID) -> dict[str, str]:
    return {"Authorization": f"Bearer {create_access_token(user_id, Role.CUSTOMER)}"}


async def _bought(
    session: AsyncSession, user_id: uuid.UUID, slug: str = "gift"
) -> tuple[GiftCertificate, Product]:
    design = await ProductService(session).create_certificate(
        name=f"Сертификат {slug}", slug=slug, face_values=[FaceValueSpec(face_value_cents=FACE)]
    )
    await CartService(session).add_item(user_id, design.live_variants[0].id, 1)
    order = await OrdersService(session).checkout(user_id, note=None)
    certificate = await CertificatesService(session).issue(
        order,
        order.items[0],
        0,
        valid_from=NOW - timedelta(days=1),
        valid_until=NOW + timedelta(days=90),
    )
    return certificate, design


async def _with_template(session: AsyncSession, storage: LocalDiskStorage, design: Product) -> None:
    buffer = io.BytesIO()
    Image.new("RGB", (1000, 700), (240, 230, 220)).save(buffer, "PNG")
    key = await storage.save("t.png", buffer.getvalue())
    session.add(
        GiftCertificateTemplate(
            product_id=design.id,
            image_url=storage.url_for(key),
            width_px=1000,
            height_px=700,
            boxes=default_boxes().model_dump(mode="json", by_alias=True),
        )
    )
    await session.flush()


async def test_the_buyer_downloads_the_pdf_with_their_code(
    client: AsyncClient, db_session: AsyncSession, storage: LocalDiskStorage
) -> None:
    user = await make_user(db_session)
    await make_cycle(db_session)
    certificate, design = await _bought(db_session, user.id)
    await _with_template(db_session, storage, design)

    response = await client.get(f"/me/certificates/{certificate.id}/pdf", headers=_auth(user.id))

    assert response.status_code == 200, response.text
    assert response.headers["content-type"] == "application/pdf"
    text = PdfReader(io.BytesIO(response.content)).pages[0].extract_text()
    assert certificate.code in text
    assert "5 000" in text.replace(" ", " ")


async def test_a_stranger_gets_404_like_for_an_unknown_id(
    client: AsyncClient, db_session: AsyncSession, storage: LocalDiskStorage
) -> None:
    owner = await make_user(db_session)
    stranger = await make_user(db_session)
    await make_cycle(db_session)
    certificate, design = await _bought(db_session, owner.id)
    await _with_template(db_session, storage, design)

    mine = await client.get(f"/me/certificates/{certificate.id}/pdf", headers=_auth(stranger.id))
    unknown = await client.get(f"/me/certificates/{uuid.uuid4()}/pdf", headers=_auth(stranger.id))
    anonymous = await client.get(f"/me/certificates/{certificate.id}/pdf")

    assert mine.status_code == 404 and mine.json()["detail"] == "certificate_not_found"
    assert unknown.json() == mine.json()
    assert anonymous.status_code == 401


async def test_a_design_without_a_template_has_no_pdf(
    client: AsyncClient, db_session: AsyncSession, storage: LocalDiskStorage
) -> None:
    user = await make_user(db_session)
    await make_cycle(db_session)
    certificate, _design = await _bought(db_session, user.id)

    pdf = await client.get(f"/me/certificates/{certificate.id}/pdf", headers=_auth(user.id))
    listing = await client.get("/me/certificates", headers=_auth(user.id))

    assert pdf.status_code == 404 and pdf.json()["detail"] == "certificate_pdf_unavailable"
    assert listing.json()[0]["pdfAvailable"] is False


async def test_pdf_available_follows_the_template(
    client: AsyncClient, db_session: AsyncSession, storage: LocalDiskStorage
) -> None:
    user = await make_user(db_session)
    await make_cycle(db_session)
    _certificate, design = await _bought(db_session, user.id)
    await _with_template(db_session, storage, design)

    listing = await client.get("/me/certificates", headers=_auth(user.id))

    assert listing.json()[0]["pdfAvailable"] is True


@pytest.fixture
def own_sessions(db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch) -> AsyncSession:
    @asynccontextmanager
    async def factory() -> AsyncIterator[AsyncSession]:
        yield db_session

    monkeypatch.setattr("app.telegram.notify.async_session", factory)
    return db_session


@pytest.fixture
def bot(monkeypatch: pytest.MonkeyPatch) -> tuple[AsyncMock, AsyncMock]:
    codes = AsyncMock(return_value=Delivery.SENT)
    documents = AsyncMock(return_value=Delivery.SENT)
    monkeypatch.setattr("app.telegram.notify.notifications_service.send_certificates_issued", codes)
    monkeypatch.setattr("app.telegram.notify.notifications_service.send_certificate_pdf", documents)
    return codes, documents


async def test_the_bot_sends_the_pdf_when_the_design_has_a_template(
    own_sessions: AsyncSession, storage: LocalDiskStorage, bot: tuple[AsyncMock, AsyncMock]
) -> None:
    user = await make_user(own_sessions, telegram_chat_id=CHAT)
    await make_cycle(own_sessions)
    certificate, design = await _bought(own_sessions, user.id)
    await _with_template(own_sessions, storage, design)

    await notify_certificates_issued([certificate.id])

    codes, documents = bot
    codes.assert_awaited_once()
    documents.assert_awaited_once()
    content = documents.await_args.args[2]
    assert certificate.code in PdfReader(io.BytesIO(content)).pages[0].extract_text()


async def test_no_template_means_the_code_only(
    own_sessions: AsyncSession, storage: LocalDiskStorage, bot: tuple[AsyncMock, AsyncMock]
) -> None:
    user = await make_user(own_sessions, telegram_chat_id=CHAT)
    await make_cycle(own_sessions)
    certificate, _design = await _bought(own_sessions, user.id)

    await notify_certificates_issued([certificate.id])

    codes, documents = bot
    codes.assert_awaited_once()
    documents.assert_not_awaited()


async def test_a_broken_pdf_does_not_break_the_code_message(
    own_sessions: AsyncSession,
    storage: LocalDiskStorage,
    bot: tuple[AsyncMock, AsyncMock],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    user = await make_user(own_sessions, telegram_chat_id=CHAT)
    await make_cycle(own_sessions)
    certificate, design = await _bought(own_sessions, user.id)
    await _with_template(own_sessions, storage, design)

    def boom(*_args: object) -> bytes:
        raise RuntimeError("font missing")

    monkeypatch.setattr("app.certificates.pdf_service.build_certificate_pdf", boom)

    await notify_certificates_issued([certificate.id])

    codes, documents = bot
    codes.assert_awaited_once()
    documents.assert_not_awaited()


async def test_no_pdf_when_the_code_message_did_not_arrive(
    own_sessions: AsyncSession, storage: LocalDiskStorage, bot: tuple[AsyncMock, AsyncMock]
) -> None:
    user = await make_user(own_sessions, telegram_chat_id=CHAT)
    await make_cycle(own_sessions)
    certificate, design = await _bought(own_sessions, user.id)
    await _with_template(own_sessions, storage, design)
    codes, documents = bot
    codes.return_value = Delivery.FAILED

    await notify_certificates_issued([certificate.id])

    documents.assert_not_awaited()
