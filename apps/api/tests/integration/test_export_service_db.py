from datetime import UTC, datetime, timedelta
from io import BytesIO

import pytest
from openpyxl import load_workbook
from sqlalchemy import delete
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.models import User
from app.cart.service import CartService
from app.catalog.labels import product_label
from app.catalog.models import Product
from app.catalog.results import FaceValueSpec
from app.catalog.service import ProductService
from app.export.service import CERTIFICATE_MARK, ExportService
from app.orders.models import OrderStatus
from app.orders.service import OrdersService
from tests.integration.factories import make_cycle, make_product, make_user, variant_id


async def _place_order(session: AsyncSession, user_id, product: Product, quantity: int):  # type: ignore[no-untyped-def]
    """Заявка на единственный объём этого товара — корзина адресуется вариантом."""
    await CartService(session).add_item(user_id, variant_id(product), quantity)
    return await OrdersService(session).checkout(user_id, note="комментарий")


async def test_export_rows_sum_one_product_across_orders(db_session: AsyncSession) -> None:
    """Строка выгрузки — это товар, а не позиция заявки: количество складывается."""
    first_user = await make_user(db_session)
    second_user = await make_user(db_session)
    await make_cycle(db_session)
    krem = await make_product(db_session, name="Крем", slug="krem", price_cents=15000, brand="Lulu")
    tonik = await make_product(db_session, name="Тоник", slug="tonik", price_cents=5000)

    order = await _place_order(db_session, first_user.id, krem, 2)
    await OrdersService(db_session).add_item(first_user.id, order.id, variant_id(tonik), 3)
    await _place_order(db_session, second_user.id, krem, 4)

    rows = await ExportService(db_session)._export_rows(None)

    assert len(rows) == 2
    by_name = {row.product_name: row for row in rows}
    assert by_name["Крем"].quantity == 6
    assert by_name["Крем"].brand == "Lulu"
    assert by_name["Крем"].unit_price_cents == 15000
    assert by_name["Крем"].total_cents == 6 * 15000
    # Бренд не проставлен — в лист уходит прочерк, а не пустая ячейка.
    assert by_name["Тоник"].brand == "-"
    assert by_name["Тоник"].quantity == 3


async def test_export_rows_split_one_product_by_its_snapshotted_price(
    db_session: AsyncSession,
) -> None:
    """Цена в позиции — снимок: заявки по разным ценам остаются разными строками."""
    user = await make_user(db_session)
    await make_cycle(db_session)
    product = await make_product(db_session, name="Крем", slug="krem", price_cents=15000)

    await _place_order(db_session, user.id, product, 2)
    # Цена живёт на варианте — на товаре она производная, и checkout снимает её оттуда.
    product.live_variants[0].price_cents = 20000
    await db_session.flush()
    await _place_order(db_session, user.id, product, 1)

    rows = await ExportService(db_session)._export_rows(None)

    assert {(row.unit_price_cents, row.quantity) for row in rows} == {(15000, 2), (20000, 1)}


async def test_export_rows_without_prices_merge_the_same_product_back_together(
    db_session: AsyncSession,
) -> None:
    """Без цен разбивать по цене нечем: две одинаковые с виду строки читались бы как баг."""
    user = await make_user(db_session)
    await make_cycle(db_session)
    product = await make_product(db_session, name="Крем", slug="krem", price_cents=15000)

    await _place_order(db_session, user.id, product, 2)
    # Цена живёт на варианте — на товаре она производная, и checkout снимает её оттуда.
    product.live_variants[0].price_cents = 20000
    await db_session.flush()
    await _place_order(db_session, user.id, product, 1)

    rows = await ExportService(db_session)._export_rows(None, include_prices=False)

    assert len(rows) == 1
    assert rows[0].quantity == 3
    # Цена в лист не пойдёт, поэтому и не выдумывается — одна из двух реальных была бы враньём.
    assert rows[0].unit_price_cents == 0


async def test_export_rows_can_be_scoped_to_a_cycle_and_a_status(
    db_session: AsyncSession,
) -> None:
    user = await make_user(db_session)
    product = await make_product(db_session, price_cents=1000)

    old_cycle = await make_cycle(db_session, deadline_at=datetime.now(UTC) + timedelta(hours=1))
    await _place_order(db_session, user.id, product, 5)

    # Новый сбор перекрывает старый: get_active_cycle берёт ближайший дедлайн.
    old_cycle.deadline_at = datetime.now(UTC) - timedelta(seconds=1)
    new_cycle = await make_cycle(db_session, deadline_at=datetime.now(UTC) + timedelta(days=1))
    newer_order = await _place_order(db_session, user.id, product, 2)
    await db_session.flush()

    service = ExportService(db_session)

    everything = await service._export_rows(None)
    assert [row.quantity for row in everything] == [7]

    scoped = await service._export_rows(new_cycle.id)
    assert [row.quantity for row in scoped] == [2]

    # Отменённая заявка не должна попадать в лист закупки.
    newer_order.status = OrderStatus.CANCELLED_BY_CUSTOMER
    await db_session.flush()

    pending = await service._export_rows(None, OrderStatus.PENDING)
    assert [row.quantity for row in pending] == [5]
    cancelled = await service._export_rows(None, OrderStatus.CANCELLED_BY_CUSTOMER)
    assert [row.quantity for row in cancelled] == [2]


async def test_deleting_a_customer_takes_their_orders_out_of_the_export(
    db_session: AsyncSession,
) -> None:
    """Осиротевших заявок не бывает: orders.user_id каскадный.

    Покупателя в листе закупки уже нет, но заявки он всё ещё уносит с собой — если
    каскад когда-нибудь станет SET NULL, строки останутся висеть в закупке без заявки,
    и упасть должно здесь.
    """
    user = await make_user(db_session)
    await make_cycle(db_session)
    product = await make_product(db_session)
    await _place_order(db_session, user.id, product, 1)
    assert len(await ExportService(db_session)._export_rows(None)) == 1

    await db_session.execute(delete(User).where(User.id == user.id))

    assert await ExportService(db_session)._export_rows(None) == []


async def test_checklist_rows_leave_cancelled_orders_out(db_session: AsyncSession) -> None:
    """The checklist has no status filter, so a withdrawn request must not reach it."""
    first_user = await make_user(db_session)
    second_user = await make_user(db_session)
    cycle = await make_cycle(db_session)
    product = await make_product(db_session, price_cents=1000)

    await _place_order(db_session, first_user.id, product, 2)
    withdrawn = await _place_order(db_session, second_user.id, product, 5)
    withdrawn.status = OrderStatus.CANCELLED_BY_OWNER
    await db_session.flush()

    rows = await ExportService(db_session).checklist_rows(cycle.id)

    assert [(row.quantity, row.unit_price_cents) for row in rows] == [(2, 1000)]
    # The checklist links each row to the product page by its live slug.
    assert rows[0].product_slug == product.slug


@pytest.mark.usefixtures("certificates_on_sale")
async def test_the_order_sheet_marks_a_certificate_line_and_leaves_goods_alone(
    db_session: AsyncSession,
) -> None:
    face = 500_000
    user = await make_user(db_session)
    cycle = await make_cycle(db_session)
    design = await ProductService(db_session).create_certificate(
        name="Весна", slug="gift", face_values=[FaceValueSpec(face_value_cents=face)]
    )
    branded = await make_product(
        db_session, name="Serum", slug="serum", price_cents=100_000, brand="Brand"
    )
    brandless = await make_product(db_session, name="Шампунь", slug="shampoo", price_cents=50_000)
    cart = CartService(db_session)
    await cart.add_item(user.id, variant_id(branded), 2)
    await cart.add_item(user.id, variant_id(brandless), 1)
    await cart.add_item(user.id, design.live_variants[0].id, 3)
    await OrdersService(db_session).checkout(user.id, note=None)
    label = product_label("Весна", None, None, face)

    content, _ = await ExportService(db_session).export_orders(cycle.id)

    rows = list(load_workbook(BytesIO(content)).active.iter_rows(values_only=True))  # type: ignore[union-attr]
    body = rows[1:-1]
    by_name = {row[0]: row for row in body}
    assert by_name["Serum"][1:] == ("Brand", 2, 1000.0, 2000.0)
    assert by_name["Шампунь"][1:] == ("-", 1, 500.0, 500.0)
    assert by_name[label][1:] == (CERTIFICATE_MARK, 3, 5000.0, 15000.0)
    # Certificate lines go last, as a group, even though "Весна" sorts before "Шампунь".
    assert body[-1][0] == label
    assert rows[-1][4] == 2000.0 + 500.0 + 15000.0

    content, _ = await ExportService(db_session).export_orders(cycle.id, include_prices=False)

    rows = list(load_workbook(BytesIO(content)).active.iter_rows(values_only=True))  # type: ignore[union-attr]
    body = rows[1:-1]
    assert body[-1] == (label, CERTIFICATE_MARK, 3)
    assert {row[0]: row for row in body}["Serum"] == ("Serum", "Brand", 2)
