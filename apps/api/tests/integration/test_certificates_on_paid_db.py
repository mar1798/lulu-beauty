"""CertificatesService.on_paid and the sweep: issuing when an order is paid for."""

from datetime import UTC, datetime

import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from app.cart.service import CartService
from app.catalog.results import FaceValueSpec
from app.catalog.service import ProductService
from app.certificates.models import GiftCertificate
from app.certificates.service import CertificatesService, certificate_valid_until
from app.orders.models import Order, OrderStatus
from app.orders.service import OrdersService, StatusTransitionError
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


def _paid(order: Order, at: datetime) -> None:
    order.paid_at = at
    order.status = OrderStatus.CONFIRMED


async def test_on_paid_issues_one_code_per_unit_with_three_months(
    db_session: AsyncSession,
) -> None:
    order = await _order(db_session, 3)
    paid = datetime(2026, 11, 30, 10, 0, tzinfo=UTC)
    _paid(order, paid)
    issued = await CertificatesService(db_session).on_paid(order)
    assert sorted(c.unit_index for c in issued) == [0, 1, 2]
    for certificate in issued:
        assert certificate.valid_from == paid
        assert certificate.valid_until == datetime(2027, 2, 28, 17, 59, 59, 999999, tzinfo=UTC)
        assert certificate.valid_until == certificate_valid_until(paid)
        assert certificate.face_value_cents == FACE


async def test_on_paid_twice_issues_nothing_the_second_time(db_session: AsyncSession) -> None:
    order = await _order(db_session, 2)
    _paid(order, datetime.now(UTC))
    service = CertificatesService(db_session)
    assert len(await service.on_paid(order)) == 2
    assert await service.on_paid(order) == []
    assert len(await service.list_for_order(order.id)) == 2


async def test_goods_lines_get_no_certificate(db_session: AsyncSession) -> None:
    order = await _order(db_session, 1, goods=True)
    _paid(order, datetime.now(UTC))
    issued = await CertificatesService(db_session).on_paid(order)
    assert len(issued) == 1
    assert issued[0].face_value_cents == FACE


async def test_accepting_a_receipt_issues_the_codes(db_session: AsyncSession) -> None:
    order = await _order(db_session, 2)
    await OrdersService(db_session).update_status(order.id, OrderStatus.AWAITING_PAYMENT)
    payments = PaymentsService(db_session)
    added = await payments.add_receipt(
        order.user_id, order.id, ReceiptFile(ReceiptKind.PHOTO, "f", "u")
    )
    reviewed = await payments.review(added.receipt.id, accept=True)
    assert len(reviewed.issued_certificates) == 2
    assert order.paid_at is not None
    assert {c.valid_from for c in reviewed.issued_certificates} == {order.paid_at}
    # A repeat press issues nothing more.
    again = await payments.review(added.receipt.id, accept=True)
    assert again.issued_certificates == []
    assert len(await CertificatesService(db_session).list_for_order(order.id)) == 2


async def test_a_rejected_receipt_issues_nothing(db_session: AsyncSession) -> None:
    order = await _order(db_session, 1)
    await OrdersService(db_session).update_status(order.id, OrderStatus.AWAITING_PAYMENT)
    payments = PaymentsService(db_session)
    added = await payments.add_receipt(
        order.user_id, order.id, ReceiptFile(ReceiptKind.PHOTO, "f", "u")
    )
    reviewed = await payments.review(added.receipt.id, accept=False)
    assert reviewed.issued_certificates == []
    assert await CertificatesService(db_session).list_for_order(order.id) == []


async def test_marking_paid_by_hand_issues_the_codes(db_session: AsyncSession) -> None:
    # Mixed, so it stays CONFIRMED: a repeat press of CONFIRMED on a COMPLETED order of
    # certificates only is refused (see the test below).
    order = await _order(db_session, 2, goods=True)
    service = OrdersService(db_session)
    await service.update_status(order.id, OrderStatus.AWAITING_PAYMENT)
    await service.update_status(order.id, OrderStatus.CONFIRMED)
    assert len(service.issued_certificates) == 2
    assert order.paid_at is not None
    # Pressing the same status again issues nothing.
    await service.update_status(order.id, OrderStatus.CONFIRMED)
    assert service.issued_certificates == []
    assert len(await CertificatesService(db_session).list_for_order(order.id)) == 2


async def test_the_sweep_issues_for_a_paid_order_and_skips_complete_ones(
    db_session: AsyncSession,
) -> None:
    order = await _order(db_session, 2)
    _paid(order, datetime.now(UTC))
    await db_session.flush()
    service = CertificatesService(db_session)
    assert len(await service.issue_missing()) == 2
    assert await service.issue_missing() == []

    # One code revoked while the order stays paid: nothing is owed, for the sweep or a repeat.
    (first, _second) = await service.list_for_order(order.id)
    await service.revoke(first)
    assert await service.issue_missing() == []
    assert await service.on_paid(order) == []
    assert len(await service.list_for_order(order.id)) == 2


async def test_paying_again_issues_a_fresh_code_for_a_revoked_unit(
    db_session: AsyncSession,
) -> None:
    order = await _order(db_session, 2)
    service = CertificatesService(db_session)
    first_paid = datetime(2026, 11, 1, 10, 0, tzinfo=UTC)
    _paid(order, first_paid)
    assert len(await service.on_paid(order)) == 2
    for certificate in await service.list_for_order(order.id):
        await service.revoke(certificate)
    # Back to PENDING (paid_at cleared), then paid again at another moment.
    order.paid_at = None
    order.status = OrderStatus.PENDING
    second_paid = datetime(2026, 11, 20, 10, 0, tzinfo=UTC)
    _paid(order, second_paid)
    await db_session.flush()
    fresh = await service.on_paid(order)
    assert sorted(c.unit_index for c in fresh) == [0, 1]
    assert {c.valid_from for c in fresh} == {second_paid}
    assert len(await service.list_for_order(order.id)) == 4


async def test_paying_again_with_live_codes_issues_nothing_and_the_sweep_settles(
    db_session: AsyncSession,
) -> None:
    order = await _order(db_session, 2)
    service = CertificatesService(db_session)
    _paid(order, datetime(2026, 11, 1, 10, 0, tzinfo=UTC))
    assert len(await service.on_paid(order)) == 2
    order.paid_at = None
    order.status = OrderStatus.PENDING
    _paid(order, datetime(2026, 11, 20, 10, 0, tzinfo=UTC))
    await db_session.flush()
    assert await service.on_paid(order) == []
    assert await service.issue_missing() == []
    assert len(await service.list_for_order(order.id)) == 2


async def test_on_paid_without_paid_at_raises(db_session: AsyncSession) -> None:
    order = await _order(db_session, 1)
    with pytest.raises(ValueError):
        await CertificatesService(db_session).on_paid(order)


async def test_one_failing_order_does_not_block_the_sweep(
    db_session: AsyncSession,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    bad = await _order(db_session, 1)
    _paid(bad, datetime(2026, 11, 1, 10, 0, tzinfo=UTC))
    item = bad.items[0]
    assert item.variant_id is not None
    buyer = await make_user(db_session)
    await CartService(db_session).add_item(buyer.id, item.variant_id, 1)
    good = await OrdersService(db_session).checkout(buyer.id, note=None)
    _paid(good, datetime(2026, 11, 2, 10, 0, tzinfo=UTC))
    await db_session.flush()
    original = CertificatesService.on_paid

    async def flaky(self: CertificatesService, order: Order) -> list[GiftCertificate]:
        if order.id == bad.id:
            raise RuntimeError("boom")
        return await original(self, order)

    monkeypatch.setattr(CertificatesService, "on_paid", flaky)
    service = CertificatesService(db_session)
    issued = await service.issue_missing()
    assert [c.source_order_id for c in issued] == [good.id]
    assert any(str(bad.id) in r.getMessage() for r in caplog.records)
    assert await service.list_for_order(bad.id) == []


async def test_the_sweep_ignores_orders_not_paid(db_session: AsyncSession) -> None:
    order = await _order(db_session, 1)
    await db_session.flush()
    assert order.status is OrderStatus.PENDING
    assert await CertificatesService(db_session).issue_missing() == []


async def test_the_sweep_ignores_cancelled_orders(db_session: AsyncSession) -> None:
    order = await _order(db_session, 1)
    order.paid_at = datetime.now(UTC)
    order.status = OrderStatus.CANCELLED_BY_OWNER
    await db_session.flush()
    assert await CertificatesService(db_session).issue_missing() == []


async def test_accepting_a_receipt_completes_an_order_of_certificates_only(
    db_session: AsyncSession,
) -> None:
    order = await _order(db_session, 2)
    await OrdersService(db_session).update_status(order.id, OrderStatus.AWAITING_PAYMENT)
    payments = PaymentsService(db_session)
    added = await payments.add_receipt(
        order.user_id, order.id, ReceiptFile(ReceiptKind.PHOTO, "f", "u")
    )
    reviewed = await payments.review(added.receipt.id, accept=True)
    assert len(reviewed.issued_certificates) == 2
    assert order.status is OrderStatus.COMPLETED
    assert order.paid_at is not None


async def test_marking_paid_by_hand_completes_an_order_of_certificates_only(
    db_session: AsyncSession,
) -> None:
    order = await _order(db_session, 1)
    service = OrdersService(db_session)
    await service.update_status(order.id, OrderStatus.AWAITING_PAYMENT)
    done, changed = await service.update_status(order.id, OrderStatus.CONFIRMED)
    assert changed
    assert done.status is OrderStatus.COMPLETED
    assert len(service.issued_certificates) == 1


async def test_a_mixed_order_stays_confirmed_when_paid(db_session: AsyncSession) -> None:
    order = await _order(db_session, 1, goods=True)
    service = OrdersService(db_session)
    await service.update_status(order.id, OrderStatus.AWAITING_PAYMENT)
    done, _ = await service.update_status(order.id, OrderStatus.CONFIRMED)
    assert done.status is OrderStatus.CONFIRMED


async def test_the_sweep_completes_a_certificates_only_order_whose_issuing_failed(
    db_session: AsyncSession,
) -> None:
    order = await _order(db_session, 1)
    order.paid_at = datetime.now(UTC)
    order.status = OrderStatus.CONFIRMED
    await db_session.flush()
    assert len(await CertificatesService(db_session).issue_missing()) == 1
    await db_session.refresh(order)
    assert order.status is OrderStatus.COMPLETED


async def test_goods_orders_are_not_offered_a_shortcut_to_completed() -> None:
    from app.orders.models import ALLOWED_TRANSITIONS

    assert OrderStatus.COMPLETED not in ALLOWED_TRANSITIONS[OrderStatus.CONFIRMED]
    assert OrderStatus.COMPLETED not in ALLOWED_TRANSITIONS[OrderStatus.AWAITING_PAYMENT]


async def test_a_repeat_press_on_a_completed_certificates_only_order_is_refused(
    db_session: AsyncSession,
) -> None:
    order = await _order(db_session, 1)
    service = OrdersService(db_session)
    await service.update_status(order.id, OrderStatus.AWAITING_PAYMENT)
    await service.update_status(order.id, OrderStatus.CONFIRMED)
    assert order.status is OrderStatus.COMPLETED
    with pytest.raises(StatusTransitionError):
        await service.update_status(order.id, OrderStatus.CONFIRMED)


async def test_the_sweep_leaves_a_fully_issued_order_in_confirmed(
    db_session: AsyncSession,
) -> None:
    order = await _order(db_session, 1)
    _paid(order, datetime.now(UTC))
    await db_session.flush()
    assert len(await CertificatesService(db_session).on_paid(order)) == 1
    # `on_paid` completes the order itself; put it back to model "issued, still CONFIRMED".
    order.status = OrderStatus.CONFIRMED
    await db_session.flush()
    assert await CertificatesService(db_session).issue_missing() == []
    await db_session.refresh(order)
    assert order.status is OrderStatus.CONFIRMED


async def test_a_completed_certificates_only_order_can_be_cancelled_and_restored(
    db_session: AsyncSession,
) -> None:
    order = await _order(db_session, 1)
    service = OrdersService(db_session)
    await service.update_status(order.id, OrderStatus.AWAITING_PAYMENT)
    await service.update_status(order.id, OrderStatus.CONFIRMED)
    assert order.status is OrderStatus.COMPLETED
    paid_at = order.paid_at
    assert paid_at is not None

    cancelled, changed = await service.update_status(order.id, OrderStatus.CANCELLED_BY_OWNER)
    assert changed
    assert cancelled.status is OrderStatus.CANCELLED_BY_OWNER
    assert cancelled.paid_at == paid_at

    restored, _ = await service.update_status(order.id, OrderStatus.PENDING)
    assert restored.status is OrderStatus.PENDING
    assert restored.paid_at is None


async def test_a_mixed_completed_order_cannot_be_cancelled(db_session: AsyncSession) -> None:
    order = await _order(db_session, 1, goods=True)
    service = OrdersService(db_session)
    order.status = OrderStatus.COMPLETED
    await db_session.flush()
    with pytest.raises(StatusTransitionError):
        await service.update_status(order.id, OrderStatus.CANCELLED_BY_OWNER)
