"""The buyer is told the certificate codes after the commit that issued them."""

import uuid
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta
from unittest.mock import AsyncMock, MagicMock

import pytest
from aiogram.types import Message
from sqlalchemy.exc import OperationalError
from sqlalchemy.ext.asyncio import AsyncSession

from app import scheduler
from app.auth.models import Role, User
from app.cart.service import CartService
from app.catalog.results import FaceValueSpec
from app.catalog.service import ProductService
from app.certificates.models import GiftCertificate, GiftCertificateStatus
from app.certificates.service import CertificatesService
from app.orders.models import Order, OrderStatus
from app.orders.service import OrdersService
from app.payments.models import ReceiptKind
from app.payments.service import PaymentsService, ReceiptFile
from app.telegram.handlers import handle_payment_action
from app.telegram.keyboards import PaymentAction
from app.telegram.notify import notify_certificates_issued
from app.telegram.service import Delivery
from tests.integration.factories import make_cycle, make_product, make_user, variant_id

pytestmark = pytest.mark.usefixtures("certificates_on_sale")

FACE = 300_000
BUYER_CHAT = 4242
OWNER_CHAT = 555


@pytest.fixture
def own_sessions(db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch) -> AsyncSession:
    @asynccontextmanager
    async def factory() -> AsyncIterator[AsyncSession]:
        yield db_session

    for target in ("app.telegram.notify", "app.scheduler", "app.telegram.handlers"):
        monkeypatch.setattr(f"{target}.async_session", factory)
    return db_session


@pytest.fixture
def sent(monkeypatch: pytest.MonkeyPatch) -> AsyncMock:
    send = AsyncMock(return_value=Delivery.SENT)
    monkeypatch.setattr("app.telegram.notify.notifications_service.send_certificates_issued", send)
    return send


async def _order(session: AsyncSession, quantity: int = 2, *, goods: bool = False) -> Order:
    user = await make_user(session, telegram_chat_id=BUYER_CHAT)
    await make_cycle(session)
    design = await ProductService(session).create_certificate(
        name="Сертификат", slug="gift", face_values=[FaceValueSpec(face_value_cents=FACE)]
    )
    cart = CartService(session)
    await cart.add_item(user.id, design.live_variants[0].id, quantity)
    if goods:
        product = await make_product(session, slug="serum")
        await cart.add_item(user.id, variant_id(product), 1)
    return await OrdersService(session).checkout(user.id, note=None)


async def _paid_order(
    session: AsyncSession, quantity: int = 2
) -> tuple[Order, list[GiftCertificate]]:
    order = await _order(session, quantity)
    order.paid_at = datetime.now(UTC)
    order.status = OrderStatus.CONFIRMED
    issued = await CertificatesService(session).on_paid(order)
    return order, issued


async def test_one_message_per_order_lists_every_code(
    own_sessions: AsyncSession, sent: AsyncMock
) -> None:
    order, issued = await _paid_order(own_sessions, 3)

    await notify_certificates_issued([c.id for c in issued])

    sent.assert_awaited_once()
    customer, order_id, certificates = sent.await_args.args
    assert customer.id == order.user_id and order_id == order.id
    assert sorted(c.unit_index for c in certificates) == [0, 1, 2]


async def test_two_orders_get_two_messages(own_sessions: AsyncSession, sent: AsyncMock) -> None:
    _first, issued = await _paid_order(own_sessions, 1)
    other = await _order_for_same_shop(own_sessions)

    await notify_certificates_issued([issued[0].id, *other])

    assert sent.await_count == 2


async def test_a_failing_group_does_not_cost_the_others(
    own_sessions: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    _first, issued = await _paid_order(own_sessions, 1)
    other = await _order_for_same_shop(own_sessions)
    calls: list[uuid.UUID | None] = []

    async def flaky(_customer: object, order_id: uuid.UUID | None, _certs: object) -> Delivery:
        calls.append(order_id)
        if len(calls) == 1:
            raise OperationalError("SELECT 1", {}, Exception("connection lost"))
        return Delivery.SENT

    monkeypatch.setattr("app.telegram.notify.notifications_service.send_certificates_issued", flaky)

    await notify_certificates_issued([issued[0].id, *other])

    assert len(calls) == 2


async def _order_for_same_shop(session: AsyncSession) -> list[uuid.UUID]:
    user = await make_user(session, telegram_chat_id=BUYER_CHAT + 1)
    design = await ProductService(session).create_certificate(
        name="Другой", slug="gift-2", face_values=[FaceValueSpec(face_value_cents=FACE)]
    )
    await CartService(session).add_item(user.id, design.live_variants[0].id, 1)
    order = await OrdersService(session).checkout(user.id, note=None)
    order.paid_at = datetime.now(UTC)
    order.status = OrderStatus.CONFIRMED
    return [c.id for c in await CertificatesService(session).on_paid(order)]


async def test_nothing_is_sent_when_nothing_was_issued(
    own_sessions: AsyncSession, sent: AsyncMock
) -> None:
    await notify_certificates_issued([])
    sent.assert_not_awaited()


async def test_a_revoked_or_expired_code_is_not_announced(
    own_sessions: AsyncSession, sent: AsyncMock
) -> None:
    _order_row, issued = await _paid_order(own_sessions, 2)
    issued[0].status = GiftCertificateStatus.REVOKED
    issued[1].valid_until = datetime.now(UTC) - timedelta(days=1)
    issued[1].valid_from = issued[1].valid_until - timedelta(days=1)
    await own_sessions.flush()

    await notify_certificates_issued([c.id for c in issued])

    sent.assert_not_awaited()


async def test_a_blocked_chat_is_unbound(own_sessions: AsyncSession, sent: AsyncMock) -> None:
    order, issued = await _paid_order(own_sessions, 1)
    sent.return_value = Delivery.BLOCKED

    await notify_certificates_issued([c.id for c in issued])

    buyer = await own_sessions.get(User, order.user_id)
    assert buyer is not None and buyer.telegram_chat_id is None


async def test_the_sweep_tells_the_buyer_after_it_commits(
    own_sessions: AsyncSession, sent: AsyncMock
) -> None:
    order = await _order(own_sessions, 2)
    order.paid_at = datetime.now(UTC)
    order.status = OrderStatus.CONFIRMED
    await own_sessions.commit()

    await scheduler._run_certificate_sweep()

    sent.assert_awaited_once()
    assert len(sent.await_args.args[2]) == 2

    # A second tick has nothing owed and says nothing.
    sent.reset_mock()
    await scheduler._run_certificate_sweep()
    sent.assert_not_awaited()


async def test_accepting_a_receipt_announces_the_codes_after_the_payment_notice(
    own_sessions: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    session = own_sessions
    await make_user(session, phone="+996700111222", role=Role.ADMIN, telegram_chat_id=OWNER_CHAT)
    order = await _order(session, 2)
    await OrdersService(session).update_status(order.id, OrderStatus.AWAITING_PAYMENT)
    added = await PaymentsService(session).add_receipt(
        order.user_id, order.id, ReceiptFile(ReceiptKind.PHOTO, "F", "U1")
    )
    await session.commit()

    calls = MagicMock()
    verdict = AsyncMock()
    certificates = AsyncMock()
    calls.attach_mock(verdict, "verdict")
    calls.attach_mock(certificates, "certificates")
    monkeypatch.setattr("app.telegram.handlers.notify_payment_reviewed", verdict)
    monkeypatch.setattr("app.telegram.handlers.notify_promo_codes_issued", AsyncMock())
    monkeypatch.setattr("app.telegram.handlers.notify_certificates_issued", certificates)

    query = MagicMock()
    query.from_user.id = OWNER_CHAT
    query.answer = AsyncMock()
    query.message = MagicMock(spec=Message)
    query.message.caption = "🧾 Чек"
    query.message.edit_caption = AsyncMock()
    await handle_payment_action(query, PaymentAction(action="accept", receipt_id=added.receipt.id))

    certificates.assert_awaited_once()
    (ids,) = certificates.await_args.args
    assert len(ids) == 2
    assert [c[0] for c in calls.mock_calls] == ["verdict", "certificates"]

    # A repeat press changes nothing and announces nothing.
    certificates.reset_mock()
    await handle_payment_action(query, PaymentAction(action="accept", receipt_id=added.receipt.id))
    certificates.assert_not_awaited()


async def test_a_blocked_chat_on_the_pdf_is_unbound(
    own_sessions: AsyncSession, sent: AsyncMock, monkeypatch: pytest.MonkeyPatch
) -> None:
    order, issued = await _paid_order(own_sessions, 1)

    async def fake_pdf(_session: AsyncSession, _certificate: GiftCertificate) -> bytes:
        return b"%PDF"

    monkeypatch.setattr("app.telegram.notify.build_pdf_for", fake_pdf)
    monkeypatch.setattr(
        "app.telegram.notify.notifications_service.send_certificate_pdf",
        AsyncMock(return_value=Delivery.BLOCKED),
    )

    await notify_certificates_issued([c.id for c in issued])

    buyer = await own_sessions.get(User, order.user_id)
    assert buyer is not None and buyer.telegram_chat_id is None
