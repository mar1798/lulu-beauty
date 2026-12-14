"""CertificatesService: issuing is idempotent per unit, codes share one namespace."""

import uuid
from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.cart.service import CartService
from app.catalog.results import FaceValueSpec
from app.catalog.service import ProductService
from app.certificates.models import GiftCertificate, GiftCertificateStatus
from app.certificates.service import CertificatesService, NotACertificateLineError
from app.orders.models import DiscountKind, Order, OrderItem
from app.orders.service import OrdersService
from app.promotions.code_errors import PromoCodeInvalidError
from app.promotions.codes import code_string_taken
from app.promotions.models import PromoCode, Promotion
from app.promotions.owner_codes import OwnerCodeDraft, OwnerCodesService
from app.promotions.rules import DiscountReward, RewardType, dump_rewards
from tests.integration.factories import make_cycle, make_product, make_user, variant_id

pytestmark = pytest.mark.usefixtures("certificates_on_sale")

NOW = datetime.now(UTC)
FACE = 500_000
UNTIL = NOW + timedelta(days=90)


async def _order_of_certificates(
    session: AsyncSession, quantity: int = 2
) -> tuple[Order, uuid.UUID]:
    user = await make_user(session)
    await make_cycle(session)
    design = await ProductService(session).create_certificate(
        name="Сертификат", slug="gift", face_values=[FaceValueSpec(face_value_cents=FACE)]
    )
    await CartService(session).add_item(user.id, design.live_variants[0].id, quantity)
    order = await OrdersService(session).checkout(user.id, note=None)
    return order, user.id


async def _issue(
    service: CertificatesService, order: Order, unit: int = 0
) -> GiftCertificate | None:
    return await service.issue(order, order.items[0], unit, valid_from=NOW, valid_until=UNTIL)


async def test_issue_copies_the_line_onto_the_certificate(db_session: AsyncSession) -> None:
    order, user_id = await _order_of_certificates(db_session)
    item = order.items[0]

    certificate = await _issue(CertificatesService(db_session), order, 1)

    assert certificate is not None
    assert certificate.code.startswith("GIFT-") and len(certificate.code) == 14
    assert certificate.buyer_id == user_id
    assert certificate.source_order_id == order.id
    assert certificate.source_order_item_id == item.id
    assert certificate.product_id == item.product_id and certificate.variant_id == item.variant_id
    assert (certificate.unit_index, certificate.face_value_cents) == (1, FACE)
    assert (certificate.valid_from, certificate.valid_until) == (NOW, UNTIL)
    assert certificate.status is GiftCertificateStatus.ACTIVE


async def test_issuing_the_same_unit_twice_returns_none_and_keeps_one_row(
    db_session: AsyncSession,
) -> None:
    order, _ = await _order_of_certificates(db_session)
    service = CertificatesService(db_session)

    first = await _issue(service, order, 0)
    again = await _issue(service, order, 0)
    other = await _issue(service, order, 1)

    assert first is not None and other is not None
    assert again is None
    assert len(await service.list_for_order(order.id)) == 2


async def test_the_database_refuses_a_second_live_row_for_a_unit(
    db_session: AsyncSession,
) -> None:
    """The guard under the check: a racing writer that skipped it still cannot duplicate."""
    order, _ = await _order_of_certificates(db_session)
    first = await _issue(CertificatesService(db_session), order, 0)
    assert first is not None

    db_session.add(
        GiftCertificate(
            code="GIFT-ZZZZ-ZZZZ",
            source_order_id=order.id,
            source_order_item_id=order.items[0].id,
            unit_index=0,
            face_value_cents=FACE,
            valid_from=NOW,
            valid_until=UNTIL,
        )
    )
    with pytest.raises(IntegrityError):
        await db_session.flush()


async def test_a_revoked_certificate_frees_its_unit_only_for_a_new_payment(
    db_session: AsyncSession,
) -> None:
    order, _ = await _order_of_certificates(db_session)
    service = CertificatesService(db_session)
    first = await _issue(service, order, 0)
    assert first is not None

    assert await service.revoke(first) is True
    revoked_at = first.revoked_at
    assert first.status is GiftCertificateStatus.REVOKED and revoked_at is not None
    assert await service.revoke(first) is False
    assert first.revoked_at == revoked_at

    # The same payment: the unit stays covered by the revoked code.
    assert await _issue(service, order, 0) is None
    # A new payment (another valid_from) owes the unit again.
    second = await service.issue(
        order, order.items[0], 0, valid_from=NOW + timedelta(days=1), valid_until=UNTIL
    )
    assert second is not None and second.code != first.code
    assert len(await service.list_for_order(order.id)) == 2


async def test_a_line_of_goods_is_not_a_certificate(db_session: AsyncSession) -> None:
    user = await make_user(db_session)
    await make_cycle(db_session)
    goods = await make_product(db_session, price_cents=10_000)
    await CartService(db_session).add_item(user.id, variant_id(goods), 1)
    order = await OrdersService(db_session).checkout(user.id, note=None)

    with pytest.raises(NotACertificateLineError):
        await _issue(CertificatesService(db_session), order)


async def test_issue_retries_a_string_somebody_holds(
    db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    order, _ = await _order_of_certificates(db_session)
    service = CertificatesService(db_session)
    taken = await _issue(service, order, 0)
    assert taken is not None
    strings = iter([taken.code, taken.code, "GIFT-FRSH-2345"])
    monkeypatch.setattr("app.certificates.service.generate_certificate_code", lambda: next(strings))

    second = await _issue(service, order, 1)

    assert second is not None and second.code == "GIFT-FRSH-2345"


async def test_issue_gives_up_after_bounded_attempts(
    db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    order, _ = await _order_of_certificates(db_session)
    service = CertificatesService(db_session)
    taken = await _issue(service, order, 0)
    assert taken is not None
    monkeypatch.setattr("app.certificates.service.generate_certificate_code", lambda: taken.code)

    assert await _issue(service, order, 1) is None
    assert len(await service.list_for_order(order.id)) == 1


async def test_reading_by_buyer_order_and_typed_code(db_session: AsyncSession) -> None:
    order, user_id = await _order_of_certificates(db_session)
    service = CertificatesService(db_session)
    first = await _issue(service, order, 0)
    assert first is not None
    stranger = await make_user(db_session)

    assert [c.id for c in await service.list_for_buyer(user_id)] == [first.id]
    assert await service.list_for_buyer(stranger.id) == []
    assert await service.list_for_order(uuid.uuid4()) == []
    typed = first.code.lower().replace("-", " ")
    assert (await service.get_by_code(typed)) is first
    assert (await service.get_by_code(first.code, for_update=True)) is first
    assert await service.get_by_code("GIFT-ZZZZ-ZZZZ") is None
    assert await service.get_by_code("nonsense") is None


async def test_one_namespace_across_promo_codes_promotions_and_certificates(
    db_session: AsyncSession,
) -> None:
    order, user_id = await _order_of_certificates(db_session)
    certificate = await _issue(CertificatesService(db_session), order, 0)
    assert certificate is not None
    percent = DiscountReward(type=RewardType.DISCOUNT, kind=DiscountKind.PERCENT, value=5)

    def draft(code: str) -> OwnerCodeDraft:
        return OwnerCodeDraft(
            code=code,
            title="Скидка",
            description_html=None,
            starts_at=NOW - timedelta(days=1),
            ends_at=None,
            is_enabled=True,
            assigned_user_ids=[],
            uses_per_customer=1,
            conditions=[],
            rewards=[percent],
        )

    owner = OwnerCodesService(db_session)
    template = await owner.create(draft("LETO2026"))
    db_session.add(
        PromoCode(
            code="ISSUED77",
            user_id=user_id,
            promotion_id=template.id,
            conditions=[],
            rewards=dump_rewards([percent]),
            valid_from=NOW,
            expires_at=UNTIL,
        )
    )
    await db_session.flush()

    # Each of the three kinds is a taken string.
    assert await code_string_taken(db_session, certificate.code)
    assert await code_string_taken(db_session, "ISSUED77")
    assert await code_string_taken(db_session, "LETO2026")
    assert not await code_string_taken(db_session, "GIFT-NONE-2345")
    # ... and an owner cannot pick a certificate's string (the format refuses it first).
    with pytest.raises(PromoCodeInvalidError):
        await owner.create(draft(certificate.code.lower()))


async def test_a_promo_code_string_blocks_a_certificate(
    db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    order, _ = await _order_of_certificates(db_session)
    # Legacy data: an owner code that took a GIFT- string before the format refused them.
    db_session.add(
        Promotion(
            code="GIFT-HELD-2345",
            slug="legacy-held",
            title="Скидка",
            starts_at=NOW - timedelta(days=1),
            conditions=[],
            rewards=dump_rewards(
                [DiscountReward(type=RewardType.DISCOUNT, kind=DiscountKind.PERCENT, value=5)]
            ),
        )
    )
    await db_session.flush()
    strings = iter(["GIFT-HELD-2345", "GIFT-FREE-2345"])
    monkeypatch.setattr("app.certificates.service.generate_certificate_code", lambda: next(strings))

    certificate = await _issue(CertificatesService(db_session), order, 0)

    assert certificate is not None and certificate.code == "GIFT-FREE-2345"
    rows = (await db_session.scalars(select(GiftCertificate))).all()
    assert len(rows) == 1


async def test_a_lost_unit_race_reads_as_already_issued(
    db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    order, _ = await _order_of_certificates(db_session)
    service = CertificatesService(db_session)
    assert await _issue(service, order, 0) is not None
    original = CertificatesService._unit_covered
    calls = 0

    async def racing(
        self: CertificatesService, item_id: uuid.UUID, unit_index: int, valid_from: datetime
    ) -> bool:
        nonlocal calls
        calls += 1
        if calls == 1:
            return False  # the check lost the race
        return await original(self, item_id, unit_index, valid_from)

    monkeypatch.setattr(CertificatesService, "_unit_covered", racing)

    assert await _issue(service, order, 0) is None
    assert len(list((await db_session.scalars(select(GiftCertificate))).all())) == 1


async def test_a_lost_code_race_retries_with_another_string(
    db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    order, _ = await _order_of_certificates(db_session)
    service = CertificatesService(db_session)
    taken = await _issue(service, order, 0)
    assert taken is not None

    async def never_taken(session: AsyncSession, code: str) -> bool:
        return False

    strings = iter([taken.code, "GIFT-FRSH-2345"])
    monkeypatch.setattr("app.certificates.service.code_string_taken", never_taken)
    monkeypatch.setattr("app.certificates.service.generate_certificate_code", lambda: next(strings))

    second = await _issue(service, order, 1)

    assert second is not None and second.code == "GIFT-FRSH-2345"


async def test_an_integrity_error_that_is_not_a_unique_violation_is_raised(
    db_session: AsyncSession,
) -> None:
    order, user_id = await _order_of_certificates(db_session)
    item = order.items[0]
    ghost = OrderItem(
        id=uuid.uuid4(),
        order_id=order.id,
        product_id=uuid.uuid4(),
        variant_id=item.variant_id,
        quantity=1,
        product_face_value_cents=FACE,
    )

    with pytest.raises(IntegrityError):
        await CertificatesService(db_session).issue(
            order, ghost, 0, valid_from=NOW, valid_until=UNTIL
        )


async def test_issue_refuses_arguments_that_cannot_be_right(db_session: AsyncSession) -> None:
    order, _ = await _order_of_certificates(db_session, quantity=2)
    foreign = OrderItem(
        id=uuid.uuid4(),
        order_id=uuid.uuid4(),
        product_id=uuid.uuid4(),
        variant_id=None,
        quantity=1,
        product_face_value_cents=FACE,
    )
    service = CertificatesService(db_session)
    item = order.items[0]

    for unit in (-1, 2):
        with pytest.raises(ValueError):
            await service.issue(order, item, unit, valid_from=NOW, valid_until=UNTIL)
    with pytest.raises(ValueError):
        await service.issue(order, item, 0, valid_from=NOW, valid_until=NOW)
    with pytest.raises(ValueError):
        await service.issue(order, foreign, 0, valid_from=NOW, valid_until=UNTIL)


async def test_get_by_id_with_and_without_a_lock(db_session: AsyncSession) -> None:
    order, _ = await _order_of_certificates(db_session)
    service = CertificatesService(db_session)
    first = await _issue(service, order, 0)
    assert first is not None

    assert await service.get(first.id) is first
    assert await service.get(first.id, for_update=True) is first
    assert await service.get(uuid.uuid4()) is None
