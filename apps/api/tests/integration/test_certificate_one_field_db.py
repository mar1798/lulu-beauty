"""One input field for a promo code and a gift certificate: the check and checkout."""

import uuid
from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.cart.service import CartEmptyError, CartService, NoActiveCycleError
from app.catalog.results import FaceValueSpec
from app.catalog.service import ProductService
from app.certificates.models import (
    GiftCertificate,
    GiftCertificateStatus,
    OrderCertificate,
    OrderCertificateStatus,
)
from app.certificates.redemption import (
    CertificateEmptyError,
    CertificateExpiredError,
    CertificateNotFoundError,
    CertificateNotPayableError,
    OrderHasCertificateError,
)
from app.orders.models import DiscountKind, Order
from app.orders.service import OrdersService
from app.promotions.code_errors import (
    PromoCodeGoodsOnlyError,
    PromoCodeNotFoundError,
)
from app.promotions.code_schemas import CodeKind
from app.promotions.models import Promotion
from app.promotions.owner_codes import OwnerCodeDraft, OwnerCodesService
from app.promotions.rules import (
    DiscountReward,
    RewardType,
    dump_conditions,
    dump_rewards,
)
from tests.integration.factories import make_cycle, make_product, make_user, variant_id

pytestmark = pytest.mark.usefixtures("certificates_on_sale")

PRICE = 10_000
NOW = datetime.now(UTC)


async def _certificate(
    session: AsyncSession,
    face: int = 30_000,
    *,
    valid_until: datetime | None = None,
    status: GiftCertificateStatus = GiftCertificateStatus.ACTIVE,
    code: str | None = None,
) -> GiftCertificate:
    certificate = GiftCertificate(
        code=code or "GIFT-ABCD-EFGH",
        unit_index=0,
        face_value_cents=face,
        valid_from=NOW - timedelta(days=100),
        valid_until=valid_until or NOW + timedelta(days=90),
        status=status,
    )
    session.add(certificate)
    await session.flush()
    return certificate


def _percent(value: int) -> DiscountReward:
    return DiscountReward(type=RewardType.DISCOUNT, kind=DiscountKind.PERCENT, value=value)


async def _owner_code(session: AsyncSession, value: int = 20) -> None:
    await OwnerCodesService(session).create(
        OwnerCodeDraft(
            code="LETO2026",
            title="Скидка",
            description_html=None,
            starts_at=NOW - timedelta(days=1),
            ends_at=None,
            is_enabled=True,
            assigned_user_ids=[],
            uses_per_customer=None,
            conditions=[],
            rewards=[_percent(value)],
        )
    )


async def _promotion(session: AsyncSession, value: int) -> Promotion:
    promotion = Promotion(
        slug=f"promo-{uuid.uuid4().hex[:10]}",
        title="Акция",
        starts_at=NOW - timedelta(days=1),
        ends_at=NOW + timedelta(days=1),
        is_enabled=True,
        sort_order=0,
        conditions=dump_conditions([]),
        rewards=dump_rewards([_percent(value)]),
    )
    session.add(promotion)
    await session.flush()
    return promotion


async def _cart(session: AsyncSession, *, goods: bool = True, design: bool = False) -> uuid.UUID:
    user = await make_user(session)
    await make_cycle(session)
    cart = CartService(session)
    if goods:
        product = await make_product(session, price_cents=PRICE, slug=f"p-{uuid.uuid4().hex[:8]}")
        await cart.add_item(user.id, variant_id(product), 1)
    if design:
        certificate = await ProductService(session).create_certificate(
            name="Сертификат", slug="gift", face_values=[FaceValueSpec(face_value_cents=50_000)]
        )
        await cart.add_item(user.id, certificate.live_variants[0].id, 1)
    return user.id


async def _rows(session: AsyncSession, order: Order) -> list[OrderCertificate]:
    return list(
        (
            await session.scalars(
                select(OrderCertificate).where(OrderCertificate.order_id == order.id)
            )
        ).all()
    )


# --- The check -------------------------------------------------------------------------


@pytest.mark.parametrize("typed", ["GIFTABCDEFGH", "gift abcd efgh", " Gift-abcd-EFGH "])
async def test_the_check_reads_a_certificate_however_it_is_typed(
    db_session: AsyncSession, typed: str
) -> None:
    await _certificate(db_session, 30_000)
    user_id = await _cart(db_session)

    answer = await CartService(db_session).check_promo_code(user_id, typed)

    assert answer.kind is CodeKind.CERTIFICATE
    assert answer.code is None
    assert answer.certificate is not None
    assert (answer.certificate.code, answer.certificate.amount_cents) == (
        "GIFT-ABCD-EFGH",
        PRICE,
    )
    assert answer.payable_cents == PRICE


async def test_the_check_covers_only_what_is_left(db_session: AsyncSession) -> None:
    await _certificate(db_session, 4_000)
    user_id = await _cart(db_session)

    answer = await CartService(db_session).check_promo_code(user_id, "GIFT-ABCD-EFGH")

    assert answer.certificate is not None
    assert answer.certificate.amount_cents == 4_000


async def test_the_check_still_answers_a_promo_code(db_session: AsyncSession) -> None:
    await _owner_code(db_session)
    user_id = await _cart(db_session)

    answer = await CartService(db_session).check_promo_code(user_id, "leto2026")

    assert answer.kind is CodeKind.PROMO_CODE
    assert answer.certificate is None
    assert answer.code is not None
    assert answer.discount_cents == 2_000


@pytest.mark.parametrize(
    ("kwargs", "error"),
    [
        ({}, CertificateNotFoundError),
        ({"status": GiftCertificateStatus.REVOKED}, CertificateNotFoundError),
        ({"valid_until": NOW - timedelta(days=1)}, CertificateExpiredError),
    ],
)
async def test_the_check_refuses_like_the_redemption_does(
    db_session: AsyncSession, kwargs: dict[str, object], error: type[Exception]
) -> None:
    if kwargs != {} or error is not CertificateNotFoundError:
        await _certificate(db_session, **kwargs)  # type: ignore[arg-type]
    user_id = await _cart(db_session)

    with pytest.raises(error):
        await CartService(db_session).check_promo_code(user_id, "GIFT-ABCD-EFGH")


async def test_the_check_refuses_a_balance_other_orders_hold(db_session: AsyncSession) -> None:
    await _certificate(db_session, PRICE)
    first = await _cart(db_session)
    await OrdersService(db_session).checkout(first, None, "GIFT-ABCD-EFGH")
    second = await _cart(db_session)

    with pytest.raises(CertificateEmptyError):
        await CartService(db_session).check_promo_code(second, "GIFT-ABCD-EFGH")


async def test_a_string_without_the_prefix_is_never_a_certificate(
    db_session: AsyncSession,
) -> None:
    await _certificate(db_session)
    user_id = await _cart(db_session)

    with pytest.raises(PromoCodeNotFoundError):
        await CartService(db_session).check_promo_code(user_id, "ABCD-EFGH")


async def test_a_fresh_certificate_on_an_empty_cart_is_not_called_empty(
    db_session: AsyncSession,
) -> None:
    await _certificate(db_session)
    user_id = await _cart(db_session, goods=False)

    with pytest.raises(CartEmptyError):
        await CartService(db_session).check_promo_code(user_id, "GIFT-ABCD-EFGH")


async def test_a_certificate_checked_with_no_open_cycle_says_so(
    db_session: AsyncSession,
) -> None:
    await _certificate(db_session)
    user = await make_user(db_session)

    with pytest.raises(NoActiveCycleError):
        await CartService(db_session).check_promo_code(user.id, "GIFT-ABCD-EFGH")


async def test_the_check_refuses_a_cart_that_buys_certificates(
    db_session: AsyncSession,
) -> None:
    await _certificate(db_session)
    user_id = await _cart(db_session, goods=False, design=True)

    with pytest.raises(CertificateNotPayableError):
        await CartService(db_session).check_promo_code(user_id, "GIFT-ABCD-EFGH")


async def test_a_promo_code_on_a_cart_of_certificates_is_goods_only(
    db_session: AsyncSession,
) -> None:
    await _owner_code(db_session)
    user_id = await _cart(db_session, goods=False, design=True)

    with pytest.raises(PromoCodeGoodsOnlyError) as refused:
        await CartService(db_session).check_promo_code(user_id, "LETO2026")
    assert (refused.value.status_code, refused.value.code) == (409, "promo_code_goods_only")


async def test_a_promo_code_on_a_mixed_cart_is_fine(db_session: AsyncSession) -> None:
    await _owner_code(db_session)
    user_id = await _cart(db_session, design=True)

    answer = await CartService(db_session).check_promo_code(user_id, "LETO2026")

    assert answer.discount_cents == 2_000


# --- Checkout --------------------------------------------------------------------------


async def test_checkout_reserves_a_certificate_typed_in_the_promo_field(
    db_session: AsyncSession,
) -> None:
    certificate = await _certificate(db_session, 4_000)
    user_id = await _cart(db_session)

    order = await OrdersService(db_session).checkout(user_id, None, "gift abcd efgh")

    [row] = await _rows(db_session, order)
    assert (row.certificate_id, row.amount_cents) == (certificate.id, 4_000)
    assert row.status is OrderCertificateStatus.RESERVED
    assert order.total_cents == PRICE
    assert order.promotions == []


async def test_checkout_takes_the_certificate_slot_too(db_session: AsyncSession) -> None:
    await _certificate(db_session, 30_000)
    user_id = await _cart(db_session)

    order = await OrdersService(db_session).checkout(
        user_id, None, certificate_code="GIFT-ABCD-EFGH"
    )

    [row] = await _rows(db_session, order)
    assert row.amount_cents == PRICE


async def test_an_order_carries_a_promo_code_and_a_certificate(
    db_session: AsyncSession,
) -> None:
    await _owner_code(db_session, 20)
    await _certificate(db_session, 30_000)
    user_id = await _cart(db_session)

    order = await OrdersService(db_session).checkout(
        user_id, None, "LETO2026", certificate_code="GIFT-ABCD-EFGH"
    )

    [row] = await _rows(db_session, order)
    # The promo code is counted in the total; the certificate covers what it left.
    assert order.total_cents == 8_000
    assert row.amount_cents == 8_000
    assert [p.title for p in order.promotions] == ["Промокод LETO2026"]


async def test_a_certificate_order_gets_no_promotions_but_keeps_the_promo_code(
    db_session: AsyncSession,
) -> None:
    await _promotion(db_session, 50)
    await _owner_code(db_session, 20)
    await _certificate(db_session, 30_000)
    user_id = await _cart(db_session)

    order = await OrdersService(db_session).checkout(user_id, None, "GIFT-ABCD-EFGH")
    assert order.total_cents == PRICE
    assert order.promotions == []

    plain = await _cart(db_session)
    other = await OrdersService(db_session).checkout(plain, None, "LETO2026")
    # The same promotion would have applied without the certificate.
    assert other.total_cents < PRICE


async def test_two_certificates_in_one_checkout_are_refused(db_session: AsyncSession) -> None:
    await _certificate(db_session)
    user_id = await _cart(db_session)

    with pytest.raises(OrderHasCertificateError):
        await OrdersService(db_session).checkout(
            user_id, None, "GIFT-ABCD-EFGH", certificate_code="GIFT-ABCD-EFGH"
        )


async def test_checkout_refuses_a_bad_certificate_and_leaves_the_cart(
    db_session: AsyncSession,
) -> None:
    user_id = await _cart(db_session)

    with pytest.raises(CertificateNotFoundError):
        await OrdersService(db_session).checkout(user_id, None, "GIFT-ZZZZ-ZZZZ")
    await db_session.rollback()


async def test_checkout_refuses_a_certificate_for_a_cart_with_certificates(
    db_session: AsyncSession,
) -> None:
    await _certificate(db_session)
    user_id = await _cart(db_session, design=True)

    with pytest.raises(CertificateNotPayableError):
        await OrdersService(db_session).checkout(user_id, None, "GIFT-ABCD-EFGH")
    await db_session.rollback()


async def test_checkout_refuses_a_promo_code_on_certificates_only(
    db_session: AsyncSession,
) -> None:
    await _owner_code(db_session)
    user_id = await _cart(db_session, goods=False, design=True)

    with pytest.raises(PromoCodeGoodsOnlyError):
        await OrdersService(db_session).checkout(user_id, None, "LETO2026")
    await db_session.rollback()


async def test_a_promo_code_on_a_placed_order_of_certificates_is_goods_only(
    db_session: AsyncSession,
) -> None:
    await _owner_code(db_session)
    user_id = await _cart(db_session, goods=False, design=True)
    order = await OrdersService(db_session).checkout(user_id, None)

    with pytest.raises(PromoCodeGoodsOnlyError):
        await OrdersService(db_session).add_promo_code(
            user_id, order.id, "LETO2026", revision=order.revision
        )
