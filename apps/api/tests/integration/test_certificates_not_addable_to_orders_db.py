"""A certificate is bought through the cart only: adding it to a placed order is refused."""

import uuid

import pytest
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.models import Role
from app.cart.service import CartService
from app.catalog.results import FaceValueSpec
from app.catalog.service import ProductKindMismatchError, ProductService
from app.orders.models import Order
from app.orders.service import OrdersService
from tests.integration.factories import make_cycle, make_product, make_user, variant_id

pytestmark = pytest.mark.usefixtures("certificates_on_sale")

FACE = 500_000


async def _setup(session: AsyncSession) -> tuple[Order, uuid.UUID, uuid.UUID, uuid.UUID]:
    """A customer's order holding goods and a certificate; returns it, the customer's id,
    the certificate variant (also on the order) and a second, unordered certificate variant."""
    user = await make_user(session)
    await make_cycle(session)
    design = await ProductService(session).create_certificate(
        name="Сертификат",
        slug="gift",
        face_values=[
            FaceValueSpec(face_value_cents=FACE),
            FaceValueSpec(face_value_cents=FACE * 2),
        ],
    )
    goods = await make_product(session, price_cents=100_000)
    cart = CartService(session)
    await cart.add_item(user.id, variant_id(goods), 1)
    ordered, spare = design.live_variants[0], design.live_variants[1]
    await cart.add_item(user.id, ordered.id, 1)
    order = await OrdersService(session).checkout(user.id, note=None)
    return order, user.id, ordered.id, spare.id


def _snapshot(order: Order) -> tuple[int, int, list[tuple[uuid.UUID, int]]]:
    return order.total_cents, order.revision, [(i.id, i.quantity) for i in order.items]


async def test_customer_add_item_refuses_a_certificate_and_writes_nothing(
    db_session: AsyncSession,
) -> None:
    order, user_id, _, spare = await _setup(db_session)
    before = _snapshot(order)
    with pytest.raises(ProductKindMismatchError):
        await OrdersService(db_session).add_item(
            user_id, order.id, spare, 1, revision=order.revision
        )
    await db_session.refresh(order)
    assert _snapshot(order) == before


async def test_adding_one_more_of_a_certificate_already_in_the_order_is_refused_too(
    db_session: AsyncSession,
) -> None:
    order, user_id, ordered, _ = await _setup(db_session)
    before = _snapshot(order)
    with pytest.raises(ProductKindMismatchError):
        await OrdersService(db_session).add_item(
            user_id, order.id, ordered, 1, revision=order.revision
        )
    await db_session.refresh(order)
    assert _snapshot(order) == before


async def test_edit_preview_refuses_a_certificate(db_session: AsyncSession) -> None:
    order, user_id, _, spare = await _setup(db_session)
    with pytest.raises(ProductKindMismatchError):
        await OrdersService(db_session).preview_customer_edit(
            user_id,
            order.id,
            revision=order.revision,
            item_id=None,
            variant_id=spare,
            quantity=1,
        )


async def test_customer_add_item_still_takes_goods(db_session: AsyncSession) -> None:
    order, user_id, _, _ = await _setup(db_session)
    other = await make_product(db_session, name="Other", slug="other", price_cents=70_000)
    updated, _ = await OrdersService(db_session).add_item(
        user_id, order.id, variant_id(other), 2, revision=order.revision
    )
    assert len(updated.items) == 3


async def test_customer_may_change_the_quantity_of_a_certificate_line_in_the_order(
    db_session: AsyncSession,
) -> None:
    order, user_id, _, _ = await _setup(db_session)
    line = next(i for i in order.items if i.product_face_value_cents is not None)
    updated, _ = await OrdersService(db_session).set_item_quantity(
        user_id, order.id, line.id, 3, revision=order.revision
    )
    assert next(i for i in updated.items if i.id == line.id).quantity == 3


async def test_create_for_customer_refuses_the_whole_request_with_one_certificate(
    db_session: AsyncSession,
) -> None:
    order, user_id, _, spare = await _setup(db_session)
    admin = await make_user(db_session, role=Role.ADMIN)
    goods = await make_product(db_session, name="Other", slug="other")
    service = OrdersService(db_session)
    with pytest.raises(ProductKindMismatchError):
        await service.create_for_customer(
            admin.id,
            uuid.uuid4(),
            user_id,
            None,
            [(variant_id(goods), 1), (spare, 1)],
            None,
        )
    count = await db_session.scalar(select(func.count()).select_from(Order))
    assert count == 1


async def test_admin_edit_refuses_an_added_certificate_and_writes_nothing(
    db_session: AsyncSession,
) -> None:
    order, _, _, spare = await _setup(db_session)
    before = _snapshot(order)
    kept = {i.id: i.quantity for i in order.items}
    with pytest.raises(ProductKindMismatchError):
        await OrdersService(db_session).edit_by_admin(order.id, order.revision, kept, [(spare, 1)])
    await db_session.refresh(order)
    assert _snapshot(order) == before


async def test_admin_edit_refuses_a_batch_where_one_added_line_is_a_certificate(
    db_session: AsyncSession,
) -> None:
    order, _, _, spare = await _setup(db_session)
    goods = await make_product(db_session, name="Other", slug="other")
    before = _snapshot(order)
    kept = {i.id: i.quantity for i in order.items}
    with pytest.raises(ProductKindMismatchError):
        await OrdersService(db_session).edit_by_admin(
            order.id, order.revision, kept, [(variant_id(goods), 1), (spare, 1)]
        )
    await db_session.refresh(order)
    assert _snapshot(order) == before


async def test_admin_edit_keeps_and_requantifies_a_certificate_line(
    db_session: AsyncSession,
) -> None:
    order, _, _, _ = await _setup(db_session)
    kept = {
        i.id: (4 if i.product_face_value_cents is not None else i.quantity) for i in order.items
    }
    updated, edit = await OrdersService(db_session).edit_by_admin(
        order.id, order.revision, kept, []
    )
    assert edit is not None
    assert next(i for i in updated.items if i.product_face_value_cents is not None).quantity == 4


async def test_admin_edit_still_adds_goods(db_session: AsyncSession) -> None:
    order, _, _, _ = await _setup(db_session)
    goods = await make_product(db_session, name="Other", slug="other")
    kept = {i.id: i.quantity for i in order.items}
    updated, _ = await OrdersService(db_session).edit_by_admin(
        order.id, order.revision, kept, [(variant_id(goods), 1)]
    )
    assert len(updated.items) == 3
