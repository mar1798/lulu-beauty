"""Moving cart lines between the cycle-less cart and a cycle's cart, in bulk.

The cycle-less cart (`cycle_id IS NULL`) holds gift certificates bought while no cycle is
open. It crosses a cycle boundary twice: a cycle opening adopts it, and a cycle closing
leaves the certificates of its carts in it. Both are one statement per step rather than a
loop over users, and neither commits: the caller owns the transaction.

Kept apart from `CartService` because `CyclesService` needs the adoption and `CartService`
already imports `CyclesService`.
"""

import uuid
from typing import Any

from sqlalchemy import Select, delete, func, literal, select, text, update
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.cart.models import Cart, CartItem
from app.catalog.models import Product, ProductKind


async def adopt_cycleless_carts(session: AsyncSession, cycle_id: uuid.UUID) -> None:
    """Pours every cycle-less cart into its owner's cart of the cycle that has just opened.

    A line present in both carts keeps the larger quantity, as `CartService.merge` does:
    the same variant can only be in both by a repeat, never by two separate wishes, so a
    sum would double it. The cycle-less carts are gone afterwards - `get_cart` only looks
    in the cart of the open cycle, so a certificate left behind would silently vanish.
    """
    has_cycle_cart = select(Cart.user_id).where(Cart.cycle_id == cycle_id)

    # The owner has no cart in the cycle yet: the cycle-less one simply becomes it.
    await session.execute(
        update(Cart)
        .where(Cart.cycle_id.is_(None), Cart.user_id.not_in(has_cycle_cart))
        .values(cycle_id=cycle_id)
        .execution_options(synchronize_session=False)
    )

    # Both exist: the lines of the cycle-less cart go into the cycle's one.
    source = Cart.__table__.alias("source_cart")
    target = Cart.__table__.alias("target_cart")
    lines = (
        select(
            func.gen_random_uuid(),
            target.c.id,
            CartItem.product_id,
            CartItem.variant_id,
            CartItem.quantity,
        )
        .join(source, source.c.id == CartItem.cart_id)
        .join(target, (target.c.user_id == source.c.user_id) & (target.c.cycle_id == cycle_id))
        .where(source.c.cycle_id.is_(None))
    )
    await _upsert_lines(session, lines)

    await session.execute(
        delete(Cart).where(Cart.cycle_id.is_(None)).execution_options(synchronize_session=False)
    )


async def park_certificates(
    session: AsyncSession, user_by_cart: dict[uuid.UUID, uuid.UUID]
) -> None:
    """Moves the gift certificate lines of the given cycle carts into the cycle-less carts.

    Called as a cycle closes, before the rest of those carts is emptied. Goods have no
    cart to go to between cycles (they go to the wishlist); a certificate does, and the
    customer can check it out at any time. `user_by_cart` maps cart id to its owner.
    """
    cart_ids = list(user_by_cart)
    if not cart_ids:
        return

    certificate_lines = (
        select(Cart.user_id, CartItem.product_id, CartItem.variant_id, CartItem.quantity)
        .join(Cart, Cart.id == CartItem.cart_id)
        .join(Product, Product.id == CartItem.product_id)
        .where(
            CartItem.cart_id.in_(cart_ids),
            Product.kind == ProductKind.GIFT_CERTIFICATE,
            Product.deleted_at.is_(None),
        )
        .subquery()
    )

    # The cycle-less cart of every owner that has something to park. The partial unique
    # index is the arbiter: an owner who already has one just keeps it.
    owners = select(
        func.gen_random_uuid(), certificate_lines.c.user_id, literal(None, type_=Cart.cycle_id.type)
    ).distinct()
    await session.execute(
        pg_insert(Cart)
        .from_select(["id", "user_id", "cycle_id"], owners)
        .on_conflict_do_nothing(index_elements=["user_id"], index_where=text("cycle_id IS NULL"))
    )

    parked = Cart.__table__.alias("parked_cart")
    lines = select(
        func.gen_random_uuid(),
        parked.c.id,
        certificate_lines.c.product_id,
        certificate_lines.c.variant_id,
        certificate_lines.c.quantity,
    ).join(
        parked,
        (parked.c.user_id == certificate_lines.c.user_id) & parked.c.cycle_id.is_(None),
    )
    await _upsert_lines(session, lines)


async def _upsert_lines(session: AsyncSession, lines: Select[Any]) -> None:
    """Inserts (id, cart_id, product_id, variant_id, quantity) rows, the larger quantity
    winning where the cart already has the variant."""
    insert = pg_insert(CartItem).from_select(
        ["id", "cart_id", "product_id", "variant_id", "quantity"], lines
    )
    await session.execute(
        insert.on_conflict_do_update(
            index_elements=["cart_id", "variant_id"],
            set_={"quantity": func.greatest(CartItem.quantity, insert.excluded.quantity)},
        )
    )
