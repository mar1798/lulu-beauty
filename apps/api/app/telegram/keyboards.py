"""Inline keyboards, and the callback payloads that come back from them.

Deliberately not in `messages.py`: that module is words. A keyboard is the one part of a
notification that is also an interface — its `callback_data` outlives the message it was
attached to and has to stay parseable by whatever the handler looks like months later, so
the format lives next to the filter that decodes it rather than next to prose.
"""

import logging
import uuid
from collections.abc import Mapping
from typing import Literal
from urllib.parse import quote, urlparse

from aiogram.filters.callback_data import CallbackData
from aiogram.types import (
    InlineKeyboardButton,
    InlineKeyboardMarkup,
    KeyboardButton,
    ReplyKeyboardMarkup,
    WebAppInfo,
)

from app.certificates.redemption import AppliedCertificate
from app.config import settings
from app.orders.models import Order, OrderStatus
from app.telegram import messages

logger = logging.getLogger("app.telegram.keyboards")

OrderActionName = Literal["confirm", "cancel"]


# ─── The menu itself ─────────────────────────────────────────────────────────────
#
# A reply keyboard rather than an inline one, and that is the whole design decision
# here: an inline menu lives inside one message and scrolls away with it, so the way
# back to it is remembering which message it was — the same problem typed commands
# have. A reply keyboard sits under the input field, survives every message, and is
# the only thing in Telegram that is always in the same place.
#
# Cost of the choice: a reply keyboard occupies the message's single `reply_markup`
# slot, so a message carrying it cannot also carry inline buttons. Hence the split
# below — the menu ships with the framing replies (linked / login / menu / fallback),
# while the help screen carries its own inline link buttons and simply leaves the
# persistent menu standing underneath.


def main_menu() -> ReplyKeyboardMarkup:
    """Two buttons: a person to write to, and the help screen that answers the rest.

    It used to hold six — cart, orders, the current cycle and links besides these — and
    read as a control panel for a bot whose real job is notifications. Everything those
    four showed is one tap into «Помощь» now (`help_actions`), as the site itself.
    `is_persistent` keeps it up instead of collapsing back to the letter keyboard after
    every tap.
    """
    return ReplyKeyboardMarkup(
        keyboard=[
            [KeyboardButton(text=messages.MENU_REPLY), KeyboardButton(text=messages.MENU_HELP)],
        ],
        resize_keyboard=True,
        is_persistent=True,
    )


def share_contact() -> ReplyKeyboardMarkup:
    """The only keyboard an unlinked chat gets: there is nothing else to offer it.

    `one_time_keyboard` because this button is pressed exactly once per account — the
    menu takes its place the moment the contact arrives.
    """
    return ReplyKeyboardMarkup(
        keyboard=[[KeyboardButton(text=messages.SHARE_CONTACT_BUTTON, request_contact=True)]],
        resize_keyboard=True,
        one_time_keyboard=True,
    )


class OrderAction(CallbackData, prefix="order"):
    """What the owner pressed, and which order they pressed it on.

    Telegram caps `callback_data` at 64 bytes; this packs to "order:confirm:" plus a
    dash-less UUID — 46 — so the order id travels whole and the handler needs no
    server-side table mapping short tokens back to orders.
    """

    action: OrderActionName
    order_id: uuid.UUID


# The only two moves worth making without opening the admin panel: the payment comes
# through the receipt's own buttons, and everything after it (READY, COMPLETED) happens
# when the goods are physically in hand, which is not a moment anyone spends looking at a
# week-old notification.
#
# "confirm" keeps its name though it now takes the order to AWAITING_PAYMENT: it is
# packed into the buttons of notifications already sitting in the owners' chats.
ACTION_STATUS: dict[OrderActionName, OrderStatus] = {
    "confirm": OrderStatus.AWAITING_PAYMENT,
    "cancel": OrderStatus.CANCELLED_BY_OWNER,
}


def order_actions(order_id: uuid.UUID) -> InlineKeyboardMarkup:
    """Confirm/cancel under the owner's new-order notification, plus the way in.

    The admin link is a second row rather than a third button: the two decisions belong
    together, and "look at it properly first" is what the owner does when neither of them
    is obvious from the notification alone. It is dropped when the site isn't addressable
    from Telegram (`_site_button`), like every other link here.
    """
    rows = [
        [
            InlineKeyboardButton(
                text=messages.CONFIRM_BUTTON,
                callback_data=OrderAction(action="confirm", order_id=order_id).pack(),
            ),
            InlineKeyboardButton(
                text=messages.CANCEL_BUTTON,
                callback_data=OrderAction(action="cancel", order_id=order_id).pack(),
            ),
        ]
    ]
    admin = _site_button(ADMIN_ORDERS_PATH, messages.ADMIN_ORDERS_BUTTON)
    if admin is not None:
        rows.append([admin])
    return InlineKeyboardMarkup(inline_keyboard=rows)


class ReceiptAction(CallbackData, prefix="rcpt"):
    """«📎 Отправить чек» under the bill. 37 bytes packed.

    It only asks for the file: whatever the customer sends next is matched to an order by
    `handle_receipt` on its own, so nothing has to remember that the button was pressed —
    a restart between the tap and the photo loses nothing.
    """

    order_id: uuid.UUID


def receipt_actions(order_id: uuid.UUID) -> InlineKeyboardMarkup:
    """Under the bill: the receipt button, then the order list when the site is linkable."""
    rows = [
        [
            InlineKeyboardButton(
                text=messages.RECEIPT_BUTTON,
                callback_data=ReceiptAction(order_id=order_id).pack(),
            )
        ]
    ]
    orders = _site_button(ORDERS_PATH, messages.ORDERS_BUTTON)
    if orders is not None:
        rows.append([orders])
    return InlineKeyboardMarkup(inline_keyboard=rows)


class ReplyAction(CallbackData, prefix="reply"):
    """«✍️ Ответить» under the owner's message. 38 bytes packed, 6 without an order.

    Like `ReceiptAction`, it only asks: the prompt names the order, and the answer is a
    reply to the prompt, so nothing is remembered between the tap and the text. No order
    when the owner answered, in the chat, a message the customer wrote from the menu.
    """

    order_id: uuid.UUID | None = None


class ReceiptOrderChoice(CallbackData, prefix="rcptfor"):
    """The customer's answer to «за какую заявку этот чек?». 40 bytes packed.

    The file is not in here — it is the message the question replies to, which Telegram
    hands back with the callback.
    """

    order_id: uuid.UUID


def receipt_order_choice(
    orders: list[Order], certificates: Mapping[uuid.UUID, AppliedCertificate] | None = None
) -> InlineKeyboardMarkup:
    return InlineKeyboardMarkup(
        inline_keyboard=[
            [
                InlineKeyboardButton(
                    text=messages.receipt_order_choice(order, (certificates or {}).get(order.id)),
                    callback_data=ReceiptOrderChoice(order_id=order.id).pack(),
                )
            ]
            for order in orders
        ]
    )


PaymentActionName = Literal["accept", "reject"]


class PaymentAction(CallbackData, prefix="pay"):
    """The owner's verdict on one receipt. "pay:accept:" plus a dash-less UUID — 43 bytes.

    Carries the receipt, not the order: rejecting is about this file, and the customer may
    have sent another one since.
    """

    action: PaymentActionName
    receipt_id: uuid.UUID


def payment_actions(receipt_id: uuid.UUID) -> InlineKeyboardMarkup:
    return InlineKeyboardMarkup(
        inline_keyboard=[
            [
                InlineKeyboardButton(
                    text=messages.PAYMENT_ACCEPT_BUTTON,
                    callback_data=PaymentAction(action="accept", receipt_id=receipt_id).pack(),
                ),
                InlineKeyboardButton(
                    text=messages.PAYMENT_REJECT_BUTTON,
                    callback_data=PaymentAction(action="reject", receipt_id=receipt_id).pack(),
                ),
            ]
        ]
    )


class LoginAction(CallbackData, prefix="login"):
    """Disowning a sign-in the bot has just vouched for.

    Packs to "login:" plus a dash-less UUID — 38 bytes, inside Telegram's 64 — so the
    session id travels whole and the handler needs no table of short tokens. One action
    only: the affirmative answer is the tap that already happened.
    """

    session_id: uuid.UUID


def login_reject(session_id: uuid.UUID) -> InlineKeyboardMarkup:
    """The single button under the post-login warning.

    Alone in its markup, and without a matching «это я»: an honest sign-in needs no
    second press, and offering one would turn every login into a two-step flow to guard
    against a case that is rare and reversible.
    """
    return InlineKeyboardMarkup(
        inline_keyboard=[
            [
                InlineKeyboardButton(
                    text=messages.LOGIN_REJECT_BUTTON,
                    callback_data=LoginAction(session_id=session_id).pack(),
                )
            ]
        ]
    )


MenuActionName = Literal["unlink", "unlink_confirm", "unlink_cancel"]


class MenuAction(CallbackData, prefix="menu"):
    """Presses that belong to the menu itself rather than to an order.

    Only unlinking needs one so far: it is the single destructive thing in here, and a
    button is easier to hit by accident than a typed `/unlink` ever was — so it asks
    first, and the question and the answer both travel as callbacks.
    """

    action: MenuActionName


# The shop's Instagram: the only place the owner speaks outside this bot, and the one
# address here that is public by construction — no `_is_public_url` dance, it links from
# local development too. Kept in step by hand with the same constant on the site
# (`apps/website/src/utils/contacts.ts`), which feeds the footer and the FAQ.
INSTAGRAM_URL = "https://www.instagram.com/sululu_kg"

CHECKOUT_PATH = "/checkout"
CART_PATH = "/cart"
ACCOUNT_PATH = "/account"
WISHLIST_PATH = "/wishlist"
CATALOG_PATH = "/catalog"
ORDERS_PATH = "/orders"
ADMIN_ORDERS_PATH = "/admin/orders"
PRIVACY_PATH = "/privacy"
PROMO_CODES_PATH = "/promocodes"
PROMOTIONS_PATH = "/promotions"


def instagram_button() -> InlineKeyboardButton:
    """The shop's Instagram, and unlike `_site_button` it is never None: the address is
    a public one whatever `WEBSITE_BASE_URL` happens to be pointing at."""
    return InlineKeyboardButton(text=messages.INSTAGRAM_BUTTON, url=INSTAGRAM_URL)


def help_actions() -> InlineKeyboardMarkup:
    """Under the help text: every page a customer comes to the bot for, the Instagram,
    and the way out of the binding.

    The catalog alone on top — it is where an order starts, and with the cycle's date
    right above it in the text it is the obvious next tap. Then the customer's own pages
    in pairs (cart and orders, wishlist and account), Instagram, and unlink last: it is
    used once, if ever, and the bottom is where a stray thumb lands least.

    The site buttons drop out on a host Telegram won't link to (`_site_button`); the
    text then gives the address in words (`messages.help_text`). Instagram and unlink
    stay in any case, so the markup is never empty.
    """
    pages = [
        (CATALOG_PATH, messages.HELP_CATALOG_BUTTON),
        (CART_PATH, messages.HELP_CART_BUTTON),
        (ORDERS_PATH, messages.HELP_ORDERS_BUTTON),
        (WISHLIST_PATH, messages.HELP_WISHLIST_BUTTON),
        (ACCOUNT_PATH, messages.HELP_ACCOUNT_BUTTON),
    ]
    links = [b for path, text in pages if (b := _site_button(path, text)) is not None]
    rows = [links[:1], links[1:3], links[3:5]]
    rows += [
        [instagram_button()],
        [
            InlineKeyboardButton(
                text=messages.UNLINK_BUTTON,
                callback_data=MenuAction(action="unlink").pack(),
            )
        ],
    ]
    return InlineKeyboardMarkup(inline_keyboard=[row for row in rows if row])


def unlink_confirm() -> InlineKeyboardMarkup:
    """Yes/no on unlinking. "Оставить как есть" first — the harmless answer is the one
    a thumb lands on when the message is read too fast."""
    return InlineKeyboardMarkup(
        inline_keyboard=[
            [
                InlineKeyboardButton(
                    text=messages.UNLINK_KEEP_BUTTON,
                    callback_data=MenuAction(action="unlink_cancel").pack(),
                ),
                InlineKeyboardButton(
                    text=messages.UNLINK_CONFIRM_BUTTON,
                    callback_data=MenuAction(action="unlink_confirm").pack(),
                ),
            ]
        ]
    )


def catalog_link() -> InlineKeyboardMarkup | None:
    """Under the news that a cycle has opened — the only useful thing to do about it."""
    return _site_link(CATALOG_PATH, messages.CATALOG_BUTTON)


def orders_link() -> InlineKeyboardMarkup | None:
    """Under every message about an order: the full list and each order's details."""
    return _site_link(ORDERS_PATH, messages.ORDERS_BUTTON)


def owner_message_actions(order_id: uuid.UUID | None) -> InlineKeyboardMarkup:
    """Under the owner's own message: answer it here, or the usual list and Instagram.

    «Ответить» first — the text asks for a reply, and a swipe-to-reply is not something
    everyone knows to do; the button sends a `ForceReply` prompt that does it for them.
    """
    reply = InlineKeyboardButton(
        text=messages.REPLY_BUTTON, callback_data=ReplyAction(order_id=order_id).pack()
    )
    return InlineKeyboardMarkup(inline_keyboard=[[reply], *owner_contact_actions().inline_keyboard])


def owner_contact_actions() -> InlineKeyboardMarkup:
    """Under the messages that send the customer to the owner — a deleted order, one the
    owner cancelled, a rejected receipt: the list, and the way to write. The thanks after
    pickup gets the same rows through `order_completed_actions`, under its review button.

    Instagram is the point of this keyboard — the cancellations tell the customer to
    write in Instagram if it is a mistake, the thanks asks for impressions, and without
    the button either means finding the shop's account by hand. Never `None` for the same reason as
    `help_actions`: on a non-addressable host the orders row drops out and Instagram
    still stands.
    """
    rows = []
    orders = _site_button(ORDERS_PATH, messages.ORDERS_BUTTON)
    if orders is not None:
        rows.append([orders])
    rows.append([instagram_button()])
    return InlineKeyboardMarkup(inline_keyboard=rows)


def order_completed_actions() -> InlineKeyboardMarkup:
    """Under the thanks after pickup: the Google review on top, then what
    `owner_contact_actions` offers.

    The thanks asks for impressions, and a review on the Business Profile is where they
    help the shop most — it is what ranks Sululu on the map for a plain «косметика».
    On top for that reason. Without `GOOGLE_REVIEW_URL` (an unverified profile has no
    review link) the button drops out and the keyboard is the contact one unchanged.
    """
    contact = owner_contact_actions().inline_keyboard
    review_url = settings.google_review_url
    if not review_url:
        return InlineKeyboardMarkup(inline_keyboard=contact)
    review = InlineKeyboardButton(text=messages.GOOGLE_REVIEW_BUTTON, url=review_url)
    return InlineKeyboardMarkup(inline_keyboard=[[review], *contact])


def privacy_link() -> InlineKeyboardMarkup | None:
    """Under the consent message the bot sends before anyone shares a number.

    A button rather than the address written out, and that is the whole reason this
    message is separate from the greeting: `share_contact()` takes the greeting's single
    `reply_markup` slot, so the policy could only have travelled as text — which reads as
    `http://localhost:3000/privacy` in development and as an unclickable tail in
    production.

    `None` on a host Telegram won't link to (`_site_button`), like every other link here.
    The consent still sends; it simply loses its way to the document, which is the same
    trade the cart reminder and the order list already make on localhost.
    """
    return _site_link(PRIVACY_PATH, messages.PRIVACY_BUTTON)


def site_is_linkable() -> bool:
    """Whether the help screen's page buttons are there, or the text has to spell the
    address out in words (`messages.help_text`)."""
    return _site_button(path="", text=messages.SITE_BUTTON) is not None


def site_url() -> str:
    """The address in words, for when Telegram won't take the button (`_is_public_url`)."""
    return settings.website_base_url.rstrip("/")


def admin_orders_link() -> InlineKeyboardMarkup | None:
    """Under the owner's summaries: the tally is read in the chat, worked through here."""
    return _site_link(ADMIN_ORDERS_PATH, messages.ADMIN_ORDERS_BUTTON)


def checkout_link() -> InlineKeyboardMarkup | None:
    """A link straight to checkout under the cart reminder — or nothing, if the site
    isn't publicly addressable.

    The reminder exists to be acted on, and "go find the site yourself" is most of the
    friction between reading it and checking out.
    """
    return _site_link(CHECKOUT_PATH, messages.CHECKOUT_BUTTON)


def promotion_link(slug: str) -> InlineKeyboardMarkup | None:
    """Under the announcement of a promotion: its page, where the terms are."""
    return _site_link(f"{PROMOTIONS_PATH}/{quote(slug, safe='')}", messages.PROMOTION_BUTTON)


def promo_codes_link() -> InlineKeyboardMarkup | None:
    """Under a promo code message: the page where all the customer's codes live."""
    return _site_link(PROMO_CODES_PATH, messages.PROMO_CODES_BUTTON)


def wishlist_link() -> InlineKeyboardMarkup | None:
    """Under "your cart moved to the wishlist" — the one thing to do about that news."""
    return _site_link(WISHLIST_PATH, messages.WISHLIST_BUTTON)


def mini_app_url() -> str | None:
    """Where the Mini App button opens, or None when the site can't be one.

    Stricter than a url button: Telegram opens a Mini App inside its own webview and
    requires HTTPS for it, so plain http — which is what local development runs on —
    is not merely unlinkable but unopenable. The catalog rather than the home page:
    a Mini App is entered to shop, and the landing is a step on the way there.
    """
    base = settings.website_base_url.rstrip("/")
    url = f"{base}{CATALOG_PATH}"
    if not _is_public_url(url) or not url.startswith("https://"):
        logger.info("WEBSITE_BASE_URL %r is not https; the Mini App button is not published", base)
        return None
    return url


def _site_link(path: str, text: str) -> InlineKeyboardMarkup | None:
    button = _site_button(path, text)
    if button is None:
        return None
    return InlineKeyboardMarkup(inline_keyboard=[[button]])


def _site_button(path: str, text: str) -> InlineKeyboardButton | None:
    """One link to the site, or None when the configured site isn't publicly addressable.

    On https the button opens the page as a Mini App rather than in the browser: the
    Mini App signs the customer in from `initData` without a single tap, while a plain
    url button lands them on the site as a guest — «Оформить» under the cart reminder
    would open checkout with an empty guest cart. Plain http can't be a Mini App
    (`mini_app_url`), so there the button stays a url one.

    Split out of `_site_link` for the help keyboard, which mixes a link with a callback
    button in the same markup and so can't take a whole markup back.
    """
    base = settings.website_base_url.rstrip("/")
    url = f"{base}{path}"
    if not _is_public_url(url):
        # Once per sweep at most, and only in local dev — see _is_public_url.
        logger.debug("WEBSITE_BASE_URL %r is not linkable from Telegram; sending no button", base)
        return None

    if url.startswith("https://"):
        return InlineKeyboardButton(text=text, web_app=WebAppInfo(url=url))
    return InlineKeyboardButton(text=text, url=url)


def button_target(button: InlineKeyboardButton) -> str | None:
    """Where a link button leads, whichever of the two kinds `_site_button` made it."""
    if button.web_app is not None:
        return button.web_app.url
    return button.url


def _is_public_url(url: str) -> bool:
    """Whether Telegram will accept this as a url button.

    Telegram validates url buttons on its own side and rejects hosts it can't treat as
    public — `localhost`, a bare hostname, anything without a dot — with
    BUTTON_URL_INVALID, which fails the whole `sendMessage`, not just the button. The
    dev site lives on localhost, so the choice there is between a reminder without a
    button and no reminder at all.
    """
    parsed = urlparse(url)
    return parsed.scheme in {"http", "https"} and "." in (parsed.hostname or "")
