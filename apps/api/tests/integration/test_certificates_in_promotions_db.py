"""A gift certificate line neither earns nor receives a promotion, nor a promo code's cut."""

import uuid
from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from app.cart.service import CartService
from app.catalog.models import Product
from app.catalog.results import FaceValueSpec
from app.catalog.service import ProductService
from app.orders.discounts import order_totals
from app.orders.models import DiscountKind, Order
from app.orders.service import DiscountExceedsTotalError, OrdersService
from app.promotions.models import Promotion
from app.promotions.names import load_rule_names
from app.promotions.owner_codes import OwnerCodeDraft, OwnerCodesService
from app.promotions.rules import (
    AnyCondition,
    AnyReward,
    ConditionType,
    ContainsCondition,
    DiscountReward,
    GiftKind,
    GiftReward,
    PromoCodeReward,
    RewardType,
    SubtotalCondition,
    Target,
    dump_conditions,
    dump_rewards,
)
from app.promotions.service import (
    PromotionDraft,
    PromotionInvalidRulesError,
    PromotionsService,
)
from tests.integration.factories import make_cycle, make_product, make_user, variant_id

pytestmark = pytest.mark.usefixtures("certificates_on_sale")

NOW = datetime.now(UTC)
FACE = 500_000


async def _design(session: AsyncSession) -> Product:
    return await ProductService(session).create_certificate(
        name="Сертификат", slug="gift", face_values=[FaceValueSpec(face_value_cents=FACE)]
    )


def _percent(value: int) -> DiscountReward:
    return DiscountReward(type=RewardType.DISCOUNT, kind=DiscountKind.PERCENT, value=value)


def _gift() -> GiftReward:
    return GiftReward(type=RewardType.GIFT, gift=GiftKind.CUSTOM, title="Подарок")


async def _promotion(
    session: AsyncSession,
    rewards: list[AnyReward],
    conditions: list[AnyCondition] | None = None,
) -> Promotion:
    promotion = Promotion(
        slug=f"promo-{uuid.uuid4().hex[:10]}",
        title="Акция",
        starts_at=NOW - timedelta(days=1),
        ends_at=NOW + timedelta(days=1),
        is_enabled=True,
        sort_order=0,
        conditions=dump_conditions(conditions or []),
        rewards=dump_rewards(rewards),
    )
    session.add(promotion)
    await session.flush()
    return promotion


async def _order(
    session: AsyncSession, user_id: uuid.UUID, goods: Product, goods_qty: int = 1
) -> Order:
    design = await ProductService(session).get_by_slug("gift")
    assert design is not None
    cart = CartService(session)
    await cart.add_item(user_id, variant_id(goods), goods_qty)
    await cart.add_item(user_id, design.live_variants[0].id, 1)
    return await OrdersService(session).checkout(user_id, note=None)


def _live(order: Order) -> list[object]:
    return [p for p in order.promotions if p.released_at is None]


async def _setup(session: AsyncSession, price: int = 10_000) -> tuple[uuid.UUID, Product]:
    user = await make_user(session)
    await make_cycle(session)
    await _design(session)
    return user.id, await make_product(session, price_cents=price)


async def test_a_certificate_does_not_earn_a_sum_threshold(db_session: AsyncSession) -> None:
    user_id, goods = await _setup(db_session)
    await _promotion(
        db_session,
        [_gift()],
        [SubtotalCondition(type=ConditionType.SUBTOTAL, min_cents=100_000)],
    )

    order = await _order(db_session, user_id, goods)

    assert _live(order) == []
    assert order.gifts == []
    assert order.total_cents == 10_000 + FACE


async def test_a_percentage_takes_the_goods_and_leaves_the_certificate(
    db_session: AsyncSession,
) -> None:
    user_id, goods = await _setup(db_session)
    await _promotion(db_session, [_percent(10)])

    order = await _order(db_session, user_id, goods, goods_qty=2)

    totals = order_totals(order)
    assert totals.promo_order_discount_cents == 2_000
    assert order.total_cents == 20_000 - 2_000 + FACE


async def test_a_line_targeted_discount_never_lands_on_the_certificate(
    db_session: AsyncSession,
) -> None:
    user_id, goods = await _setup(db_session)
    design = await ProductService(db_session).get_by_slug("gift")
    assert design is not None
    # The target names the certificate design too. Saving such a rule is refused
    # (`check_references`), so the row is inserted directly: the engine itself must still
    # keep the discount off the certificate line.
    await _promotion(
        db_session,
        [
            DiscountReward(
                type=RewardType.DISCOUNT,
                kind=DiscountKind.PERCENT,
                value=50,
                target=Target(product_ids=[goods.id, design.id]),
            )
        ],
    )

    order = await _order(db_session, user_id, goods)

    assert order_totals(order).promo_items_discount_cents == 5_000  # 50% of the goods only
    assert order.total_cents == 5_000 + FACE
    scopes = [p.item_scopes for p in order.promotions if p.released_at is None]
    cert_item = next(i for i in order.items if i.product_id == design.id)
    assert all(str(cert_item.id) not in keys for s in scopes for keys in (s or {}).values())


async def test_an_amount_cut_is_capped_by_the_goods(db_session: AsyncSession) -> None:
    user_id, goods = await _setup(db_session, price=10_000)
    await _promotion(
        db_session,
        [DiscountReward(type=RewardType.DISCOUNT, kind=DiscountKind.AMOUNT, value=50_000)],
    )

    order = await _order(db_session, user_id, goods)

    assert order.total_cents == FACE  # the whole goods price went, not a copeck of the face value


async def test_a_gift_promotion_is_not_triggered_by_a_certificate_alone(
    db_session: AsyncSession,
) -> None:
    user = await make_user(db_session)
    await make_cycle(db_session)
    design = await _design(db_session)
    await _promotion(db_session, [_gift()])

    cart = CartService(db_session)
    await cart.add_item(user.id, design.live_variants[0].id, 1)
    block = (await cart.get_cart(user.id)).promotions

    assert block.applied == [] and block.gifts == []
    order = await OrdersService(db_session).checkout(user.id, note=None)
    assert _live(order) == [] and order.gifts == []


async def test_the_cart_preview_agrees_with_checkout_on_a_mixed_cart(
    db_session: AsyncSession,
) -> None:
    user_id, goods = await _setup(db_session)
    await _promotion(db_session, [_percent(10)])
    await _promotion(
        db_session, [_gift()], [SubtotalCondition(type=ConditionType.SUBTOTAL, min_cents=100_000)]
    )
    design = await ProductService(db_session).get_by_slug("gift")
    assert design is not None
    cart = CartService(db_session)
    await cart.add_item(user_id, variant_id(goods), 1)
    block = (await cart.add_item(user_id, design.live_variants[0].id, 1)).promotions

    assert block.order_discount_cents == 1_000
    assert block.gifts == []
    assert block.payable_cents == 9_000 + FACE
    order = await OrdersService(db_session).checkout(user_id, note=None)
    assert order.total_cents == block.payable_cents


async def test_a_promo_code_cuts_the_goods_only(db_session: AsyncSession) -> None:
    user_id, goods = await _setup(db_session)
    await OwnerCodesService(db_session).create(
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
            rewards=[_percent(10)],
        )
    )
    design = await ProductService(db_session).get_by_slug("gift")
    assert design is not None
    cart = CartService(db_session)
    await cart.add_item(user_id, variant_id(goods), 1)
    await cart.add_item(user_id, design.live_variants[0].id, 1)

    check = await cart.check_promo_code(user_id, "LETO2026")

    assert check.discount_cents == 1_000
    assert check.payable_cents == 9_000 + FACE


async def test_references_to_a_design_or_its_face_value_are_refused(
    db_session: AsyncSession,
) -> None:
    design = await _design(db_session)
    face = design.live_variants[0]
    service = PromotionsService(db_session)
    goods = await make_product(db_session)

    def draft(conditions: list[AnyCondition], rewards: list[AnyReward]) -> PromotionDraft:
        return PromotionDraft(
            slug=f"p-{uuid.uuid4().hex[:8]}",
            title="Акция",
            description_html=None,
            starts_at=NOW - timedelta(days=1),
            ends_at=NOW + timedelta(days=1),
            is_enabled=True,
            announce=False,
            sort_order=0,
            conditions=conditions,
            rewards=rewards,
        )

    by_product = [
        ContainsCondition(type=ConditionType.CONTAINS, target=Target(product_ids=[design.id]))
    ]
    with pytest.raises(PromotionInvalidRulesError):
        await service.create(draft(by_product, [_gift()]))
    with pytest.raises(PromotionInvalidRulesError):
        await service.create(
            draft(
                [],
                [
                    DiscountReward(
                        type=RewardType.DISCOUNT,
                        kind=DiscountKind.PERCENT,
                        value=5,
                        target=Target(product_ids=[design.id]),
                    )
                ],
            )
        )
    with pytest.raises(PromotionInvalidRulesError):
        await service.create(
            draft([], [GiftReward(type=RewardType.GIFT, gift=GiftKind.PRODUCT, variant_id=face.id)])
        )
    nested: list[AnyReward] = [
        PromoCodeReward(
            type=RewardType.PROMO_CODE,
            valid_days=30,
            rewards=[
                DiscountReward(
                    type=RewardType.DISCOUNT,
                    kind=DiscountKind.PERCENT,
                    value=5,
                    target=Target(product_ids=[design.id]),
                )
            ],
        )
    ]
    with pytest.raises(PromotionInvalidRulesError):
        await service.create(draft([], nested))
    # Goods are still fine.
    ok = [ContainsCondition(type=ConditionType.CONTAINS, target=Target(product_ids=[goods.id]))]
    await service.create(draft(ok, [_gift()]))


async def test_names_cover_goods_only(db_session: AsyncSession) -> None:
    design = await _design(db_session)
    goods = await make_product(db_session, name="Тоник")
    conditions = [
        ContainsCondition(
            type=ConditionType.CONTAINS, target=Target(product_ids=[design.id, goods.id])
        )
    ]

    names = await load_rule_names(db_session, conditions, [])

    assert [ref.name for ref in names.products.values()] == ["Тоник"]


async def test_an_automatic_promotion_and_a_promo_code_both_cut_the_goods_only(
    db_session: AsyncSession,
) -> None:
    user_id, goods = await _setup(db_session, price=100_000)
    await _promotion(db_session, [_percent(10)])
    await OwnerCodesService(db_session).create(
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
            rewards=[_percent(10)],
        )
    )
    design = await ProductService(db_session).get_by_slug("gift")
    assert design is not None
    cart = CartService(db_session)
    await cart.add_item(user_id, variant_id(goods), 1)
    await cart.add_item(user_id, design.live_variants[0].id, 1)

    order = await OrdersService(db_session).checkout(user_id, note=None, promo_code="LETO2026")

    # 10% of 1 000 сом, then 10% of the 900 left; the certificate is paid at its face value.
    assert order_totals(order).promo_order_discount_cents == 10_000 + 9_000
    assert order.total_cents == 81_000 + FACE


async def test_removing_the_goods_releases_the_promotion_the_code_and_the_gifts(
    db_session: AsyncSession,
) -> None:
    user_id, goods = await _setup(db_session)
    threshold = [SubtotalCondition(type=ConditionType.SUBTOTAL, min_cents=5_000)]
    await _promotion(db_session, [_gift(), _percent(10)], threshold)
    await OwnerCodesService(db_session).create(
        OwnerCodeDraft(
            code="LETO2026",
            title="Скидка",
            description_html=None,
            starts_at=NOW - timedelta(days=1),
            ends_at=None,
            is_enabled=True,
            assigned_user_ids=[],
            uses_per_customer=None,
            conditions=threshold,
            rewards=[_percent(10)],
        )
    )
    order = await _order(db_session, user_id, goods)
    service = OrdersService(db_session)
    order = await service.add_promo_code(user_id, order.id, "LETO2026")
    assert len(_live(order)) == 2 and len(order.gifts) == 1
    design = await ProductService(db_session).get_by_slug("gift")
    assert design is not None
    goods_item = next(i for i in order.items if i.product_id != design.id)

    order, _ = await service.remove_item(user_id, order.id, goods_item.id)

    assert _live(order) == []
    assert order.gifts == []
    assert order.total_cents == FACE


async def test_the_owners_order_discount_is_taken_from_the_goods_only(
    db_session: AsyncSession,
) -> None:
    user_id, goods = await _setup(db_session, price=100_000)
    order = await _order(db_session, user_id, goods)
    service = OrdersService(db_session)
    assert order.total_cents == 100_000 + FACE

    # 1 500 сом cannot come off 1 000 сом of goods, whatever the certificate adds to the sum.
    with pytest.raises(DiscountExceedsTotalError):
        await service.set_discount(
            order.id, order.revision, None, (DiscountKind.AMOUNT, 150_000), None
        )

    order, _ = await service.set_discount(
        order.id, order.revision, None, (DiscountKind.AMOUNT, 100_000), None
    )
    assert order.total_cents == FACE
