"""Message texts for the bot — pure functions, no I/O.

Split out of `service.py` on purpose: how a message is delivered (to whom, over what,
what to do when it fails) and how it is worded change for different reasons, and there
are now nine texts rather than the original two.

Everything here is plain text — the bot sends without a `parse_mode`, so nothing needs
escaping and a product name with an underscore in it can't break a message. The exceptions
are the HTML ones (the bill `order_confirmed`, `order_created_for_customer`,
`promo_code_issued`): they are sent with `parse_mode="HTML"` and escape every name they list.
"""

import html
import logging
import uuid
from collections.abc import Sequence
from datetime import datetime
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import ValidationError

from app.auth.models import User
from app.catalog.labels import product_label
from app.certificates.models import GiftCertificate
from app.certificates.redemption import AppliedCertificate
from app.common.limits import MAX_WISHLIST_ITEMS
from app.config import settings
from app.cycles.models import OrderCycle
from app.money import format_price
from app.orders.discounts import line_discount_cents, line_subtotal_cents, order_totals
from app.orders.models import CANCELLED_STATUSES, DiscountKind, Order, OrderItem, OrderStatus
from app.orders.service import (
    CertificateDiscountLoss,
    DiscountChange,
    DiscountLoss,
    LostDiscount,
    OrderItemDrop,
    OrderPriceChange,
)
from app.promotions.models import PromoCode, Promotion
from app.promotions.names import RuleNames
from app.promotions.rules import (
    AnyCodeReward,
    AnyCondition,
    AnyReward,
    ContainsCondition,
    ContainsMode,
    DiscountReward,
    GiftReward,
    PromoCodeReward,
    QuantityCondition,
    SubtotalCondition,
    Target,
    load_code_rewards,
    load_conditions,
    load_rewards,
)
from app.wanted.models import WantedProduct

logger = logging.getLogger("app.telegram.messages")


def format_deadline(deadline_at: datetime) -> str:
    """Deadline in the shop's local timezone — these are read by customers, not developers."""
    try:
        local = deadline_at.astimezone(ZoneInfo(settings.cycle_timezone))
    except (ZoneInfoNotFoundError, ValueError):
        logger.warning("Invalid CYCLE_TIMEZONE %r; falling back to UTC", settings.cycle_timezone)
        return deadline_at.isoformat()
    return local.strftime("%d.%m.%Y в %H:%M")


def plural(count: int, one: str, few: str, many: str) -> str:
    if count % 10 == 1 and count % 100 != 11:
        return one
    if 2 <= count % 10 <= 4 and not 12 <= count % 100 <= 14:
        return few
    return many


def cycle_title(cycle: OrderCycle) -> str:
    """A cycle's label is optional in the model, but every message needs to name one."""
    return f"«{cycle.label}»" if cycle.label else f"от {format_deadline(cycle.deadline_at)}"


def cycle_mention(cycle: OrderCycle) -> str:
    """Название сбора для сообщений, которые и так называют его срок рядом.

    `cycle_title` у сбора без подписи подставляет дедлайн, и в таком сообщении дата
    оказывалась дважды: «сбор от 16.09.2026 в 22:00 закрывается 16.09.2026 в 22:00».
    Называть тут нечего — по сроку в том же предложении сбор узнаётся и без имени.

    Пробел перед кавычками — часть значения: у сбора без подписи от названия не
    остаётся ничего, и иначе двойной пробел в «сбор  закрывается» пришлось бы
    вычищать на каждом месте вызова.
    """
    return f" «{cycle.label}»" if cycle.label else ""


def order_reference(order_id: uuid.UUID) -> str:
    """Short prefix of the UUID — enough for the owner and the customer to mean the same
    order out loud, without pasting 36 characters into a chat.

    Takes the id rather than the order: the deletion notice has nothing else left.
    """
    return f"#{str(order_id)[:8]}"


def _items_count(order: Order) -> str:
    count = len(order.items)
    return f"{count} {plural(count, 'позиция', 'позиции', 'позиций')}"


ORDER_STATUS_LABEL = {
    OrderStatus.PENDING: "В ожидании",
    OrderStatus.AWAITING_PAYMENT: "Ожидает оплаты",
    OrderStatus.CONFIRMED: "Подтверждена",
    OrderStatus.READY: "Готова к выдаче",
    OrderStatus.COMPLETED: "Выдана",
    OrderStatus.CANCELLED_BY_CUSTOMER: "Отменена покупателем",
    OrderStatus.CANCELLED_BY_OWNER: "Отменена Sululu",
}


# ─── Outgoing notifications ──────────────────────────────────────────────────────


def cart_reminder(cycle: OrderCycle) -> str:
    """Срок назван прямо в предложении, поэтому сбор представляется подписью или никак
    (см. `cycle_mention`).

    Уточнение выпадает целиком, вместе с «по сбору»: без подписи оно превращалось в
    «по сбору будут удалены», то есть в предлог без того, к чему он относится.
    """
    scope = f" по сбору{cycle_mention(cycle)}" if cycle.label else ""
    return (
        f"Напоминание: товары в вашей корзине{scope} "
        f"будут удалены {format_deadline(cycle.deadline_at)}, если вы не оформите заявку"
    )


def cart_last_chance(cycle: OrderCycle) -> str:
    """Второе напоминание, за несколько часов до дедлайна.

    Отдельный текст, а не повтор первого: сутками раньше сбор можно было отложить
    «на вечер», а здесь запаса уже нет — и если сообщение об этом не скажет, оно
    прочитается как то же самое напоминание второй раз.

    Срок в тексте не назван словами («меньше трёх часов») намеренно: окно живёт в
    `cycles/scheduler_service.REMINDER_STAGES`, и продублированное здесь оно рано или
    поздно начнёт врать. Точное время дедлайна отвечает на тот же вопрос честнее.
    """
    return (
        f"⏳ Последний шанс: сбор{cycle_mention(cycle)} закрывается "
        f"{format_deadline(cycle.deadline_at)}.\n"
        "Товары из корзины удалятся, если до этого времени не оформить заявку"
    )


def cart_moved_to_wishlist(title: str, saved: int, dropped: int, certificates: int) -> str:
    """Сбор закрылся, а заявку так и не оформили — куда делась корзина.

    Сообщение обязано быть, даже когда переносить нечего было бы обидно: корзина
    исчезает не по действию человека, а по часам, и без этой строки он в следующий раз
    открывает пустую корзину и считает, что сайт потерял его выбор.
    """
    lines = [
        f"Сбор {title} закрыт - заявку по нему вы не оформили",
        # Обещать «вернётся в корзину» нельзя: обратного переноса нет, товары
        # добавляются в корзину поштучно, вручную, и только при открытом сборе.
        f"Сохранили {saved} {plural(saved, 'товар', 'товара', 'товаров')} из корзины "
        "в избранном: список дождётся следующего сбора",
    ]
    if dropped:
        fit = plural(dropped, "не поместился", "не поместились", "не поместилось")
        lines.append(
            f"Ещё {dropped} {plural(dropped, 'товар', 'товара', 'товаров')} {fit} "
            f"- в избранном уже {MAX_WISHLIST_ITEMS} позиций"
        )
    if certificates:
        # Дизайн сертификата в избранное не попадает, а из корзины не пропадает:
        # он переезжает в корзину без сбора. Строка говорит, где он теперь.
        lines.append("Сертификат остался в корзине - его можно оформить в любое время")
    return "\n".join(lines)


def new_order_for_owner(
    order: Order,
    customer: User | None,
    cycle: OrderCycle | None,
    creator: User | None = None,
) -> str:
    """`creator` is the admin who placed the order from the panel. The line goes by the
    order's own `created_by_id`, so an order whose creator's account is gone still says
    where it came from — every admin gets this message, and the one who typed it in is
    the only one who knows without being told."""
    lines = [
        f"🆕 Новая заявка {order_reference(order.id)}",
        # `None` is the erased account, not a rarity: `notify._load_customer` hands it
        # over as None precisely so its placeholder name and phone are never read back
        # out into a message. Same rule as _admin_order_response in orders/router.py.
        f"Покупатель: {customer.name}, {customer.phone}" if customer else "Покупатель: -",
        f"Сбор: {cycle_title(cycle)}" if cycle else "Сбор: вне сбора",
        f"Позиций: {len(order.items)}",
        f"Сумма: {format_price(order.total_cents)}",
    ]
    if order.created_by_id is not None:
        lines.append(f"Оформлена в админке: {creator.name}" if creator else "Оформлена в админке")
    lines.extend(_gift_lines_for_owner(order))
    if order.note:
        lines.append(f"Комментарий: {order.note}")
    return "\n".join(lines)


def customer_cancellation_for_owner(order: Order, customer: User | None, *, restored: bool) -> str:
    """Что покупатель сделал со своей заявкой, пока владелец в неё не смотрел.

    Обе новости одной функцией: восстановление — это отмена наоборот, и владельцу важна
    та же строка (кто, сколько, на что). Сумму видно здесь, чтобы решение «идёт ли ещё
    эта заявка в закупку» не требовало открывать админку.
    """
    if restored:
        headline = f"↩️ Заявка {order_reference(order.id)} возвращена покупателем"
    else:
        headline = f"❌ Заявка {order_reference(order.id)} отменена покупателем"
    return "\n".join(
        [
            headline,
            # Как и в `new_order_for_owner`: `None` — это стёртый аккаунт, и подставлять
            # вместо него плейсхолдер из `users` нельзя, его для того и стирали.
            f"Покупатель: {customer.name}, {customer.phone}" if customer else "Покупатель: -",
            f"Позиций: {len(order.items)}",
            f"Сумма: {format_price(order.total_cents)}",
        ]
    )


def discount_loss_for_owner(order: Order, customer: User | None, loss: DiscountLoss) -> str:
    """The customer changed their order, and that took off a discount an admin gave.

    The site warned the customer; the owner learns it here, or the discount they decided on
    is simply gone the next time anyone opens the order. What the customer did is named, so
    the owner can tell whether the discount still deserves to be given again — that is
    theirs to do from the panel, nothing here re-grants it.

    Plain text like `customer_cancellation_for_owner`: nothing is escaped, nothing needs to be.
    """
    product = product_label(
        loss.product_name, loss.product_volume_ml, loss.product_shade, loss.product_face_value_cents
    )
    if loss.quantity_before == 0:
        change = f"добавлен {product} ({loss.quantity_after} шт.)"
    elif loss.quantity_after == 0:
        change = f"удалён {product}"
    else:
        change = f"{product}: {loss.quantity_before} → {loss.quantity_after} шт."
    dropped = []
    if loss.order_discount is not None:
        dropped.append(f"• {discount_label(*loss.order_discount)} на всю заявку")
    if loss.line_discount is not None:
        dropped.append(f"• {discount_label(*loss.line_discount)} на {product}")
    return "\n".join(
        [
            f"✏️ Заявка {order_reference(order.id)} изменена покупателем - скидка снята",
            # `None` is an erased account, as in `customer_cancellation_for_owner`.
            f"Покупатель: {customer.name}, {customer.phone}" if customer else "Покупатель: -",
            f"Изменение: {change}",
            "Снята скидка:",
            *dropped,
            f"Сумма теперь: {format_price(order.total_cents)}",
            "",
            "Если скидка остаётся в силе - назначьте её заново в админке",
        ]
    )


def certificate_discount_loss_for_owner(
    order: Order, customer: User | None, loss: CertificateDiscountLoss
) -> str:
    """The customer paid with a gift certificate, and that took off the discounts an admin gave.

    Plain text like `discount_loss_for_owner`; giving a discount back is done in the panel.
    """
    dropped = []
    for discount in loss.lost:
        if discount.product_name is None:
            dropped.append(f"• {discount_label(discount.kind, discount.value)} на всю заявку")
        else:
            product = product_label(
                discount.product_name,
                discount.product_volume_ml,
                discount.product_shade,
                discount.product_face_value_cents,
            )
            dropped.append(f"• {discount_label(discount.kind, discount.value)} на {product}")
    return "\n".join(
        [
            f"🎁 Заявка {order_reference(order.id)}: оплата сертификатом - скидка снята",
            f"Покупатель: {customer.name}, {customer.phone}" if customer else "Покупатель: -",
            "Снята скидка:",
            *dropped,
            f"Сумма теперь: {format_price(order.total_cents)}",
            "",
            "С сертификатом скидки не действуют; если скидка остаётся в силе - "
            "назначьте её заново в админке",
        ]
    )


def order_cancelled_by_customer(order: Order) -> str:
    """Покупателю — подтверждение его же отмены.

    Нажать «отменить» по ошибке легко, а на сайте после этого заявка просто меняет
    статус. Сообщение в боте говорит, что отмена принята, и где её взять назад: окно
    возврата то же, что у самой отмены (`OrdersService.restore`), так что в момент
    отправки заявку на сайте ещё можно вернуть.
    """
    return (
        f"Заявка {order_reference(order.id)} отменена вами.\n"
        "Если это ошибка - вы можете вернуть её на странице ваших заявок "
        "или оформить новую"
    )


# The opening of `wanted_product_for_owner`. The owner's reply to it goes back to the
# writer (`handlers.handle_owner_reply`), found by the record of this message
# (`relay.resolve`), not by anything written in it.
WANTED_PRODUCT_TITLE = "💡 Пожелание к следующему сбору"


def wanted_product_for_owner(wanted: WantedProduct) -> str:
    """Покупатель поискал, не нашёл и написал, что ему нужно.

    Единственное уведомление владельцу, у которого нет ни заявки, ни сбора, ни товара, —
    поэтому в нём есть всё, что о нём вообще известно: имя, номер и текст. Имя и номер
    скопированы с аккаунта: по номеру владелец звонит, если бот до автора не достаёт.

    Текст отделён пустой строкой и идёт последним: он свободной длины (до 1000 символов),
    и контакт, оказавшийся под ним, пришлось бы искать прокруткой.

    Владелец может ответить на это сообщение в чате — ответ уйдёт автору, если его аккаунт
    привязан к боту (`handlers.handle_owner_reply`; кому — по записи `relay.record`).
    """
    return "\n".join(
        [
            WANTED_PRODUCT_TITLE,
            f"От кого: {wanted.name}, {wanted.phone}",
            "",
            wanted.message,
        ]
    )


def account_deleted_for_owner(order_ids: Sequence[uuid.UUID]) -> str:
    """Человек удалил аккаунт, и его незакрытые заявки ушли из закупки вместе с ним.

    Одно сообщение на все заявки, а не по одному на каждую: это одно событие, и рассылка
    из пяти «отменена покупателем» подряд читается как пять разных решений.

    Имени и телефона тут нет и быть не может — их только что стёрли. Владельцу остаются
    номера заявок: по ним заявка находится в админке, а больше о человеке сказать нечего
    и не следует.
    """
    count = len(order_ids)
    listed = ", ".join(order_reference(order_id) for order_id in order_ids)
    return "\n".join(
        [
            "🗑 Покупатель удалил аккаунт",
            f"{plural(count, 'Отменена заявка', 'Отменены заявки', 'Отменены заявки')}: {listed}",
            "Эти позиции больше не нужно закупать",
        ]
    )


_ORDER_STATUS_NEWS = {
    # Владелец отменил заявку и передумал: покупатель уже получил «отменена Sululu»,
    # и без этой строки заявка воскресала бы у него молча.
    OrderStatus.PENDING: "снова ждёт подтверждения - мы вернули её в работу",
    # AWAITING_PAYMENT is not here: it gets a message of its own, with the bill and the
    # requisites (`order_confirmed`), sent instead of a one-line status update. Nor is
    # CONFIRMED: it is the payment, and says so (`payment_accepted`), whether a receipt
    # or the owner's own mark in the panel made it.
    OrderStatus.READY: (
        "Здравствуйте! Ваш заказ готов к выдаче🛍\n"
        "Свяжемся с вами как можно скорее чтобы договориться о получении!😇"
    ),
    # COMPLETED is not here either: the thanks after pickup is a letter of its own
    # (`order_completed`), not a status line.
    OrderStatus.CANCELLED_BY_OWNER: (
        "отменена Sululu. Если это ошибка - напишите в Instagram Sululu"
    ),
    # CANCELLED_BY_CUSTOMER не здесь: свою отмену покупатель получает отдельным
    # сообщением (`order_cancelled_by_customer`) — со словом «вами» и с тем, как её
    # вернуть, а не строкой статуса, будто заявку отменил кто-то другой.
}


def order_completed(order: Order) -> str:
    """Sent once the order is handed over, in the owner's own words. The order is named
    right under the greeting, so a customer with two orders knows which one this is."""
    return (
        "Привет!😇\n"
        f"Заявка {order_reference(order.id)} выдана.\n\n"
        "Спасибо, что выбрали Sululu и доверили нам свой заказ! 🫶🏻\n\n"
        "Надеюсь, всё пришло в целости и сохранности и вы остались довольны покупкой\n\n"
        "Буду очень рада, если поделитесь своими впечатлениями! Для меня это особенно ценно, "
        "ведь Sululu только начинает свой путь✨\n\n"
        "До новых заказов!\n"
        "С любовью, Sululu💞"
    )


def order_status_changed(order: Order) -> str | None:
    """None means "say nothing" here — the customer's own cancellation has a message of
    its own (`order_cancelled_by_customer`), sent from the cancel endpoint.

    Sent for the owner's status changes only: the customer's own restore goes through
    `OrdersService.restore`, whose router queues no notification at all, so PENDING here
    always means the owner walked their cancellation back.
    """
    if order.status is OrderStatus.COMPLETED:
        return order_completed(order)
    news = _ORDER_STATUS_NEWS.get(order.status)
    if news is None:
        return None
    return f"Заявка {order_reference(order.id)} {news}"


def order_created_for_customer(order: Order, cycle: OrderCycle | None, *, is_open: bool) -> str:
    """Заявка, которую за покупателя оформили в админке, — первое, что он о ней слышит.

    Сам он ничего не нажимал, поэтому сообщение перечисляет всё, что в неё вошло, — как
    счёт, но без реквизитов: сумма ещё не окончательная (цена меняется вместе с
    каталогом до подтверждения), и платить пока не за что. Что покупатель может с ней
    сделать, зависит от сбора: в открытом — менять состав, в закрытом — только отменить.

    HTML, как и счёт: названия товаров экранируются в `_bill_line`.
    """
    where = f" в сборе {html.escape(cycle_title(cycle))}" if cycle else ""
    action = (
        "Пока сбор открыт, вы можете изменить состав заказа или отменить заявку на сайте"
        if is_open
        else "Если заявка не нужна - её можно отменить на сайте"
    )
    return "\n".join(
        [
            f"Для вас оформлена заявка {order_reference(order.id)}{where}:",
            f"🛍{_items_count(order)}",
            *(_bill_line(item) for item in order.items),
            "",
            *_promotion_block(order),
            *_order_discount_lines(order),
            f"Сумма: <b>{format_price(order.total_cents, grouped=False)}</b>",
            "",
            "Ваша заявка принята и ожидает подтверждения 💜",
            "Как только мы её подтвердим, отправим вам итоговую сумму и реквизиты для оплаты",
            action,
        ]
    )


def order_edited(order: Order, lost: Sequence[LostDiscount] = ()) -> str:
    """The owner changed the order's composition in the panel — the new one and the sum.

    Only to tell: the status does not move, and nothing is expected of the customer — no
    new confirmation, no new receipt. Every line is listed, as on the bill: the customer
    compares with what they remember, and "and 2 more" would hide what changed.

    The discounts the edit took off (`OrdersService.edit_by_admin`) are named, each with
    what it was on: the sum went up, and a bill with no word on why reads as a mistake.

    HTML: product names are escaped in `_bill_line` and here.
    """
    dropped = [
        f"• {discount_label(discount.kind, discount.value)} "
        + (
            "на всю заявку"
            if discount.product_name is None
            else "на "
            + html.escape(
                product_label(
                    discount.product_name,
                    discount.product_volume_ml,
                    discount.product_shade,
                    discount.product_face_value_cents,
                )
            )
        )
        for discount in lost
    ]
    return "\n".join(
        [
            f"Заявка {order_reference(order.id)} изменена",
            "",
            "Новый состав:",
            f"🛍{_items_count(order)}",
            *(_bill_line(item) for item in order.items),
            "",
            *(
                [
                    "Скидка снята - она была дана на прежний состав:"
                    if len(dropped) == 1
                    else "Скидки сняты - они были даны на прежний состав:",
                    *dropped,
                    "",
                ]
                if dropped
                else []
            ),
            *_promotion_block(order),
            *_order_discount_lines(order),
            f"Сумма: <b>{format_price(order.total_cents, grouped=False)}</b>",
        ]
    )


# Where the money goes. Written into the text rather than kept in settings: it is part
# of the wording, and the owner reads and changes it the same way as the rest of it.
PAYMENT_DETAILS = "💳 996509817818\n(доступны переводы по номеру телефона на обанк, симбу и бакай)"


def _bill_line(item: OrderItem) -> str:
    """A line of the bill — HTML, so the product name is escaped.

    A discounted line shows the price it had struck through next to the one it has, with the
    size and the reason: the customer compares the bill with the catalogue, and a lower
    number with no word on why reads as a mistake. The reason is the admin's text, escaped.
    """
    label = html.escape(
        product_label(
            item.product_name,
            item.product_volume_ml,
            item.product_shade,
            item.product_face_value_cents,
        )
    )
    quantity = f" × {item.quantity}" if item.quantity > 1 else ""
    subtotal = line_subtotal_cents(item)
    discount = line_discount_cents(item)
    price = format_price(subtotal - discount, grouped=False)
    if discount:
        before = format_price(subtotal, grouped=False)
        tag = discount_label(item.discount_kind, item.discount_value)
        why = f" - {html.escape(item.discount_note)}" if item.discount_note else ""
        price = f"<s>{before}</s> {price} (скидка {tag}{why})"
    return f"• {label}{quantity} - {price}"


def discount_label(kind: DiscountKind | None, value: int | None) -> str:
    """The discount as the admin set it ("10%", "500 сом"), not what it came to."""
    if kind is None or value is None:
        return ""
    if kind is DiscountKind.PERCENT:
        return f"{value}%"
    return format_price(value, grouped=False)


def _order_discount_lines(order: Order) -> list[str]:
    """The order's own discount above the sum, with its reason — empty without one.

    HTML: the reason is the admin's text and is escaped.
    """
    totals = order_totals(order)
    if not totals.order_discount_cents:
        return []
    lines = [
        f"Скидка на заказ ({discount_label(order.discount_kind, order.discount_value)}): "
        f"-{format_price(totals.order_discount_cents, grouped=False)}"
    ]
    if order.discount_note:
        lines.append(f"Причина: {html.escape(order.discount_note)}")
    return lines


def _promotion_block(order: Order) -> list[str]:
    """The promotions an order holds, itemised above the sum — empty without any.

    One line per participation (what it gives, the gifts that go out with the order), then
    the money the promotions took off in all, so that lines - discounts = the sum printed
    under it. HTML: the participation titles are the admin's text and are escaped.
    """
    lines = [html.escape(line) for line in promotion_lines(order)]
    promo = order_totals(order).promo_discount_cents
    if promo:
        lines.append(f"Скидки по акциям: -{format_price(promo, grouped=False)}")
    return lines


def order_discount(order: Order, item_id: uuid.UUID | None, change: DiscountChange) -> str:
    """An admin gave a discount on the order or one of its lines, changed it, or took it back.

    Says what it is on, how much, why (the admin's own words) and the new sum, with the
    old one struck through. On an unpaid bill (`AWAITING_PAYMENT`) the sum is named as what
    to pay — the bill already went out with the old one, and this message replaces it. The
    whole composition is on the site, behind the button under the message.

    The heading says plainly which of these happened, so a smaller discount never arrives
    dressed as a gift:
    - a new one — "🎁 Вам скидка";
    - a changed one — "увеличена" or "уменьшена" by which way the sum moved (a percent
      turned into an amount compares by money, not by number), the old size next to the new;
      "изменена" when the sum stayed, the size having been capped by the line;
    - only the reason changed — said so, the size unchanged;
    - taken back — "отменена", with the size it had.

    The discount comes from `change`, not from the row: the row may already hold the next
    one by the time this is sent.

    HTML: product names and the reason are escaped.
    """
    reference = order_reference(order.id)
    item = next((line for line in order.items if line.id == item_id), None)
    # "по заявке №…" for the whole order, "на <товар> в заявке №…" for one line.
    target = (
        f"по заявке {reference}"
        if item_id is None
        else "на "
        + html.escape(
            product_label(
                item.product_name,
                item.product_volume_ml,
                item.product_shade,
                item.product_face_value_cents,
            )
            if item is not None
            else "товар"
        )
        + f" в заявке {reference}"
    )
    total = format_price(order.total_cents, grouped=False)
    before = format_price(change.previous_total_cents, grouped=False)
    label = "К оплате" if order.status is OrderStatus.AWAITING_PAYMENT else "Сумма"
    sum_line = (
        f"{label}: <s>{before}</s> <b>{total}</b>"
        if change.previous_total_cents != order.total_cents
        else f"{label}: <b>{total}</b>"
    )

    previous = (
        discount_label(change.previous_kind, change.previous_value)
        if change.previous_kind is not None
        else None
    )
    if change.kind is None:
        size = f" {previous}" if previous else ""
        return "\n".join([f"Скидка{size} {target} отменена", "", sum_line])

    tag = discount_label(change.kind, change.value)
    if previous is None:
        heading = f"🎁 Вам скидка {tag} {target}"
    elif (change.previous_kind, change.previous_value) == (change.kind, change.value):
        heading = f"Изменена причина скидки {tag} {target}"
    elif order.total_cents < change.previous_total_cents:
        heading = f"🎁 Скидка {target} увеличена: {previous} → {tag}"
    elif order.total_cents > change.previous_total_cents:
        heading = f"Скидка {target} уменьшена: {previous} → {tag}"
    else:
        heading = f"Скидка {target} изменена: {previous} → {tag}"
    return "\n".join(
        [
            heading,
            *([f"Причина: {html.escape(change.note)}"] if change.note else []),
            "",
            sum_line,
        ]
    )


def to_transfer_cents(order: Order, certificate: AppliedCertificate | None) -> int:
    """What the customer still has to transfer: the total less what the certificate paid."""
    if certificate is None:
        return order.total_cents
    return order.total_cents - min(certificate.amount_cents, order.total_cents)


def _payable_lines(order: Order, certificate: AppliedCertificate | None) -> list[str]:
    """The bill's sum lines: «Итого к оплате», or, with a certificate, the total, what the
    certificate paid and what is left to transfer. HTML, like the bill."""
    total = format_price(order.total_cents, grouped=False)
    if certificate is None:
        return [f"Итого к оплате: <b>{total}</b>"]
    paid = min(certificate.amount_cents, order.total_cents)
    return [
        f"Итого: {total}",
        f"Оплачено сертификатом {html.escape(certificate.code)}: "
        f"{format_price(paid, grouped=False)}",
        f"К переводу: <b>{format_price(order.total_cents - paid, grouped=False)}</b>",
    ]


def order_confirmed(
    order: Order, *, first_cycle: bool, certificate: AppliedCertificate | None = None
) -> str:
    """The bill: what was confirmed, how much, where to pay, and to send the receipt here.

    Lists every line, unlike the cart or the order list: this is what the customer checks
    before sending money, and «и ещё 2» would leave them paying for what they cannot see.
    The total is the order's own and no longer moves — prices are rewritten only on
    PENDING orders.

    `first_cycle` keeps the owner's greeting true: «первый сбор» is said only while it
    is one.

    The only HTML text here: the shop's name and the sum to pay are bold, so it goes out
    with `parse_mode="HTML"`. Amounts are written without the thousands separator —
    "3050 сом", as the owner wants it in the bill.

    An order paying with a gift certificate shows what it covers («Оплачено сертификатом
    GIFT-…») and what is left to transfer («К переводу»): the amount was frozen the moment
    the bill went out, so the two lines add up to the total for good. The total itself is
    not lowered - a certificate is a payment, not a discount.
    """
    welcome = (
        "Вы стали частью нашего первого сбора, и мне очень приятно видеть вас "
        "среди первых покупателей!🛍"
        if first_cycle
        else "Вы стали частью нашего сбора, и мне очень приятно видеть вас среди покупателей!🛍"
    )
    return "\n".join(
        [
            "Спасибо, что оформили заказ в <b>Sululu</b>😇",
            welcome,
            "",
            f"Ваш заказ {order_reference(order.id)}:",
            f"🛍{_items_count(order)}",
            *(_bill_line(item) for item in order.items),
            "",
            *_promotion_block(order),
            *_order_discount_lines(order),
            *_payable_lines(order, certificate),
            "Если всё верно, можете произвести оплату по реквизитам:",
            "",
            PAYMENT_DETAILS,
            "",
            "После оплаты, пожалуйста, отправьте сюда чек🤍",
            "Доставка будет осуществлена в течение 3-5 рабочих дней🫶",
            "Спасибо за доверие к <b>Sululu</b>!✨",
        ]
    )


def receipt_prompt(order_id: uuid.UUID) -> str:
    return (
        f"Пришлите чек об оплате заявки {order_reference(order_id)} ответом на это сообщение"
        " - фото или PDF-файлом"
    )


def receipt_too_many(order_id: uuid.UUID) -> str:
    """Чеков по заявке ждёт проверки столько, сколько бот принимает за раз
    (`payments.service.MAX_PENDING_RECEIPTS`): место освобождает ответ владельца."""
    return (
        f"По заявке {order_reference(order_id)} уже есть чеки, которые ждут проверки. "
        "Как только мы их сверим, я напишу сюда - тогда при необходимости пришлите новый"
    )


def receipt_received(order_id: uuid.UUID) -> str:
    return (
        f"Спасибо! Чек по заявке {order_reference(order_id)} получен🤍\n"
        "Как только мы сверим оплату, я напишу сюда"
    )


def receipt_duplicate(order_id: uuid.UUID) -> str:
    return f"Этот чек по заявке {order_reference(order_id)} уже у нас - сверяем оплату"


RECEIPT_NOTHING_AWAITING = (
    "Сейчас у вас нет заявок, которые ждут оплаты. Сумму и реквизиты я пришлю сюда, "
    "когда заявку примут"
)
RECEIPT_UNSUPPORTED = "Чек нужен фотографией или PDF-файлом - другие файлы я не принимаю"
RECEIPT_WHICH_ORDER = "За какую заявку этот чек?"
# In the input field while the receipt prompt waits for its reply.
RECEIPT_PLACEHOLDER = "Фото или PDF чека"


def receipt_order_choice(order: Order, certificate: AppliedCertificate | None = None) -> str:
    """A button label: short, because Telegram cuts long ones on a phone. Shows the sum to
    transfer, which a gift certificate takes down from the total."""
    return f"{order_reference(order.id)} - {format_price(to_transfer_cents(order, certificate))}"


def receipt_filed(order_id: uuid.UUID) -> str:
    """Replaces the «за какую заявку» question once it has been answered."""
    return f"Чек отнесён к заявке {order_reference(order_id)}"


def receipt_for_owner(
    order: Order, customer: User | None, certificate: AppliedCertificate | None = None
) -> str:
    """The caption under the forwarded receipt. A caption is capped at 1024 characters,
    so it names the order and the sum to check against, not the lines. With a gift
    certificate that is the sum to transfer, the one the bill asked for."""
    return "\n".join(
        [
            f"🧾 Чек об оплате заявки {order_reference(order.id)}",
            f"Покупатель: {customer.name}, {customer.phone}" if customer else "Покупатель: -",
            f"Сумма к оплате: {format_price(to_transfer_cents(order, certificate))}",
        ]
    )


def payment_resolution(*, accepted: bool) -> str:
    """Appended to the owner's caption once decided, like `order_resolution`."""
    return "✅ Оплата получена" if accepted else "❌ Чек отклонён"


def payment_accepted(
    order: Order, certificate: AppliedCertificate | None = None, *, by_certificate: bool = False
) -> str:
    """Sent when the order goes AWAITING_PAYMENT → CONFIRMED, from a receipt accepted in
    the bot or from the owner's mark in the panel — the customer is told the same either way.

    An order a gift certificate pays in full skips the bill and the receipt: «Принять»
    takes it from PENDING to CONFIRMED, and this is the only word the customer gets.
    `by_certificate` is that transition itself: a certificate that merely covers the total
    is not enough (an edit may have lowered the total after the bill, and the customer paid).
    """
    if by_certificate and certificate is not None:
        return (
            f"Заявка {order_reference(order.id)} оплачена сертификатом "
            f"{certificate.code} - спасибо!🤍\n"
            "Заявка подтверждена. Свяжемся с вами, когда заказ будет готов к выдаче😇"
        )
    if order.status is OrderStatus.COMPLETED:
        # Certificates only: paid means done, there is nothing to pick up.
        return f"Оплата по заявке {order_reference(order.id)} получена - спасибо!🤍"
    return (
        f"Оплата по заявке {order_reference(order.id)} получена - спасибо!🤍\n"
        "Заявка подтверждена. Свяжемся с вами, когда заказ будет готов к выдаче😇"
    )


def payment_rejected(order: Order, certificate: AppliedCertificate | None = None) -> str:
    amount = format_price(to_transfer_cents(order, certificate))
    return (
        f"Не получилось сверить оплату по заявке {order_reference(order.id)} с этим чеком. "
        f"Проверьте, пожалуйста, сумму ({amount}) и пришлите чек "
        "ещё раз - или напишите в Instagram Sululu"
    )


# Статусы, на которых удаление заявки — уже не новость: выданную покупатель забрал,
# отменённую он (или владелец) списал ещё раньше. В обоих случаях строка исчезает из
# таблицы у владельца, а для покупателя не меняется ничего, чего он ещё ждёт.
SILENT_DELETION_STATUSES = frozenset({OrderStatus.COMPLETED, *CANCELLED_STATUSES})


def order_deleted(order_id: uuid.UUID, status: OrderStatus) -> str | None:
    """None — «ничего не говорить», как и у `order_status_changed`.

    Заявку, которую человек ещё ждёт, удаляют молча только по недосмотру: она просто
    пропадает из «Мои заявки», и единственное объяснение, которое у него остаётся, —
    что сайт её потерял.
    """
    if status in SILENT_DELETION_STATUSES:
        return None
    return (
        f"Заявка {order_reference(order_id)} удалена Sululu. "
        "Если это ошибка - напишите в Instagram Sululu"
    )


# The opening of `owner_message`. A reply to a message that starts with it is the
# customer answering the owner, and `handlers.handle_customer_reply` passes it on.
# Shorter than the full «… по заявке»: the owner's reply in the chat may name no order.
OWNER_MESSAGE_HEADER = "Сообщение от Sululu"

# The openings of `reply_prompt` — under the owner's message and from the menu. A reply
# to a message starting with either goes to the owner, the same as a reply to the owner's.
REPLY_PROMPT_HEADER = "Напишите ответ Sululu"
SHOP_PROMPT_HEADER = "Напишите сообщение Sululu"

# Every opening a reply to which goes to the owner. The pre-rename ones stay: messages
# already sitting in customers' chats still carry them, and a reply to one of those
# must not drop into the fallback.
CUSTOMER_REPLY_HEADERS = (
    OWNER_MESSAGE_HEADER,
    REPLY_PROMPT_HEADER,
    SHOP_PROMPT_HEADER,
    "Сообщение от магазина",
    "Напишите ответ магазину",
    "Напишите сообщение магазину",
)

# Под каждым письмом владельца — и под каждой его частью, если оно длинное.
_OWNER_MESSAGE_FOOTER = "\n\nОтветьте на это сообщение или напишите в Instagram"


def owner_message(reference: str | None, text: str | None, *, wish: bool = False) -> str:
    """Письмо владельца покупателю — из админки или ответом в чате бота.

    Номер заявки в шапке (`order_reference`): покупатель с двумя заявками иначе гадает,
    о какой речь; без номера — когда владелец отвечает на сообщение, написанное из меню.
    `text` None — владелец ответил фото или голосовым: оно идёт копией следом, и шапка
    говорит «ниже». Как ответить, текст говорит сам: ответ на это сообщение бот передаст
    владельцу (`handlers.handle_customer_reply`), а под ним — кнопки «Ответить» и Instagram.
    `wish` — ответ на пожелание к следующему сбору: заявки за ним нет, и без этих слов
    человек, писавший в поиске дни назад, не поймёт, к чему сообщение.
    """
    about = _owner_message_about(reference, wish)
    body = f":\n\n{text}" if text is not None else " - ниже."
    return f"{OWNER_MESSAGE_HEADER}{about}{body}{_OWNER_MESSAGE_FOOTER}"


def owner_media_caption(reference: str | None, caption: str | None, *, wish: bool = False) -> str:
    """Подпись к фото, видео, файлу или голосовому, которым ответил владелец.

    Шапка едет в подписи, а не отдельным сообщением над копией: тогда ответ покупателя
    на само фото узнаётся по ней же (`handlers.handle_customer_reply`). Своя подпись
    владельца идёт после шапки, как текст в `owner_message`; без неё — только шапка.
    """
    if caption:
        return owner_message(reference, caption, wish=wish)
    return f"{OWNER_MESSAGE_HEADER}{_owner_message_about(reference, wish)}.{_OWNER_MESSAGE_FOOTER}"


def _owner_message_about(reference: str | None, wish: bool) -> str:
    if reference is not None:
        return f" по заявке {reference}"
    if wish:
        return " по вашему пожеланию"
    return ""


def reply_prompt(order_id: uuid.UUID | None) -> str:
    """Просьба написать магазину — после «Ответить» под его сообщением или
    «Написать Sululu» в меню.

    Уходит с `ForceReply`: клиент сам делает следующее сообщение ответом на эту
    просьбу, и по шапке (`REPLY_PROMPT_HEADER` / `SHOP_PROMPT_HEADER`) бот узнаёт, что
    его надо передать. Номер заявки — только когда нажали под сообщением о ней; из меню
    пишут магазину вообще.
    """
    if order_id is None:
        return f"{SHOP_PROMPT_HEADER} - я передам его"
    return f"{REPLY_PROMPT_HEADER} по заявке {order_reference(order_id)} - я передам его"


# In the input field while the reply prompt waits for its answer.
REPLY_PLACEHOLDER = "Сообщение для Sululu"


# Openings of `customer_reply_for_owner`. A reply by the owner to a message starting with
# either goes back to that customer (`handlers.handle_owner_reply`). The titles only route
# it there; the customer is found by the record of the message (`relay.resolve`) — the
# header below the title is for the owner's eyes, and part of it is the customer's own.
CUSTOMER_REPLY_TITLE = "💬 Ответ покупателя по заявке"
CUSTOMER_MESSAGE_TITLE = "💬 Сообщение покупателя"
CUSTOMER_MESSAGE_TITLES = (CUSTOMER_REPLY_TITLE, CUSTOMER_MESSAGE_TITLE)
# Everything the owner can answer by a reply in the chat.
OWNER_REPLYABLE_TITLES = (*CUSTOMER_MESSAGE_TITLES, WANTED_PRODUCT_TITLE)


def customer_reply_for_owner(reference: str | None, customer: User) -> str:
    """Шапка над сообщением покупателя, которое бот передаёт владельцу.

    Кто и по какой заявке — само сообщение покупателя идёт следом: текстом в том же
    сообщении, а фото, голосовое или стикер — копией под ним. Номер берётся готовым
    (`order_reference`) из сообщения, на которое ответили: заявку могли с тех пор удалить.
    Без номера — когда писать магазину начали из меню, а не под сообщением о заявке.
    """
    title = (
        f"{CUSTOMER_REPLY_TITLE} {reference}" if reference is not None else CUSTOMER_MESSAGE_TITLE
    )
    return "\n".join(
        [
            title,
            f"Покупатель: {customer.name}, {customer.phone}",
        ]
    )


# Покупателю, чей ответ ушёл владельцу. Без него ответ выглядит канувшим: на
# остальное бот отвечает сам, и тишину человек прочтёт как «не дошло».
CUSTOMER_REPLY_FORWARDED = "Передал ваш ответ Sululu"

# Владельцу — исход его ответа покупателю прямо в чате (`handlers.handle_owner_reply`).
OWNER_REPLY_SENT = "Отправил покупателю"
OWNER_REPLY_CUSTOMER_GONE = (
    "Не нашёл, кому отправить: покупатель удалил аккаунт или отвязал чат от бота"
)
OWNER_REPLY_BLOCKED = (
    "Покупатель заблокировал бота - через бота сообщение не дойдёт, напишите ему в Instagram"
)
OWNER_REPLY_FAILED = "Telegram не принял сообщение. Попробуйте ещё раз через минуту"
# Ответ на сообщение, о котором бот не помнит, от кого оно: пришло до того, как он
# начал это записывать (`handlers.handle_owner_reply`).
OWNER_REPLY_UNTRACKED = (
    "Не знаю, от кого это сообщение, - ответить на него здесь не получится. "
    "Напишите покупателю кнопкой у заявки в админке"
)


def owner_reply_wish_unreachable(phone: str) -> str:
    """Номер с пожелания не ведёт к привязанному чату: покупатель отвязал бота, или
    пожелание оставлено ещё гостем, до того как форма стала требовать вход. Звонок —
    единственный путь. Номер повторён, чтобы не листать к пожеланию."""
    return f"Этот покупатель не в боте - через бота ответ не дойдёт. Позвоните ему: {phone}"


def shop_message_too_soon(interval_seconds: int, seconds_left: int) -> str:
    """Отказ передать сообщение: с прошлого прошло меньше `interval_seconds`.

    «сек.» вместо «секунд»: число любое, и сокращение избавляет от склонения.
    """
    return (
        f"Писать Sululu можно раз в {interval_seconds} сек. - это сообщение я не передал. "
        f"Отправьте его ещё раз через {seconds_left} сек."
    )


def order_item_repriced(
    order_id: uuid.UUID,
    product_name: str,
    old_price_cents: int,
    new_price_cents: int,
    total_cents: int,
) -> str:
    """Владелец переоценил товар, который лежит в неподтверждённой заявке.

    Обе цены в тексте, а не одна новая: «стало 1 400» без «было 1 200» человек не с чем
    сравнить — он помнит сумму заявки, а не цену строки.
    """
    direction = _price_direction(old_price_cents, new_price_cents)
    return (
        f"В заявке {order_reference(order_id)} изменилась цена.\n"
        f"{product_name}: {direction} с {format_price(old_price_cents)} "
        f"до {format_price(new_price_cents)}.\n"
        f"Сумма заявки теперь {format_price(total_cents)}"
    )


def _change_label(change: OrderPriceChange) -> str:
    return product_label(
        change.product_name,
        change.product_volume_ml,
        change.product_shade,
        change.product_face_value_cents,
    )


def orders_repriced(changes: Sequence[OrderPriceChange]) -> str:
    """Одна переоценка, все заявки одного человека — одним сообщением.

    Товар, который лежит в нескольких неподтверждённых заявках, — это норма: человек
    заказывает в каждом сборе. По сообщению на заявку Telegram присылал бы их подряд в
    один чат, а он держит примерно одно сообщение в секунду на чат: очередь упиралась в
    429, и до человека доходило только первое — про одну заявку из нескольких.
    """
    if len(changes) == 1:
        change = changes[0]
        return order_item_repriced(
            change.order_id,
            _change_label(change),
            change.old_price_cents,
            change.new_price_cents,
            change.total_cents,
        )

    lines = [f"Изменились цены в {len(changes)} ваших заявках."]
    lines.extend(
        f"{order_reference(change.order_id)} - "
        f"{_change_label(change)}: "
        f"{_price_direction(change.old_price_cents, change.new_price_cents)} "
        f"с {format_price(change.old_price_cents)} до {format_price(change.new_price_cents)}. "
        f"Сумма заявки теперь {format_price(change.total_cents)}"
        for change in changes
    )
    return "\n".join(lines)


def orders_items_dropped(drops: Sequence[OrderItemDrop]) -> str:
    """Снятие товара с продажи, все заявки одного человека — одним сообщением.

    По той же причине, что и `orders_repriced`, и с той же группировкой — плюс одна
    заявка может лишиться сразу нескольких строк, и это тоже одна новость, а не две.
    """
    by_order: dict[uuid.UUID, list[OrderItemDrop]] = {}
    for drop in drops:
        by_order.setdefault(drop.order_id, []).append(drop)

    if len(drops) == 1:
        drop = drops[0]
        label = product_label(
            drop.product_name,
            drop.product_volume_ml,
            drop.product_shade,
            drop.product_face_value_cents,
        )
        return (
            order_cancelled_last_item_removed(drop.order_id, label)
            if drop.is_cancelled
            else order_item_removed(drop.order_id, label, drop.total_cents)
        )

    count = len(by_order)
    affected = plural(count, "заявку", "заявки", "заявок")
    lines = [f"Мы сняли товары с продажи - это затронуло {count} ваших {affected}."]
    for order_id, order_drops in by_order.items():
        names = ", ".join(
            product_label(
                drop.product_name,
                drop.product_volume_ml,
                drop.product_shade,
                drop.product_face_value_cents,
            )
            for drop in order_drops
        )
        removed = plural(len(order_drops), "товар", "товара", "товаров")
        tail = (
            "заявка отменена, в ней больше не осталось позиций"
            if order_drops[0].is_cancelled
            else f"сумма заявки теперь {format_price(order_drops[0].total_cents)}"
        )
        lines.append(f"{order_reference(order_id)} - убран {removed}: {names}; {tail}")
    return "\n".join(lines)


def _price_direction(old_price_cents: int, new_price_cents: int) -> str:
    return "выросла" if new_price_cents > old_price_cents else "снизилась"


def order_item_removed(order_id: uuid.UUID, product_name: str, total_cents: int) -> str:
    """Товар сняли с продажи, и заявка лишилась строки — но не вся."""
    return (
        f"Из заявки {order_reference(order_id)} убран товар: {product_name} - "
        "мы сняли его с продажи.\n"
        f"Сумма заявки теперь {format_price(total_cents)}"
    )


def order_cancelled_last_item_removed(order_id: uuid.UUID, product_name: str) -> str:
    """Та же новость, когда убранный товар был в заявке единственным.

    Отдельный текст: «сумма заявки теперь 0» — это не то, что случилось. Заявки больше
    нет в работе, и сказать надо именно это.
    """
    return (
        f"Заявка {order_reference(order_id)} отменена: мы сняли с продажи "
        f"единственный товар в ней - {product_name}.\n"
        "Соберите новую заявку, пока сбор открыт"
    )


def stale_orders_for_owner(cycle: OrderCycle, count: int) -> str:
    """Напоминание владельцу: в закрытом сборе висят заявки без ответа.

    Нужно потому, что молчание здесь ничем не отличается от работы: заявка остаётся
    «Ожидает подтверждения», покупатель видит «не вошла в закупку» и ждёт, а в панели
    она выглядит ровно как свежая. Приходит один раз на сбор (`stale_orders_notice_at`):
    это напоминание, а не будильник.

    Сбор назван целиком (`cycle_title`, а не `cycle_mention`): срока в этом сообщении
    нет, и у сбора без подписи от упоминания не оставалось ничего. Просроченных сборов
    к моменту первой рассылки может накопиться несколько, и два «В сборе N заявок»
    подряд — это два напоминания, по которым не понять, какое из них про какой сбор и
    куда в панели идти.

    Второе предложение тоже склоняется: одна заявка — это «подтвердите её», и звать
    отменять «остальные», когда никаких остальных нет, значит заставлять владельца
    перечитывать и искать, что он пропустил.
    """
    orders = plural(count, "заявка", "заявки", "заявок")
    waiting = plural(count, "ждёт", "ждут", "ждут")
    decision = (
        "Подтвердите её, если всё-таки закупили, иначе отмените - и человек перестанет ждать"
        if count == 1
        else "Подтвердите те, что вы всё-таки закупили, остальные отмените - "
        "и люди перестанут ждать"
    )
    return (
        f"В сборе {cycle_title(cycle)} - {count} {orders} без ответа, {waiting} "
        f"подтверждения дольше обычного.\n{decision}"
    )


def cycle_opened(cycle: OrderCycle) -> str:
    return (
        f"Открыт новый сбор{cycle_mention(cycle)} в Sululu\n"
        f"Заявки принимаются до {format_deadline(cycle.deadline_at)}"
    )


# ─── Promotions and promo codes ──────────────────────────────────────────────────
#
# Plain text unless a function says HTML: a title typed by the owner (a promotion's, a
# gift's) goes through `html.escape` in the HTML messages and is left alone in the rest.


def _gift_text(title: str, quantity: int) -> str:
    return f"{title} × {quantity}" if quantity > 1 else title


# A target can name up to 200 entries of each kind; a message lists this many and counts
# the rest, so one generous promotion cannot push the text past Telegram's 4096 characters.
TARGET_ENTRIES_SHOWN = 10


def describe_target(target: Target | None, names: RuleNames | None, *, single: bool) -> str | None:
    """The products, categories and brands of a target in words: «Тоник», товары бренда Anua.

    `single` is for "есть в заявке" (товар из категории), otherwise the plural reads as what
    counts (товары из категории). None when there is nothing to name: no target, no names to
    name it with, or only entries that have gone since (a deleted product matches nothing).
    """
    if target is None or target.is_empty or names is None:
        return None
    noun = "товар" if single else "товары"
    entries = [
        f"«{names.products[product_id].name}»"
        for product_id in target.product_ids
        if product_id in names.products
    ]
    entries += [
        f"{noun} из категории «{names.categories[category_id].name}»"
        for category_id in target.category_ids
        if category_id in names.categories
    ]
    entries += [f"{noun} бренда {brand}" for brand in target.brands]
    if not entries:
        return None
    text = ", ".join(entries[:TARGET_ENTRIES_SHOWN])
    hidden = len(entries) - TARGET_ENTRIES_SHOWN
    return f"{text} и ещё {hidden}" if hidden > 0 else text


def describe_condition(condition: AnyCondition, names: RuleNames | None = None) -> str:
    """One condition in the customer's words: "покупка от 2000 сом".

    With `names` a target is spelled out («покупка от 2000 сом на «Тоник», товары бренда
    Anua»); without them it is "выбранные товары".
    """
    named = describe_target(
        condition.target, names, single=isinstance(condition, ContainsCondition)
    )
    if isinstance(condition, SubtotalCondition):
        if named is not None:
            return f"покупка от {format_price(condition.min_cents)} на {named}"
        scope = " на выбранные товары" if condition.target and not condition.target.is_empty else ""
        return f"покупка от {format_price(condition.min_cents)}{scope}"
    if isinstance(condition, QuantityCondition):
        count = condition.min_quantity
        units = f"от {count} {plural(count, 'товара', 'товаров', 'товаров')}"
        if named is not None:
            return f"{units} из: {named}"
        scope = " из выбранных" if condition.target and not condition.target.is_empty else ""
        return f"{units}{scope}"
    assert isinstance(condition, ContainsCondition)
    if condition.mode is ContainsMode.ALL:
        if named is not None:
            return f"в заявке есть каждый из: {named}"
        return "в заявке есть все выбранные товары"
    if named is not None:
        return f"в заявке есть хотя бы один из: {named}"
    return "в заявке есть выбранные товары"


def _format_day(moment: datetime) -> str:
    """A date in the shop's timezone, without the time: "31.12.2026"."""
    return format_deadline(moment).split(" в ", 1)[0]


def describe_code_validity(reward: PromoCodeReward) -> str:
    """How long a promised code lives: from its issue, or a fixed window."""
    if reward.valid_days is not None:
        days = reward.valid_days
        return f"действует {days} {plural(days, 'день', 'дня', 'дней')} с момента выдачи"
    parts = ["действует"]
    if reward.valid_from is not None:
        parts.append(f"с {_format_day(reward.valid_from)}")
    if reward.valid_until is not None:
        parts.append(f"по {_format_day(reward.valid_until)}")
    return " ".join(parts)


def describe_rewards(
    rewards: Sequence[AnyReward] | Sequence[AnyCodeReward],
    names: RuleNames | None = None,
    *,
    detailed_code: bool = False,
) -> list[str]:
    """What a promotion or a code gives, one phrase per reward: "скидка 10%", "подарок X".

    `names` spells out the products a discount is on. `detailed_code` describes a promised
    promo code in full — what it gives, how long it lives, its own conditions — for the
    texts that announce the promotion; an order's lines keep the short form.
    """
    parts: list[str] = []
    for reward in rewards:
        if isinstance(reward, DiscountReward):
            tag = discount_label(reward.kind, reward.value)
            named = describe_target(reward.target, names, single=False)
            if named is not None:
                parts.append(f"скидка {tag} на {named}")
            else:
                parts.append(f"скидка {tag}{' на выбранные товары' if reward.is_on_items else ''}")
        elif isinstance(reward, GiftReward):
            parts.append(f"подарок {_gift_text(reward.title, reward.quantity)}")
        elif isinstance(reward, PromoCodeReward):
            inner = ", ".join(describe_rewards(reward.rewards, names))
            if not detailed_code:
                parts.append(f"промокод ({inner}) после оплаты заявки")
                continue
            terms = [f"промокод после оплаты заявки: {inner}", describe_code_validity(reward)]
            if reward.conditions:
                code_conditions = "; ".join(describe_condition(c, names) for c in reward.conditions)
                terms.append(f"условия кода: {code_conditions}")
            parts.append("; ".join(terms))
    return parts


def _safe_rewards(raw: object) -> list[AnyReward]:
    try:
        return load_rewards(raw)
    except ValidationError:
        logger.exception("a stored reward list does not parse")
        return []


def promotion_lines(order: Order) -> list[str]:
    """Where an order stands in promotions: «вы участвуете в акции X: скидка …, подарок …».

    One line per live participation (a released one is history), and a code that was
    entered says so. Gifts are the order's own `order_gifts` rows rather than the snapshot's
    GIFT rewards: those rows are what goes out with the order. Raw text — the HTML message
    that embeds it escapes it.
    """
    lines: list[str] = []
    for participation in order.promotions:
        if participation.released_at is not None:
            continue
        parts = describe_rewards(
            [r for r in _safe_rewards(participation.rewards) if not isinstance(r, GiftReward)]
        )
        gifts = [gift for gift in order.gifts if gift.order_promotion_id == participation.id]
        if gifts:
            names = ", ".join(_gift_text(gift.title, gift.quantity) for gift in gifts)
            parts.append(f"{plural(len(gifts), 'подарок', 'подарки', 'подарки')} {names}")
        what = ": " + ", ".join(parts) if parts else ""
        if participation.promo_code_id is not None:
            lines.append(f"🎟 Применён {_lower_first(participation.title)}{what}")
        else:
            lines.append(f"🎁 Вы участвуете в акции «{participation.title}»{what}")
    return lines


def _lower_first(text: str) -> str:
    return text[:1].lower() + text[1:]


def _gift_lines_for_owner(order: Order) -> list[str]:
    """The gifts to put into the parcel, so that nobody finds out at pickup they were forgotten."""
    if not order.gifts:
        return []
    return [
        "🎁 Подарки - не забыть положить:",
        *(f"• {_gift_text(gift.title, gift.quantity)}" for gift in order.gifts),
    ]


def promotion_started(promotion: Promotion, names: RuleNames | None = None) -> str:
    """The broadcast that an offer has begun: what it gives, on what terms, until when (if ever).

    `names` spells out the products, categories and brands the terms are about; a promised
    promo code is described in full (what it gives, how long, its own conditions).
    """
    lines = [f"🎁 Началась акция «{promotion.title}»"]
    try:
        rewards = describe_rewards(load_rewards(promotion.rewards), names, detailed_code=True)
        conditions = [describe_condition(c, names) for c in load_conditions(promotion.conditions)]
    except ValidationError:
        logger.exception("promotion %s has rules that do not parse", promotion.id)
        rewards, conditions = [], []
    if rewards:
        lines.append("Что получите:")
        lines.extend(f"• {reward}" for reward in rewards)
    if conditions:
        lines.append("Условия:")
        lines.extend(f"• {condition}" for condition in conditions)
    # Without an end date only the start is named: the customer is not told it is open-ended.
    if promotion.ends_at is None:
        lines.append(f"Акция идёт с {format_deadline(promotion.starts_at)}")
    else:
        lines.append(f"Акция идёт до {format_deadline(promotion.ends_at)}")
    return "\n".join(lines)


def _code_terms(code: PromoCode | Promotion, names: RuleNames | None = None) -> list[str]:
    """What a code gives and on what terms: an issued code's snapshot, or an owner's code's
    own rules."""
    lines: list[str] = []
    try:
        rewards = describe_rewards(load_code_rewards(code.rewards), names)
        conditions = [describe_condition(c, names) for c in load_conditions(code.conditions)]
    except ValidationError:
        logger.exception("promo code %s has rules that do not parse", code.id)
        return lines
    if rewards:
        lines.append(f"Даёт: {', '.join(rewards)}")
    if conditions:
        lines.append(f"Условия: {'; '.join(conditions)}")
    return lines


def promo_code_issued(
    code: PromoCode, promotion_title: str, *, now: datetime, names: RuleNames | None = None
) -> str:
    """The code the customer earned by paying: HTML, so the code is tap-to-copy.

    The title is the owner's text and is escaped; the code itself is from a fixed alphabet.
    """
    lines = [
        f"🎟 Промокод за участие в акции «{html.escape(promotion_title)}»",
        f"Код: <code>{code.code}</code>",
        *(html.escape(line) for line in _code_terms(code, names)),
    ]
    if code.valid_from > now:
        lines.append(
            f"Действует с {format_deadline(code.valid_from)} до {format_deadline(code.expires_at)}"
        )
    else:
        lines.append(f"Действует до {format_deadline(code.expires_at)}")
    lines.append("Введите его при оформлении следующей заявки")
    return "\n".join(lines)


# Telegram refuses a message over 4096 characters (counted after the HTML is parsed). The raw
# string is counted instead, which is never shorter, with some room to spare.
_TELEGRAM_TEXT_LIMIT = 4000


def _chunk_messages(
    first_header: str, next_header: str, blocks: Sequence[str], footer_lines: Sequence[str]
) -> list[str]:
    """Packs blocks under a header into texts within Telegram's limit, in order.

    The first text opens with `first_header`, later ones with `next_header`; a block is never
    cut in half, and the footer lines (after a blank line) close the last text.
    """
    footer = "\n".join(["", *footer_lines])
    chunks = [first_header]
    for block in [*blocks, footer]:
        if len(chunks[-1]) + 1 + len(block) > _TELEGRAM_TEXT_LIMIT:
            chunks.append(next_header)
        chunks[-1] += "\n" + block
    return chunks


# Under the PDF of a certificate; the code itself is in the message sent just before it.
CERTIFICATE_PDF_CAPTION = "Сертификат для печати или пересылки"


def certificates_issued(
    order_id: uuid.UUID | None, certificates: Sequence[GiftCertificate]
) -> list[str]:
    """The codes a paid order of gift certificates earned: HTML, so each is tap-to-copy.

    One block per unit. The buyer forwards the code themselves, so the text says where it
    is entered and that it holds until the date; the codes come from a fixed alphabet and
    need no escaping, the rest is ours. An order of a hundred units does not fit one
    Telegram message, so the result is a list of texts to send in order: the first has the
    header, later ones a short «(продолжение)» header, and the last carries the how-to lines.
    A unit's block is never cut in half.
    """
    many = len(certificates) > 1
    reference = f" по заявке {order_reference(order_id)}" if order_id is not None else ""
    first_header = f"🎁 {'Ваши сертификаты' if many else 'Ваш сертификат'}{reference}"
    next_header = "🎁 Сертификаты (продолжение)"
    blocks = [
        "\n".join(
            [
                "",
                f"Код: <code>{html.escape(certificate.code)}</code>",
                f"Номинал: {format_price(certificate.face_value_cents)}",
                f"Действует до {_format_day(certificate.valid_until)}",
            ]
        )
        for certificate in certificates
    ]
    footer_lines = [
        (
            "Перешлите код тому, кому хотите подарить сертификат."
            if not many
            else "Перешлите каждый код тому, кому хотите подарить сертификат."
        ),
        "Его вводят в поле промокода при оформлении заявки.",
    ]
    return _chunk_messages(first_header, next_header, blocks, footer_lines)


_MONTHS_GENITIVE = (
    "января",
    "февраля",
    "марта",
    "апреля",
    "мая",
    "июня",
    "июля",
    "августа",
    "сентября",
    "октября",
    "ноября",
    "декабря",
)


def _format_day_in_words(moment: datetime) -> str:
    """A date in the shop's timezone with the month spelled out: "30 марта 2027"."""
    try:
        local = moment.astimezone(ZoneInfo(settings.cycle_timezone))
    except (ZoneInfoNotFoundError, ValueError):
        local = moment
    return f"{local.day} {_MONTHS_GENITIVE[local.month - 1]} {local.year}"


def certificate_granted(certificate: GiftCertificate) -> str:
    """A certificate an admin gave as a gift, told to its recipient: HTML, tap-to-copy.

    The admin's words (`gift_message`), when there are any, are quoted and escaped. Unlike
    `certificates_issued` the code is the reader's own to use, not to pass on.
    """
    lines = ["🎁 Вам подарили сертификат Sululu"]
    if certificate.gift_message:
        lines.append(f"«{html.escape(certificate.gift_message)}»")
    lines += [
        f"Код: <code>{html.escape(certificate.code)}</code>",
        f"Номинал: {format_price(certificate.face_value_cents)}",
        f"Действует до {_format_day_in_words(certificate.valid_until)}",
        "Введите код в поле промокода при оформлении заявки.",
    ]
    return "\n".join(lines)


def certificates_expiring(certificates: Sequence[tuple[GiftCertificate, int]]) -> list[str]:
    """The buyer's codes that run out soon, with what is left on each: HTML, tap-to-copy.

    Takes (certificate, balance in cents) pairs, soonest first, all of one buyer. One block
    per code; like `certificates_issued` the result is a list of texts to send in order
    (the first with the header, later ones «(продолжение)», the warning closing the last),
    and a block is never cut. Codes an admin granted are the reader's own, so with nothing
    but those the line about reminding the recipient is left out.
    """
    many = len(certificates) > 1
    first_header = f"⏳ {'Скоро истекают сертификаты' if many else 'Скоро истекает сертификат'}"
    next_header = "⏳ Сертификаты (продолжение)"
    blocks = [
        "\n".join(
            [
                "",
                f"Код: <code>{html.escape(certificate.code)}</code>",
                f"Остаток: {format_price(balance)}",
                f"Действует до {_format_day(certificate.valid_until)}",
            ]
        )
        for certificate, balance in certificates
    ]
    footer_lines = ["Успейте использовать - после этой даты код не примут."]
    if any(certificate.request_id is None for certificate, _ in certificates):
        footer_lines.append("Если код уже подарен - напомните получателю.")
    return _chunk_messages(first_header, next_header, blocks, footer_lines)


def personal_promo_code(
    promotion: Promotion, *, now: datetime, names: RuleNames | None = None
) -> str:
    """The owner gave this customer a code of their own: HTML, so the code is tap-to-copy.

    The title is the owner's text and is escaped; the code string is validated on write.
    """
    assert promotion.code is not None
    lines = [
        f"🎟 Для вас персональный промокод «{html.escape(promotion.title)}»",
        f"Код: <code>{html.escape(promotion.code)}</code>",
        *(html.escape(line) for line in _code_terms(promotion, names)),
    ]
    # Without an end date only the start is named: the customer is not told it is open-ended.
    if promotion.ends_at is None:
        lines.append(f"Действует с {format_deadline(promotion.starts_at)}")
    elif promotion.starts_at > now:
        lines.append(
            f"Действует с {format_deadline(promotion.starts_at)}"
            f" до {format_deadline(promotion.ends_at)}"
        )
    else:
        lines.append(f"Действует до {format_deadline(promotion.ends_at)}")
    lines.append(_personal_code_uses(promotion.uses_per_customer))
    return "\n".join(lines)


def _personal_code_uses(uses: int | None) -> str:
    """How often a personal code works: once, a number of times, or in every cycle."""
    if uses == 1:
        return "Введите его при оформлении заявки - он сработает один раз"
    if uses is None:
        return "Введите его при оформлении заявки - он работает в каждом сборе, раз за сбор"
    times = plural(uses, "раз", "раза", "раз")
    return f"Введите его при оформлении заявки - он сработает {uses} {times}, не чаще раза за сбор"


def promo_code_expiring(
    code: PromoCode, promotion_title: str, names: RuleNames | None = None
) -> str:
    lines = [
        f"⏳ Промокод {code.code} скоро сгорит",
        f"Акция «{promotion_title}»",
        *_code_terms(code, names),
        f"Действует до {format_deadline(code.expires_at)}",
    ]
    return "\n".join(lines)


def cycle_deadline_changed(cycle: OrderCycle, previous_deadline_at: datetime) -> str:
    """Владелец сдвинул дедлайн сбора, в котором у человека лежит корзина или заявка.

    Сдвиг назад и сдвиг вперёд — разные новости, и молчать про первый нельзя совсем:
    корзина исчезает по часам, и человек, который рассчитывал оформить её «завтра»,
    иначе узнаёт о переносе уже по опустевшей корзине. Прежний срок в тексте есть —
    без него сообщение не отличить от обычного напоминания.
    """
    moved_earlier = cycle.deadline_at < previous_deadline_at
    news = "раньше" if moved_earlier else "позже"
    lines = [
        f"Сбор{cycle_mention(cycle)} закроется {news}, чем планировалось.",
        f"Было: {format_deadline(previous_deadline_at)}.",
        f"Стало: {format_deadline(cycle.deadline_at)}.",
    ]
    if moved_earlier:
        lines.append("Успейте оформить заявку - после закрытия корзина уедет в избранное")
    else:
        lines.append("Время собрать заявку ещё есть")
    return "\n".join(lines)


def cycle_closed_for_customer(cycle: OrderCycle) -> str:
    """Сбор закрылся, а заявка у человека есть — в отличие от `cart_moved_to_wishlist`,
    которое уходит тем, кто её так и не оформил.

    Про «изменить нельзя» прямо: до закрытия состав заявки правился на сайте, и именно
    это перестало работать — без строки об этом человек упирается в недоступные кнопки
    и считает их поломкой.
    """
    return (
        f"Сбор {cycle_title(cycle)} закрыт - заявки приняты!\n"
        "Изменить заявку уже нельзя. Мы подтвердим вашу заявку и напишем сюда, "
        "когда всё будет готово к выдаче"
    )


def order_resolution(status: OrderStatus) -> str:
    """Appended to the owner's notification once they've acted on it from the chat.

    The buttons go away with the edit, so without this line the message would end up
    saying nothing about what was decided — and a notification the owner scrolls past
    later has to answer "did I already handle this?" on its own.
    """
    return f"Статус: {ORDER_STATUS_LABEL[status]} (отсюда, из Telegram)"


def cycle_closed_for_owner(
    cycle: OrderCycle,
    orders_count: int,
    total_cents: int,
    certificates_cents: int,
    paid_by_certificate_cents: int = 0,
) -> str:
    """The sum is money, certificates included; the line under it says how much of it is
    nothing to buy, so the sum is not read as the size of the shopping.

    What gift certificates paid is a payment, not a discount: the sum stays, and two lines
    say how much of it they covered and how much customers still transfer."""
    certificates = (
        "\nВ том числе подарочные сертификаты: "
        f"{format_price(certificates_cents)} (закупать не нужно)"
        if certificates_cents
        else ""
    )
    paid = (
        f"\nОплачено сертификатом: {format_price(paid_by_certificate_cents)}"
        f"\nК переводу: {format_price(total_cents - paid_by_certificate_cents)}"
        if paid_by_certificate_cents
        else ""
    )
    return (
        f"Сбор {cycle_title(cycle)} закрыт.\n"
        f"Заявок: {orders_count}\n"
        f"Сумма: {format_price(total_cents)}"
        f"{certificates}"
        f"{paid}\n"
        "Отменённые заявки в сумму не входят"
    )


# ─── Replies to commands ─────────────────────────────────────────────────────────

# Named word for word in two places outside this file — the site's login steps
# (`TelegramLoginPanel` in packages/widgets) and the privacy policy
# (`apps/website/src/pages/privacy.tsx`, which quotes the text after the emoji). Rename
# it there too. The phone is the picture people look for: the reply keyboard sits
# where a typing keyboard usually is, and is easy to take for one.
SHARE_CONTACT_BUTTON = "📱 Поделиться номером телефона"

#: The first thing a newcomer reads, so it is one instruction and nothing else: which
#: button, where it is, and that it is the whole registration. What the chat is for
#: (confirmations, reminders) is said by the bot later, when it actually writes;
#: telling it up front only pushed the button's name further down. The last line is
#: for the commonest dead end — a client that keeps the reply keyboard folded, so the
#: button the text talks about is nowhere to be seen.
START = (
    "Здравствуйте! Это бот магазина Sululu.\n\n"
    f"Чтобы войти, нажмите кнопку «{SHARE_CONTACT_BUTTON}» внизу экрана - "
    "это вся регистрация, заполнять ничего не нужно.\n\n"
    "Кнопки не видно? Нажмите значок клавиатуры рядом с полем ввода"
)

#: Фиксация согласия, вторым сообщением сразу за `START`.
#:
#: Отдельным сообщением, а не абзацем в `START`, из-за одного ограничения Telegram:
#: у сообщения ровно один `reply_markup`, и приветствие занимает его reply-клавиатурой
#: с «Поделиться номером». Inline-кнопка с политикой не поместилась бы туда же, а
#: адрес строкой в тексте — это `http://localhost:3000/privacy` на деве и лишний
#: нечитаемый хвост на проде.
#:
#: Порядок именно такой: приветствие с кнопкой уходит первым, согласие — вторым, то
#: есть последним перед полем ввода, прямо над той кнопкой, о которой говорит. Аккаунт
#: заводится ровно в момент нажатия, так что сказать, что при этом сохранится, нужно
#: до него.
#:
#: Перечислено то, что действительно попадает в `users`: номер, имя из профиля Telegram
#: и сам чат. Ничего другого бот не сохраняет — подпись Telegram проверяется и
#: выбрасывается (`auth/telegram_identity.py`). Разойдётся список с таблицей — согласие
#: станет обещанием, которого магазин не держит.
CONSENT = (
    f"Нажимая «{SHARE_CONTACT_BUTTON}», вы соглашаетесь на обработку персональных "
    "данных: Sululu сохранит ваш номер, имя из профиля Telegram и этот чат - чтобы "
    "принимать заявки и писать вам о них. Аккаунт можно удалить в любой момент, "
    "и тогда эти данные стираются"
)


# ─── Main menu ───────────────────────────────────────────────────────────────────
#
# These labels are the whole interface: they are what the person taps and, being plain
# text messages, also what the handlers match on. Changing one here changes both sides
# at once — which is the point of them living in a single place.
#
# The emoji is part of the label, not decoration around it: a menu of five identical
# grey pills is read one word at a time, whereas the picture is found by shape.

MENU_HELP = "ℹ️ Помощь"
# Написать магазину: бот просит текст (`reply_prompt`) и передаёт его владельцу.
MENU_REPLY = "✍️ Написать Sululu"

# Labels of the menu as it was before it shrank to two buttons. A reply keyboard belongs
# to the chat and stays there until the bot sends another one, so customers who were
# shown the old menu still have these on screen and still tap them. They are answered
# with the new menu and the help screen (`handlers.handle_legacy_menu`) — never with
# «не понял», which is what an unmatched tap of the bot's own button would get.
LEGACY_MENU_LABELS = ("🛒 Корзина", "📦 Мои заявки", "📅 Текущий сбор", "🌐 Ссылки")

# Above the help screen for whoever tapped a button of the old menu: says where the
# button went, and travels with the new keyboard, which replaces the old one.
MENU_SIMPLIFIED = (
    f"Кнопок стало меньше: корзина, заявки, текущий сбор и ссылки теперь в «{MENU_HELP}»"
)

# Sent with the keyboard itself, when there is nothing else to say — after linking, or
# when someone asks for the menu back.
MENU_PROMPT = "Чем помочь? Выберите кнопку ниже"

# ─── Inline buttons and their answers ────────────────────────────────────────────

CONFIRM_BUTTON = "✅ Принять"
CANCEL_BUTTON = "❌ Отменить"
RECEIPT_BUTTON = "📎 Отправить чек"
# Под сообщением магазина: там это ответ на конкретное сообщение, а не письмо вообще,
# как у кнопки меню (`MENU_REPLY`).
REPLY_BUTTON = "✍️ Ответить"
PAYMENT_ACCEPT_BUTTON = "✅ Оплата получена"
PAYMENT_REJECT_BUTTON = "❌ Чек не подходит"
CHECKOUT_BUTTON = "Оформить заявку"
WISHLIST_BUTTON = "Посмотреть избранное"
CATALOG_BUTTON = "Открыть каталог"
ORDERS_BUTTON = "Все заявки на сайте"
PROMOTION_BUTTON = "Смотреть акцию"
PROMO_CODES_BUTTON = "Мои промокоды"
SITE_BUTTON = "Открыть сайт"
# The help screen is the one place in the bot that links to the site's pages, so these
# are short and carry an emoji like the menu labels: five of them sit together, and the
# right one is found by shape rather than read word by word.
HELP_CATALOG_BUTTON = "🛍 Каталог"
HELP_CART_BUTTON = "🛒 Корзина"
HELP_ORDERS_BUTTON = "📦 Мои заявки"
HELP_WISHLIST_BUTTON = "♥ Избранное"
# «Профиль», as the `/account` page titles itself on the site.
HELP_ACCOUNT_BUTTON = "👤 Профиль"
# В боте магазин называется по имени — «Sululu», а не «магазин».
INSTAGRAM_BUTTON = "Instagram Sululu"
# Под благодарностью после выдачи. «В Google» прямо в подписи: кнопка уводит из
# Telegram, и человек должен знать, куда именно.
GOOGLE_REVIEW_BUTTON = "⭐ Оставить отзыв в Google"
ADMIN_ORDERS_BUTTON = "Заявки в админке"
# Дословно как заголовок страницы и как ссылка в подвале сайта — это один документ,
# и называться он должен одинаково, где бы человек на него ни наткнулся.
PRIVACY_BUTTON = "Политика обработки данных"

# Подпись кнопки слева от поля ввода (`set_chat_menu_button`), открывающей Mini App.
# «Каталог», а не «Открыть сайт»: это не ссылка наружу, а магазин внутри Telegram,
# и человек не должен ждать, что его сейчас выкинет в браузер.
MINI_APP_BUTTON = "Каталог"

# Unlinking is the one destructive thing the bot can do, and it now sits behind a
# button rather than a typed command — so it asks first. The confirming label repeats
# the verb instead of saying "да": a lone "да" under a scrolled-past question is how
# people confirm things they didn't mean to.
UNLINK_BUTTON = "🔌 Отвязать чат"
UNLINK_CONFIRM_BUTTON = "Отвязать"
UNLINK_KEEP_BUTTON = "Оставить как есть"

UNLINK_CONFIRM = (
    "Отвязать этот чат от вашего аккаунта? Заявки и избранное останутся на сайте, но "
    "уведомления и вход через Telegram сюда больше не придут"
)
UNLINK_KEPT = "Ничего не меняю - чат остался привязан"

# Toasts, not messages: Telegram shows these on the button itself and cuts them at 200
# characters, so each says one thing and stops.
CALLBACK_NOT_FOR_YOU = "Эта кнопка работает только у админов Sululu"
CALLBACK_ORDER_GONE = "Заявка не найдена - возможно, она уже удалена"
CALLBACK_ORDER_MOVED_ON = (
    "С этой заявкой уже что-то произошло: её отменили или она ушла дальше по статусам. "
    "Откройте админку, чтобы посмотреть"
)
CALLBACK_CERTIFICATE_PARTIALLY_USED = (
    "Сертификат из этой заявки уже частично потрачен - сначала отзовите остаток "
    "в разделе «Сертификаты» в админке"
)
CALLBACK_ORDER_HAS_CERTIFICATES = "В заявке выданы сертификаты - отмените её из админки"
CALLBACK_NOT_LINKED = "Этот чат и так не привязан к аккаунту"
CALLBACK_PAYMENT_ALREADY_ACCEPTED = "Оплата по этой заявке уже подтверждена"
CALLBACK_PAYMENT_ACCEPTED = "Оплата отмечена - заявка подтверждена"
CALLBACK_RECEIPT_REJECTED = "Чек отклонён - покупатель получит сообщение"
CALLBACK_RECEIPT_NOT_AWAITED = "Эта заявка уже не ждёт оплаты"
CALLBACK_RECEIPT_FILE_GONE = "Не вижу файла - пришлите чек ещё раз"

# Ответ на слишком частые нажатия (`throttling.py`). Про «секунду» — чтобы человек
# понял, что ждать нужно мгновение, а не что бот сломался: молчание в ответ на нажатие
# читается именно как поломка.
TOO_FAST = "Слишком много запросов подряд. Подождите секунду и попробуйте снова"


def callback_applied(status: OrderStatus) -> str:
    return f"Заявка - {ORDER_STATUS_LABEL[status].lower()}"


LINKED = "Готово! Этот чат привязан к вашему номеру телефона.\nКнопки ниже - всё, что я умею"

# Ответ на вход с сайта. Про «вернитесь на вкладку» — не вежливость: вкладка входит сама,
# и без этой строки человек остаётся в Telegram ждать кода, которого больше не бывает.
LOGIN_CONFIRMED = (
    "Вход подтверждён. Вернитесь на вкладку с сайтом - она уже впустила вас\n"
    "Кнопки ниже - всё, что я умею"
)


# Второе сообщение сразу после входа — единственное место, где человек может узнать,
# что вход был не его. Ссылка `t.me/…?start=` — обычный текст в чате: её можно переслать,
# и до появления этой кнопки чужой тап впускал в аккаунт ту вкладку, что ссылку создала.
def login_alert(authorized_at: datetime) -> str:
    return (
        f"Вход на сайт подтверждён {format_deadline(authorized_at)}.\n"
        "Если вы не входили - например, открыли ссылку из чужого сообщения - "
        "нажмите «Это не я»: я закрою вход и завершу все сеансы на сайте"
    )


LOGIN_REJECT_BUTTON = "🚫 Это не я"

# "In a few minutes" rather than "now": access tokens are stateless (`get_current_user`
# makes no DB lookup), so revoking ends every refresh token but a tab that is already
# open keeps working for the rest of its `JWT_ACCESS_TTL_SECONDS`. Saying "все сеансы
# завершены" alone was a promise this design cannot keep, and a security message that
# overstates is worse than one that admits a gap. No exact figure on purpose: the TTL is
# configurable and the copy is not.
LOGIN_REJECTED = (
    "Вход отменён: войти по этой ссылке больше нельзя, все сеансы на сайте завершены.\n"
    "Если сайт уже был открыт в чужой вкладке, доступ там пропадёт в течение "
    "нескольких минут.\n"
    "Чтобы войти самому, откройте сайт и нажмите «Войти через Telegram» - "
    "ссылку из чужого сообщения открывать не нужно"
)

CALLBACK_LOGIN_GONE = "Этот вход уже закрыт - отменять нечего"

ALREADY_LINKED = (
    "Этот чат уже привязан к вашему номеру. Чтобы войти на сайте, нажмите там "
    "«Войти через Telegram» - я подтвержу вход сам"
)

# Прислали чужую карточку контакта. Формулировка без обвинений: чаще всего это
# промах по списку контактов, а не попытка привязать чужой номер.
FOREIGN_CONTACT = (
    "Привязать можно только свой номер телефона. Отправьте /start и нажмите "
    "«Поделиться номером телефона» - Telegram подставит ваш номер сам"
)

NOT_LINKED = (
    "Этот чат не привязан к аккаунту. Нажмите «Поделиться номером телефона» - "
    "тогда я смогу присылать уведомления о заявках и передавать ваши сообщения Sululu"
)


def help_text(cycle: OrderCycle | None, site_url: str | None) -> str:
    """The «Помощь» screen — everything the bot shows on its own, apart from the chat
    with the shop.

    It answers what the four removed buttons used to: whether a cycle is open and until
    when (first, since it is asked most), how an order goes from the cart to the receipt,
    what the bot will write about unprompted, and how to reach Sululu. The cart, orders,
    wishlist and account are buttons under the message (`keyboards.help_actions`).

    `site_url` is the address in words for when Telegram won't take a button to the site
    (local development): without it the text would point at buttons that aren't there.
    """
    parts = [
        current_deadline(cycle),
        "Как заказать: соберите корзину в каталоге и оформите заявку до дедлайна. "
        "Когда Sululu подтвердит заявку, я пришлю счёт и реквизиты - оплатите "
        "переводом и пришлите чек сюда, фотографией или PDF-файлом.",
        "Сам напишу, когда откроется новый сбор, когда до дедлайна останутся сутки "
        "и когда изменится статус вашей заявки.",
        f"Вопрос к Sululu - нажмите «{MENU_REPLY}», я передам сообщение. "
        "Новинки и анонсы - в Instagram.",
    ]
    if site_url is None:
        parts.append("Каталог, корзина, заявки, избранное и профиль - кнопками ниже.")
    else:
        parts.append(f"Каталог, корзина, заявки, избранное и профиль - на сайте:\n{site_url}")
    parts.append("Кнопки пропали? /menu вернёт их, /help - эта справка")
    return "\n\n".join(parts)


# Ответ на любой текст, который не совпал с кнопкой. Приходит вместе с клавиатурой:
# чаще всего это как раз человек, у которого кнопки свёрнуты и который поэтому пишет
# словами, — и тогда ответ должен не объяснять, а вернуть кнопки. Вторая строка — для
# того, кто писал магазину: просто текст в чат бот не пересылает, только ответ.
FALLBACK = (
    "Не понял вас. Выберите кнопку ниже 👇\n\n"
    f"Если хотите, чтобы я передал сообщение Sululu, нажмите «{MENU_REPLY}» "
    "или ответьте на сообщение Sululu"
)

# Ответ, который некому передать: ни у одного владельца нет привязанного чата или
# Telegram их не принял. Не FALLBACK — тот предложил бы «Ответить» тому, кто только
# что это сделал.
CUSTOMER_REPLY_NOT_DELIVERED = (
    f"Не получилось передать сообщение Sululu. Попробуйте позже или напишите "
    f"в Instagram - он в «{MENU_HELP}»"
)

UNLINKED = "Чат отвязан. Подтверждения заявок и напоминания сюда больше не придут"

# Отдельным сообщением, а не хвостом UNLINKED: клавиатура принадлежит чату, а не
# сообщению, и снять её редактированием старого сообщения нельзя — нужно новое.
UNLINK_NEXT = "Захотите вернуть - нажмите «Поделиться номером телефона» после /start"


def current_deadline(cycle: OrderCycle | None) -> str:
    if cycle is None:
        # Not a failure — an ordinary state of the shop between cycles.
        return "Сейчас сбор заказов закрыт. Как только откроется новый, я напишу"
    # Без подписи от «Сбор — заявки до…» остаётся заголовок ни о чём: отвечаем прямо.
    if not cycle.label:
        return f"Заявки принимаются до {format_deadline(cycle.deadline_at)}"
    return f"Сбор {cycle_title(cycle)} - заявки до {format_deadline(cycle.deadline_at)}"
