"""Promotions on orders and carts: which an order holds, what it gets, what a cart would get.

`engine.py` answers "does this list of lines qualify for these offers"; this module is the
part that has a session. It chooses the offers to try, keeps the order's own rows in step
with the answer (`order_promotions`, `order_gifts`) and previews the same answer for a cart.
The money is never counted here — that is `app/orders/discounts.py`, which reads the rows
written here.

The rules of the lifecycle (see `docs/domain.md`):

- While an order is PENDING every change to it asks again (`OrderPromotionsService.refresh`).
  A promotion the order already holds stays while its conditions hold, even once the
  promotion has ended or been switched off — the customer was promised it. A promotion
  that is live now and not held yet joins, if the customer has not taken part through
  another order. One whose conditions no longer hold is released (`released_at`), and the
  customer may take part again.
- From the bill on (AWAITING_PAYMENT and later) nothing here runs: a bill is a sum, and
  the set of promotions behind it is frozen. Restoring a cancelled order asks again.
- «Один раз на покупателя» is the partial unique index on `order_promotions`, and under a
  race it is the customer's row, locked (`SELECT … FOR UPDATE`), that makes the second of
  two checkouts wait and then see the first one's participation.
"""

import logging
import uuid
from collections.abc import Iterable, Sequence
from dataclasses import dataclass, field
from datetime import UTC, datetime

from pydantic import ValidationError
from sqlalchemy import exists, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.auth.models import User
from app.catalog.images import variant_image_url
from app.catalog.labels import product_label
from app.catalog.models import GOODS_ONLY, Brand, Category, Product, ProductVariant
from app.catalog.service import UNIQUE_VIOLATION
from app.certificates.models import OrderCertificate, OrderCertificateStatus
from app.orders.discounts import (
    PromoDiscount,
    PromoLayer,
    order_totals,
    promo_item_discounts,
    promo_order_discounts,
)
from app.orders.models import CANCELLED_STATUSES, Order, OrderStatus
from app.promotions.code_errors import (
    PromoCodeConditionsNotMetError,
    PromoCodeError,
    PromoCodeGoodsOnlyError,
    PromoCodeUsedThisCycleError,
)
from app.promotions.engine import (
    Evaluation,
    Line,
    Offer,
    Shortfall,
    evaluate,
    matching_lines,
    qualifies,
)
from app.promotions.models import (
    OrderGift,
    OrderPromotion,
    PromoCode,
    PromoCodeStatus,
    Promotion,
    running_promotion_filters,
)
from app.promotions.owner_codes import OwnerCodesService
from app.promotions.rules import (
    AnyCodeReward,
    AnyReward,
    DiscountReward,
    GiftKind,
    GiftReward,
    dump_rewards,
    load_code_rewards,
    load_conditions,
    load_rewards,
    normalize_brand,
)

logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class LineTags:
    """What a promotion's target can ask about a product beyond the line itself."""

    # The product's category and the section above it, as `Line.category_ids` wants.
    category_ids: frozenset[uuid.UUID]
    brand: str | None
    # The directory's other spellings of the product's brand, as `Line.brand_keys` wants.
    brand_keys: frozenset[str] = frozenset()


_NO_TAGS = LineTags(category_ids=frozenset(), brand=None)


async def load_line_tags(
    session: AsyncSession, product_ids: Iterable[uuid.UUID]
) -> dict[uuid.UUID, LineTags]:
    """Brand and category (with its section) of these products — one query.

    Soft-deleted products are included, like every label read for an order: the row
    survives so the order stays renderable, and it still has its brand. The brand comes
    with every spelling the directory knows it by (`brand_keys`), so a promotion that named
    it before a rename or a merge still finds it.
    """
    ids = set(product_ids)
    if not ids:
        return {}
    rows = await session.execute(
        select(
            Product.id,
            Product.brand,
            Product.category_id,
            Category.parent_id,
            Brand.name,
            Brand.aliases,
            Brand.alt_names,
        )
        .outerjoin(Category, Category.id == Product.category_id)
        .outerjoin(Brand, Brand.id == Product.brand_id)
        .where(Product.id.in_(ids))
    )
    return {
        product_id: LineTags(
            category_ids=frozenset(c for c in (category_id, parent_id) if c is not None),
            brand=brand,
            brand_keys=frozenset(
                normalize_brand(name)
                for name in (brand_name, *(aliases or []), *(alt_names or []))
                if name
            ),
        )
        for product_id, brand, category_id, parent_id, brand_name, aliases, alt_names in (
            rows.tuples()
        )
    }


def lines_of_order(order: Order, tags: dict[uuid.UUID, LineTags]) -> list[Line]:
    lines: list[Line] = []
    for item in order.items:
        tag = tags.get(item.product_id, _NO_TAGS) if item.product_id is not None else _NO_TAGS
        lines.append(
            Line(
                product_id=item.product_id,
                variant_id=item.variant_id,
                category_ids=tag.category_ids,
                brand=tag.brand,
                brand_keys=tag.brand_keys,
                price_cents=item.product_price_cents,
                quantity=item.quantity,
                key=item.id,
                is_certificate=item.product_face_value_cents is not None,
            )
        )
    return lines


def _offer(promotion: Promotion, rewards: Sequence[AnyReward] | None = None) -> Offer | None:
    """The promotion as the engine tries it; None for a row whose rules no longer parse.

    A bad row must not take every checkout down with it: it is left out and logged, and
    the admin sees it when they open the promotion.
    """
    try:
        return Offer(
            id=promotion.id,
            # An owner's promo code is counted like an issued one: after the promotions and
            # named after its string, not after the owner's note in the title.
            title=code_title_of(promotion.code) if promotion.code else promotion.title,
            conditions=load_conditions(promotion.conditions),
            rewards=load_rewards(promotion.rewards) if rewards is None else rewards,
            sort_order=CODE_SORT_ORDER if promotion.is_code else promotion.sort_order,
        )
    except ValidationError:
        logger.exception("promotion %s has rules that do not parse", promotion.id)
        return None


# A code's cart-wide discount is taken after every promotion's: it is the customer's own
# addition to the order, and the promotions' `sort_order` is small and the admin's.
CODE_SORT_ORDER = 1_000_000


def code_title_of(code: str) -> str:
    return f"Промокод {code}"


def code_of_title(title: str) -> str:
    """The code string a participation's title was made of (`code_title_of`): the one the
    customer typed, whatever the owner has renamed the code to since."""
    return title.removeprefix(code_title_of(""))


def is_code_participation(participation: OrderPromotion) -> bool:
    """Whether this participation is a promo code's, issued or the owner's, and not an
    automatic promotion's."""
    return participation.promo_code_id is not None or participation.code_cycle_id is not None


def code_title(code: PromoCode) -> str:
    """What a participation through this code is called — a snapshot, like a promotion's title."""
    return code_title_of(code.code)


def code_offer(code: PromoCode, rewards: Sequence[AnyCodeReward] | None = None) -> Offer | None:
    """The code as the engine tries it; None for a row whose rules no longer parse.

    The conditions and rewards are the ones snapshotted on the code when it was issued.
    """
    try:
        return Offer(
            id=code.id,
            title=code_title(code),
            conditions=load_conditions(code.conditions),
            rewards=load_code_rewards(code.rewards) if rewards is None else rewards,
            sort_order=CODE_SORT_ORDER,
        )
    except ValidationError:
        logger.exception("promo code %s has rules that do not parse", code.id)
        return None


def owner_code_offer(
    promotion: Promotion, rewards: Sequence[AnyCodeReward] | None = None
) -> Offer | None:
    """An owner's promo code as the engine tries it; None for a row whose rules no longer parse."""
    return _offer(promotion, rewards)


def item_scopes(
    rewards: Sequence[AnyReward] | Sequence[AnyCodeReward], lines: Sequence[Line]
) -> dict[str, list[str]]:
    """For each line-targeted discount, the lines it landed on: reward index -> line keys."""
    scopes: dict[str, list[str]] = {}
    for index, reward in enumerate(rewards):
        if isinstance(reward, DiscountReward) and reward.is_on_items:
            scopes[str(index)] = [
                str(line.key)
                for line in matching_lines(lines, reward.target)
                if line.key is not None
            ]
    return scopes


def layer_of(
    key: uuid.UUID,
    sort_order: int,
    rewards: Sequence[AnyReward] | Sequence[AnyCodeReward],
    lines: Sequence[Line],
) -> PromoLayer | None:
    """The offer's money rewards as a layer for `app/orders/discounts.py`; None without any."""
    scopes = item_scopes(rewards, lines)
    discounts = tuple(
        PromoDiscount(
            kind=reward.kind,
            value=reward.value,
            line_keys=(
                frozenset(uuid.UUID(k) for k in scopes[str(index)]) if reward.is_on_items else None
            ),
        )
        for index, reward in enumerate(rewards)
        if isinstance(reward, DiscountReward)
    )
    return PromoLayer(key=key, sort_order=sort_order, discounts=discounts) if discounts else None


@dataclass(frozen=True)
class GiftSpec:
    """A gift as it is going to be given — what `order_gifts` and the cart preview carry."""

    kind: GiftKind
    title: str
    image_url: str | None
    product_id: uuid.UUID | None
    variant_id: uuid.UUID | None
    quantity: int


async def resolve_gifts(
    session: AsyncSession, rewards: Sequence[AnyReward] | Sequence[AnyCodeReward]
) -> list[GiftSpec]:
    """The gifts these rewards give, read against the catalogue as it is now.

    A catalogue gift whose volume has left the shelf (gone, or out of stock) is left out:
    nobody can be promised what the shop cannot hand over, and the rest of the promotion
    still applies.
    """
    gifts = [reward for reward in rewards if isinstance(reward, GiftReward)]
    variant_ids = {gift.variant_id for gift in gifts if gift.variant_id is not None}
    found: dict[uuid.UUID, tuple[ProductVariant, Product]] = {}
    if variant_ids:
        rows = await session.execute(
            select(ProductVariant, Product)
            .join(Product, Product.id == ProductVariant.product_id)
            .where(
                ProductVariant.id.in_(variant_ids),
                ProductVariant.deleted_at.is_(None),
                ProductVariant.in_stock.is_(True),
                Product.deleted_at.is_(None),
                GOODS_ONLY,
            )
            .options(selectinload(Product.images))
        )
        found = {variant.id: (variant, product) for variant, product in rows.tuples()}

    specs: list[GiftSpec] = []
    for gift in gifts:
        if gift.gift is GiftKind.CUSTOM or gift.variant_id is None:
            specs.append(
                GiftSpec(
                    kind=GiftKind.CUSTOM,
                    title=gift.title,
                    image_url=gift.image_url,
                    product_id=None,
                    variant_id=None,
                    quantity=gift.quantity,
                )
            )
            continue
        match = found.get(gift.variant_id)
        if match is None:
            continue
        variant, product = match
        specs.append(
            GiftSpec(
                kind=GiftKind.PRODUCT,
                title=product_label(
                    product.name, variant.volume_ml, variant.shade, variant.face_value_cents
                ),
                image_url=variant_image_url(product.images, variant.volume_ml, variant.shade),
                product_id=product.id,
                variant_id=variant.id,
                quantity=gift.quantity,
            )
        )
    return specs


async def active_promotions(session: AsyncSession, now: datetime) -> list[Promotion]:
    """Promotions running right now, in discount order (`sort_order`).

    The condition is `running_promotion_filters`: enabled, not archived, inside
    `[starts_at, ends_at)`.

    No `ends_at` is an open-ended promotion: it is running from its start on. An owner's
    promo code is not here: it joins an order only when the customer types it.
    """
    result = await session.execute(
        select(Promotion)
        .where(*running_promotion_filters(now))
        .order_by(Promotion.sort_order, Promotion.title, Promotion.id)
    )
    return list(result.scalars().all())


async def joined_promotion_ids(
    session: AsyncSession, user_id: uuid.UUID, *, except_order_id: uuid.UUID | None = None
) -> frozenset[uuid.UUID]:
    """Promotions this customer holds through a live participation — «один раз»."""
    query = select(OrderPromotion.promotion_id).where(
        OrderPromotion.user_id == user_id,
        OrderPromotion.released_at.is_(None),
        OrderPromotion.promotion_id.is_not(None),
    )
    if except_order_id is not None:
        query = query.where(OrderPromotion.order_id != except_order_id)
    return frozenset(
        promotion_id for promotion_id in (await session.scalars(query)).all() if promotion_id
    )


@dataclass(frozen=True)
class PromotionDelta:
    """What a recount did to an order's promotions, for the customer's warning and tests."""

    attached: list[OrderPromotion] = field(default_factory=list)
    released: list[OrderPromotion] = field(default_factory=list)

    @property
    def changed(self) -> bool:
        return bool(self.attached or self.released)


class OrderPromotionsService:
    """Keeps an order's `order_promotions` and `order_gifts` true to its lines.

    Mutates and flushes; the caller owns the transaction. The order's `total_cents` is not
    touched here — the caller recounts after (`OrdersService._recalculate_total`).
    """

    def __init__(self, session: AsyncSession) -> None:
        self._session = session
        # Read once per service, i.e. once per request: a price list repricing thousands
        # of orders must not ask for the live promotions thousands of times.
        self._active: list[Promotion] | None = None

    async def _live_promotions(self, now: datetime) -> list[Promotion]:
        if self._active is None:
            self._active = await active_promotions(self._session, now)
        return self._active

    async def refresh(self, order: Order) -> PromotionDelta:
        """Ask again which promotions a PENDING order holds, and bring its rows in line.

        A no-op for any other status: from the bill on the set is frozen.
        """
        if order.status is not OrderStatus.PENDING:
            return PromotionDelta()
        # Lines saved first — the scopes name them by id — and the order itself, which a
        # new participation points at.
        await self._session.flush()

        now = datetime.now(UTC)
        live = [p for p in order.promotions if p.released_at is None]
        held = {p.promotion_id: p for p in live if p.promotion_id is not None}
        held_codes = {p.promo_code_id: p for p in live if p.promo_code_id is not None}
        # An order paid with a gift certificate gets no promotions: only the customer's own
        # codes (issued or the owner's) stay in play, and every automatic promotion it held
        # is let go below, gifts with it. It never joins one either.
        certificate = await self._holds_certificate(order)
        candidates = (
            [] if certificate else [p for p in await self._live_promotions(now) if p.id not in held]
        )
        if not held and not held_codes and not candidates:
            return PromotionDelta()
        offered = (
            {pid: p for pid, p in held.items() if is_code_participation(p)} if certificate else held
        )

        promotions = {
            promotion.id: promotion
            for promotion in (
                await self._session.scalars(select(Promotion).where(Promotion.id.in_(offered)))
            ).all()
        }
        offers: list[Offer] = []
        for promotion_id, participation in offered.items():
            promotion = promotions.get(promotion_id)
            if promotion is None:
                continue
            # The conditions are the promotion's own; what the order is promised is the
            # snapshot it took.
            offer = _offer(promotion, load_rewards(participation.rewards))
            if offer is not None:
                offers.append(offer)

        if held_codes:
            # A code the order holds stays while its conditions hold, whether or not it has
            # expired since — the same promise a promotion keeps. It never *joins* here: a
            # code is on an order only because the customer entered it.
            codes = (
                await self._session.scalars(select(PromoCode).where(PromoCode.id.in_(held_codes)))
            ).all()
            for code in codes:
                code_rewards = load_code_rewards(held_codes[code.id].rewards)
                if (offer := code_offer(code, code_rewards)) is not None:
                    offers.append(offer)

        joined: frozenset[uuid.UUID] = frozenset()
        if candidates:
            # The customer's row, locked: two checkouts of one customer meet here, and the
            # second reads the first one's participation once it has committed.
            await self._session.execute(
                select(User.id).where(User.id == order.user_id).with_for_update()
            )
            joined = await joined_promotion_ids(
                self._session, order.user_id, except_order_id=order.id
            )
            for promotion in candidates:
                offer = _offer(promotion)
                if offer is not None:
                    offers.append(offer)

        tags = await load_line_tags(
            self._session, {i.product_id for i in order.items if i.product_id is not None}
        )
        lines = lines_of_order(order, tags)
        evaluation = evaluate(lines, offers, already_joined=joined)
        return await self._apply(order, live, evaluation, lines, now)

    async def _holds_certificate(self, order: Order) -> bool:
        """Whether a gift certificate is reserved or spent against the order."""
        found = await self._session.scalar(
            select(
                exists().where(
                    OrderCertificate.order_id == order.id,
                    OrderCertificate.status != OrderCertificateStatus.RELEASED,
                )
            )
        )
        return bool(found)

    async def _apply(
        self,
        order: Order,
        live: list[OrderPromotion],
        evaluation: Evaluation,
        lines: Sequence[Line],
        now: datetime,
    ) -> PromotionDelta:
        applied = {offer.id: offer for offer in evaluation.applied}
        delta = PromotionDelta()

        for participation in live:
            # A promotion's id and a code's id never meet: they are different tables' uuids.
            key = participation.promotion_id or participation.promo_code_id
            offer = applied.get(key) if key is not None else None
            if offer is None:
                self._release(order, participation, now)
                await self._free_code(participation)
                delta.released.append(participation)
            else:
                participation.item_scopes = (
                    item_scopes(load_rewards(participation.rewards), lines) or None
                )

        # Codes are never attached by a recount, so only what the order already holds is
        # skipped here — a code's offer is in `applied` solely because it is held.
        held = {p.promotion_id or p.promo_code_id for p in live}
        for offer in evaluation.applied:
            if offer.id in held:
                continue
            delta.attached.append(await self._attach(order, offer, lines))

        await self._session.flush()
        return delta

    async def _attach(
        self,
        order: Order,
        offer: Offer,
        lines: Sequence[Line],
        code: PromoCode | None = None,
        *,
        owner_code: bool = False,
    ) -> OrderPromotion:
        rewards = list(offer.rewards)
        participation = OrderPromotion(
            id=uuid.uuid4(),
            order_id=order.id,
            user_id=order.user_id,
            promotion_id=None if code is not None else offer.id,
            promo_code_id=code.id if code is not None else None,
            # An owner's code is once per cycle, which the index reads off this column.
            code_cycle_id=order.cycle_id if owner_code else None,
            title=offer.title,
            rewards=dump_rewards(rewards),
            sort_order=offer.sort_order,
            item_scopes=item_scopes(rewards, lines) or None,
        )
        order.promotions.append(participation)
        # Saved before its gifts: nothing in the mappers tells the unit of work that
        # `order_gifts` points at it, so the insert order is ours to keep.
        await self._session.flush()
        for gift in await resolve_gifts(self._session, rewards):
            order.gifts.append(
                OrderGift(
                    order_promotion_id=participation.id,
                    kind=gift.kind,
                    title=gift.title,
                    image_url=gift.image_url,
                    product_id=gift.product_id,
                    variant_id=gift.variant_id,
                    quantity=gift.quantity,
                )
            )
        return participation

    @staticmethod
    def _release(order: Order, participation: OrderPromotion, now: datetime) -> None:
        """End a participation without the order: the row stays as history, its gifts go."""
        participation.released_at = now
        for gift in [g for g in order.gifts if g.order_promotion_id == participation.id]:
            order.gifts.remove(gift)

    async def _free_code(self, participation: OrderPromotion, *, spent: bool = True) -> None:
        """A participation through a code ended: the code goes back to the customer.

        A RESERVED code is freed; with `spent` so is a USED one that this very order spent:
        the order is cancelled, so the money that paid for the discount is the owner's to
        settle and the code is the customer's again. A deleted order never gives a spent
        code back (`spent=False`). An expired one simply comes back as an unused expired
        code (`ACTIVE` past `expires_at`, shown as EXPIRED). A code whose earning order is
        cancelled is not given back at all: it is `REVOKED`, whichever order the two
        cancellations came in. The row is locked, like every other write to a code.
        """
        if participation.promo_code_id is None:
            return
        code = await self._session.scalar(
            select(PromoCode)
            .where(PromoCode.id == participation.promo_code_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        if code is None:
            return
        held_here = code.used_order_id == participation.order_id
        is_reserved = code.status is PromoCodeStatus.RESERVED and held_here
        is_spent_here = spent and code.status is PromoCodeStatus.USED and held_here
        if not (is_reserved or is_spent_here):
            return
        earner_status = (
            None
            if code.source_order_id is None
            else await self._session.scalar(
                select(Order.status).where(Order.id == code.source_order_id)
            )
        )
        code.status = (
            PromoCodeStatus.REVOKED
            if earner_status in CANCELLED_STATUSES
            else PromoCodeStatus.ACTIVE
        )
        code.used_order_id = None

    async def reattach_codes(self, order: Order) -> list[OrderPromotion]:
        """The owner walked a cancellation back: take again the codes the cancel let go of.

        Only the participations released together by the cancellation (the latest
        `released_at`) are looked at, and a code is taken again only if it is still the
        customer's, free (`ACTIVE`), inside its dates and its conditions hold for the order's
        lines. Anything else is dropped quietly: the order simply has no code, and the total
        the recount that follows gives is the plain one. Call it with the order already
        PENDING and before the recount. Needs `order.items`.
        """
        released = [p for p in order.promotions if p.released_at is not None]
        if not released:
            return []
        last = max(p.released_at for p in released if p.released_at is not None)
        attached: list[OrderPromotion] = []
        owner_codes = {
            p.id: p
            for p in (
                await self._session.scalars(
                    select(Promotion).where(
                        Promotion.id.in_(
                            [p.promotion_id for p in released if p.promotion_id is not None]
                        ),
                        Promotion.code.is_not(None),
                    )
                )
            ).all()
        }
        for participation in released:
            if participation.released_at != last:
                continue
            if participation.promotion_id in owner_codes:
                # An owner's code: taken again if the customer may still use it (not used
                # in another order meanwhile, still switched on and inside its dates).
                promotion = owner_codes[participation.promotion_id]
                assert promotion.code is not None
                try:
                    usable = await OwnerCodesService(self._session).usable(
                        order.user_id,
                        promotion.code,
                        cycle_id=order.cycle_id,
                        for_update=True,
                        except_order_id=order.id,
                    )
                    attached.append(await self.attach_owner_code(order, usable))
                except PromoCodeError:
                    continue
                continue
            if participation.promo_code_id is None:
                continue
            code = await self._session.scalar(
                select(PromoCode)
                .where(
                    PromoCode.id == participation.promo_code_id,
                    PromoCode.user_id == order.user_id,
                )
                .with_for_update()
                .execution_options(populate_existing=True)
            )
            now = datetime.now(UTC)
            if (
                code is None
                or code.status is not PromoCodeStatus.ACTIVE
                or not code.valid_from <= now < code.expires_at
            ):
                continue
            try:
                attached.append(await self.attach_code(order, code))
            except PromoCodeConditionsNotMetError:
                continue
        return attached

    async def release_codes_of(self, order: Order) -> None:
        """Give back the codes this order holds, without ending its participations — for an
        order that is about to be deleted outright. Only a reserved code goes back: a spent
        one stays spent, deleting is not cancelling."""
        for participation in order.promotions:
            if participation.released_at is None:
                await self._free_code(participation, spent=False)

    async def _code_offer_for(
        self, order: Order, code: PromoCode | Promotion
    ) -> tuple[Offer, list[Line]]:
        """The code as an offer, and the order's lines — or `PromoCodeConditionsNotMetError`.

        An order of gift certificates only is `PromoCodeGoodsOnlyError` (a subclass), whatever
        the code asks: a promo code is for goods.
        """
        if order.items and all(item.product_face_value_cents is not None for item in order.items):
            raise PromoCodeGoodsOnlyError
        offer = code_offer(code) if isinstance(code, PromoCode) else owner_code_offer(code)
        if offer is None:
            raise PromoCodeConditionsNotMetError
        tags = await load_line_tags(
            self._session, {i.product_id for i in order.items if i.product_id is not None}
        )
        lines = lines_of_order(order, tags)
        if not qualifies(lines, offer):
            raise PromoCodeConditionsNotMetError
        return offer, lines

    async def check_code(self, order: Order, code: PromoCode | Promotion) -> None:
        """Whether the order's lines meet the code's conditions, before anything is written.

        Works on an order that has not been added to the session yet, which is how checkout
        refuses a code without having touched the cart. The code is an issued one or an
        owner's (a `Promotion` with a `code`).
        """
        await self._code_offer_for(order, code)

    async def attach_code(self, order: Order, code: PromoCode) -> OrderPromotion:
        """Put a promo code on an order and reserve it — at checkout, or on a PENDING order
        the customer may still edit (`OrdersService.add_promo_code`).

        The code must already be the customer's, unused and inside its dates
        (`PromoCodesService.usable`); what is checked here is the one thing that depends on
        the order, its lines against the code's conditions. The order is then counted like
        one holding a promotion: the engine, `item_scopes`, the gifts. The caller recounts
        the total. Needs `order.items`, and the code's row locked.
        """
        await self._session.flush()
        offer, lines = await self._code_offer_for(order, code)
        participation = await self._attach(order, offer, lines, code)
        code.status = PromoCodeStatus.RESERVED
        code.used_order_id = order.id
        await self._session.flush()
        return participation

    async def attach_owner_code(self, order: Order, promotion: Promotion) -> OrderPromotion:
        """Put an owner's promo code on an order: an ordinary participation in the promotion
        behind it, marked with the order's cycle, so «не больше раза за сбор» is
        `uq_order_promotions_live_code_cycle`'s.

        `OwnerCodesService.usable` has already vouched for the customer, the uses, the dates
        and the switch; the lines against the conditions are checked here. If the index
        still refuses (a race `usable`'s lock did not cover) the answer is the same
        `PromoCodeUsedThisCycleError`, not a 500. Needs `order.items`.
        """
        await self._session.flush()
        offer, lines = await self._code_offer_for(order, promotion)
        try:
            async with self._session.begin_nested():
                return await self._attach(order, offer, lines, owner_code=True)
        except IntegrityError as error:
            if getattr(error.orig, "sqlstate", None) != UNIQUE_VIOLATION:
                raise
            # The savepoint's rollback expired the order: reload the collection from the
            # database, which never saw the participation that was refused.
            await self._session.refresh(order, ["promotions"])
            raise PromoCodeUsedThisCycleError from error

    async def release_codes(self, order: Order) -> list[OrderPromotion]:
        """The customer takes the promo code off a PENDING order: its participation ends and
        the code is free again (`_free_code`). The caller recounts the total. The promotions
        stay: a code takes money off and adds gifts, and no condition reads either.
        """
        now = datetime.now(UTC)
        released = [
            p for p in order.promotions if p.released_at is None and is_code_participation(p)
        ]
        for participation in released:
            self._release(order, participation, now)
            await self._free_code(participation)
        if released:
            await self._session.flush()
        return released

    async def release_all(self, order: Order, *, was_status: OrderStatus) -> list[OrderPromotion]:
        """The order is off (cancelled): every live participation ends, the customer is free
        to take part again with another order.

        `was_status` is the status the order had before it was cancelled. A PENDING order's
        total is counted again without the promotions, so it reads as what it would have
        cost, nothing promised. From the bill on the total is the bill — or the sum that was
        paid — and it stays as it is: the promotions are let go, the money is not rewritten.

        The codes follow: one the order held goes back to ACTIVE, and the ones it earned
        that nobody has used are revoked. Needs `order.items`.
        """
        now = datetime.now(UTC)
        released = [p for p in order.promotions if p.released_at is None]
        for participation in released:
            self._release(order, participation, now)
            await self._free_code(participation)
        revoked = await self._revoke_issued(order)
        if released and was_status is OrderStatus.PENDING:
            order.total_cents = order_totals(order).total_cents
        if released or revoked:
            await self._session.flush()
        return released

    async def _revoke_issued(self, order: Order) -> list[PromoCode]:
        """Codes this order earned and nobody has used are taken back; a used one stays.

        A code still RESERVED by another order that has not been billed is let go from it
        too, since the customer is about to pay for it. One reserved in a billed order is
        left alone — the bill promised it, and it is as good as used.
        """
        found = (
            await self._session.scalars(
                select(PromoCode)
                .where(
                    PromoCode.source_order_id == order.id,
                    PromoCode.status.in_([PromoCodeStatus.ACTIVE, PromoCodeStatus.RESERVED]),
                )
                .with_for_update()
            )
        ).all()
        revoked: list[PromoCode] = []
        for code in found:
            if code.status is PromoCodeStatus.RESERVED and not await self._take_from_holder(code):
                continue
            code.status = PromoCodeStatus.REVOKED
            code.used_order_id = None
            revoked.append(code)
        return revoked

    async def _take_from_holder(self, code: PromoCode) -> bool:
        """Release a RESERVED code from the PENDING order holding it; False if it is billed."""
        if code.used_order_id is None:
            return True
        holder = await self._session.scalar(
            select(Order)
            .options(selectinload(Order.items))
            .where(Order.id == code.used_order_id)
            .with_for_update(of=Order)
            .execution_options(populate_existing=True)
        )
        if holder is None:
            return True
        if holder.status is not OrderStatus.PENDING:
            return False
        now = datetime.now(UTC)
        for participation in holder.promotions:
            if participation.released_at is None and participation.promo_code_id == code.id:
                self._release(holder, participation, now)
        holder.total_cents = order_totals(holder).total_cents
        # The sum changed under the customer's eyes: the page they have open is stale.
        holder.revision = (holder.revision or 0) + 1
        return True


# --- Cart preview -------------------------------------------------------------------------


@dataclass(frozen=True)
class CartLine:
    product_id: uuid.UUID
    variant_id: uuid.UUID
    price_cents: int
    quantity: int
    # Set on a gift certificate's line: it is not goods for any promotion.
    face_value_cents: int | None = None


@dataclass(frozen=True)
class AppliedPreview:
    promotion: Promotion
    discount_cents: int
    gifts: list[GiftSpec]


@dataclass(frozen=True)
class HintPreview:
    promotion: Promotion
    missing_cents: int
    missing_quantity: int


@dataclass(frozen=True)
class AppliedCodePreview:
    # An issued code, or an owner's (a promotion with a `code`).
    code: PromoCode | Promotion
    discount_cents: int
    gifts: list[GiftSpec]


@dataclass(frozen=True)
class CartPromotionsPreview:
    applied: list[AppliedPreview] = field(default_factory=list)
    hints: list[HintPreview] = field(default_factory=list)
    # The promo code the preview was asked about, when the cart qualifies for it; None when
    # no code was asked about, or when the cart does not meet its conditions. Its discount
    # is already inside the totals below.
    code: AppliedCodePreview | None = None
    items_discount_cents: int = 0
    order_discount_cents: int = 0
    # Price × quantity after the promotions' discounts — what the cart would come to.
    payable_cents: int = 0

    @property
    def discount_cents(self) -> int:
        return self.items_discount_cents + self.order_discount_cents

    @property
    def gifts(self) -> list[GiftSpec]:
        return [gift for entry in self.applied for gift in entry.gifts]


async def preview_cart(
    session: AsyncSession,
    user_id: uuid.UUID | None,
    cart: Sequence[CartLine],
    promo_code: PromoCode | Promotion | None = None,
) -> CartPromotionsPreview:
    """What checkout would give this cart right now, without writing anything.

    The same engine and the same arithmetic as checkout, so the preview and the order made
    of it agree. A guest has taken part in nothing, so no promotion is hidden from them by
    «один раз» until they sign in.

    `promo_code` is a code the customer is checking: it is tried like one more offer, after
    the promotions, and counted into the totals when the cart qualifies for it. Whether it
    may be used at all (the owner, the dates, its status) is `PromoCodesService.usable`'s,
    or `OwnerCodesService.usable`'s for an owner's code.
    """
    subtotal = sum(line.price_cents * line.quantity for line in cart)
    live = [line for line in cart if line.quantity > 0]
    if not live:
        return CartPromotionsPreview(payable_cents=subtotal)

    promotions = {p.id: p for p in await active_promotions(session, datetime.now(UTC))}
    if not promotions and promo_code is None:
        return CartPromotionsPreview(payable_cents=subtotal)

    tags = await load_line_tags(session, {line.product_id for line in live})
    lines = [
        Line(
            product_id=line.product_id,
            variant_id=line.variant_id,
            category_ids=tags.get(line.product_id, _NO_TAGS).category_ids,
            brand=tags.get(line.product_id, _NO_TAGS).brand,
            brand_keys=tags.get(line.product_id, _NO_TAGS).brand_keys,
            price_cents=line.price_cents,
            quantity=line.quantity,
            key=line.variant_id,
            is_certificate=line.face_value_cents is not None,
        )
        for line in live
    ]
    offers = [offer for p in promotions.values() if (offer := _offer(p)) is not None]
    joined = await joined_promotion_ids(session, user_id) if user_id is not None else frozenset()
    if isinstance(promo_code, Promotion):
        # An owner's code may be used again: whether this customer may use it now is
        # `OwnerCodesService.usable`'s, which has already said yes.
        joined = joined - {promo_code.id}
    code_offer_: Offer | None = None
    if isinstance(promo_code, PromoCode):
        code_offer_ = code_offer(promo_code)
    elif promo_code is not None:
        code_offer_ = owner_code_offer(promo_code)
    if code_offer_ is not None:
        offers.append(code_offer_)
    evaluation = evaluate(lines, offers, already_joined=joined)

    layers = [
        layer
        for offer in evaluation.applied
        if (layer := layer_of(offer.id, offer.sort_order, list(offer.rewards), lines)) is not None
    ]
    by_layer, after_items = promo_item_discounts(
        [line.key for line in lines], [line.subtotal_cents for line in lines], layers
    )
    # A cart-wide discount is taken from the goods only: a certificate is paid in full.
    order_by_layer, payable = promo_order_discounts(
        sum(after_items),
        layers,
        exempt_cents=sum(
            left for line, left in zip(lines, after_items, strict=True) if line.is_certificate
        ),
    )
    for key, cents in order_by_layer.items():
        by_layer[key] = by_layer.get(key, 0) + cents

    applied = [
        AppliedPreview(
            promotion=promotions[offer.id],
            discount_cents=by_layer.get(offer.id, 0),
            gifts=await resolve_gifts(session, list(offer.rewards)),
        )
        for offer in evaluation.applied
        if offer.id in promotions
    ]
    code_preview: AppliedCodePreview | None = None
    if promo_code is not None and code_offer_ is not None:
        code_applied = next((o for o in evaluation.applied if o.id == promo_code.id), None)
        if code_applied is not None:
            code_preview = AppliedCodePreview(
                code=promo_code,
                discount_cents=by_layer.get(promo_code.id, 0),
                gifts=await resolve_gifts(session, list(code_applied.rewards)),
            )
    return CartPromotionsPreview(
        applied=applied,
        code=code_preview,
        hints=[
            _hint(promotions, shortfall)
            for shortfall in evaluation.shortfalls
            if shortfall.offer.id in promotions
        ],
        items_discount_cents=sum(by_layer.values()) - sum(order_by_layer.values()),
        order_discount_cents=sum(order_by_layer.values()),
        payable_cents=payable,
    )


def _hint(promotions: dict[uuid.UUID, Promotion], shortfall: Shortfall) -> HintPreview:
    return HintPreview(
        promotion=promotions[shortfall.offer.id],
        missing_cents=shortfall.missing_cents,
        missing_quantity=shortfall.missing_quantity,
    )
