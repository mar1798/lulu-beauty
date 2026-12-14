"""Revocation: an order that stops being paid takes its unused certificates back."""

from datetime import UTC, datetime

import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from app.cart.service import CartService
from app.catalog.results import FaceValueSpec
from app.catalog.service import ProductService
from app.certificates.models import GiftCertificate, GiftCertificateStatus
from app.certificates.service import CertificatePartiallyUsedError, CertificatesService
from app.orders.models import Order, OrderStatus
from app.orders.service import OrderHasCertificatesError, OrdersService
from app.payments.models import ReceiptKind
from app.payments.service import PaymentsService, ReceiptFile
from tests.integration.factories import make_cycle, make_product, make_user, variant_id

pytestmark = pytest.mark.usefixtures("certificates_on_sale")

FACE = 500_000


async def _order(session: AsyncSession, quantity: int = 2, *, goods: bool = False) -> Order:
    user = await make_user(session)
    await make_cycle(session)
    design = await ProductService(session).create_certificate(
        name="Сертификат", slug="gift", face_values=[FaceValueSpec(face_value_cents=FACE)]
    )
    cart = CartService(session)
    await cart.add_item(user.id, design.live_variants[0].id, quantity)
    if goods:
        product = await make_product(session, slug="serum")
        await cart.add_item(user.id, variant_id(product), 3)
    return await OrdersService(session).checkout(user.id, note=None)


async def _pay(session: AsyncSession, order: Order) -> OrdersService:
    service = OrdersService(session)
    await service.update_status(order.id, OrderStatus.AWAITING_PAYMENT)
    await service.update_status(order.id, OrderStatus.CONFIRMED)
    return service


async def _codes(session: AsyncSession, order: Order) -> list[GiftCertificate]:
    return await CertificatesService(session).list_for_order(order.id)


async def test_owner_cancel_of_a_paid_order_revokes_the_codes(db_session: AsyncSession) -> None:
    order = await _order(db_session, 2, goods=True)
    service = await _pay(db_session, order)
    assert len(service.issued_certificates) == 2

    await service.update_status(order.id, OrderStatus.CANCELLED_BY_OWNER)

    codes = await _codes(db_session, order)
    assert len(codes) == 2
    assert all(c.status is GiftCertificateStatus.REVOKED and c.revoked_at for c in codes)


async def test_cancelling_a_ready_order_revokes_the_codes(db_session: AsyncSession) -> None:
    order = await _order(db_session, 1, goods=True)
    service = await _pay(db_session, order)
    await service.update_status(order.id, OrderStatus.READY)
    await service.update_status(order.id, OrderStatus.CANCELLED_BY_OWNER)
    assert [c.status for c in await _codes(db_session, order)] == [GiftCertificateStatus.REVOKED]


async def test_a_completed_certificates_only_order_cancelled_revokes_the_codes(
    db_session: AsyncSession,
) -> None:
    order = await _order(db_session, 2)
    service = await _pay(db_session, order)
    assert order.status is OrderStatus.COMPLETED

    await service.update_status(order.id, OrderStatus.CANCELLED_BY_OWNER)

    assert order.status is OrderStatus.CANCELLED_BY_OWNER
    codes = await _codes(db_session, order)
    assert len(codes) == 2
    assert all(c.status is GiftCertificateStatus.REVOKED for c in codes)


async def test_pay_cancel_back_to_pending_and_pay_again_issues_fresh_codes(
    db_session: AsyncSession,
) -> None:
    order = await _order(db_session, 2, goods=True)
    service = await _pay(db_session, order)
    first = {c.id for c in service.issued_certificates}
    await service.update_status(order.id, OrderStatus.CANCELLED_BY_OWNER)
    await service.update_status(order.id, OrderStatus.PENDING)
    assert order.paid_at is None
    assert all(c.status is GiftCertificateStatus.REVOKED for c in await _codes(db_session, order))

    await service.update_status(order.id, OrderStatus.AWAITING_PAYMENT)
    await service.update_status(order.id, OrderStatus.CONFIRMED)
    assert len(service.issued_certificates) == 2
    second = {c.id for c in service.issued_certificates}
    assert not first & second

    codes = await _codes(db_session, order)
    assert {c.id for c in codes if c.status is GiftCertificateStatus.ACTIVE} == second
    assert {c.id for c in codes if c.status is GiftCertificateStatus.REVOKED} == first


async def test_a_partially_used_certificate_refuses_the_cancel_and_revokes_nothing(
    db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    order = await _order(db_session, 2, goods=True)
    service = await _pay(db_session, order)
    used_id = sorted(c.id for c in service.issued_certificates)[0]

    async def is_used(_self: CertificatesService, certificate: GiftCertificate) -> bool:
        return certificate.id == used_id

    monkeypatch.setattr(CertificatesService, "_is_used", is_used)

    # The guard runs last (lock order: orders first, certificate last), so the writes
    # before it are undone by the callers' rollback; a savepoint stands in for it here.
    with pytest.raises(CertificatePartiallyUsedError) as raised:
        async with db_session.begin_nested():
            await service.update_status(order.id, OrderStatus.CANCELLED_BY_OWNER)
    await db_session.refresh(order)

    assert [c.id for c in raised.value.certificates] == [used_id]
    codes = await _codes(db_session, order)
    assert all(c.status is GiftCertificateStatus.ACTIVE and c.revoked_at is None for c in codes)
    # The refused cancel changes nothing once the failed transaction is undone.
    assert order.status is OrderStatus.CONFIRMED
    assert order.paid_at is not None


async def test_an_order_without_certificates_is_unaffected(db_session: AsyncSession) -> None:
    user = await make_user(db_session)
    await make_cycle(db_session)
    product = await make_product(db_session, slug="serum")
    await CartService(db_session).add_item(user.id, variant_id(product), 1)
    order = await OrdersService(db_session).checkout(user.id, note=None)
    service = await _pay(db_session, order)

    await service.update_status(order.id, OrderStatus.CANCELLED_BY_OWNER)

    assert order.status is OrderStatus.CANCELLED_BY_OWNER
    assert await _codes(db_session, order) == []


async def test_on_unpaid_leaves_revoked_codes_alone(db_session: AsyncSession) -> None:
    order = await _order(db_session, 2, goods=True)
    await _pay(db_session, order)
    certificates = CertificatesService(db_session)
    assert len(await certificates.on_unpaid(order)) == 2
    codes = await _codes(db_session, order)
    stamps = {c.id: c.revoked_at for c in codes}

    assert await certificates.on_unpaid(order) == []
    assert {c.id: c.revoked_at for c in await _codes(db_session, order)} == stamps
    assert all(stamp is not None and stamp <= datetime.now(UTC) for stamp in stamps.values())


async def test_delete_is_refused_while_the_order_holds_live_codes(
    db_session: AsyncSession,
) -> None:
    order = await _order(db_session, 2, goods=True)
    await _pay(db_session, order)

    with pytest.raises(OrderHasCertificatesError):
        await OrdersService(db_session).delete(order.id)

    await db_session.refresh(order)
    assert order.status is OrderStatus.CONFIRMED
    codes = await _codes(db_session, order)
    assert len(codes) == 2
    assert all(c.status is GiftCertificateStatus.ACTIVE for c in codes)


async def test_delete_is_allowed_once_the_cancel_revoked_the_codes(
    db_session: AsyncSession,
) -> None:
    order = await _order(db_session, 2, goods=True)
    service = await _pay(db_session, order)
    await service.update_status(order.id, OrderStatus.CANCELLED_BY_OWNER)

    deleted = await service.delete(order.id)
    await db_session.flush()

    assert deleted.order_id == order.id
    assert await db_session.get(Order, order.id) is None


async def test_deleting_a_goods_order_is_unchanged(db_session: AsyncSession) -> None:
    user = await make_user(db_session)
    await make_cycle(db_session)
    product = await make_product(db_session, slug="serum")
    await CartService(db_session).add_item(user.id, variant_id(product), 1)
    service = OrdersService(db_session)
    order = await service.checkout(user.id, note=None)

    await service.delete(order.id)
    await db_session.flush()

    assert await db_session.get(Order, order.id) is None


async def test_paying_again_by_receipt_issues_fresh_codes_and_the_sweep_adds_nothing(
    db_session: AsyncSession,
) -> None:
    order = await _order(db_session, 2, goods=True)
    service = await _pay(db_session, order)
    first = {c.id for c in service.issued_certificates}
    await service.update_status(order.id, OrderStatus.CANCELLED_BY_OWNER)
    await service.update_status(order.id, OrderStatus.PENDING)
    await service.update_status(order.id, OrderStatus.AWAITING_PAYMENT)

    payments = PaymentsService(db_session)
    added = await payments.add_receipt(
        order.user_id, order.id, ReceiptFile(ReceiptKind.PHOTO, "f", "u")
    )
    reviewed = await payments.review(added.receipt.id, accept=True)

    second = {c.id for c in reviewed.issued_certificates}
    assert len(second) == 2 and not first & second
    assert {c.valid_from for c in reviewed.issued_certificates} == {order.paid_at}
    # Nothing is owed any more, and the revoked codes of the first payment stay revoked.
    certificates = CertificatesService(db_session)
    assert await certificates.issue_missing() == []
    codes = await _codes(db_session, order)
    assert {c.id for c in codes if c.status is GiftCertificateStatus.ACTIVE} == second
    assert {c.id for c in codes if c.status is GiftCertificateStatus.REVOKED} == first


async def test_the_sweep_does_not_reissue_for_a_cancelled_order(
    db_session: AsyncSession,
) -> None:
    order = await _order(db_session, 2, goods=True)
    service = await _pay(db_session, order)
    await service.update_status(order.id, OrderStatus.CANCELLED_BY_OWNER)

    assert await CertificatesService(db_session).issue_missing() == []
    codes = await _codes(db_session, order)
    assert len(codes) == 2
    assert all(c.status is GiftCertificateStatus.REVOKED for c in codes)


async def test_cancelling_twice_through_the_status_change_is_a_no_op(
    db_session: AsyncSession,
) -> None:
    order = await _order(db_session, 1, goods=True)
    service = await _pay(db_session, order)
    await service.update_status(order.id, OrderStatus.CANCELLED_BY_OWNER)
    stamp = (await _codes(db_session, order))[0].revoked_at

    await service.update_status(order.id, OrderStatus.CANCELLED_BY_OWNER)

    codes = await _codes(db_session, order)
    assert len(codes) == 1 and codes[0].revoked_at == stamp


async def test_the_sweep_issues_for_a_second_payment_while_the_first_codes_stay_revoked(
    db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    order = await _order(db_session, 2, goods=True)
    service = await _pay(db_session, order)
    first = {c.id for c in service.issued_certificates}
    assert len(first) == 2
    await service.update_status(order.id, OrderStatus.CANCELLED_BY_OWNER)
    await service.update_status(order.id, OrderStatus.PENDING)
    await service.update_status(order.id, OrderStatus.AWAITING_PAYMENT)

    # The second payment's event is lost: the order is paid again, but on_paid issues nothing.
    async def lost_event(_self: CertificatesService, _order: Order) -> list[GiftCertificate]:
        return []

    with monkeypatch.context() as patched:
        patched.setattr(CertificatesService, "on_paid", lost_event)
        await service.update_status(order.id, OrderStatus.CONFIRMED)
    await db_session.flush()
    assert order.status is OrderStatus.CONFIRMED and order.paid_at is not None
    assert {c.id for c in await _codes(db_session, order)} == first

    certificates = CertificatesService(db_session)
    swept = await certificates.issue_missing()

    assert len(swept) == 2
    assert sorted(c.unit_index for c in swept) == [0, 1]
    assert {c.valid_from for c in swept} == {order.paid_at}
    assert not first & {c.id for c in swept}
    codes = await _codes(db_session, order)
    assert {c.id for c in codes if c.status is GiftCertificateStatus.REVOKED} == first
    assert {c.id for c in codes if c.status is GiftCertificateStatus.ACTIVE} == {
        c.id for c in swept
    }
    assert await certificates.issue_missing() == []
