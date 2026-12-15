import asyncio
import uuid
from datetime import UTC, datetime

import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.cart.models import Cart
from app.cart.service import (
    CartItemNotFoundError,
    CartService,
    NoActiveCycleError,
    ProductNotFoundError,
)
from app.common.limits import MAX_ITEM_QUANTITY
from app.db import async_session
from tests.integration.factories import (
    make_category,
    make_cycle,
    make_product,
    make_product_image,
    make_user,
    variant_id,
)


async def test_get_cart_before_any_add_does_not_persist_a_cart_row(
    db_session: AsyncSession,
) -> None:
    user = await make_user(db_session)
    await make_cycle(db_session)

    response = await CartService(db_session).get_cart(user.id)

    assert response.items == []
    carts = (await db_session.execute(select(Cart))).scalars().all()
    assert carts == []


async def test_add_item_creates_cart_lazily_and_merges_quantity(db_session: AsyncSession) -> None:
    user = await make_user(db_session)
    await make_cycle(db_session)
    product = await make_product(db_session, price_cents=1500)

    await CartService(db_session).add_item(user.id, variant_id(product), 2)
    response = await CartService(db_session).add_item(user.id, variant_id(product), 1)

    assert len(response.items) == 1
    assert response.items[0].quantity == 3
    assert response.total_cents == 4500
    carts = (await db_session.execute(select(Cart))).scalars().all()
    assert len(carts) == 1


async def test_add_item_without_active_cycle_raises(db_session: AsyncSession) -> None:
    user = await make_user(db_session)
    product = await make_product(db_session)

    with pytest.raises(NoActiveCycleError):
        await CartService(db_session).add_item(user.id, variant_id(product), 1)


async def test_add_item_unknown_product_raises(db_session: AsyncSession) -> None:
    user = await make_user(db_session)
    await make_cycle(db_session)

    with pytest.raises(ProductNotFoundError):
        await CartService(db_session).add_item(user.id, uuid.uuid4(), 1)


async def test_empty_cart_clears_items_but_keeps_cart_row(db_session: AsyncSession) -> None:
    user = await make_user(db_session)
    await make_cycle(db_session)
    product = await make_product(db_session)
    service = CartService(db_session)
    await service.add_item(user.id, variant_id(product), 1)

    response = await service.empty_cart(user.id)

    assert response.items == []
    carts = (await db_session.execute(select(Cart))).scalars().all()
    assert len(carts) == 1


async def test_remove_item_not_found_raises(db_session: AsyncSession) -> None:
    user = await make_user(db_session)
    await make_cycle(db_session)

    with pytest.raises(CartItemNotFoundError):
        await CartService(db_session).remove_item(user.id, uuid.uuid4())


async def test_cart_items_carry_slug_and_primary_image(db_session: AsyncSession) -> None:
    user = await make_user(db_session)
    await make_cycle(db_session)
    product = await make_product(db_session, slug="rose-serum")
    await make_product_image(db_session, product, url="secondary.jpg", sort_order=1)
    await make_product_image(db_session, product, url="primary.jpg", sort_order=2, is_primary=True)

    response = await CartService(db_session).add_item(user.id, variant_id(product), 1)

    assert response.items[0].product_slug == "rose-serum"
    assert response.items[0].product_image_url == "primary.jpg"


async def test_cart_item_image_is_none_for_product_without_images(
    db_session: AsyncSession,
) -> None:
    user = await make_user(db_session)
    await make_cycle(db_session)
    product = await make_product(db_session)

    response = await CartService(db_session).add_item(user.id, variant_id(product), 1)

    assert response.items[0].product_image_url is None


async def test_set_item_quantity_without_active_cycle_raises_no_active_cycle(
    db_session: AsyncSession,
) -> None:
    """Regression: this used to surface as cart_item_not_found, hiding the real cause."""
    user = await make_user(db_session)
    product = await make_product(db_session)

    with pytest.raises(NoActiveCycleError):
        await CartService(db_session).set_item_quantity(user.id, variant_id(product), 2)


async def test_add_item_clamps_the_running_quantity_to_the_ceiling(
    db_session: AsyncSession,
) -> None:
    """The per-request limit is a schema rule; without a clamp here it would only cost an
    attacker a few more presses to check out a quantity the order endpoints refuse."""
    user = await make_user(db_session)
    await make_cycle(db_session)
    product = await make_product(db_session)
    service = CartService(db_session)

    await service.add_item(user.id, variant_id(product), MAX_ITEM_QUANTITY)
    response = await service.add_item(user.id, variant_id(product), 5)

    assert response.items[0].quantity == MAX_ITEM_QUANTITY


async def test_a_discontinued_product_drops_out_of_the_cart(db_session: AsyncSession) -> None:
    """Soft-deleting is how the owner takes something off sale. Adding a deleted product
    is already refused; a line already in the cart used to survive the whole way into an
    order, which is the one place the refusal actually matters."""
    user = await make_user(db_session)
    await make_cycle(db_session)
    live = await make_product(db_session, slug="live", price_cents=1000)
    gone = await make_product(db_session, slug="gone", price_cents=5000)
    service = CartService(db_session)

    await service.add_item(user.id, variant_id(live), 1)
    await service.add_item(user.id, variant_id(gone), 1)
    gone.deleted_at = datetime.now(UTC)
    await db_session.flush()

    response = await service.get_cart(user.id)

    assert [item.product_slug for item in response.items] == ["live"]
    assert response.total_cents == 1000


async def test_concurrent_add_item_creates_one_cart(db_session: AsyncSession) -> None:
    """Два «в корзину» подряд — это два параллельных запроса на одного покупателя.

    UNIQUE(user_id, cycle_id) означает, что корзину создаст только один из них; второй
    обязан подобрать уже созданную, а не упасть пятисоткой на законном действии.

    Барьер держит оба запроса до того момента, когда каждый уже убедился, что корзины
    нет: без него планировщик обычно успевает провести их по очереди, и гонки не выходит.
    """
    user = await make_user(db_session)
    cycle = await make_cycle(db_session)
    first_product = await make_product(db_session, slug="p-1")
    second_product = await make_product(db_session, slug="p-2")
    # Read before the commit expires them: the tasks below run in sessions of their own,
    # and a lazy refresh from this one inside them is a different event loop.
    first_variant = variant_id(first_product)
    second_variant = variant_id(second_product)
    await db_session.commit()

    barrier = asyncio.Barrier(2)

    async def add(variant: uuid.UUID) -> None:
        async with async_session() as session:
            service = CartService(session)
            await service._find_cart(user.id, cycle.id)
            await barrier.wait()
            await service.add_item(user.id, variant, 1)
            await session.commit()

    await asyncio.gather(add(first_variant), add(second_variant))

    carts = (await db_session.execute(select(Cart).where(Cart.user_id == user.id))).scalars().all()
    assert len(carts) == 1
    cart = await CartService(db_session).get_cart(user.id)
    assert {item.product_id for item in cart.items} == {first_product.id, second_product.id}


async def test_two_simultaneous_adds_of_one_product_merge_into_one_line(
    db_session: AsyncSession,
) -> None:
    """(cart_id, product_id) is UNIQUE, and a double press on "в корзину" is two requests.

    Both found no line and both inserted one; the loser surfaced as a 500 on an action the
    customer had every right to perform. It now lands on the row the winner committed and
    increments it, the way `_find_or_create_cart` already handled the same race one level up.
    """
    user = await make_user(db_session)
    await make_cycle(db_session)
    other = await make_product(db_session)
    product = await make_product(db_session)
    # The cart itself exists already, so this test is about the item row and nothing else.
    await CartService(db_session).add_item(user.id, variant_id(other), 1)
    # Read before the commit expires the product: the two tasks below run in sessions of
    # their own, and a lazy refresh from this one inside them is a different event loop.
    contested = variant_id(product)
    product_id = product.id
    await db_session.commit()

    loser_started = asyncio.Event()

    async def winner() -> None:
        async with async_session() as session:
            await CartService(session).add_item(user.id, contested, 1)
            await loser_started.wait()
            await asyncio.sleep(0.3)
            await session.commit()

    async def loser() -> None:
        async with async_session() as session:
            loser_started.set()
            await CartService(session).add_item(user.id, contested, 1)
            await session.commit()

    await asyncio.gather(winner(), loser())

    cart = await CartService(db_session).get_cart(user.id)
    lines = {item.product_id: item.quantity for item in cart.items}
    assert lines[product_id] == 2


async def test_cart_line_carries_the_catalog_labels(db_session: AsyncSession) -> None:
    """Brand, category and volume ride along so the cart draws the same row an order does.

    Read live from the catalog rather than copied anywhere: nothing on a cart line is a
    snapshot, and a product with no category must still produce a line.
    """
    user = await make_user(db_session)
    await make_cycle(db_session)
    category = await make_category(db_session, name="Тонеры")
    labelled = await make_product(
        db_session,
        name="A Toner",
        brand="Round lab",
        volume_ml=500,
        category_id=category.id,
    )
    bare = await make_product(db_session, name="B Nothing")

    service = CartService(db_session)
    await service.add_item(user.id, variant_id(labelled), 1)
    cart = await service.add_item(user.id, variant_id(bare), 1)

    lines = {item.product_id: item for item in cart.items}
    assert lines[labelled.id].product_brand == "Round lab"
    assert lines[labelled.id].product_category_name == "Тонеры"
    assert lines[labelled.id].product_volume_ml == 500
    assert lines[bare.id].product_category_name is None
    assert lines[bare.id].product_brand is None
