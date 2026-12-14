import uuid
from datetime import UTC, datetime
from unittest.mock import MagicMock

import pytest

from app.auth.models import User
from app.certificates.models import OrderCertificateStatus
from app.certificates.redemption import AppliedCertificate
from app.common.limits import MAX_WISHLIST_ITEMS
from app.cycles.models import OrderCycle
from app.money import format_price
from app.orders.models import DiscountKind, Order, OrderItem, OrderStatus
from app.orders.service import DiscountLoss, OrderItemDrop, OrderPriceChange
from app.telegram import messages
from app.wanted.models import WantedProduct


def _normalize(text: str) -> str:
    """ru-RU grouping uses U+00A0; tests compare against a plain space."""
    return text.replace(" ", " ")


def _order(
    *,
    status: OrderStatus = OrderStatus.PENDING,
    total_cents: int = 125_000,
    items: int = 1,
    note: str | None = None,
) -> Order:
    order = Order(
        id=uuid.UUID("a1b2c3d4-0000-0000-0000-000000000000"),
        user_id=uuid.uuid4(),
        cycle_id=uuid.uuid4(),
        status=status,
        total_cents=total_cents,
        note=note,
    )
    order.items = [
        OrderItem(
            product_name=f"Товар {index}",
            product_slug=f"tovar-{index}",
            product_image_url=None,
            product_price_cents=1000,
            quantity=1,
        )
        for index in range(items)
    ]
    return order


def test_format_price_matches_the_sites_price_atom() -> None:
    # packages/widgets/src/atoms/price says "1 250 сом" / "19,99 сом"; two renderings of
    # the same number in the same shop must not disagree.
    assert _normalize(messages.format_price(125_000)) == "1 250 сом"
    assert _normalize(messages.format_price(1900)) == "19 сом"
    assert _normalize(messages.format_price(1999)) == "19,99 сом"
    assert _normalize(messages.format_price(0)) == "0 сом"


def test_plural_covers_the_teens_exception() -> None:
    assert messages.plural(1, "позиция", "позиции", "позиций") == "позиция"
    assert messages.plural(3, "позиция", "позиции", "позиций") == "позиции"
    assert messages.plural(5, "позиция", "позиции", "позиций") == "позиций"
    # 11 ends in 1 and 12 ends in 2, but both take the "many" form.
    assert messages.plural(11, "позиция", "позиции", "позиций") == "позиций"
    assert messages.plural(12, "позиция", "позиции", "позиций") == "позиций"
    assert messages.plural(21, "позиция", "позиции", "позиций") == "позиция"


def test_cycle_title_falls_back_to_the_deadline_when_unlabelled() -> None:
    labelled = OrderCycle(deadline_at=datetime(2030, 6, 12, 14, tzinfo=UTC), label="Июнь")
    unlabelled = OrderCycle(deadline_at=datetime(2030, 6, 12, 14, tzinfo=UTC), label=None)

    assert messages.cycle_title(labelled) == "«Июнь»"
    assert "2030" in messages.cycle_title(unlabelled)


def test_cycle_mention_says_nothing_about_an_unlabelled_cycle() -> None:
    """Дедлайн у этих сообщений стоит рядом, и подстановка его же вместо названия
    давала «сбор от 12.06.2030 в 20:00 закрывается 12.06.2030 в 20:00»."""
    labelled = OrderCycle(deadline_at=datetime(2030, 6, 12, 14, tzinfo=UTC), label="Июнь")
    unlabelled = OrderCycle(deadline_at=datetime(2030, 6, 12, 14, tzinfo=UTC), label=None)

    assert messages.cycle_mention(labelled) == " «Июнь»"
    assert messages.cycle_mention(unlabelled) == ""
    # Дата в сообщении ровно одна — та, что названа сроком.
    text = messages.cart_last_chance(unlabelled)
    assert text.count(messages.format_deadline(unlabelled.deadline_at)) == 1


def test_order_status_changed_says_nothing_about_the_customers_own_cancellation() -> None:
    """Про свою же отмену покупателю сообщать нечего — он её и сделал."""
    assert messages.order_status_changed(_order(status=OrderStatus.CANCELLED_BY_CUSTOMER)) is None
    assert messages.order_status_changed(_order(status=OrderStatus.READY)) is not None


def test_order_status_changed_announces_the_owner_taking_a_cancellation_back() -> None:
    """PENDING приходит только от владельца: покупатель уже получил «отменена
    владельцем», и без этой строки заявка воскресала бы у него молча."""
    assert messages.order_status_changed(_order(status=OrderStatus.PENDING)) is not None


def test_order_status_changed_thanks_the_customer_once_the_order_is_handed_over() -> None:
    """После выдачи — благодарность владельца целиком, а не строка статуса."""
    text = messages.order_status_changed(_order(status=OrderStatus.COMPLETED))

    assert text == messages.order_completed(_order(status=OrderStatus.COMPLETED))
    assert text.startswith("Привет!😇\nЗаявка #a1b2c3d4 выдана.\n\n")
    assert text.endswith("С любовью, Sululu💞")


def test_owner_message_names_the_order_and_keeps_the_text_as_written() -> None:
    """Номер заявки — чтобы покупатель с двумя заявками не гадал, о какой речь; текст
    владельца — как есть, без экранирования: бот шлёт обычный текст, не HTML."""
    order_id = uuid.UUID("a1b2c3d4-0000-0000-0000-000000000000")

    text = messages.owner_message(messages.order_reference(order_id), "Крем <50 мл> закончился")

    assert "#a1b2c3d4" in text
    assert "Крем <50 мл> закончился" in text
    assert "Ответьте на это сообщение или напишите в Instagram" in text


def test_customer_reply_header_names_the_order_only_when_there_is_one() -> None:
    """Из меню пишут магазину вообще — шапка без номера, а не «по заявке -»."""
    customer = MagicMock()
    customer.name, customer.phone = "Айсулуу", "+996555000111"

    assert "#a1b2c3d4" in messages.customer_reply_for_owner("#a1b2c3d4", customer)
    general = messages.customer_reply_for_owner(None, customer)
    assert "заявк" not in general
    assert "+996555000111" in general


def test_order_deleted_stays_silent_on_what_was_already_finished() -> None:
    """Выданную заявку человек забрал, отменённую — списал; и то и другое он уже
    перестал ждать, а вот исчезнувшая PENDING без объяснения выглядит потерей."""
    order_id = uuid.UUID("a1b2c3d4-0000-0000-0000-000000000000")

    assert messages.order_deleted(order_id, OrderStatus.COMPLETED) is None
    assert messages.order_deleted(order_id, OrderStatus.CANCELLED_BY_CUSTOMER) is None
    for status in (OrderStatus.PENDING, OrderStatus.CONFIRMED, OrderStatus.READY):
        text = messages.order_deleted(order_id, status)
        assert text is not None
        assert "#a1b2c3d4" in text


def test_order_item_repriced_names_both_prices_and_the_new_total() -> None:
    """Одна новая цена ни о чём не говорит: человек помнит сумму заявки, а не цену
    строки, и «стало 1 400» без «было 1 200» ему не с чем сравнить."""
    order_id = uuid.UUID("a1b2c3d4-0000-0000-0000-000000000000")

    text = messages.order_item_repriced(order_id, "Rose Serum", 120_000, 140_000, 280_000)

    assert "#a1b2c3d4" in text
    assert "Rose Serum" in text
    assert "выросла" in text
    assert messages.format_price(120_000) in text
    assert messages.format_price(140_000) in text
    assert messages.format_price(280_000) in text
    assert "снизилась" in messages.order_item_repriced(order_id, "X", 140_000, 120_000, 240_000)


def _price_change(
    order_id: uuid.UUID, total_cents: int, volume_ml: int | None = None
) -> OrderPriceChange:
    return OrderPriceChange(
        order_id=order_id,
        user_id=uuid.uuid4(),
        product_name="Rose Serum",
        product_volume_ml=volume_ml,
        product_shade=None,
        product_face_value_cents=None,
        old_price_cents=120_000,
        new_price_cents=140_000,
        total_cents=total_cents,
    )


def test_orders_repriced_keeps_the_single_order_wording() -> None:
    order_id = uuid.UUID("a1b2c3d4-0000-0000-0000-000000000000")

    assert messages.orders_repriced([_price_change(order_id, 280_000)]) == (
        messages.order_item_repriced(order_id, "Rose Serum", 120_000, 140_000, 280_000)
    )


def test_orders_repriced_names_every_affected_order_in_one_text() -> None:
    """Товар лежит в нескольких неподтверждённых заявках одного человека — это норма, и
    новость про каждую обязана дойти. Telegram принимает примерно одно сообщение в
    секунду на чат, поэтому это одно сообщение, а не по одному на заявку."""
    first = uuid.UUID("a1b2c3d4-0000-0000-0000-000000000000")
    second = uuid.UUID("b2c3d4e5-0000-0000-0000-000000000000")

    text = messages.orders_repriced([_price_change(first, 280_000), _price_change(second, 420_000)])

    assert "#a1b2c3d4" in text
    assert "#b2c3d4e5" in text
    assert messages.format_price(280_000) in text
    assert messages.format_price(420_000) in text
    assert text.count("выросла") == 2


def _drop(
    order_id: uuid.UUID,
    *,
    is_cancelled: bool,
    name: str = "Rose Serum",
    volume_ml: int | None = None,
) -> OrderItemDrop:
    return OrderItemDrop(
        order_id=order_id,
        user_id=uuid.uuid4(),
        product_name=name,
        product_volume_ml=volume_ml,
        product_shade=None,
        product_face_value_cents=None,
        total_cents=50_000,
        is_cancelled=is_cancelled,
    )


def test_orders_items_dropped_keeps_the_single_order_wording() -> None:
    order_id = uuid.UUID("a1b2c3d4-0000-0000-0000-000000000000")

    assert messages.orders_items_dropped([_drop(order_id, is_cancelled=False)]) == (
        messages.order_item_removed(order_id, "Rose Serum", 50_000)
    )
    assert messages.orders_items_dropped([_drop(order_id, is_cancelled=True)]) == (
        messages.order_cancelled_last_item_removed(order_id, "Rose Serum")
    )


def test_orders_items_dropped_folds_several_orders_into_one_text() -> None:
    """И несколько строк одной заявки — в одну строчку сообщения: заявка лишилась товаров
    один раз, а не по разу на товар."""
    first = uuid.UUID("a1b2c3d4-0000-0000-0000-000000000000")
    second = uuid.UUID("b2c3d4e5-0000-0000-0000-000000000000")

    text = messages.orders_items_dropped(
        [
            _drop(first, is_cancelled=False, name="Rose Serum"),
            _drop(first, is_cancelled=False, name="Toner"),
            _drop(second, is_cancelled=True, name="Rose Serum"),
        ]
    )

    assert "2 ваших заявки" in text
    assert text.count("#a1b2c3d4") == 1
    assert "Rose Serum, Toner" in text
    assert "отменена" in text
    assert len(text.splitlines()) == 3


def test_notifications_name_the_volume_a_line_was_for() -> None:
    """У товара, который продаётся в 30 и 50 мл, одно название не называет ничего.

    Заявка может держать оба объёма сразу, и без объёма человек получал два сообщения
    про «Rose Serum» с разными числами — читается это как ошибка магазина.
    """
    first = uuid.UUID("a1b2c3d4-0000-0000-0000-000000000000")
    second = uuid.UUID("b2c3d4e5-0000-0000-0000-000000000000")

    repriced = messages.orders_repriced(
        [_price_change(first, 280_000, volume_ml=30), _price_change(second, 420_000, volume_ml=50)]
    )
    assert "Rose Serum, 30 мл" in repriced
    assert "Rose Serum, 50 мл" in repriced

    dropped = messages.orders_items_dropped([_drop(first, is_cancelled=False, volume_ml=30)])
    assert "Rose Serum, 30 мл" in dropped


def test_notifications_leave_a_volumeless_product_alone() -> None:
    """У патчей и тканевых масок объёма нет, и приписывать им «, None мл» нечего."""
    order_id = uuid.UUID("a1b2c3d4-0000-0000-0000-000000000000")

    assert messages.orders_repriced([_price_change(order_id, 280_000)]) == (
        messages.order_item_repriced(order_id, "Rose Serum", 120_000, 140_000, 280_000)
    )


def test_order_item_removed_is_not_the_cancellation_text() -> None:
    """Убрать одну строку из трёх и отменить заявку целиком — разные новости, и «сумма
    заявки теперь 0» вместо второй из них не описывает случившегося."""
    order_id = uuid.UUID("a1b2c3d4-0000-0000-0000-000000000000")

    removed = messages.order_item_removed(order_id, "Rose Serum", 50_000)
    cancelled = messages.order_cancelled_last_item_removed(order_id, "Rose Serum")

    assert messages.format_price(50_000) in removed
    assert "отменена" not in removed
    assert "отменена" in cancelled
    assert "Rose Serum" in cancelled


def test_cart_last_chance_is_not_the_day_ahead_reminder_again() -> None:
    deadline = datetime(2030, 6, 12, 14, tzinfo=UTC)
    cycle = OrderCycle(deadline_at=deadline, label="Июнь")

    first = messages.cart_reminder(cycle)
    last = messages.cart_last_chance(cycle)

    assert first != last
    assert "Последний шанс" in last
    # Обе даты — в локальной зоне магазина, а не в UTC.
    assert messages.format_deadline(deadline) in last


def test_cart_moved_to_wishlist_counts_in_russian_and_owns_up_to_the_overflow() -> None:
    saved_only = messages.cart_moved_to_wishlist("«Июнь»", saved=2, dropped=0, certificates=0)
    with_overflow = messages.cart_moved_to_wishlist("«Июнь»", saved=1, dropped=5, certificates=0)

    assert "2 товара" in saved_only
    assert "избранном" in saved_only
    # Молчать о том, что часть корзины не влезла, — значит соврать про «сохранили».
    assert "не поместилось" not in saved_only
    assert "1 товар " in with_overflow
    assert f"5 товаров не поместилось - в избранном уже {MAX_WISHLIST_ITEMS}" in with_overflow


def test_cart_moved_to_wishlist_warns_only_a_mixed_cart_about_the_certificate() -> None:
    plain = messages.cart_moved_to_wishlist("«Июнь»", saved=2, dropped=0, certificates=0)
    mixed = messages.cart_moved_to_wishlist("«Июнь»", saved=2, dropped=0, certificates=1)

    assert plain == (
        "Сбор «Июнь» закрыт - заявку по нему вы не оформили\n"
        "Сохранили 2 товара из корзины в избранном: список дождётся следующего сбора"
    )
    assert mixed == (
        plain + "\nПодарочный сертификат в избранном не сохраняется - "
        "добавьте его в корзину в следующем сборе."
    )


def test_new_order_for_owner_carries_customer_total_and_note() -> None:
    customer = User(phone="+996700123456", name="Айгуль")
    cycle = OrderCycle(deadline_at=datetime(2030, 6, 12, tzinfo=UTC), label="Июнь")

    text = _normalize(messages.new_order_for_owner(_order(note="без пробников"), customer, cycle))

    assert "Айгуль" in text
    assert "+996700123456" in text
    assert "«Июнь»" in text
    assert "1 250 сом" in text
    assert "без пробников" in text


def test_new_order_for_owner_survives_a_missing_customer_and_cycle() -> None:
    text = messages.new_order_for_owner(_order(), None, None)

    assert "-" in text


def test_new_order_for_owner_says_it_came_from_the_admin_panel() -> None:
    order = _order()
    assert "админке" not in messages.new_order_for_owner(order, None, None)

    order.created_by_id = uuid.uuid4()
    admin = User(phone="+996700000001", name="Мария")
    assert "Оформлена в админке: Мария" in messages.new_order_for_owner(order, None, None, admin)
    # The creator's account gone: still says where the order came from, just not who.
    assert messages.new_order_for_owner(order, None, None).endswith("Оформлена в админке")


def test_order_created_for_customer_lists_the_order_and_what_can_be_done() -> None:
    order = _order(items=2, total_cents=2000)
    order.items[0].product_name = "Крем <SPF>"
    cycle = OrderCycle(deadline_at=datetime(2030, 6, 12, tzinfo=UTC), label="Июнь")

    open_text = messages.order_created_for_customer(order, cycle, is_open=True)
    closed_text = messages.order_created_for_customer(order, cycle, is_open=False)

    assert "Для вас оформлена заявка #a1b2c3d4 в сборе «Июнь»" in open_text
    assert "Крем &lt;SPF&gt;" in open_text
    assert "<b>20 сом</b>" in open_text
    assert "изменить состав заказа" in open_text
    assert "отменить на сайте" in closed_text
    assert "поменять" not in closed_text
    # Short dash in copy, never the long one.
    assert "—" not in open_text + closed_text


def test_order_edited_lists_the_new_composition_and_sum() -> None:
    order = _order(items=2, total_cents=2000)
    order.items[0].product_name = "Крем <SPF>"

    text = messages.order_edited(order)

    assert text.startswith("Заявка #a1b2c3d4 изменена")
    assert "Новый состав:" in text
    assert "2 позиции" in text
    assert "Крем &lt;SPF&gt;" in text
    assert "<b>20 сом</b>" in text
    # Only news: nothing is asked of the customer, no bill and no receipt.
    assert "реквизит" not in text
    assert "чек" not in text
    assert "—" not in text


def test_order_edited_names_the_discounts_it_took_off() -> None:
    from app.orders.models import DiscountKind
    from app.orders.service import LostDiscount

    order = _order(items=1, total_cents=1000)

    text = messages.order_edited(
        order,
        [
            LostDiscount(DiscountKind.PERCENT, 10),
            LostDiscount(DiscountKind.AMOUNT, 500, "Крем <SPF>", 50, None),
        ],
    )

    assert "Скидки сняты - они были даны на прежний состав:" in text
    assert "• 10% на всю заявку" in text
    assert "• 5 сом на Крем &lt;SPF&gt;, 50 мл" in text
    assert "—" not in text


def test_help_opens_with_the_cycle_and_explains_the_whole_order() -> None:
    """The help screen took over from four buttons; it has to answer what they did —
    the cycle's date first — and how an order goes from the cart to the receipt."""
    cycle = OrderCycle(deadline_at=datetime(2030, 6, 12, 14, tzinfo=UTC), label="Июнь")

    text = messages.help_text(cycle, None)

    assert text.startswith(messages.current_deadline(cycle))
    for word in ("корзин", "заявк", "счёт", "чек", "Instagram", messages.MENU_REPLY, "/menu"):
        assert word in text
    assert "—" not in text


def test_help_between_cycles_says_the_shop_is_closed() -> None:
    assert messages.help_text(None, None).startswith(messages.current_deadline(None))


def test_help_spells_the_site_out_when_its_buttons_cannot_be_sent() -> None:
    """On a host Telegram won't link to, the page buttons are missing — the address in
    words is then the only way to the site, and «кнопками ниже» would be a lie."""
    with_buttons = messages.help_text(None, None)
    without = messages.help_text(None, "http://localhost:3000")

    assert "кнопками ниже" in with_buttons
    assert "http://localhost:3000" in without
    assert "кнопками ниже" not in without


def test_current_deadline_between_cycles_is_not_an_error() -> None:
    assert "закрыт" in messages.current_deadline(None)


def test_cycle_deadline_changed_names_both_dates_and_the_direction() -> None:
    """Без прежнего срока сообщение неотличимо от обычного напоминания, а без
    направления («раньше»/«позже») человек не понимает, стало ли у него меньше времени."""
    cycle = OrderCycle(deadline_at=datetime(2030, 6, 10, 17, tzinfo=UTC), label="Июнь")

    text = messages.cycle_deadline_changed(cycle, datetime(2030, 6, 12, 17, tzinfo=UTC))

    assert "раньше" in text
    assert "10.06.2030" in text
    assert "12.06.2030" in text


def test_cycle_deadline_changed_does_not_hurry_a_postponed_cycle() -> None:
    cycle = OrderCycle(deadline_at=datetime(2030, 6, 14, 17, tzinfo=UTC), label="Июнь")

    text = messages.cycle_deadline_changed(cycle, datetime(2030, 6, 12, 17, tzinfo=UTC))

    assert "позже" in text
    assert "Успейте" not in text


def test_cycle_closed_for_customer_says_the_order_can_no_longer_be_changed() -> None:
    """Именно это и перестаёт работать на сайте в момент закрытия — иначе человек
    упирается в недоступные кнопки и считает их поломкой."""
    cycle = OrderCycle(deadline_at=datetime(2030, 6, 12, tzinfo=UTC), label="Июнь")

    text = messages.cycle_closed_for_customer(cycle)

    assert "«Июнь»" in text
    assert "нельзя" in text


def test_customer_cancellation_for_owner_tells_the_two_events_apart() -> None:
    """Отмена и возврат приходят одной цепочкой в один чат: если они читаются одинаково,
    владелец видит два сообщения об одной заявке и не знает, чем дело кончилось."""
    order = _order(status=OrderStatus.CANCELLED_BY_CUSTOMER)
    customer = User(name="Айгуль", phone="+996700112233")

    cancelled = messages.customer_cancellation_for_owner(order, customer, restored=False)
    restored = messages.customer_cancellation_for_owner(order, customer, restored=True)

    assert "отменена покупателем" in cancelled
    assert "возвращена покупателем" in restored
    assert "Айгуль" in cancelled and "+996700112233" in cancelled


def test_customer_cancellation_for_owner_survives_a_deleted_customer() -> None:
    """Как и `new_order_for_owner`: строка без покупателя лучше, чем упавшая задача."""
    text = messages.customer_cancellation_for_owner(
        _order(status=OrderStatus.CANCELLED_BY_CUSTOMER), None, restored=False
    )

    assert "Покупатель: -" in text


def _loss(before: int, after: int, *, line: bool = False) -> DiscountLoss:
    return DiscountLoss(
        product_name="Сыворотка",
        product_volume_ml=30,
        product_shade=None,
        product_face_value_cents=None,
        quantity_before=before,
        quantity_after=after,
        order_discount=(DiscountKind.PERCENT, 10),
        line_discount=(DiscountKind.AMOUNT, 50_000) if line else None,
    )


def test_discount_loss_for_owner_names_the_edit_and_what_came_off() -> None:
    """По сообщению владелец решает, давать ли скидку снова, - без админки: что сделал
    покупатель, какие скидки снялись и сколько теперь."""
    customer = User(name="Айгуль", phone="+996700112233")

    text = _normalize(messages.discount_loss_for_owner(_order(), customer, _loss(2, 3, line=True)))

    assert "изменена покупателем" in text
    assert "Айгуль, +996700112233" in text
    assert "Сыворотка" in text and "2 → 3 шт." in text
    assert "10% на всю заявку" in text
    assert "500 сом на Сыворотка" in text
    assert "Сумма теперь: 1 250 сом" in text


def test_discount_loss_for_owner_tells_an_added_line_from_a_removed_one() -> None:
    added = messages.discount_loss_for_owner(_order(), None, _loss(0, 2))
    removed = messages.discount_loss_for_owner(_order(), None, _loss(1, 0))

    assert "добавлен" in added and "(2 шт.)" in added
    assert "удалён" in removed
    assert "Покупатель: -" in removed


def test_order_cancelled_by_customer_says_who_and_the_way_back() -> None:
    """Это подтверждение его же нажатия: «вами» отличает его от отмены Sululu, а
    возврат назван, потому что отменить по ошибке легко."""
    order = _order(status=OrderStatus.CANCELLED_BY_CUSTOMER)

    text = messages.order_cancelled_by_customer(order)

    assert messages.order_reference(order.id) in text
    assert "отменена вами" in text
    assert "вернуть" in text
    assert "—" not in text


def test_consent_names_the_button_it_is_about() -> None:
    """Согласие фиксируется до нажатия, а не в ответ на него: аккаунт заводится ровно
    в тот момент, когда человек делится номером, — поэтому текст называет ту самую
    кнопку, о которой говорит.

    Проверяется и состав перечисленного: текст обещает ровно то, что действительно
    сохраняется в `users` — номер, имя и чат, — и врать этому списку нельзя.
    """
    assert messages.SHARE_CONTACT_BUTTON in messages.CONSENT
    assert "персональных данных" in messages.CONSENT
    assert all(word in messages.CONSENT for word in ("номер", "имя", "чат"))


def test_consent_carries_no_address_of_its_own() -> None:
    """Ссылка на политику — кнопка (`keyboards.privacy_link`), и адресом в тексте она
    быть не должна: на деве это `http://localhost:3000/privacy`, а на проде — хвост,
    который нельзя нажать."""
    assert "http" not in messages.CONSENT


def test_account_deleted_for_owner_names_the_orders_and_nobody_else() -> None:
    """Владельцу нужны номера заявок, чтобы найти их в админке. Имени и телефона в этом
    сообщении быть не может — их только что стёрли, в этом всё событие."""
    first = uuid.UUID("a1b2c3d4-0000-0000-0000-000000000000")
    second = uuid.UUID("b2c3d4e5-0000-0000-0000-000000000000")

    text = messages.account_deleted_for_owner([first, second])

    assert "удалил аккаунт" in text
    assert messages.order_reference(first) in text
    assert messages.order_reference(second) in text


def test_account_deleted_for_owner_agrees_with_itself_about_one_order() -> None:
    """Одна заявка — «Отменена заявка», не «Отменены заявки»: множественное число в
    сообщении об одной строке читается как потеря нескольких."""
    text = messages.account_deleted_for_owner([uuid.uuid4()])

    assert "Отменена заявка" in text


def test_stale_orders_for_owner_counts_and_asks_for_a_decision() -> None:
    """Напоминание, а не отчёт: владельцу нужно число и что с ним сделать."""
    cycle = OrderCycle(deadline_at=datetime(2030, 6, 12, 14, tzinfo=UTC), label="Июнь")

    text = messages.stale_orders_for_owner(cycle, 3)

    assert "«Июнь»" in text
    assert "3 заявки без ответа" in text
    assert "Подтвердите те" in text


def test_stale_orders_for_owner_names_a_cycle_without_a_label() -> None:
    """Просроченных сборов может накопиться несколько, и приходят они подряд.

    Срока в этом сообщении нет, поэтому `cycle_mention` оставлял от сбора без подписи
    пустоту: два «В сборе N заявок» подряд не различить и не найти в панели.
    """
    cycle = OrderCycle(deadline_at=datetime(2030, 6, 12, 14, tzinfo=UTC), label=None)

    text = messages.stale_orders_for_owner(cycle, 3)

    assert messages.format_deadline(cycle.deadline_at) in text


def test_stale_orders_for_owner_agrees_with_itself_about_one_order() -> None:
    """«1 заявки ждут» — это не по-русски, а читает его человек, а не парсер.

    Склоняется всё сообщение целиком: звать отменить «остальные» там, где заявка одна,
    — это просьба поискать то, чего нет.
    """
    cycle = OrderCycle(deadline_at=datetime(2030, 6, 12, 14, tzinfo=UTC), label="Июнь")

    text = messages.stale_orders_for_owner(cycle, 1)

    assert "1 заявка без ответа" in text
    assert "ждёт подтверждения" in text
    assert "Подтвердите её" in text
    assert "остальные" not in text


def test_order_confirmed_is_the_bill_with_every_line_and_the_requisites() -> None:
    order = _order(status=OrderStatus.CONFIRMED, total_cents=421_000, items=0)
    order.items = [
        OrderItem(
            product_name="Anua Gua Sha Cream",
            product_slug="anua",
            product_image_url=None,
            product_price_cents=176_000,
            product_volume_ml=80,
            quantity=1,
        ),
        OrderItem(
            product_name="Relief Cream Mist",
            product_slug="mist",
            product_image_url=None,
            product_price_cents=122_500,
            product_volume_ml=None,
            quantity=2,
        ),
    ]

    text = _normalize(messages.order_confirmed(order, first_cycle=False))

    assert "🛍2 позиции" in text
    # No thousands separator anywhere in the bill: "1760 сом", not "1 760 сом".
    assert "• Anua Gua Sha Cream, 80 мл - 1760 сом" in text
    # The line total, not the unit price: the customer adds these up against the total.
    assert "• Relief Cream Mist × 2 - 2450 сом" in text
    assert "Итого к оплате: <b>4210 сом</b>" in text
    assert text.count("<b>Sululu</b>") == 2
    assert messages.PAYMENT_DETAILS in text
    assert "отправьте сюда чек" in text


def test_order_confirmed_shows_what_the_certificate_paid_and_what_is_left() -> None:
    order = _order(status=OrderStatus.AWAITING_PAYMENT, total_cents=421_000, items=0)
    certificate = AppliedCertificate("GIFT-ABCD-EFGH", 100_000, OrderCertificateStatus.RESERVED)

    text = _normalize(messages.order_confirmed(order, first_cycle=False, certificate=certificate))

    assert "Итого: 4210 сом" in text
    assert "Оплачено сертификатом GIFT-ABCD-EFGH: 1000 сом" in text
    assert "К переводу: <b>3210 сом</b>" in text
    assert "Итого к оплате" not in text
    assert messages.PAYMENT_DETAILS in text


def test_order_confirmed_without_a_certificate_keeps_the_plain_total() -> None:
    order = _order(status=OrderStatus.AWAITING_PAYMENT, total_cents=421_000, items=0)

    text = _normalize(messages.order_confirmed(order, first_cycle=False))

    assert "Итого к оплате: <b>4210 сом</b>" in text
    assert "сертификатом" not in text


def test_payment_accepted_tells_a_fully_covered_order_it_was_paid_by_certificate() -> None:
    order = _order(status=OrderStatus.CONFIRMED, total_cents=100_000, items=0)
    certificate = AppliedCertificate("GIFT-ABCD-EFGH", 100_000, OrderCertificateStatus.USED)

    text = messages.payment_accepted(order, certificate, by_certificate=True)

    assert "оплачена сертификатом GIFT-ABCD-EFGH" in text
    assert "чек" not in text
    # The transition decides, not the amounts: a covering certificate on a payment made
    # some other way (the total fell after the bill) is a normal payment.
    assert "оплачена сертификатом" not in messages.payment_accepted(order, certificate)
    partial = AppliedCertificate("GIFT-ABCD-EFGH", 40_000, OrderCertificateStatus.USED)
    assert "оплачена сертификатом" not in messages.payment_accepted(order, partial)


def test_receipt_caption_asks_the_owner_to_check_the_sum_to_transfer() -> None:
    order = _order(status=OrderStatus.AWAITING_PAYMENT, total_cents=421_000, items=0)
    certificate = AppliedCertificate("GIFT-ABCD-EFGH", 100_000, OrderCertificateStatus.RESERVED)

    plain = _normalize(messages.receipt_for_owner(order, None))
    with_certificate = _normalize(messages.receipt_for_owner(order, None, certificate))

    assert "Сумма к оплате: 4 210 сом" in plain
    assert "Сумма к оплате: 3 210 сом" in with_certificate


def test_payment_rejection_names_the_sum_to_transfer() -> None:
    order = _order(status=OrderStatus.AWAITING_PAYMENT, total_cents=421_000, items=0)
    certificate = AppliedCertificate("GIFT-ABCD-EFGH", 100_000, OrderCertificateStatus.RESERVED)

    plain = _normalize(messages.payment_rejected(order))
    with_certificate = _normalize(messages.payment_rejected(order, certificate))

    assert "сумму (4 210 сом)" in plain
    assert "сумму (3 210 сом)" in with_certificate


def test_receipt_choice_button_shows_the_sum_to_transfer() -> None:
    order = _order(status=OrderStatus.AWAITING_PAYMENT, total_cents=421_000, items=0)
    certificate = AppliedCertificate("GIFT-ABCD-EFGH", 100_000, OrderCertificateStatus.RESERVED)

    assert _normalize(messages.receipt_order_choice(order)).endswith("- 4 210 сом")
    assert _normalize(messages.receipt_order_choice(order, certificate)).endswith("- 3 210 сом")


def test_order_confirmed_escapes_product_names_for_html() -> None:
    """The bill goes out with parse_mode=HTML; a name with "<" or "&" must not break it."""
    order = _order(status=OrderStatus.CONFIRMED, items=0)
    order.items = [
        OrderItem(
            product_name="Tom & Jerry <mist>",
            product_slug="mist",
            product_image_url=None,
            product_price_cents=50_000,
            product_volume_ml=None,
            quantity=1,
        )
    ]

    text = messages.order_confirmed(order, first_cycle=False)

    assert "• Tom &amp; Jerry &lt;mist&gt; - 500 сом" in text


def test_order_confirmed_greets_the_first_cycle_as_the_first_and_no_other() -> None:
    order = _order(status=OrderStatus.CONFIRMED)

    assert "первого сбора" in messages.order_confirmed(order, first_cycle=True)
    assert "перв" not in messages.order_confirmed(order, first_cycle=False)


def test_owner_message_without_an_order_or_a_text() -> None:
    """Ответ владельца в чате: заявки может не быть, а фото идёт копией следом."""
    text = messages.owner_message(None, None)

    assert text.startswith(messages.OWNER_MESSAGE_HEADER)
    assert "заявк" not in text
    assert "ниже" in text


def test_owner_message_answering_a_wish_says_so() -> None:
    """Ответ на пожелание: заявки нет, и без этих слов сообщение не к чему привязать."""
    text = messages.owner_message(None, "Привезём в следующий сбор", wish=True)

    assert text.startswith(f"{messages.OWNER_MESSAGE_HEADER} по вашему пожеланию:")
    assert "Привезём в следующий сбор" in text


def test_a_wish_for_the_owner_opens_with_the_title_the_reply_is_matched_by() -> None:
    wanted = WantedProduct(name="Айсулуу", phone="+996555000111", message="Крем с SPF")

    assert messages.wanted_product_for_owner(wanted).startswith(messages.WANTED_PRODUCT_TITLE)


def test_bill_strikes_through_a_discounted_line_and_names_the_order_discount() -> None:
    from app.orders.models import DiscountKind

    order = _order(status=OrderStatus.AWAITING_PAYMENT, items=2, total_cents=1600)
    order.items[0].discount_kind = DiscountKind.PERCENT
    order.items[0].discount_value = 20
    order.items[0].discount_note = "Брак"
    order.discount_kind = DiscountKind.AMOUNT
    order.discount_value = 200
    order.discount_note = "Постоянный <клиент>"

    text = messages.order_confirmed(order, first_cycle=False)

    assert "<s>10 сом</s> 8 сом (скидка 20% - Брак)" in text
    assert "Скидка на заказ (2 сом): -2 сом" in text
    assert "Причина: Постоянный &lt;клиент&gt;" in text
    assert "—" not in text


def test_order_discount_names_the_line_the_reason_and_the_sum_to_pay() -> None:
    from app.orders.models import DiscountKind
    from app.orders.service import DiscountChange

    order = _order(status=OrderStatus.AWAITING_PAYMENT, items=1, total_cents=900)
    item = order.items[0]
    item.id = uuid.uuid4()
    item.product_name = "Крем"
    change = DiscountChange(
        previous_total_cents=1000,
        previous_kind=None,
        previous_value=None,
        kind=DiscountKind.PERCENT,
        value=10,
        note="Помятая <коробка>",
    )

    text = messages.order_discount(order, item.id, change)

    assert text.startswith("🎁 Вам скидка 10% на Крем в заявке #a1b2c3d4")
    assert "Причина: Помятая &lt;коробка&gt;" in text
    # One sum, named as what to pay: the bill already went out.
    assert "К оплате: <s>10 сом</s> <b>9 сом</b>" in text
    assert text.count("9 сом") == 1
    assert "—" not in text


def test_order_discount_reason_alone_is_an_update_not_a_new_gift() -> None:
    from app.orders.models import DiscountKind
    from app.orders.service import DiscountChange

    order = _order(status=OrderStatus.PENDING, items=1, total_cents=900)
    change = DiscountChange(
        previous_total_cents=900,
        previous_kind=DiscountKind.AMOUNT,
        previous_value=100,
        kind=DiscountKind.AMOUNT,
        value=100,
        note="Акция",
    )

    text = messages.order_discount(order, None, change)

    assert text.startswith("Изменена причина скидки 1 сом по заявке #a1b2c3d4")
    assert "🎁" not in text
    assert "Сумма: <b>9 сом</b>" in text


@pytest.mark.parametrize(
    ("previous_value", "total_cents", "heading"),
    [
        # 20% → 10%: the customer now pays more, and is told so, without a gift box.
        (20, 900, "Скидка по заявке #a1b2c3d4 уменьшена: 20% → 10%"),
        (5, 700, "🎁 Скидка по заявке #a1b2c3d4 увеличена: 5% → 10%"),
        (15, 800, "Скидка по заявке #a1b2c3d4 изменена: 15% → 10%"),
    ],
)
def test_order_discount_says_which_way_a_changed_one_went(
    previous_value: int, total_cents: int, heading: str
) -> None:
    from app.orders.models import DiscountKind
    from app.orders.service import DiscountChange

    order = _order(status=OrderStatus.PENDING, items=1, total_cents=total_cents)
    change = DiscountChange(
        previous_total_cents=800,
        previous_kind=DiscountKind.PERCENT,
        previous_value=previous_value,
        kind=DiscountKind.PERCENT,
        value=10,
        note=None,
    )

    text = messages.order_discount(order, None, change)

    assert text.startswith(heading)
    assert heading.startswith("🎁") == ("🎁" in text)


def test_order_discount_removed_from_the_whole_order() -> None:
    from app.orders.models import DiscountKind
    from app.orders.service import DiscountChange

    order = _order(status=OrderStatus.PENDING, items=1, total_cents=1000)
    change = DiscountChange(
        previous_total_cents=900,
        previous_kind=DiscountKind.PERCENT,
        previous_value=10,
        kind=None,
        value=None,
        note=None,
    )

    text = messages.order_discount(order, None, change)

    assert text.startswith("Скидка 10% по заявке #a1b2c3d4 отменена")
    assert "Сумма: <s>9 сом</s> <b>10 сом</b>" in text
    # Nothing to pay yet in PENDING.
    assert "К оплате" not in text


def test_the_owner_closing_message_names_certificates_only_when_there_are_some() -> None:
    cycle = OrderCycle(deadline_at=datetime(2030, 6, 12, tzinfo=UTC), label="Июнь")

    plain = messages.cycle_closed_for_owner(cycle, 2, 100_000, 0)
    assert plain == (
        f"Сбор {messages.cycle_title(cycle)} закрыт.\n"
        "Заявок: 2\n"
        f"Сумма: {format_price(100_000)}\n"
        "Отменённые заявки в сумму не входят"
    )

    mixed = messages.cycle_closed_for_owner(cycle, 2, 100_000, 50_000)
    assert (
        f"\nВ том числе подарочные сертификаты: {format_price(50_000)} (закупать не нужно)\n"
        in mixed
    )
    assert "500 сом (закупать не нужно)" in _normalize(mixed)


def test_the_owner_closing_message_names_what_certificates_paid() -> None:
    cycle = OrderCycle(deadline_at=datetime(2030, 6, 12, tzinfo=UTC), label="Июнь")

    paid = messages.cycle_closed_for_owner(cycle, 2, 100_000, 0, 40_000)

    assert f"\nСумма: {format_price(100_000)}\n" in paid
    assert f"\nОплачено сертификатом: {format_price(40_000)}\n" in paid
    assert f"\nК переводу: {format_price(60_000)}\n" in paid


def test_certificate_discount_loss_for_owner_names_each_discount() -> None:
    from app.orders.service import CertificateDiscountLoss, LostDiscount
    from app.telegram.messages import certificate_discount_loss_for_owner

    order = _order()
    text = certificate_discount_loss_for_owner(
        order,
        None,
        CertificateDiscountLoss(
            (
                LostDiscount(kind=DiscountKind.AMOUNT, value=100),
                LostDiscount(kind=DiscountKind.AMOUNT, value=500, product_name="Крем"),
            )
        ),
    )
    assert "на всю заявку" in text and "на Крем" in text
