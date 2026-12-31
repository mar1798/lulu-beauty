# Domain model and business rules

The rules the code enforces, and the reasoning behind the ones that look arbitrary. Source of
truth: `apps/api/app/*/models.py` and `*/service.py`.

## Glossary

| Term               | In code            | Meaning                                                                                                                                                                                         |
| ------------------ | ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Order cycle / сбор | `OrderCycle`       | A collection window with a deadline. The shop buys once per cycle.                                                                                                                              |
| Request / заявка   | `Order`            | What a customer submits. Called "order" in code, "заявка" in Russian copy — nothing is paid on the site, so it is a request to buy.                                                             |
| Admin              | `Role.ADMIN`       | Someone who runs the shop day to day. There may be several. Called "admin" in the UI too — Russian copy says "владелец" only about the person who owns the shop, never about a level of access. |
| Super admin        | `Role.SUPER_ADMIN` | The shop's own account: the only one that hands out and takes back `ADMIN`, and the only one whose own role nothing can change. Exactly one, created by the seed.                               |
| Customer           | `Role.CUSTOMER`    | Everyone else. Created by the bot when they share a contact.                                                                                                                                    |

## Users and roles

`Role` is `CUSTOMER`, `ADMIN` or `SUPER_ADMIN`. Accounts are keyed by a **phone number
normalized to E.164** (`app/common/phone.py`) and are created in exactly one place:
`telegram/handlers.py`, when someone shares their contact with the bot. There is no
registration endpoint, no password column and no OTP — see [telegram.md](telegram.md#sign-in).

- ADMIN and SUPER_ADMIN see the same admin panel (`require_admin` accepts both, via
  `ADMIN_ROLES` in `app/auth/models.py`). They differ over exactly one thing: who may
  change roles. Both checks read the role from the `users` row, not the token, so a
  demotion takes effect on the next request; it also revokes the demoted account's
  refresh tokens (`UsersService.set_role`).
- `PATCH /admin/users/{id}/role` is **SUPER_ADMIN-only** (`require_super_admin`, otherwise
  `super_admin_only`). It grants and revokes `ADMIN`, and nothing else: `SUPER_ADMIN`
  cannot be handed out (`super_admin_not_assignable`) and the row that holds it cannot be
  changed by anybody, its own owner included (`super_admin_immutable`).
- That immutability is what keeps the shop out of a locked panel: there is always one
  account with a way in, so no sequence of role changes can end with zero admins. It
  replaced the older "you cannot change your own role" rule, which only held while every
  admin could hand the role out.
- The head owner is bootstrapped by `uv run python -m app.scripts.seed` from `OWNER_PHONE` /
  `OWNER_NAME` — the only way the role is ever assigned, and the way back in if the panel
  is ever lost. The script normalizes the phone the same way the bot does — an unnormalized
  `OWNER_PHONE` used to produce a second, CUSTOMER account with no way into the admin panel.
- Anything addressed to "the owner" goes to **every** admin of either role
  (`telegram/recipients.get_owners`).

### Delivery details on the profile

A profile carries two optional free-text fields the customer fills in on `/account`:
`delivery_address` and `delivery_note` («Как удобнее получить» — pick-up, a courier, a
parcel to another town, a convenient time). Both are `String(500)`, edited through
`PATCH /users/me`; `""` and blank text are stored as `NULL`, so "not filled in" has one
spelling. Line breaks survive (`common/text.multi_line`) — an address reads better with the
flat on its own line — while tabs, padding and empty lines do not.

They are deliberately unstructured and there is no delivery-method enum: nothing in the
shop delivers anything, the hand-over is arranged in person after payment, and the owner
reads these as text. The admin order list shows them in an expanded order
(`customerDeliveryAddress`/`customerDeliveryNote` on `AdminOrderResponse`), taken from the
profile **as it is now**, not copied onto the order at checkout — the address that matters
is the one on the day of the hand-over. Erasure clears both. The privacy policy lists them
(`pages/privacy.tsx`, section 3); a new profile field means a new line there.

### Erasing an account

A customer may erase their own account from `/account` (`DELETE /users/me`,
`UsersService.delete_account`). It is the only way to withdraw the consent given in the
bot, so it is deliberately not something the owner has to be asked for.

It is **not** `DELETE FROM users`. Every order points at that row with `ON DELETE
CASCADE`, so removing it would take the shop's record of goods it bought and handed over
with it — including cycles that closed months ago. What goes is the data about the
person; what stays is a nameless row and the order history hanging off it:

- `phone` is overwritten with a per-row placeholder (the column is UNIQUE and NOT NULL, so
  erasing it means filling it), `name` becomes "Удалённый аккаунт", `telegram_chat_id` and
  both delivery fields are cleared and `deleted_at` is stamped.
- Cart, wishlist, refresh tokens and any waiting login session are deleted outright, and
  so are the account's wanted-product wishes: those carry their own copy of the name and
  the number, which is the one thing this erasure is about.
- **`CONFIRMED` and `READY` orders refuse the erasure** (`409
account_has_unfinished_orders`, `DELETION_BLOCKING_STATUSES`). The goods behind them
  were already bought and are still the customer's to collect; erasing would cancel a
  purchase that was already made and leave the owner without a name or a number to ask
  about it. The person collects the goods, or asks the owner to move the order — their own
  cancellation stops at `AWAITING_PAYMENT` (`customer_flags`), whatever the cycle is doing,
  so "cancel it yourself" is advice they cannot act on — and then deletes. The account page
  asks `GET /users/me/deletion` before it draws the button, so this arrives as a disabled
  button naming the orders, not as an error after the confirmation.
- **`PENDING` and `AWAITING_PAYMENT` orders** are withdrawn as `CANCELLED_BY_CUSTOMER` —
  none of them is paid for, and the customer could cancel each one themselves
  (`DELETION_WITHDRAWN_STATUSES`) — and the owner is told in one message naming them
  (`messages.account_deleted_for_owner`). Finished and already-cancelled orders are left
  exactly as they are.
- **Gift certificates the account holds** (bought, or granted to it) keep working:
  `gift_certificates.buyer_id` keeps pointing at the nameless row, so the codes stay valid (a code is a bearer instrument, whoever
  holds it spends it), `GET /me/certificates` has nobody to ask for them, and nothing is
  revoked. A reservation of an unpaid order the erasure withdraws is released like any
  cancellation (`CertificateRedemptionService.release`). The deletion dialog on `/account` says so
  for both kinds, while `/privacy` still speaks of bought ones only, so the person saves or
  forwards the codes first. The one thing
  cleared on those rows is what an admin wrote on a granted certificate (`grant_note`,
  `gift_message`), which may name the person ([Granting](#granting-a-certificate)).
- To every reader the row is gone: `UsersService.get` raises `UserNotFoundError` for it,
  it drops out of `/admin/users`, and it is absent from `OrdersService.load_customers` and
  `recipients.get_users`, so the admin order list shows its orders with `—` and the bot
  addresses nobody. The released phone number can start a brand-new account.
- **No account with admin rights can be erased** — neither role (`account_not_deletable`).
  Erasure is a customer's right over their own data; an admin row is a way into the shop's
  panel, granted by the owner, and handing it back is `set_role` to `CUSTOMER` first —
  after which it erases like anybody else's. SUPER_ADMIN is that rule at its strongest, for
  the same reason its role cannot be changed at all. The site hides the button from both.
  This is also what lets `recipients.get_owners` select on role alone: an erased admin —
  nameless, with no chat to send to, yet still in the owner fan-out — is a state the table
  cannot reach.

The page says so afterwards rather than navigating away: on a `204` it replaces the
profile form with a farewell naming what was erased, and the person leaves for the
catalogue themselves. A silent redirect is indistinguishable from a failure — which is
what it was taken for. A refusal is shown at the delete button, not at the name field,
for the same reason: that is where the person is looking.

The session ends with the account: refresh tokens and waiting login sessions are deleted
rows, and the site posts `/api/auth/logout` straight after the `DELETE`, which clears the
`lb_at`/`lb_rt` cookies whatever the backend answers. What cannot be taken back is an
access token already copied out of a cookie: those are verified without a DB lookup by
design, so one keeps opening the customer endpoints until it expires (up to
`JWT_ACCESS_TTL_SECONDS`, 15 minutes), exactly as it does after `revoke_all_for_user`. The
exceptions are the paths that create something on the account's behalf — checkout and
`POST /cart/items` go through `require_live_user`, which reads `deleted_at` — and the admin
surface, whose role check reads the database too (see the roles above).

## The order cycle

A cycle has a `deadline_at`, an optional `label`, and a status: `UPCOMING` → `ACTIVE` →
`CLOSED`.

**There is at most one open cycle.** Creating a second one, or moving a closed cycle's
deadline back into the future while another is open, fails with `active_cycle_exists`. A
second open cycle would silently become "the" cycle by nearest deadline while customers'
carts stayed attached to the first one.

`get_active_cycle()` requires _both_ `deadline_at > now` **and** `status != CLOSED` — the owner
can close a cycle early, and a cycle whose carts have already been emptied must not keep
accepting new ones just because its date hasn't arrived.

**Between cycles there is still a cart and there can still be an order, for gift certificates
only.** `carts.cycle_id` and `orders.cycle_id` are nullable: a certificate bought while no cycle is
open goes into the user's **cycle-less cart** (one per user, `uq_carts_user_without_cycle`) and is
checked out as an **order outside a cycle** (`cycle_id = NULL`, «Вне сбора»). With a cycle open
nothing changes: goods and certificates share the cycle's cart and become one order. A cycle that
**opens** (`CyclesService.create`, or a reopening in `CyclesService.update`, the only two ways one
becomes open) pours every cycle-less cart into its owner's cart of that cycle in the same
transaction (`adopt_cycleless_carts` in `app/cart/cycle_transfer.py`, one statement per step, the
larger quantity wins where both carts hold a variant) and deletes the cycle-less carts; otherwise a
certificate put aside between cycles would vanish, since `get_cart` only reads the open cycle's
cart. An order outside a cycle belongs to no cycle's tally, deletion check, "cycle closed" recipients
or stale-orders notice, by design.

### Opening a cycle is announced once

Creating a cycle broadcasts "Открыт новый сбор" to every linked customer. The broadcast runs
outside the request and stamps `announced_at` when it is through; the `cycle_notice_sweep` job
re-runs it for any still-collecting cycle the stamp is missing from, so an announcement cut
short by a restart reaches the rest of the shop instead of being lost. Same trade as the
reminders: a repeat to the people already reached beats a cycle nobody heard about. Details in
[telegram.md](telegram.md#notifications).

Reopening a finished cycle clears the stamp along with `closed_at` and the reminder stamps
(see [What closing does](#what-closing-does)), so the reopening is announced like an opening —
that is the message the shop needs, and the one it gets: "дедлайн перенесён" would go only to
the few people already inside a cycle nobody else knows is collecting again.

### What closing does

`close_now` (owner presses close) and the `deadline_sweep` job do exactly the same thing, and
deliberately so — half of it would leave carts nobody can rescue:

1. Every cart in the cycle is **rescued into its owner's wishlist**, capped at
   `MAX_WISHLIST_ITEMS`; the overflow is dropped and the notification says so honestly.
   Certificate lines are not saved to the wishlist (see Wishlist) and are not lost either:
   they are **moved into the owner's cycle-less cart** (`park_certificates`, before the cart is
   emptied) and can be checked out at any time. A cart holding only certificates yields no
   rescue, so no "moved to wishlist" message (nothing was lost). A mixed cart (goods +
   certificate) gets one extra line in that message: «Сертификат остался в корзине - его можно
   оформить в любое время».
2. The cycle's orders are tallied (count + total) for the owner's shopping summary. The total
   is money and keeps gift certificates; the tally also reports their part
   (`certificates_cents`), and the message adds a line «В том числе подарочные сертификаты … (закупать
   не нужно)» when it is not zero. Goods-only cycles read exactly as before. The tally also carries
   `paid_by_certificate_cents` (live certificate rows on the cycle's non-cancelled orders), and then the message adds «Оплачено
   сертификатом» and «К переводу» (total − it) lines; the total itself is not lowered.
3. The cycle is marked `CLOSED` with `closed_at`. `deadline_at` is left alone — it records
   what customers were promised; `closed_at` records what actually happened.
4. The next `UPCOMING` cycle is promoted. This resync runs on **every** sweep, not only when
   something closed, or a cycle created while nothing expired would show `UPCOMING` forever.
5. Only **after the commit** does anything go out: the owner's summary, the cart-rescue
   notices, and a "cycle ended" notice to customers whose orders are in it. A summary of a
   close that then rolled back would send the owner shopping against a live cycle.
   On the owner's early close (`POST /admin/cycles/{id}/close`) only the summary goes out in
   the request; the two customer broadcasts run as a background task
   (`notify_cycle_closed_in_background`), or the button spun for half a minute on a phone.

### Deleting a cycle

`DELETE /admin/cycles/{id}?expectedOrders=N` removes a cycle only once nothing in it is
anyone's open business (`CyclesService.delete`, which locks the cycle and its orders):

- It is **`CLOSED`** — `409 cycle_not_closed` otherwise. An open cycle is still taking
  orders; a mistaken one is edited, not deleted.
- It closed at least **ten days** ago (`DELETABLE_AFTER`, from `closed_at`) —
  `409 cycle_closed_recently`. The days after the deadline are when its orders are
  confirmed, billed, paid for and handed over, and the bound is `UNFULFILLED_AFTER` on
  purpose: until then a customer may still restore their own cancellation, and a shorter
  rule (it used to be a week) deleted orders the site was still offering to bring back.
- None of its orders is **open** (`OPEN_STATUSES`), **paid** (`paid_at`, whatever the
  status) or carrying a **payment receipt** of any verdict — `409 cycle_has_orders`.
  `paid_at` alone is not proof of no money: taking an order back to `PENDING` clears it,
  so a paid order cancelled, restored and cancelled again looks unpaid, and only its
  receipt remembers the transfer. A test cycle goes once its orders are cancelled.

What is left — cancelled and completed orders nobody sent money for — goes with the
cycle, items included (all `ON DELETE CASCADE`), and nobody is notified. Only
if there are exactly `N` of them: the admin page reads `GET /admin/cycles/{id}/deletion`
(`orders`, `blockingOrders`) to build its confirmation and sends the same count back, so a
change in between is `409 cycle_orders_changed` instead of a delete nobody agreed to. Its
carts were already emptied into wishlists when it closed, so no rescue runs here.
`CyclesService.update` takes the same row lock, so reopening a cycle while it is being
deleted ends in `404 cycle_not_found` rather than a failed write.

### Deadline reminders

Two stages (`app/cycles/reminders.py`), most urgent first: **3h** (`final_reminder_sent_at`,
"last chance") and **24h** (`reminder_sent_at`). Only the most urgent due stage is sent; wider
ones it overtook are stamped along with it, so a cycle opened three hours before its deadline
doesn't fire "tomorrow" immediately contradicted by "last chance". Moving a deadline reopens
the stages it left behind.

Planning is read-only, sending happens outside the write transaction, stamping follows the
send: for a deadline nudge a duplicate is a nuisance and a miss is a lost order.

## Catalog

`Category` → `Product` → `ProductImage`, and `Product` → `ProductVariant`; `Brand` → `Product`.
A product carries `name`, `slug` (unique), a brand, `description`, a category and a gallery of
images; a **variant** carries `volume_ml`, `shade`, `price_cents`, `in_stock` and an
optional barcode (`gtin`).

### Categories nest one level deep

A category can sit inside another one (`categories.parent_id`): "Умывашки" is a
subcategory of the section "Уход за лицом". A product still has exactly one category,
usually the subcategory, and reaches the section through it.

- **One level only.** A section cannot itself have a parent, and a category that has
  subcategories cannot become one (`CategoryService._check_parent`,
  `category_nesting_too_deep`). A catalogue of cosmetics needs no more, and a list indented
  twice stops being readable. The check locks both rows (`SELECT … FOR UPDATE`), so two
  tabs moving categories at once cannot each pass it and build a second level together;
  should one exist anyway, `categoryTree` lists the stray category at the top level rather
  than hiding it.
- **A section filter takes in its subcategories.** `category=face` returns the products in
  "Уход за лицом" itself and in every subcategory of it; `category=cleansers` narrows to the
  one. The same holds for the admin listing, and for the search: a query naming a section
  finds the products of its subcategories too. The header suggestions offer only
  categories whose own name matched, but count a section as non-empty when its products sit
  in a subcategory.
- **Deleting a section promotes its subcategories** to the top level (`ON DELETE SET
NULL`), the same way deleting any category leaves its products without one.
- **Every list shows the tree** — section, then its subcategories indented beneath it:
  the catalogue filter (storefront and admin alike, `CategoryFilter`), the category select
  on the product form, and the admin categories panel (`categoryTree` in
  `packages/widgets/src/utils/categories.ts`). The home page tiles show sections only.
- **Every category has a page**, `/catalog/category/<slug>` (subcategories too, by their own
  slug); a section's page shows its subcategories' products as well, the same rule as the
  filter. Category slugs keep no history, so a renamed slug's old page is a 404
  ([seo.md](seo.md#category-pages)).
- **The import and export stay flat.** The `category` column names one category by slug,
  as before; a category the file invents is created at the top level, and the owner moves
  it into a section on the categories page.
- The product's JSON-LD writes the category as a path, "Уход за лицом > Умывашки"; the
  card and the order tags show the subcategory alone.

### Brands live in a directory

A brand used to be a free string on the product, and the catalogue collected spellings of one
brand (`RoundLab`/`Round Lab`, `Centelian24`/`Centellian24`). It is a row of the brand
directory now (`brands`, `SEO_PLAN.md` 8.2), and the brand pages (`/brands/<slug>`, phase 3.2)
are built on it.
Storage, endpoints and the backwards-compatible string: [backend.md](backend.md#brand-directory).

- **One brand per key.** Two spellings that differ only by case, spaces or punctuation are
  one brand (`brand_key`: "B:Lab" = "B Lab" = "blab"). Anything else is the owner's call:
  "Centelian24" and "Centellian24" stay two brands until the owner **merges** them in the admin
  panel (`/admin/brands`). Nothing guesses at typos.
- **A brand has three other lists of names.** `altNames` are the Russian spellings people
  search by ("Б Лаб", "Би Лаб") — public, shown on the product page and in the markup, filled
  by the owner only with spellings that really occur (`SEO_PLAN.md`, rule 2). `aliases` are
  former names — a merged brand's name, the name before a rename — never shown, there so that
  an old price list or an old `?brand=` link still means this brand. `formerSlugs` are former
  addresses; the brand page redirects them permanently to the current one.
- **A string is matched** by the brand's name, then its aliases, then its Russian spellings;
  no key may belong to two brands (`brand_name_taken`), so the order never changes the answer.
  The product form, the import and the catalogue's `?brand=` filter all match this way, and the
  filter also takes the brand's slug. An unknown name in the form or the import **creates** a
  brand, with a slug transliterated from its name.
- **A rename keeps the old name** among the aliases and its old slug among the former slugs;
  the products follow. **A merge** moves the products, makes the merged brand's name and aliases
  aliases of the target, adds its Russian spellings to the target's, its slugs to the target's
  former slugs, and deletes it. It cannot be undone.
- Brands are not created or deleted by hand. A brand the import created for a row it then
  refused (or whose product a later row of the file gave another brand) is dropped before the
  import is saved. A brand still ends up without live products when its last one moves to
  another brand by hand or is withdrawn; it shows "0 товаров" in the directory and is cleaned
  up by merging it.
- **A brand has an optional text** (`description`) — a few sentences of facts about the brand,
  written by the owner on `/admin/brands`, plain paragraphs, at most 2000 characters. It is
  shown on the brand page and never written by code (`SEO_PLAN.md`, rule 2). A brand page is
  open to search engines only when the brand has that text **and** at least two live
  products ([seo.md](seo.md#brand-pages)); a merge keeps the target's text, or the source's
  when the target has none.
- **A brand has a page only while it has live products.** The `/brands` hub lists brands with
  at least one; a brand whose products are all withdrawn answers 404 on its page.
- A promotion targets brands by **name**, compared like the directory compares them (case,
  spaces and punctuation do not count), and a product's brand also answers to its aliases and
  Russian spellings. So a promotion that named "RoundLab" still matches the products the
  migration rewrote to "Round Lab", and one that named a brand before a rename or a merge
  keeps matching it.

### A product's other names

`altNames` ("Как ещё называют") — up to three short Russian names a product is searched by,
such as "тонер 9:1", each at most 60 characters. Optional, written by the owner in the form or
the import; most products have none. They and the brand's Russian spellings are shown in
the small sentence under the product's description ("… (Б Лаб / Би Лаб / тонер 9:1) - …") and go into
`alternateName` in the markup ([seo.md](seo.md#structured-data-json-ld)).

### A description has two forms

The owner writes the description in a rich-text editor in the admin panel (Tiptap), with a
deliberately short vocabulary: paragraphs, bold, italic, bulleted and numbered lists, one
subheading level (`h2`) and links. No colours, fonts or images — the site sets how a
description looks, not the product. The same list of tags is enforced in three places: the
editor's extensions, `app/catalog/rich_text.py` on save, and the storefront's `RichText`
on the way out.

- **`description_html`** is what the product page renders. The API cleans it on every save
  (`nh3`, the tag list above, links limited to `http(s)`/`mailto`/`tel` and marked
  `nofollow`), so whatever the editor sent, only that vocabulary is stored.
- **`description`** stays plain text, one line per paragraph, heading or list item, and is
  **derived** from the HTML in the same write. Everything that is not the product page reads
  it: `<meta name="description">`, the JSON-LD, the import.
- **The import writes `description` alone and clears `description_html`** — otherwise the
  page would keep showing the old formatted text over the one the file just put in.
- A product whose description never went through the editor has `description_html = NULL`,
  and the page shows `description` with its line breaks, as it always did. The editor opens
  such a text as paragraphs, and the first save moves the product onto HTML. No data
  migration was needed.
- **The limit is 2 000 visible characters** (`MAX_DESCRIPTION_LENGTH`) — counted without
  markup and without the breaks between blocks, identically by the editor's counter, the
  form's check and the API. The raw HTML has its own ceiling
  (`MAX_DESCRIPTION_HTML_LENGTH`), which bounds the request rather than the owner.

### A product has a gallery, and a photo can show some of the variants

A product has up to `MAX_PRODUCT_IMAGES = 20` photos. An upload goes to the end of the
gallery (`409 too_many_images` past the ceiling); the **first photo is the primary one** — the
catalogue card, the search dropdown, `og:image` and the first JSON-LD image. `is_primary` is
kept equal to "first in order" for older readers. Deleting the primary photo promotes the next.

A photo may be **tagged with volumes and shades** — any number of each
(`product_images.volumes_ml` / `shades`, arrays, empty meaning "any"). A variant fits a photo
when it has one of its volumes and one of its shades: an untagged photo belongs to every
variant, one tagged "01 Nude" and "05 Rose" to those two shades in every volume — a shot of two
tubes side by side, or of a palette. Tags rather than foreign keys to variants because that is
what a photo depicts — a tube photographed once is the shade, not "05 Rose in 30 ml" — and
because tags survive a variant being renamed. Every tag must name a volume or shade the product
is sold in, and together they must meet in at least one variant (`409 image_variant_unknown`);
a partly empty combination (30 and 50 ml with a shade sold in 30 ml only) is accepted. This is
checked for the photos whose tags a request changes — a photo merely moved in the gallery keeps
whatever it had. Tags are stored deduplicated: volumes ascending, a shade once whatever its
case. When a variant edit leaves a tag naming nothing (its shade or volume withdrawn), that
tag is dropped from the photo instead of left stale, and volumes and shades that survive but no
longer meet lose the volumes and keep the shades. A photo that loses **everything it is of** —
every shade it names, or, with no shade, every volume — is **hidden** instead: emptied lists
would read as "any", and a shot of a withdrawn "05 Rose" would turn up on every other shade's
page (and on the card, were it the primary one). Bringing the shade back does not unhide it;
the owner does that in the gallery.

A photo can also be **hidden** (`product_images.hidden`): shown for no variant, kept in the
gallery. It is a flag of its own rather than empty lists, because empty already means "any" —
and "every volume" has to stay "any" so a volume added later picks the photo up. A hidden photo
keeps no tags, and the storefront never sees it: public product responses leave it out (the
next shown photo becomes the primary one), and `variant_image` / `primary_image` pass it over.
Admin endpoints return it with `hidden: true`.

The admin edits all of this through `AdminProductGallery`, which lays the gallery out the way
the owner thinks about it — by shade, not by photo. Its groups are "Для всех тонов" (untagged),
one per shade (tagged with exactly that shade), "Для нескольких тонов" (two or more shades — a
palette, two tubes side by side) and "Скрытые" (hidden); the last two appear only when
something is in them. A product without shades but in several volumes is grouped by volume
the same way, and a product sold in one variant has a single group. Each group has its own
"Добавить" tile (several files at once, or dropped onto the group), and a photo added there
gets the group's tag — nothing to pick. Everything rarer happens in the photo's dialog, opened
by clicking the thumbnail: "Все тона" / "Только выбранные тона" (checkboxes) / "Скрыть", an
opt-in volume limit for a shaded product, the alt text, "Главное фото" and delete. (The alt
text is optional: left empty, the storefront fills it with `productImageAlt` — brand and name,
plus the shade or volume when the photo's tags meet in exactly one variant; see
[seo.md](seo.md#photos-and-alt-text).) The arrows
under a thumbnail swap it with its neighbour **within the group**: order between groups never
matters, because photos of different groups differ in specificity and the storefront ranks by
that first. Below the groups, "Как увидит покупатель" runs `imagesForVariant` for a chosen
variant, so the owner sees the exact order the product page will use.

On a saved product every gallery edit is saved at once (`PUT …/images`, alt included); the
groups follow the product's **saved** variants, since the server checks tags against those, and
the form says so when the variants table has unsaved shades. On the create page the photos wait
in the form, grouped by the rows typed so far, and are uploaded with their tags right after the
product is created; a tag whose shade was renamed in the meantime is dropped there rather than
refused by the server.

Which photo shows a variant is one rule in two places: `variant_image` in
`app/catalog/images.py` (cart lines, order snapshots) and `imagesForVariant` in
`packages/widgets/src/utils/variants.ts` (the product page's gallery). Photos tagged with
other volumes or shades only are left out; among those that fit, the most specific goes
first — tagged with shades and volumes, then shades, then volumes, then untagged (how many
shades a photo names does not count) — with the
primary photo and then gallery order breaking ties. A shade outranks a volume because two
shades look different and two volumes of one cream do not.

The order and the tags are saved together, for the whole gallery at once
(`PUT /admin/products/{id}/images`): the order is a property of the list, and a list that is
not exactly the product's current gallery is refused (`409 product_images_mismatch`) — the
form is looking at a gallery another tab has since changed.

### A product is sold in variants: volumes and shades

The same serum is sold as 30 ml and as 50 ml; the same lipstick as "01 Nude" and "05 Rose"; a
foundation in two volumes of every one of its shades. Those share a name, a description, a
brand and an address, and differ in what the customer picks — so they are one product with
several variants rather than several products. A variant is identified by the pair
**(volume, shade)**, and the two axes are independent.

- **Every product has at least one variant.** A product with nothing to measure (pads, a
  sheet mask) has a single variant with `volume_ml = None` and `shade = None`. There is no
  "product without variants" state: the whole catalogue was migrated into this shape, so the
  code has one path rather than two.
- **The price follows the volume.** Every shade of one volume costs the same; that is what
  the owner asked for, and it is what lets the storefront print one price above the shade
  buttons. It is still stored on each variant row — a cart line, an order line and a
  repricing all point at a variant — and `ProductService._require_specs` refuses a list
  whose shades of one volume disagree (`409 variant_shade_prices_differ`).
- **Shades are all or none.** Either every live variant of a product names a shade or none
  does (`409 variant_shade_missing`): a nameless button next to "01 Nude" is in practice a
  missed cell. The import can leave a product half-way (see below), and says so.
- **A shade is free text compared without case** — "05 rose" from a price list is the
  "05 Rose" already in the catalogue. One rule, `shade_key` in `app/catalog/shades.py`,
  mirrored by `shadeKey` in `packages/widgets/src/utils/variants.ts`; the unique index
  compares `lower(shade)` the same way. Inner whitespace is collapsed on the way in, the
  case is kept for display.
- **What the shades are called is the product's choice** (`products.shade_label`): "Тон" for
  a foundation, "Цвет" for a lipstick, "Оттенок", "Аромат" for a perfume. It is a closed
  enum (`ShadeLabel` in `app/catalog/shades.py`: `TONE`, `COLOR`, `SHADE`, `SCENT`, default
  `TONE`), not free text, because the word is declined wherever it lands in a sentence —
  "Выбрать цвет", "Без аромата", "Для всех оттенков" — and the site keeps every case of every
  value in `SHADE_LABEL_FORMS` (`packages/widgets/src/utils/shadeLabel.ts`). The storefront
  selector, the "Выбрать …" button on a card, the admin variants table and the admin gallery
  say it; order lines, the bot and the purchase list print the shade's value alone
  ("Помада, 05 Rose"), so nothing is snapshotted. The API error texts in `apiErrors.ts` keep
  saying "тон" — they are admin-only and not tied to one product. Adding a value is an
  `ALTER TYPE shade_label ADD VALUE` migration, its forms in `SHADE_LABEL_FORMS` and its word
  in `SHADE_LABEL_NAMES`.
- **`products.price_cents`, `products.volume_ml` and `products.in_stock` are derived** from
  the live variants and rewritten by `ProductService.refresh_display_fields` on every write
  that can move them. `price_cents` is the cheapest live variant, `volume_ml` is the volume
  only while the live variants share one volume (NULL after that — no single number
  describes a product sold in two; a lipstick in ten shades of one size keeps its), and `in_stock` is "any of them is". They stay columns on the product
  because every bulk read uses them and none of those reads wants a join: the price sort and
  filter, the search, the stock filter, the xlsx export, the sitemap, the JSON-LD and the card.
- **Every variant may carry its own barcode** (`gtin`, "Штрихкод (EAN)" in the variants
  table): 30 ml and 50 ml, or two shades, are two items with two barcodes, so it is never a
  product field. Optional and empty for the catalogue until the owner fills it in from the
  packages; digits only, 8/12/13/14 of them with a valid check digit (`422 gtin_invalid`). One
  barcode belongs to one live variant across the whole catalogue, a withdrawn product's
  included (`409 variant_gtin_duplicate` within a product, `409 gtin_taken` across products).
  Shown nowhere on the page; it goes into the structured data for Google Lens and merchant
  listings ([seo.md](seo.md#structured-data-json-ld)). Storage and the uniqueness rule:
  [backend.md](backend.md#variant-barcode).
- **"от" means the variants cost different amounts**, not that there are several of them: a
  lipstick in ten shades has one price. The card, the search dropdown (`priceVaries`), the
  admin table and the `<title>` all ask `hasPriceRange`, never `variants.length`. The JSON-LD
  is the deliberate exception: it goes by the variant count (a `ProductGroup` for any product
  with more than one variant, since each has its own barcode), see
  [seo.md](seo.md#structured-data-json-ld).
- **Variants are soft-deleted too** (`deleted_at`), for the same reason products are: a
  withdrawn variant is still quoted by orders that were already confirmed, and by carts that
  get it back if the owner puts it back. Taking one off and putting it back revives the same
  row, which is why the uniqueness rule is a partial index — one live row per
  `(product_id, volume_ml, lower(shade), face_value_cents)`, with `NULLS NOT DISTINCT` so that
  a product cannot collect several nameless variants either. `face_value_cents` is set only on
  a gift certificate's variants, so for goods the rule is unchanged.
- **A gift certificate is a product of another kind**, kept out of the goods listing; see
  [Gift certificates](#gift-certificates).
- **Withdrawing a variant takes it out of every PENDING order** (`OrdersService.drop_variants`,
  run by the admin PATCH), exactly as soft-deleting a product does — an order left with
  nothing becomes `CANCELLED_BY_OWNER`, and the customer is told over Telegram with the
  variant named. Confirmed and later orders keep their lines: those are a record of what was
  agreed. The other variants of the same product are untouched, which is the whole difference
  from `drop_product`.
- **The list of variants is replaced whole** (`PATCH /admin/products/{id}` with `variants`)
  and reconciled **by id first, then by (volume, shade)**, not by position. A variant's id is
  what a cart line and a pending order point at, so a saved price edit lands on the existing
  row — replacing the list wholesale would empty every cart in the shop each time the owner
  corrected a number. The id is what keeps a **renamed shade** the same variant ("Rosee" →
  "Rose"): matched by name alone, a rename is a withdrawal plus a new arrival, and the
  withdrawal would take the shade out of every cart and pending order. The admin form sends
  the id of every row it loaded. **The id holds only while the volume does**: a row moved from
  30 ml to 50 ml is a new variant and the old one is withdrawn (with its notice), because the
  two are different things at different prices, not a typo — matching it by id would quietly
  swap what every cart and pending order holds.
- **A renamed shade reaches the pending orders.** Order lines snapshot the shade, and a
  PENDING one follows a rename the way it follows a price (`OrdersService.rename_variants`,
  called by the admin PATCH and by the import), so the bill, the bot and the purchase list do
  not go on quoting the old spelling. No notice is sent: the tube is the same.
- **Reconciling flushes in two steps.** Postgres checks the unique index row by row, so a swap
  of two shade names — or a rename onto the name of a shade being withdrawn — would collide
  with itself halfway through the UPDATEs. Rows that leave the list or change key step out of
  the index first (they are marked withdrawn and flushed), then come back with their final
  keys. A renamed shade also carries the **photo tags** that named it, as long as the rename is
  unambiguous (`_retag_images`).
- `price_cents` / `volume_ml` / `in_stock` sent on the product itself are shorthand for
  "the only variant" and keep working while there is one. Once a product is sold in several,
  they are refused with `409 product_has_variants`: applying one price to every variant would
  silently undo the split.
- **Products are soft-deleted** (`deleted_at`) so order snapshots stay valid. Admin listings
  can ask for them back with `includeDeleted`; `POST /admin/products/{id}/restore` undoes it.
- **The home page's hero shows the owner's picks** (`is_featured`, the "Показывать на главной"
  switch on the product form). At most `MAX_FEATURED_PRODUCTS = 3` live products carry it: a
  fourth pin is refused with `409 featured_limit_reached` rather than unpinning another one,
  and re-saving a product that is already pinned does not count against the limit. A
  soft-delete clears the flag (a restore does not set it back), so a withdrawn product never
  holds a slot. Fewer than three picks is normal: the page fills the free places with the
  newest in-stock products, which is all the hero showed before the flag existed. A pick is
  shown out of stock too — taking it off the home page is the owner's call. Both product
  listings filter on it with `featured=true`; the admin list offers that as "Только на главной".
- **A product may carry a short name for search** (`products.search_name`, `searchName` on
  the wire), e.g. "Тонер B:Lab 9:1 Perfect Balance" for a product whose catalogue name is a
  sixty-character supplier line. It is optional, written by the owner in the admin form or
  the import, and shown **nowhere on the page**: it is the head of the product page's
  `<title>`, so that the price fits after it (the formula is in
  [seo.md](seo.md#metadata)). Empty is `null` and means "brand and name, as before". Trimmed
  with inner spaces collapsed, at most `MAX_SEARCH_NAME_LENGTH = 60` characters — the whole
  title budget; past it there would be no room for the price the field exists for. The
  column itself is `String(255)`, so the cap moves without a migration.
- **A renamed product keeps its old address.** Changing a slug in the admin form records the
  old one, and the old URL redirects permanently to the new one; a former slug cannot be given
  to another product (`slug_in_history`), nor created by the import. Details:
  [backend.md](backend.md#product-slug-history).
- Slugs are generated by a practical (not reversible) Cyrillic transliteration, implemented
  twice on purpose: `app/catalog/slugs.py` for the importer and the brand directory, and
  `packages/widgets/src/utils/slug.ts` for the admin forms. **Keep them in sync.**
- Import accepts xlsx and csv. Required headers: `name`, `slug`, `price`. Headers are
  normalized (lowercased, spaces/dashes → underscores) and aliased — `instock` → `in_stock`,
  `volume_ml` / `объем` / `объём` → `volume`, `searchname` / `название для поиска` →
  `search_name`, `altnames` / `как ещё называют` → `alt_names`. The `slug` cell is lower-cased before it is
  validated and before it is used as the upsert key, so `Krem-1` and `krem-1` are one
  product; anything still outside `SLUG_PATTERN` after that fails the row. Ceilings: `MAX_IMPORT_ROWS = 50 000`,
  `MAX_REPORTED_ERRORS = 200`, text columns 255 chars. A too-big file is refused as a file
  error, not per row: xlsx is deflate, and 4 MB can expand to ~150 MB of parsed rows.
- **The import never touches a gift-certificate design.** Its lookups are `kind = PRODUCT`
  only, so a design is never updated, revived or archived by a file (the import archives
  nothing anyway). A row whose slug is a design's — live or archived, current or former — is a
  row error («slug … - адрес занят подарочным сертификатом, укажите другой»), and the rest of
  the file applies. Not auto-suffixed: the slug is the file's key, and the import never
  generates one.
- **A row is a variant, and a file repeats the slug once per variant** — which is how a
  supplier's price list is already written, and how the export writes it back. The
  product-level columns come from the first row of a slug and are reasserted by the rest;
  price, volume, shade and stock land on a variant of their own, matched by (volume, shade)
  so the row (and the carts pointing at it) survives. Variants the file does not mention are
  **left alone**, never withdrawn: a price list is usually partial, and reading silence as
  "take it off the shelf" would empty the shop from a file meant to move a few numbers.
- **The `shade` column** (aliases `тон`, `оттенок`) names the shade. Whatever a row prices,
  every shade of the same volume gets that price; two rows giving one volume two prices are
  a reported row error. **Without the column**, a row prices every shade of its volume at
  once — that is what a price is anyway — but a row that also sets stock for a product in
  several shades is refused, since stock belongs to each shade. A product's single nameless
  variant that receives its first shade keeps its row (and its carts). A file can leave a
  product with some variants shaded and some not — 30 ml rows with shades, the 50 ml row in
  another file — and the summary reports that once per product rather than guessing; the
  admin form refuses to save the mix, which points the owner straight at it. A row that
  would add a variant past `MAX_PRODUCT_VARIANTS` is refused, as the form refuses it.
- **The `searchName` column** sets the short name for search. Like `description` and
  `brand`, **an empty cell clears it** (the export writes the column, so a blank is something
  the owner erased) and a file without the column leaves it alone. Longer than 60 characters
  is a row error.
- **The `altNames` column** sets "как ещё называют": comma- or semicolon-separated, up to
  three, each at most 60 characters (more is a row error). An empty cell clears it, a file
  without the column leaves it alone.
- **The `gtin` column** (aliases `штрихкод`, `штрих-код`, `ean`, `barcode`) sets the
  barcode of the row's variant. Like stock, it belongs to one variant: in a file without a
  `shade` column, a barcode for a product in several shades is a row error, and an empty cell
  there clears nothing. Otherwise **an empty cell clears it** and a file without the column
  leaves every barcode alone. A malformed barcode is a row error, and so is one that another
  live variant holds — unless an earlier row of the same file gave it up, so a barcode can
  move between variants in one file if the row that clears it comes first. A row that brings
  back a withdrawn variant brings back its old barcode too, unless another live variant took
  it meanwhile: then the variant returns without it and the row's report says so.
- **The `brand` cell** is matched against the brand directory — by name ignoring case,
  spaces and punctuation, by a former name, or by a Russian spelling — and the product is
  pointed at that brand. An unknown brand is created, and later rows of the same file find it.
  An empty cell leaves the product without a brand.
- **The `shadeLabel` column** sets what the product calls its shades. The cell takes the
  Russian word ("Цвет", any case) or the code (`COLOR`); anything else is a row error naming
  the four words. **An empty cell leaves the label alone** rather than resetting it to "Тон":
  the export leaves it empty on rows without a shade, and the round trip must not undo the
  owner's choice for a product whose shades are yet to come.
- Two rows with the same `(slug, volume, shade)` are a reported row error rather than a silent
  overwrite (only rows that were applied count: a refused row neither claims its variant nor
  sets its volume's price for the rows after it), and so is an **empty `volume` cell for a product that already has volumes** (or
  an empty `shade` cell for a product that already has shades):
  "no volume" is a real variant, so the row would otherwise add a third, nameless one next
  to 30 ml and 50 ml out of what is in practice a missed cell. A product whose only variant
  has no volume is still priced by such a row — the rule is about creating one. A file **without** a `volume` column is an ordinary price list: the row is a
  price for "the product", which still means something while the product is sold in one
  volume, and is refused per row (naming the missing column) for a product sold in several.
- The summary counts **products**, not rows: two rows for one serum are one product created.

## Gift certificates

A gift certificate is **a product with `kind = GIFT_CERTIFICATE`** (the "design"); its fixed face
values are its variants, with `face_value_cents` set and `price_cents` equal to it, and no volume,
shade, barcode, brand or category. Designs are managed in the owner's section «Сертификаты»
([backend.md](backend.md#certificate-design-endpoints), [frontend.md](frontend.md#gift-certificates)),
and are archived, not deleted, like any product. A certificate is bought like goods - at any
time, with or without an open cycle (without one the request is an order outside a cycle) - and
paid by transfer once the owner accepts the order. Paying issues the codes (below), and an admin
can also give one away ([Granting](#granting-a-certificate)); all of them
live in `gift_certificates` ([backend.md](backend.md#the-gift_certificates-table)). Only the
customer applies a code (at checkout or on a placed order); the owner never types one, and the admin
flows act on the redemption that is already there - see [Redeeming](#redeeming-a-certificate). Face values are whole soms.
A code the sweep issues late keeps the payment's window - validity runs from `paid_at`, not from issue.
A revoked code frees its unit only for a new payment (the order paid again at another `paid_at`).
**PDF template:** the owner uploads one picture per design and places three boxes (code, face value,
expiry date) on it; the server draws the texts over the picture into a one-page PDF
([backend.md](backend.md#the-pdf-template-of-a-design)). A design without a template has no PDF.
The buyer gets the PDF twice over: as a document from the bot right after the message with the codes
(one per code), and as «Скачать PDF» in «Мои сертификаты» on the active ones. It is built from the certificate
as it is at that moment (never stored), so an extended expiry shows in the next download.

**Decisions** (agreed with the owner, 2026-12-10; no storefront switch, sales open with the release, 2026-12-14). They are the
rules the sections below implement; change one only with the owner.

| Question                        | Decision                                                                                                                                                                 |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| What a certificate is           | A product (`Product.kind = GIFT_CERTIFICATE`); fixed face values are its variants, price = face value.                                                                   |
| Where it is managed             | The admin section «Сертификаты»: designs (reduced product form) and the register of issued certificates.                                                                 |
| When it can be bought           | Always. With a cycle open, in that cycle's order; without one, an **order outside a cycle** (`cycle_id = NULL`).                                                         |
| Where it can be bought          | Only `/certificates` (or a design's page) → cart → checkout. Product pickers in orders (admin or customer) don't offer it.                                               |
| How it reaches the recipient    | The buyer gets the code and a PDF from the bot and forwards it themselves. There is no recipient field: only a granted one names its holder, and the bot writes to them. |
| How it is redeemed              | The code is typed into the same field as a promo code, at checkout or on a placed order.                                                                                 |
| Codes per order                 | One promo code and one certificate.                                                                                                                                      |
| Order smaller than the balance  | The rest stays on the code.                                                                                                                                              |
| Validity                        | 3 months from the payment of the order that bought it; a granted one runs to the day the admin picks (3 months from today by default).                                   |
| Promotions and discounts        | An order holding a certificate gets **no promotions and no admin discounts**; the customer's own promo code still applies.                                               |
| Order that had a promotion      | Applying a certificate takes the promotion (and its gifts) off, after a warning naming what is lost.                                                                     |
| Certificate paid by certificate | Not allowed.                                                                                                                                                             |
| Fully covered order             | «Принять» moves it straight to `CONFIRMED`, no bill, no receipt.                                                                                                         |
| Order of certificates only      | Goes to `COMPLETED` on payment: there is nothing to hand over.                                                                                                           |
| Design in the wishlist          | Never saved (`add` is `409 product_kind_mismatch`; merge and preview skip it).                                                                                           |
| PDF template                    | The owner uploads a PNG/JPG (WebP is accepted too) and places boxes for the code, the face value and the expiry date; the server builds the PDF.                         |
| Given away by the shop          | Any admin grants a new code from the register, free: a gift, no payment recorded. An issued code is not handed over.                                                     |

**Money.** A certificate is **a payment, not a discount**. It never lowers `total_cents` of the
order that uses it; it lowers the amount to transfer, and the export and the cycle summary show it
as its own columns («Оплачено сертификатом», «К переводу»). Buying one is an ordinary line of the
order, priced at its face value; the shop owes what it is worth until it is spent or expires
(see the open risks below).

- **Not listed with the goods.** `GOODS_ONLY` (`Product.kind == PRODUCT`) keeps designs out of
  the storefront listing, search, suggestions, the brand directory and counts, featured, the
  import's lookups ([the import](#a-product-is-sold-in-variants-volumes-and-shades)), the
  products export, the wishlist and the deadline rescue ([a design is never saved](#wishlist)),
  and the promotions' references, names and gifts. The purchase checklist drops certificate
  lines by their face-value snapshot (`exclude_certificates`) and certificate gifts, and the
  cycle summary reports certificates apart (they stay in the sum) ([Export](#export)). The
  admin goods routes (`GET`/`PATCH`/`DELETE`/restore by id) refuse a design by `kind`
  (`409 product_kind_mismatch`). Designs are served by `GET /certificates` and, by
  slug, `GET /products/{slug}` (`kind` and `faceValueCents` tell them apart).
- **Only through the cart.** The page is linked from the footer and from a strip under the
  catalog's pagination ([frontend.md](frontend.md#gift-certificates)).
- **An order line names its face value**: the snapshot `order_items.product_face_value_cents`,
  rendered by `product_label` as «Подарочный сертификат, 3 000 сом»
  ([Price snapshots](#price-snapshots)).

**Adding to a placed order.** A gift certificate enters an order by one road:
`/certificates` → cart → checkout. Adding a line to a placed order refuses a face-value
variant with `409 product_kind_mismatch`, before any write: the customer's
`POST /orders/{id}/items` and `POST /orders/{id}/edit-preview` (`OrdersService.add_item`),
the owner's `POST /admin/orders` (the whole request) and the `added` lines of
`PUT /admin/orders/{id}/items` (the whole edit; a certificate line already in the order stays
in `items` and may change its quantity, as may the customer's `PATCH /orders/{id}/items/{id}`).
The site follows suit: its «add to the open order» notice on `/cart` and `/checkout`
(`EditableOrderNotice`) moves only goods lines; a certificate stays in the cart and is checked
out as its own order; and the site offers no «Вернуть» for a removed certificate line.

**A face value is immutable.** Changing one is a new variant (`409 certificate_face_value_immutable`
for an edit in place), and `price_cents` always equals `face_value_cents`; so a PENDING order is
never repriced for a certificate (`reprice_variants` and `rename_variants` skip lines carrying
`product_face_value_cents`), and a face value brought back after withdrawal is the same variant at
the same price.

**Issuing and validity.** Paying for an order issues one code per unit of every certificate
line, in the same transaction as the payment and next to the promo codes
(`CertificatesService.on_paid`): when the owner accepts a receipt (`PaymentsService.review`) and
when the owner marks an order CONFIRMED by hand (`OrdersService.update_status`, the paid-at-by-hand
branch). A code is valid from `paid_at` for **3 calendar months** (`VALIDITY_MONTHS`,
`certificate_valid_until`), the day clamped to the target month's length (paid on Nov 30: valid
until Feb 28, or 29 in a leap year). The code is **valid through the end of that day, Bishkek
time** (`CYCLE_TIMEZONE`): `valid_until` is 23:59:59.999999 shop time, stored in UTC, so the date
the bot prints in «Действует до» is the last day the code works.
Calling it again issues nothing (per unit, backed by `uq_gift_certificates_live_unit`). The
`certificate_sweep` job catches a paid order whose event failed: status in `PAID_STATUSES`
(`CONFIRMED`, `READY`, `COMPLETED`), `paid_at` set, and a certificate line with a unit not covered (no
live code and none issued for this payment: `valid_from = paid_at`, revoked included, so the sweep never undoes a revoke); it locks the order, calls `on_paid` and commits.

**The buyer's list.** `GET /me/certificates` shows the caller's own certificates (revoked and expired included) with balance, validity and a derived `state` (`ACTIVE`/`EXPIRED`/`REVOKED`/`SPENT`) and the history of its uses (the recipient's orders show as a date, an amount and a status only) ([backend.md](backend.md#the-buyers-list)).

**Expiry reminder.** About 14 days (13.5, so it lands at midday) before `valid_until` the buyer is told once, with the balance, that the
code is about to expire (`certificate_sweep`, `CertificatesService.expiring`): `ACTIVE`, `reminded_at`
empty, a buyer set, `now < valid_until <= now + 13.5 days`, created at least a day ago. `reminded_at` is the stamp; it is written after a
settled send and cleared again when the validity is extended. Revoked and expired codes are never
reminded. The reminder reads the balance with `USED` rows only (`balance(reserved=False)`), so a code that is merely reserved by an open order is still reminded about. A `USED` row that is given back (a cancelled paid order, or one taken back to `PENDING`) clears `reminded_at`, so a code stamped as empty is reminded about once its balance is back. Details in [telegram.md](telegram.md#certificate-expiry-reminders).

### Granting a certificate

Any admin can give a customer a **new** code from the register («Выдать сертификат»,
`CertificatesService.grant`): no request, no payment, no cycle. It is a gift and nothing records
money for it. A code already issued cannot be handed over to someone else this way.

- **What:** any design that is not archived and any of its live face values, out of stock
  included; no free-form amount. One code to one person at a time. The recipient is any account
  that is not erased, the admin's own included.
- **Term:** through the end of a chosen day in shop time, from today to five years ahead (the
  bounds of «Продлить»). The dialog offers today plus 3 months.
- **Texts**, both optional, up to 300 characters: a note «За что», seen in the admin register
  only (never by the holder), and a message to the recipient, shown in the bot message and on the
  card on the «Промокоды» page. Erasing the recipient's account clears both.
- **Telling them:** the bot writes to the recipient and sends the PDF when the design has a
  template ([telegram.md](telegram.md)). Someone not linked to the bot gets nothing (the dialog
  warns), so the admin passes the code on.
- **Once per dialog:** the request carries a `requestId`, and a repeat answers with the
  certificate already made, whatever else it says, without a second message.

From there it is an ordinary certificate whose `buyer_id` is the recipient: redeeming, the
balance, revoking, extending, the expiry reminder, the PDF and the «Промокоды» page work as for a
bought one. The card there reads «Подарок», and the register shows «Выдан администратором», who
granted it and the note. No order stands behind it, so order cancellation and the
`certificate_sweep` issuing step never touch it.

### Redeeming a certificate

A code pays for an order, in whole or in part. **A certificate is a payment, not a discount**: it
never lowers the order's `total_cents`; it lowers what the customer transfers. One order holds at
most one certificate (and one promo code), and an order that **buys** certificates cannot be paid
with one (`409 certificate_not_payable_by_certificate`).

- **Amount** = `min(the certificate's available balance, the order's total after the customer's promo code)`.
  The balance is computed, never stored: face value minus its `RESERVED` and `USED` rows. While the
  order is `PENDING` the amount is recounted with every recount (a line edit, a repricing, a promo
  code on or off); from the bill on it is frozen. Whatever is left stays on the code.
- **Promotions and discounts.** An order holding a certificate gets **no promotions and no admin
  discounts**; the customer's own promo code stays and is counted first. Applying one therefore
  releases the order's promotions (and their gifts) and takes the owner's discounts off, and the
  site warns first (`/edit-preview` with the code answers what is lost). Taking the certificate off
  lets the promotions come back through the usual recount; the discounts are gone for good.
  The owner is told in Telegram (`notify_certificate_discount_lost`) which discounts came off, and
  giving one back is theirs to do from the panel, as for any customer edit.
- **Refusals**, as machine codes: unknown or revoked `404 certificate_not_found`; expired
  `409 certificate_expired` (`valid_until <= now`, read under the certificate's lock, so an
  extension or a shortening counts at once); nothing left `409 certificate_empty`; the order
  already holds one `409 order_has_certificate`.
- **Two orders, one balance.** The certificate row is locked when reserving (and when a recount
  could take more), after the order's own lock; the second order sees what the first left.
- **Payment spends it.** Wherever an order becomes paid (the owner accepting a receipt, the owner
  marking it paid by hand) its `RESERVED` row becomes `USED`, in the same transaction as `paid_at`
  and next to the promo code's own use. The amount was frozen with the bill and is not touched. A
  certificate that expired, was shortened or revoked in the meantime is **still honoured**: the order
  reserved it before, and the customer transferred the rest net of it.
- **Giving back.** Cancelling (the customer, the owner, `drop_product` emptying an order, erasing the
  account) releases the row, a `USED` one too: a cancelled paid order will never be handed over, and the
  certificate is not money the shop keeps for goods it does not deliver. Taking the certificate off by hand
  releases a `RESERVED` row only. Deleting an order releases a `RESERVED` row; a `USED` one stays as
  history and keeps counting against the balance. Giving back a `USED` row clears the certificate's
  `reminded_at` (the sweep may have stamped it as fully spent). If the certificate is revoked or expired by
  the time a paid order is cancelled, the released amount is not spendable (an expired one comes back if the
  owner extends it): the owner settles that part with the holder by hand.
- **Restoring.** The owner's (or the customer's) restore to `PENDING` holds the certificate again
  (`CertificateRedemptionService.reattach`, under the certificate's lock, before the recount) - only the row
  the cancellation released (`released_by_cancel`; one the customer took off earlier stays off), and only if
  the certificate is still `ACTIVE`, unexpired and has balance: the amount is `min(available, total)`, so a
  balance spent elsewhere meanwhile gives less, or nothing. Otherwise the order keeps no certificate and the
  recount re-evaluates its promotions; nobody is messaged. The flag is cleared on use, so a second restore
  never resurrects a dropped one.
- **Revoking and shortening under a reservation.** The admin's revoke is refused while any order holds a
  `RESERVED` row on the certificate, `409 certificate_reserved`, with or without `remainder` (releasing it
  from there would lock the order after the certificate, and quietly raise that customer's bill). Once
  the order is paid (the spent part stays spent, the rest is forfeited) or cancelled, it goes through.
  Shortening `valid_until` under a reservation is allowed and leaves it alone: it is never grown by a
  recount, and no new order can reserve the code.
- **The bill.** When the owner accepts an order that holds a certificate, `update_status` first
  `settle`s the amount (the one recount before it freezes), then the bill shows «Итого», «Оплачено
  сертификатом GIFT-…: N сом» and «К переводу: M сом» (M = total − the certificate's amount) instead of
  «Итого к оплате». The row is frozen from there on (`settle` is a no-op past `PENDING`). The order
  responses (`OrderResponse`, `AdminOrderResponse`) carry it as `certificate: {code, amountCents}`
  (`OrderCodes.certificate`, filled by `OrdersService.load_codes`); `total_cents` is still the whole sum.
- **A fully covered order skips the bill.** When the amount equals the total, «Принять» moves the
  order straight from `PENDING` to `CONFIRMED` with `paid_at` set: no bill, no requisites, no receipt.
  `PENDING → CONFIRMED` is in `ALLOWED_TRANSITIONS` for this, and `update_status` refuses it (`409
order_status_transition_invalid`) for an order the certificate does not cover whole; pressing
  `AWAITING_PAYMENT` (the bot's button, the panel's «Принять») on a covered order is redirected to
  `CONFIRMED`. It runs the same on-paid hooks as any payment (`mark_used`, `PromoCodesService.on_paid`,
  `CertificatesService.on_paid`), and `OrdersService.paid_now` tells the callers it was the payment, so
  they notify after the commit with `paid=True`: the customer gets `payment_accepted` in its «оплачена
  сертификатом» variant.

**An order of certificates only goes `COMPLETED` on payment** — there is nothing to hand over.
`on_paid` makes the move itself, at the end, when the order is `CONFIRMED` and every line is a
certificate: a **system transition outside `ALLOWED_TRANSITIONS`**, so the owner's status menu
never offers `CONFIRMED → COMPLETED` (or any shortcut) and goods orders are untouched. A mixed
order stays `CONFIRMED` and goes through `READY` as usual. Because the sweep calls `on_paid`
too, it also completes a certificates-only order whose issuing failed at payment, as long as
it still owes a code; that move to `COMPLETED` is silent. The customer gets
`messages.payment_accepted` (its `COMPLETED` variant: no «заявка подтверждена, свяжемся о
выдаче»), never the «выдана» thanks; the codes arrive as a separate message
(`messages.certificates_issued`, sent by `notify_certificates_issued` after the commit, once
per order, queued after the payment notice). A `COMPLETED` order of certificates only **can be
cancelled by the owner** (`CANCELLED_BY_OWNER`, then `PENDING` clears `paid_at`): nothing
physical was handed over. That exception lives in `OrdersService.update_status`, not in
`ALLOWED_TRANSITIONS`, and the status menu offers it only for such orders. Cancelling revokes
the issued codes ([Revocation](#revocation-of-certificates)). A repeat press of «Подтверждена»
on it is `order_status_transition_invalid`. Paid
statuses (`PAID_STATUSES`, the cycle summary, the export) already include `COMPLETED`.

**A paid order's certificate lines are frozen.** Once `paid_at` is set, the admin composition
edit (`edit_by_admin`; `CONFIRMED` is admin-editable) refuses any change to a certificate
line's quantity, up or down, and its removal: `409 certificate_line_frozen`
(`CertificateLineFrozenError`), checked before anything is written. A raise would let the
sweep issue codes nobody paid for; a lower or removal is a revocation matter (which keys on
`source_order_id`, not the line id). Goods lines of the same order stay editable, an
unchanged certificate line in `kept` is fine, and an unpaid order (`PENDING`,
`AWAITING_PAYMENT`) still changes certificate quantities. Otherwise a paid
order's certificate lines are left alone: the customer's own edits are `PENDING` only,
`drop_product` / `drop_variants` take lines from `PENDING` orders only, and repricing skips
certificate lines. The one way round the freeze is moving the order back to `PENDING` (via
`CANCELLED_BY_OWNER`), which clears `paid_at` and so lifts it; that path relies on the codes
having been revoked first, which the cancel did ([Revocation](#revocation-of-certificates)).

### The owner's register

The owner sees every issued certificate in a register (`GET /admin/certificates`, filters: derived state,
buyer, code) with the outstanding total: the balance of the live ones (ACTIVE, not expired, something left after the `RESERVED` and `USED` rows). `SPENT` in the filter is the same set with nothing left. From it the owner
can **revoke** a certificate (idempotent; one spent from is refused until the owner explicitly revokes the
remainder, which forfeits what is left) and **extend** its validity to the end of a chosen day in shop time
(any day from today to five years ahead, so the same action also shortens it; works on an expired code, which
is why it counts as live again; clears the expiry reminder mark, so the buyer is reminded about the new date; a revoked code cannot be
extended). Neither action messages the buyer. Endpoints and shapes: [backend.md](backend.md#the-admin-register).

### Revocation of certificates

An order that stops being paid takes its unused certificates back: `OrdersService.update_status`
calls `CertificatesService.on_unpaid(order)` for every change **to `CANCELLED_BY_OWNER`**
(from `CONFIRMED`, `READY`, or `COMPLETED` for certificates only) **or to `PENDING`**, in the same
transaction and **last** in `update_status`: after the status, `paid_at`/`confirmed_at` and promotion-release writes (lock order is the order first, certificates last). It locks the order's
`ACTIVE` certificates by `source_order_id` (not by line: removing a line nulls
`source_order_item_id`) and sets them `REVOKED` with `revoked_at`. **All or nothing**: if any one
has been spent from, nothing is revoked, the transition is refused as a whole and the owner gets
`409 certificate_partially_used` (the Telegram cancel button answers with an alert). The owner
then settles the money by hand and revokes the remainder explicitly from the certificates register
(the «отозвать остаток» action, `POST /admin/certificates/{id}/revoke` with `remainder`; see [The owner's register](#the-owners-register)). "Spent from" is any non-`RELEASED` `order_certificates` row, so a code held by an open order refuses the plain revoke too.
The cancel normally revokes first, so back-to-`PENDING` finds nothing live; paying again stamps a
new `paid_at` and issues **fresh codes** while the old ones stay `REVOKED` ([Issuing](#gift-certificates)).
Where it is not called, on purpose: the customer's cancel and account erasure touch only
`PENDING`/`AWAITING_PAYMENT` orders (never paid: `paid_at` is cleared and codes come only on
payment), and `drop_product` / `drop_variants` work on `PENDING` orders only. Deleting an order
(`DELETE /admin/orders/{id}`) that holds live certificates is refused with
`409 order_has_certificates`: cancel it first (the codes are revoked), then delete. A cycle's
delete cannot reach paid orders (`CyclesService.deletion` blocks orders with `paid_at`,
receipts or open statuses), so no code is left behind that way either.
The buyer is not messaged about a revoked code: the cancel notice already
goes out, and the register's revoke does not message either.

Where else a certificate is special: the order export and the checklist ([Export](#export)),
the owner's discounts ([Discounts](#discounts)) and promotions
([Conditions and targets](#conditions-and-targets)).

### Open risks of gift certificates

Known and accepted, so nobody rediscovers them as bugs:

- **A code is a bearer instrument.** Whoever has it spends it; the shop cannot tell the buyer from
  a recipient, and a leaked code is gone. The defences are the code's size (8 random characters
  from a 32-letter alphabet, `GIFT-XXXX-XXXX`) and the global API rate limit; a code can be revoked
  in the register.
- **Partial use and refunds are settled by hand.** Cancelling the order that bought a certificate
  that has been spent from is refused (`certificate_partially_used`); the owner may revoke the
  remainder explicitly and settles the money with the buyer outside the system.
- **A certificate is a liability until spent or expired.** The register shows the balance
  customers can still spend (`summary.outstandingCents`: face value less the `RESERVED` and
  `USED` rows). An amount an unpaid order holds (`RESERVED`) is not in it but returns to it if
  that order is cancelled, so the shop's obligation is that figure plus what unpaid orders
  hold. Money taken for certificates is not profit until both are zero. Granted certificates are
  in the same figure: it is what the shop owes, not what it was paid.
- **An admin can grant a certificate to themselves.** Nothing forbids it; the register shows who
  granted each one.
- **The bot message of a grant is not guaranteed** (a blocked bot). The code is still on the «Промокоды»
  page and in the register.

## Cart

One cart per user per cycle, plus one **cycle-less cart** per user. **Goods need an open
cycle** — without one `add_item` answers `409 no_active_cycle`, and the wishlist is the only
place to park goods between cycles. **A gift certificate does not:** without an open cycle it goes
into the cycle-less cart (a variant of `kind = GIFT_CERTIFICATE` only), and quantity changes,
removal, emptying and reading all work on the "current cart" (the open cycle's, or the
cycle-less one). Checking out the cycle-less cart makes an order outside a cycle
([Orders](#orders)); a goods line that somehow sits in it is refused with `409
no_active_cycle`. The cycle-less cart crosses a cycle boundary in bulk: a cycle opening adopts it,
a cycle closing leaves certificates in it (see [The order cycle](#the-order-cycle)).
`POST /cart/promo-code/check` without a cycle reads the cycle-less cart, so a certificate code
answers `certificate_not_payable_by_certificate` and a promo code `promo_code_goods_only`, not
`no_active_cycle`.

While the gift certificate storefront is switched off, a certificate cannot be added and one
already in a cart is hidden ([Gift certificates](#gift-certificates)).

**A cart line is a variant, not a product** (`UNIQUE(cart_id, variant_id)`), and is addressed
by one: `PATCH`/`DELETE /cart/items/{variant_id}`. 30 ml and 50 ml of one serum, or two shades
of one lipstick, are two lines with their own quantities. A line shows the photo of its own
variant when the gallery has one (`variant_image`), not the product's first. Stock is read off the variant, not the product — the
product counts as in stock while _any_ volume is, so filtering on it would leave a sold-out
30 ml sitting in a cart because the 50 ml is still available.

The **wishlist stays product-level**: "I want this serum", and the volume and shade are chosen
when it goes into the cart. So the cart rescue at the close of a cycle collapses two variants of
one product into one wishlist row.

Quantities are capped at `MAX_ITEM_QUANTITY = 999`, enforced on both the cart and the order
edit endpoints — a ceiling on one side only just moves where the overflow lands.

### A guest's cart

A guest gathers a cart and a wishlist **without an account**, in the browser; the server
stores nothing until sign-in. Telegram is the only way in, and asking for it on the first
«В корзину» lost people who had not chosen anything yet — so sign-in waits until checkout.

- `POST /cart/preview` and `POST /wishlist/preview` are public and read-only: the browser
  sends ids (and quantities), the server answers with today's names, prices and photos,
  dropping what is no longer orderable by the same `_orderable` rule a stored cart uses.
  Up to `MAX_GUEST_CART_LINES = 100` lines and `MAX_WISHLIST_ITEMS` products per call.
- Adding a new volume as a guest is checked against a preview first (open cycle, still on
  sale), so a guest meets `no_active_cycle` at the button, not after signing in.
- `POST /cart/merge` (after sign-in, `require_live_user`) gives each
  line the **larger** of the two quantities, not the sum: a second tab or a retry can send
  the same cart twice, and a sum would silently double it. Lines no longer orderable are
  skipped rather than refused. With no open cycle only certificates are merged (into the
  cycle-less cart); goods are skipped silently. `POST /wishlist/merge` adds only what is missing; past the
  cap the guest's newest picks get the room.
- A guest cart whose cycle closed or changed goes into the guest wishlist, as real carts do
  at a close. The site checks this against each preview, and the merge checks it again:
  the browser sends the cycle the cart was gathered in (`cycleId`), and a different open
  cycle answers `409 cart_cycle_changed` — a sign-in that lands before any preview (the
  Mini App signs in at once) would otherwise pour last cycle's cart into this one. The site then
  sends the certificates again with `cycleId = null` and moves only the goods into the
  wishlist.
- Merged wishlist rows get explicit `created_at` values a microsecond apart, newest pick
  on top: the column default is the transaction's start, which would give every merged
  row the same time and the list no order.

## Orders

Checkout turns a cart into an `Order` with denormalized `OrderItem` lines (name, slug, price,
**volume**, **shade**, image snapshot — the variant's own photo when it has one) and a
`total_cents`. Only the lines that went into the order leave
the cart: a line hidden from it (product discontinued or out of stock) stays and reappears
when the product does.

A customer's cancel/restore/edit and the owner's status change lock the order row
(`get_for_user(for_update=True)`, `update_status`), so the two sides cannot both pass their
checks against the same PENDING and have the later commit win. A catalogue change that
rewrites PENDING orders (`reprice_variants`, `rename_variants`, `drop_product`, `drop_variants`)
locks them too, in `_pending_orders_with_any`/`_pending_orders_with_variants`: otherwise it
would sum the total from lines read before a concurrent edit and leave `Order.revision` where
that edit put it, and the admin panel's stale draft would be accepted.

The volume and the shade are snapshots on the line, unlike brand and category, which are read
from the live catalogue (`OrdersService.load_item_tags`): they are what the customer _chose_
between, and once a product is sold in two variants the product row no longer knows which one
a line was. Every text that names a line — the bot's messages, the purchase list, the
checklist — names it with `product_label` (`app/catalog/labels.py`): "Тональный крем, 30 мл,
21 Light" — and a certificate line by its face value ("Подарочный сертификат, 3 000 сом"), the
snapshot `order_items.product_face_value_cents`. For
the same reason a price change is pulled through by **variant** (`reprice_variants`): an
order for 30 ml must not get more expensive because the 50 ml did. The owner's purchase list
splits by volume and shade too — 30 ml and 50 ml, or "01" and "05", are two things to buy.

### Orders placed by an admin

An admin can place an order for any live account from the orders panel (`POST /admin/orders`,
`OrdersService.create_for_customer`) — someone who missed the deadline, or asked in a
message rather than on the site. It is an ordinary `PENDING` order from then on: repriced
and trimmed like any other, cancellable by its customer. What differs is how it is made:

- **Which cycle.** The open one, or any that closed within `ADMIN_ORDER_WINDOW` (3 days,
  from `closed_at`, falling back to the deadline like `PendingStage` does). The form offers
  the choice (`GET /admin/orders/cycles`), open cycle first and default: someone who missed
  yesterday's deadline usually belongs in yesterday's purchase, which is still under way
  even when the next cycle has already opened. Nothing fits — `409 no_cycle_for_order`;
  the picked cycle left the window while the form was open — `409 order_cycle_unavailable`.
  The window is kept inside `PURCHASE_WINDOW` on purpose (a test holds it there): an order
  added later would read «Закупка идёт дольше обычного» on the day it was made.
- **The lines** come from the catalogue, not from the customer's cart, which is left alone.
  Same rule as adding to a placed order: a discontinued or sold-out volume refuses the
  whole order (`404 product_not_found`) rather than being silently dropped from it.
  A gift certificate is not one of them: `409 product_kind_mismatch` for the whole request
  before anything is written (see [Gift certificates](#gift-certificates), "Adding to a placed order").
- **`orders.created_by_id`** names the admin (`createdById`/`createdByName` on the admin
  response); NULL for a checkout. With several admins, it is the answer to "where did this
  заявка come from".
- **Placing is idempotent.** The panel makes a `requestId` once per draft, and
  `orders.request_id` is unique: the same key again (a double click, a resend after a lost
  response) returns the order it already made, and nobody is notified twice. The customer's
  row is locked first, so a repeat that arrives mid-request waits and then finds that order.
  Checkout needs no key — the locked cart row plays that part.
- **A second order in the same cycle is warned about, not refused.** With `userId`,
  `GET /admin/orders/cycles` lists that customer's open orders in each cycle, and the form
  shows them; the customer may well have asked for a separate one.
- **Both sides are told** after the commit: every admin gets the usual new-order message
  with «Оформлена в админке: <имя>», and the customer gets the order's lines and sum —
  they pressed nothing, and the bill would otherwise be the first they heard of it. The
  message says what they can do with it: change it while the cycle is open, cancel it
  once it has closed.

### Orders edited by an admin

An admin can rewrite what any customer's order holds from the orders panel
(`PUT /admin/orders/{id}/items`, `OrdersService.edit_by_admin`): take out what could not be
bought, add what the customer asked for in a message, change a quantity.

- **Where.** `ADMIN_EDITABLE_STATUSES` — `PENDING`, `AWAITING_PAYMENT` and `CONFIRMED`,
  whatever the cycle is doing. From `READY` the goods are on the shelf or handed over, and a
  cancelled order is the record of one that is off; those refuse with `409 order_not_editable`.
  The website mirrors the set (`isAdminEditable`) to grey the button out.
- **The status never moves, and nothing is asked of the customer.** An unpaid bill is not
  re-issued (`confirmed_at` stays), a paid order stays paid, no new receipt is expected. Any
  difference in money is settled by the owner in person. The customer is only told — one
  bot message with the new lines and sum (`messages.order_edited`), naming any discount the
  edit took off — and only when something actually changed.
- **The whole composition at once.** The request names the order's lines to keep with their
  quantities (left out — removed) and the volumes to add, so the order is never left
  half-edited and the customer hears about it once. Leaving nothing is a cancellation, not
  an edit: `409 last_order_item`.
- **Prices.** A kept line keeps its snapshot — the price the order was taken or paid at —
  even if its product has since left the catalogue. An added line is taken at today's
  price, under the same rule as placing an order: a discontinued or sold-out volume refuses
  the whole edit (`404 product_not_found`), and an added gift certificate variant refuses it
  with `409 product_kind_mismatch`. A volume already on a kept line joins it. On a paid order
  a certificate line is frozen (`409 certificate_line_frozen`, see Gift certificates). A
  `PENDING` order is then repriced as usual.
- **`orders.revision`** moves with every change to the lines and their discounts
  (`_recalculate_total`). Every response carries it — the customer's `OrderResponse` too.
  The panel sends back the one it opened with, and a draft built on lines the customer, a
  catalogue edit or another admin has since changed is `409 order_changed` instead of a
  silent overwrite. The customer's own edits (`POST`/`PATCH`/`DELETE /orders/{id}/items`)
  send it as well — see "An edit of the composition takes discounts off" under Discounts. `updated_at` would not do: a change that keeps the total untouched never
  updates the order row. A catalogue edit running at the same moment as the save waits for
  the order's lock and moves the revision after it, like every other path that rewrites lines.
- **The purchase list follows.** It is computed live from the cycle's orders, so an edit
  after the cycle closed changes it — the point, when the edit is "не смогла достать".

### Discounts

An admin can give a discount on one line of a customer's order or on the whole order, as a
percent or as an amount, with a note on why (`PUT /admin/orders/{id}/discount`,
`OrdersService.set_discount`). The panel opens it from the percent sign in the order's row
and asks for confirmation — with the sum before and after — before anything is sent.

- **Where.** `DISCOUNTABLE_STATUSES` — `PENDING` and `AWAITING_PAYMENT`, i.e. up to the
  payment. A discount changes nothing but the money, and once the order is paid the money
  has already moved: a discount there would be a refund promised in a bot message. Past it,
  `409 order_not_discountable`. The website mirrors the set (`isDiscountable`).
- **Not on gift certificates.** The dialog does not offer a certificate line
  (`productFaceValueCents` set) as a target, and an order of certificates only has no
  «Всю заявку» either. The table's percent sign is disabled there, with the reason, unless a
  discount already stands to be removed (`hasDiscountableItems`, `hasAnyDiscount`). Such a
  standing discount stays in the dialog's list so it can be removed, not changed; the API's
  `409 line_not_discountable` is the guard.
- **Not while a receipt waits.** On `AWAITING_PAYMENT` with a receipt for the current bill
  still undecided (`hasReceipt`), the money has moved even though the status has not — a
  new sum to pay could not be met, and taking a discount back would leave the receipt short.
  `409 order_has_receipt`; the dialog says so and keeps both buttons off. Settle the receipt
  first.
- **Not while a gift certificate is on the order.** The certificate's amount is counted off
  the total as it stands, so a discount set on top would be taken from money the certificate
  already covers. While the order holds a live (`RESERVED` or `USED`) `order_certificates`
  row, setting a discount on the order or on a line is `409 order_has_certificate` (the
  preview too). Taking an existing discount back stays allowed. `edit_by_admin` and
  `create_for_customer` never set a discount, so only `set_discount` guards it.
- **Stored as set, anchored, counted every time.** Each line and the order carry
  `discount_kind` (`PERCENT`/`AMOUNT`), `discount_value` (whole percent 1–100, or cents),
  `discount_note`, and `discount_base_cents` — the _anchor_, the sum the discount was taken
  from when an admin last looked at it. All NULL without a discount. Only `total_cents`
  stores money; it is computed in `app/orders/discounts.py` from `_recalculate_total`, so
  every path that rewrites lines re-counts the discounts with it.
- **An edit of the composition takes discounts off — the customer's and the admin's alike.**
  A discount is the admin's answer to the order as it stood, so a customer who changes the
  order loses the discounts the change touches,
  whole rather than scaled (`OrdersService._customer_changed`): the order's own on any
  change — a line added, a quantity changed, a line removed — and a line's own when that
  line is the one changed. Lines the change does not touch keep theirs. A quantity set to
  what it already is changes nothing. The website warns before sending such a change
  (`useDiscountLossConfirm` — the order page, the checkout success screen and the
  "add to the open order" notice), naming each discount that will come off; the line's
  delete dialog carries it in its own text rather than asking twice, and its «Вернуть»
  brings the product back but not the discount. The owner is told in Telegram
  (`notify_discount_lost`): what the customer changed, which discounts came off and the new
  sum — giving one back is theirs to do from the panel. The edit methods return the loss
  (`DiscountLoss`) next to the order, None when the change touched no discount, so several
  edits in a row are announced once.

  The warning is only as good as the order the page read, so the customer's edits carry the
  page's `revision`, and a discount given while the page was open makes the edit
  `409 order_changed` rather than a discount gone unwarned; the page re-reads the order, and
  the retry warns about it.

  An admin's edit of the composition (`edit_by_admin`) follows the same rule: the order's
  own discount on any change, a line's own when that line's quantity changed or it was
  removed; untouched lines keep theirs. The edit dialog says which discounts will go and
  the panel asks before saving; the customer's edit message lists them
  (`AdminEdit.lost_discounts`). Nothing is scaled to the new composition — scaling an
  amount to a smaller sum is exactly what could make a line or the order free.

- **Only an admin can make a discount bigger.** The anchor moves only when an admin sets a
  discount (`anchor_discounts` in `set_discount`): the admin is looking at the order, so a
  percent they leave in place is a percent of what it holds now. A reprice or a dropped product counts against the anchor,
  and there a discount can only shrink: with the sum as large as at the anchor or larger it
  stays what it was in money, and with the sum smaller it shrinks in the same proportion
  (2000 off 3000 is two thirds, and stays two thirds of the 500 left, rather than making it
  free). An amount that shrank is written back as the money it now comes to, on every
  recount (`settle_amounts`), and one that shrank to nothing is taken off. So the stored
  value is always what the customer gets: the next discount re-anchors that, rather
  than growing the discount back to the number first typed, and the "exceeds" check on the
  next discount never trips over a stale amount. The two migrations behind anchors are
  `a3d8f1c6b274` and `c6e2a9d4f1b8`; a discount saved between them has no anchor and is
  counted against the current sum.
- **The arithmetic.** A line's discount comes off its price × quantity; the order's comes
  off what the lines add up to after theirs. Percent discounts, and discounts scaled down
  with the sum, are rounded to whole сом, half up (10% of 1 255 is 126, not 125,50).
  Neither ever goes below zero; 100%, a total of 0, is allowed. This arithmetic lives in
  `app/orders/discounts.py` and nowhere else: the discount dialog and its confirmation get
  the sum from `POST /admin/orders/{id}/discount/preview` — the same `set_discount`, rolled
  back instead of committed — and the edit dialog adds up the per-line `discountCents` the
  API already sent. `widgets/utils/discount.ts` only names discounts.
- **One per target, replaced not stacked.** Setting a discount where one already is
  replaces it; `discount: null` takes it off. Refused when it is set, with nothing changed,
  rather than silently adjusted — the admin confirmed the number they typed:
  - an amount larger than what it comes off (`409 discount_exceeds_total`);
  - a line discount that leaves the order's own amount more than there is left to take it
    from (`409 order_discount_no_room`) — that one is to be made smaller first;
  - a discount that rounds to nothing, 1% of 40 сом (`409 discount_rounds_to_zero`);
  - a discount on a gift certificate line, or on the order itself when it holds certificates
    only (`409 line_not_discountable`): a certificate is paid at its face value, and the
    order's own discount is taken from the goods only. The preview refuses the same way.

  The dialog learns them from the preview while the admin types and shows them under the
  field. The
  same discount with the same note is not a change: the dialog keeps the button off, and
  the API returns without telling anyone.

- **Revision.** The request carries `revision` like an edit does: the confirmation showed a
  sum computed from the lines the panel read, and lines that have moved since make it a
  different sum — `409 order_changed`. A discount moves the revision too. The table is
  re-read on that refusal and the open dialog takes the fresh order, so the next
  confirmation shows the right sum.
- **The customer is told and sees why.** After the commit, one bot message
  (`messages.order_discount`) — the discount travels to it by value (`DiscountChange`), so a
  second change in between cannot turn it into a message about the wrong one. It says what
  the discount is on, its size, the note, and the sum with the old one struck through,
  labelled «К оплате» on `AWAITING_PAYMENT`, since the bill already went out with the old
  one. The heading says plainly what happened: «🎁 Вам скидка» for a new one; for a changed
  one «увеличена» or «уменьшена» by which way the sum moved, with the old size next to the
  new («изменена» when the sum stayed); «Изменена причина скидки» for the note alone; and
  «Скидка 10% … отменена» when taken back. A smaller discount never arrives as a gift.
  The bill, the edit message and the order page show discounted lines struck through with
  the new price, the size and the note, and the order discount as its own line with its
  note. The note is written to the customer: it is shown to them, not kept for the admins.
- **Untouched lines keep it.** A line an admin's edit leaves as it was keeps its discount; a
  volume removed and added back in the same draft at the same quantity brings back its own
  line — snapshot price and discount — rather than a new one at the catalogue's price.
- **What it does not touch.** The purchase list and the checklist are what the shop buys,
  at the price per unit, so a discount changes neither. `orders.total_cents` — and with it
  the admin table's sum and the cycle's summary — is after discounts.
- **No owner's discount at checkout.** A discount is the admin's act on a placed order; the
  cart and checkout know nothing of it. Promotions are the automatic kind and do apply there
  — see [Promotions](#promotions), whose discounts slot into this order of operations.

### Statuses

```
PENDING ──▶ AWAITING_PAYMENT ──▶ CONFIRMED ──▶ READY ──▶ COMPLETED
   │              │                 │            │
   └──────────────┴─────────────────┴────────────┴──▶ CANCELLED_BY_OWNER ──▶ PENDING   (owner's own undo)

PENDING, AWAITING_PAYMENT ──▶ CANCELLED_BY_CUSTOMER ──▶ PENDING   (customer's cancel / restore)

PENDING ──▶ CONFIRMED   (fully covered by a gift certificate: no bill, no receipt)

CONFIRMED ──▶ COMPLETED   (system only: an order of gift certificates only, on payment; not in the owner's menu)
```

| Status             | Russian label           | Means                                                                                                      |
| ------------------ | ----------------------- | ---------------------------------------------------------------------------------------------------------- |
| `PENDING`          | «Ожидает подтверждения» | Submitted; prices still follow the catalog                                                                 |
| `AWAITING_PAYMENT` | «Ожидает оплаты»        | The owner took it and the bill went out; not paid yet                                                      |
| `CONFIRMED`        | «Подтверждена»          | Paid for — a receipt accepted in the bot, marked by hand, or the order fully covered by a gift certificate |
| `READY`            | «Готова к выдаче»       | Goods in hand; only reachable from a paid order                                                            |
| `COMPLETED`        | «Выдана»                | Handed over (an order of certificates only: paid, by the system)                                           |

`ALLOWED_TRANSITIONS` in `app/orders/models.py` is authoritative for what the _owner_ may
set; `COMPLETED` and `CANCELLED_BY_CUSTOMER` lead nowhere (except `COMPLETED` of a certificates-only order, which the owner may cancel; see [Gift certificates](#gift-certificates)). Two distinct cancellations exist
because one `CANCELLED` left both sides guessing — the customer couldn't tell "я передумал"
from "владелец не смог достать". The owner cannot assign `CANCELLED_BY_CUSTOMER`
(`order_status_not_assignable`); an invalid target is `order_status_transition_invalid`.

**A cancellation is taken back by whoever made it, and by nobody else.** The owner's own is
`CANCELLED_BY_OWNER → PENDING` from the admin panel (refused on an order `drop_product`
emptied — there is nothing to bring back), and the customer is told it came back. The
customer's own is `POST /orders/{id}/restore`, which never touches `CANCELLED_BY_OWNER`:
letting them undo the owner's "не смогла достать" would put the order back into the tally
and the purchase sheet with nobody told. Both of the customer's own presses are announced
to the owner (`notify_order_cancelled_by_customer`) — they change what gets bought, and
the admin table is not something anyone watches.

`CANCELLED_STATUSES` and `OPEN_STATUSES` (PENDING/AWAITING_PAYMENT/CONFIRMED/READY) are the sets to test
membership against — never compare to a single status.

### What the customer may still do

Two different windows, and conflating them was a bug:

- **Editing** — the note, item quantities, adding and removing lines — needs the order to be
  `PENDING` **and** its cycle open. Past that: `order_not_editable` ("сбор закрылся или
  владелец взял её в работу"). Removing the last line is refused (`last_order_item`) — that
  action is a cancellation, and the message says so.
- **Cancelling** needs `PENDING` or `AWAITING_PAYMENT` and outlives the deadline. An unpaid
  bill is a customer who has committed no money yet, so backing out of it stays theirs, and
  the purchase window below does not apply to it — the owner has already answered. A
  restore brings such an order back to `PENDING` unbilled (`confirmed_at` cleared): it is
  repriced there, and taking it again sends a fresh bill. Nothing is bought against an order
  the owner has not confirmed, so withdrawing one costs the shop a notification; what froze on
  the deadline is the purchase list, which a withdrawal shortens and never rewrites. While
  both hung off one flag, a closed cycle took both, and an unanswered request sat under
  "Ожидает подтверждения" with no action on it at all — beside a live one, with the same
  badge, that could be cancelled.

  It stops at `PendingStage.UNFULFILLED` (below). An order the purchase went by is no longer
  one the customer is holding up, so "я передумал" would be a claim about a decision that is
  not theirs to make any more — and it would file the shop's own silence under the customer
  changing their mind, where neither the owner nor any later count of unfulfilled requests
  would find it. From there the order is the shop's to answer, and the owner is nudged for
  that answer (`stale_order_sweep`, [telegram.md](telegram.md)).

- **Restoring** is theirs only over `CANCELLED_BY_CUSTOMER`, in exactly the window cancelling
  has — a narrower one would move the dead end one press further on rather than remove it, a
  wider one would let an order come back from a purchase that is over. It fails with
  `order_not_restorable` when the order was cancelled by the owner, when nothing is left to
  restore, or past `UNFULFILLED`.

All of it travels to the UI as `isEditable`/`isCancellable`/`isRestorable`
(`OrdersService.customer_flags`) — the site never recomputes them.

**An order outside a cycle** (`cycle_id IS NULL`, certificates only) has no clock to read and
takes its own branch (`_cycleless_flags`), not `_LOST_CYCLE` (which would stage it
`UNFULFILLED` and make it uncancellable): `isEditable` is always false (a further certificate is
a new order), `isCancellable` is `PENDING` or `AWAITING_PAYMENT` with no `UNFULFILLED` window,
`isRestorable` is `CANCELLED_BY_CUSTOMER` with lines left, and `pendingStage` is `null`. The
site shows «Ждёт подтверждения» for such a `PENDING` order instead of a stage.

### How long a `PENDING` order has been waiting

`PENDING` says one thing — nothing has been bought against this order yet — and it says it for
as long as the owner takes, which is by design: **the shopping happens after the cycle
closes** (the owner's summary is what sends them out), so `PENDING → AWAITING_PAYMENT` normally
happens in a closed cycle. Nothing expires an order, and no sweep touches one.

What the customer sees is therefore derived, not stored: `PendingStage`
(`app/orders/models.py`) is computed from the cycle behind the order, so it moves on its own.

| Stage         | When                                       | Reads as                                |
| ------------- | ------------------------------------------ | --------------------------------------- |
| `COLLECTING`  | cycle still open                           | «Сбор открыт — состав ещё можно менять» |
| `PURCHASING`  | < `PURCHASE_WINDOW` (5 days) since closing | «Сбор закрыт, владелец закупает»        |
| `DELAYED`     | past that, < `UNFULFILLED_AFTER` (10 days) | «Закупка идёт дольше обычного»          |
| `UNFULFILLED` | past `UNFULFILLED_AFTER`                   | «Заявка не вошла в закупку»             |

The clock starts at `closed_at` (falling back to `deadline_at` before the sweep stamps it),
never at the deadline alone — a cycle the owner shut early starts buying there.

**The stage is mostly copy.** Only `is_cancellable` and `is_restorable` consult it, and only
at its far end — everything else the customer may do still hangs off the status. An order in
`UNFULFILLED` is still an ordinary `PENDING` row that the owner can confirm — the shop admits
the request was not taken into a purchase, it does not cancel it. Cancelling it automatically is a separate
decision, deliberately not made here: nothing expires an order, and a request three weeks old
may still be one a slow owner is about to confirm. What the shop does instead is ask — once
per cycle, the owner is told in Telegram that a closed cycle still holds unanswered orders
(`stale_order_sweep`, [telegram.md](telegram.md)), and ends them, or confirms them, one at a
time from the panel.

### Price snapshots

`OrderItem` denormalizes name, price and volume at checkout, but the snapshot only becomes
**immutable once the owner confirms**. `OrdersService.reprice_variant(s)` pulls a catalog price
change through every still-`PENDING` order, recomputes `total_cents` and notifies each
affected customer. Keyed by **variant**: a price belongs to a volume, and an order for 30 ml
must not move because the 50 ml did. Soft-deleting a product runs `drop_product`, which removes the line from
every PENDING order and cancels (as `CANCELLED_BY_OWNER`) any order left with nothing.

**Therefore user-facing copy must say "snapshot as of confirmation", never "as of checkout".**

### Payment

Nothing is paid on the site. Taking an order (`PENDING → AWAITING_PAYMENT`, «✅ Принять»
under the owner's notification or the panel) is what asks for the money: the customer's
notification is the bill — every line, the total, the requisites
(`messages.PAYMENT_DETAILS`) and a «📎 Отправить чек» button. The total is safe to quote
there because leaving PENDING is where repricing stops (above). `orders.confirmed_at`
records the last PENDING → AWAITING_PAYMENT, i.e. when the bill went out — named for the
time that step was called confirmation.

**Payment is a status.** The move to `CONFIRMED` is the payment, and nothing reaches
READY unpaid. There are three ways, and all of them stamp `orders.paid_at`. The first two leave
`AWAITING_PAYMENT` and send the customer `messages.payment_accepted`:

- the owner accepts a receipt in the bot (`PaymentsService.review`);
- the owner sets «Подтверждена» in the panel when the money came some other way
  (`OrdersService.update_status`);
- «Принять» on a `PENDING` order that a gift certificate covers in full moves it straight to
  `CONFIRMED`; the customer gets «Заявка … оплачена сертификатом» instead of `payment_accepted`
  (see «With a gift certificate» below).

The customer sends a photo or a PDF back to the bot; it becomes a `PaymentReceipt`
(`app/payments/`) on one of their **payable** orders — `PAYABLE_STATUSES`
(AWAITING_PAYMENT) with `paid_at` still empty — and is handed to every owner with
«✅ Оплата получена» / «❌ Чек не подходит». Accepting confirms the order; rejecting marks
only that receipt, so the order stays payable and the customer can send another — or the
same one again, which reopens it for review. Either way the customer is told. An order the
owner takes back to PENDING loses its payment (`paid_at` cleared in `update_status`): in
PENDING it is repriced and loses lines like any other, so the old total no longer holds —
taking it again sends a fresh bill, the receipt accepted before can be sent again for
review, and the owner settles the earlier money with the customer. A receipt sent before
the order's last bill (`payment_receipts.submitted_at` < `orders.confirmed_at`) belongs to
the old one: its buttons in the owners' chats refuse it, the admin table does not count it
as waiting, and the same file sent again goes back for review
(`PaymentsService.for_current_bill`). A receipt can no longer be rejected once the order is
paid (`PaymentAlreadyAcceptedError`), and a payment cannot be confirmed on an order that
has left AWAITING_PAYMENT unpaid — a cancelled one, say. `review` re-reads the receipt
under the order's lock, so two owners rejecting the same file tell the customer once.

**With a gift certificate** ([Redeeming a certificate](#redeeming-a-certificate)) the bill
carries two more lines, «Оплачено сертификатом GIFT-…: N сом» and «К переводу: M сом»
(M = `total_cents` - N), and the receipt prompts quote M, not the total. `total_cents` is never
lowered by a certificate: it is a payment, not a discount. N is frozen when the bill goes out
(the order leaves `PENDING`), so the sum to transfer holds like the total. An order the
certificate covers whole (M = 0) has no bill and no receipt: «Принять» moves
`PENDING → CONFIRMED` directly, stamps `paid_at` and spends the reservation, and the customer
gets «Заявка … оплачена сертификатом». Wherever the order is paid (accepted receipt, payment
marked by hand, the covered «Принять») the `RESERVED` row becomes `USED`, whatever the
certificate's date or status by then; a cancel gives it back (`RELEASED`). The export and the
cycle summary show «Оплачено сертификатом» and «К переводу» ([Export](#export)).

The admin table has no «Оплачено» badge any more — the status says it — and keeps
«Чек на проверке» (`hasReceipt` on `AdminOrderResponse`: a receipt on the current bill of
an AWAITING_PAYMENT order still waiting for the owner's verdict). An AWAITING_PAYMENT order
without one gets «Не оплачено» instead, in the same warning tone. The file itself is never
downloaded — only Telegram's `file_id` is stored, enough for the bot to send it on.

Orders from before this step existed (migration `b7d3e9a41c52`): unpaid CONFIRMED ones
became AWAITING_PAYMENT, paid ones stayed CONFIRMED, and READY/COMPLETED were left as they
were, paid or not — the goods were already on the shelf or handed over.

### Export

Two sheets, and they are opposites. Cell values starting with `=` are forced to text in
both — a product name from an import must not become a formula.

`GET /admin/export/orders` builds an xlsx purchase list: one row per **variant** summed across
every order in the cycle, **Russian headers**, optional price columns. Per variant, not per
product, because that is what the owner buys — 30 ml and 50 ml of one serum, or two shades of
one lipstick, are two things, and one summed line would be a number nobody can act on. A
gift-certificate line stays on the sheet, counted in the totals (it is money) and named with
its design name and face value ("Подарочный сертификат, 3 000 сом"); only its «Бренд» cell is the fixed «Сертификат», instead of a
brand, and certificate lines come last as a group — no column is added, so goods rows are unchanged. A certificate that **pays** an order is a payment, not a discount: the sheet's
«Итого» and every line stay as they were, and when live (`RESERVED`/`USED`) certificate rows exist on the orders the
sheet covers (same cycle and status scope; a `RELEASED` row counts for nothing) two bold rows follow it - «Оплачено сертификатом» and
«К переводу» - in the money column. «К переводу» is not derived from «Итого» (the gross of the lines, before order discounts and promo codes): it is Σ `Order.total_cents` of the non-cancelled orders in scope minus what certificates paid on them, each certificate row clamped to its order's `total_cents` (an admin edit can lower the total under the frozen amount); cancelled orders count for nothing in either figure. Without prices, or without such a payment, the sheet is unchanged. The
variant rides in the name cell ("Сыворотка Centella, 50 мл", "Помада Velvet, 05 Rose"): the sheet is read one line at a time, and a far-right column
is one the eye has to travel to on every row. It is read by a person (or handed to a
supplier) and never uploaded back.

`GET /admin/checklist` is the same purchase list on screen, for the owner walking round a
shop with a phone: the rows of the sheet with prices, from the open cycle or — when none is
open — the last closed one (`CyclesService.get_latest_closed_cycle`), picked by the API
rather than the page. Cancelled orders are left out, since the checklist has no status
filter of its own, and so are gift certificates (order lines and gifts alike — the shop
issues them, it does not buy them; the xlsx keeps them). Each name links to the product
page by the live catalogue slug (none once the product row is gone). The "bought" ticks are shared by every admin: two
people splitting a shop must see each other's. They are `checklist_marks` rows
(`ChecklistMark`), one per cycle and row key, deleted with the cycle, returned as
`checkedKeys` by `GET /admin/checklist`, set with `PUT /admin/checklist/marks`
(`{cycleId, key, checked}`, idempotent both ways) and cleared for the whole cycle — for
everyone — by `DELETE /admin/checklist/marks?cycleId=` («Снять отметки»). The page ticks
optimistically and polls the list every 10 seconds while the tab is visible, so another
admin's ticks arrive without a reload; it also re-reads the list once the last tick in flight
settles, since SWR drops the result (and the rollback) of a mutation another one overtook. The key is built by the page (`itemKey`) and stored
as an opaque string: name + volume + price (+ shade, appended only when there is one) — not
quantity, so a cancellation after the purchase does not untick what was already bought; a
key whose row has gone matches nothing and is ignored. «Скрыть купленное» on the page is a
per-viewer filter (not stored): it hides ticked rows and the footer then totals only what is
left to buy. (Until November 2026 the ticks lived in each browser's `localStorage`; those were
not carried over.)

The owner can also add lines of their own — what no order asks for (bags, a tester,
something for the shop): «Добавить пункт» on the page, a name, a quantity and a price per
unit that defaults to 0. They are `checklist_extras` rows (`app/checklist/`), tied to the
cycle the page is showing and deleted with it, appended after the order rows by
`GET /admin/checklist` with an `extraId` and counted in the total. They live on the server:
a line added on a laptop has to be on the phone in the shop. Added with
`POST /admin/checklist/extras` (any cycle, closed ones included — the checklist shows the
last closed one exactly when the owner is buying it) and removed with
`DELETE /admin/checklist/extras/{id}`; there is no editing — delete and add again. They are
not in the xlsx export, and nobody is notified. Their tick key is `extra|<id>`.

`GET /admin/export/products` dumps the live catalogue (goods only: gift-certificate designs are
left out, their slug would be a row error on re-upload), and exists for the round trip:
export → edit prices and stock in Excel → upload the same file back through
`POST /admin/catalog/import`. So its headers are the **import's own column names**
(`name`, `searchName`, `altNames`, `slug`, `brand`, `category`, `price`, `volume`, `shade`, `shadeLabel`, `inStock`), not Russian
captions — a caption would break the file on the way back in. A product sold in several
variants is **several rows with the same slug**, one per variant, which is exactly what the
import reads. `shadeLabel` is written as the Russian word, and only on rows that have a shade.
`brand` is the directory's name of the brand; `altNames` is the product's own, comma-separated.
`inStock` is written `да`/`нет`, which
the import reads as a boolean, and `category` carries the slug, which is the category's
identity.

Two columns are deliberately absent, and their absence is the safety property: the import
treats a column it does not see as **"leave this field alone"**, so re-uploading the sheet
keeps every `description` and every photo the catalogue already has. Both are edited on the
product page instead. Soft-deleted products are left out too — the import matches on slug
and knows nothing about `deleted_at`, so a deleted row coming back would resurrect the
product.

Inside Telegram (the Mini App, the in-app browser, or Telegram Web's frame) the site can't
save a fetched blob — `<a download>` on a blob URL is silently ignored. There the site asks
`POST /admin/export/links` for a signed link instead, and Telegram downloads
`GET /export/download/{token}` itself (`WebApp.downloadFile`, or the external browser via
`openLink` in clients older than Bot API 8.0). The token names the export and its filters,
lives two minutes, is typed `download` so it can never pass as an access token, and the
download re-reads the account's role (`load_admin`), so a demotion kills an unused link.
Client side: `apps/website/src/utils/exportDownload.ts`.

## Promotions

An owner-run offer with a window, conditions and rewards: «покупка от 2000 сом - скидка
10%», «от 3 товаров бренда X - подарок», «оплатите заявку - получите промокод». Code in
`apps/api/app/promotions/`; the arithmetic of the money is still `app/orders/discounts.py`.
Any admin manages them (`require_admin` on every `/admin/promotions*` route), like the
rest of the owner panel.

### A promotion

`Promotion`: `slug` (unique, the URL `/promotions/<slug>`), `title`, `description_html`
(cleaned like a product description), two banners (`banner_mobile_url`, `banner_desktop_url`),
`starts_at`/`ends_at`, `is_enabled`, `announce`, `announced_at`, `conditions`, `rewards`,
`sort_order`, `deleted_at`.

- **The window is `[starts_at, ends_at)`**, `ends_at > starts_at` (`422
promotion_ends_before_start`, and a CHECK constraint). A promotion ending at midnight is over
  at midnight.
- **`ends_at` is optional.** `NULL` is an open-ended promotion: running from `starts_at` on,
  never `FINISHED`, until the owner disables or archives it (`not_ended()` is the SQL half of
  the window check). The form makes it an explicit «Бессрочная» switch rather than an empty
  date, so a forgotten end does not quietly run forever. **Customers are never told it is
  open-ended**: the page, the snippet, the start broadcast, the `/promocodes` card, an order's
  issued-code note and the personal-code message name only the start date («Действует с …»).
  Only the admin tables say «бессрочно».
- **The status is derived, never stored** (`promotion_status`): `ARCHIVED` (`deleted_at`),
  `DISABLED` (`is_enabled` off), `SCHEDULED`, `ACTIVE`, `FINISHED`. "Running" means enabled,
  not archived and inside the window (`active_promotions`).
- **`announce` defaults to `false`.** A broadcast to everyone is an act towards the outside,
  so it is switched on per promotion. `announced_at` is the stamp that it went out
  ([telegram.md](telegram.md#promotions-and-promo-codes)).
- **`sort_order`** is only the order cart-wide discounts are taken in. The carousel has its own
  order (`position`, see [Catalog banners](#catalog-banners)), so rearranging slides can never
  change the arithmetic of a cart.
- **No cap on participants** — only "once per customer" below.
- **Archive vs delete.** `DELETE /admin/promotions/{id}` removes the row only when nothing
  points at it: no `order_promotions` row (released ones count — they are history) and no
  promo code. Otherwise it sets `deleted_at` (archive) and answers `200 {deleted}` either way (`deleted: false` when archived). An
  archived promotion cannot be switched on or deleted again from the table; the form still
  edits it, with a warning. A promotion that was deleted loses its banner files; an archived
  one keeps them.

### Conditions and targets

`conditions` is a list of typed rows, **all of which must hold** (AND); empty means "always".
They are pydantic discriminated unions on `type` (`promotions/rules.py`), checked when the
admin writes and again when a row is read, so the engine never sees an unknown shape.

| Type       | Fields                         | Reads as                                                     |
| ---------- | ------------------------------ | ------------------------------------------------------------ |
| `SUBTOTAL` | `min_cents`, `target?`         | price × quantity of the matching lines, **before** discounts |
| `QUANTITY` | `min_quantity`, `target?`      | units (not lines) of the matching lines                      |
| `CONTAINS` | `target`, `mode: ANY` or `ALL` | the cart holds one of the target / every entry of the target |

A **target** is `{productIds, categoryIds, brands}`; a line matches when it fits **any** of the
three lists, and an empty target is the whole cart (`CONTAINS` must name something). A
category entry also catches the subcategories (the line carries its category and the section
above it). Brands are compared by the directory's key (case, spaces and punctuation do not
count), and a line's brand also answers to its former names and Russian spellings
([brands](#brands-live-in-a-directory)). Gifts are never lines,
so a gift cannot help its own order over a threshold.

**A gift certificate line is invisible to promotions** (see [Gift certificates](#gift-certificates)). The engine's `Line.is_certificate`
(set where the lines are built: `lines_of_order` from `product_face_value_cents`, the cart
preview from `CartLine.face_value_cents`) keeps it out of every condition's sum, count and
`CONTAINS`, out of "any product" and out of every target (`line_matches` is false for it, an
empty target included), so no line-targeted discount scope ever names it, and a cart of
certificates alone qualifies for nothing. A cart-wide discount (percent or amount, an
automatic promotion's or a promo code's alike, since a code runs through the same engine) is
taken from the goods only: `promo_order_discounts(..., exempt_cents=)` leaves the certificate
lines' share of the base out, so a certificate is always paid at its face value. The owner's
order-wide discount is taken from the goods only as well (`OrderTotals.goods_cents`, the
anchor of that discount, is `after_items_cents` minus `exempt_cents`, the certificate lines'
remainder): an amount larger than the goods is refused with `discount_exceeds_total` and a
percent is a percent of the goods. Goods 1 000 + certificate 3 000 сом, owner 10% then a
promotion 10%: 100 and 90 off, 3 810 to pay.

A reference to a product or category that has since gone does not break the promotion on read
— it just stops matching (and is left out where the terms are named for a customer: the public
`GET /promotions*` returns `products`/`categories`, the names behind the ids, and the bot's
messages use the same lookup, `promotions/names.py`). Only a write checks the ids exist (`409 promotion_invalid_rules`:
live products, existing categories, a gift variant that is still on sale; a gift certificate's
design or face-value variant is refused everywhere, gift rewards and a `PROMO_CODE` template's
nested rules included, and `promotions/names.py` names goods only). Structural errors
(unknown type, a percent above 100, two `PROMO_CODE` rewards, a bad code term) are an ordinary
`422` from pydantic. A `PROMO_CODE` template whose fixed window has already ended is refused on
write (`422 promotion_code_window_past`): on create always, on update only for a window that is
new or changed against what the promotion stores (compared as days in the shop timezone, like the dialog), so an ended promotion's other fields stay
editable. Reads never check it. Limits are in `app/common/limits.py` (`MAX_PROMOTION_CONDITIONS`,
`MAX_PROMOTION_REWARDS`, `MAX_PROMOTION_TARGET_ENTRIES`, `MAX_GIFT_QUANTITY`,
`MAX_PROMO_CODE_VALID_DAYS`).

### Rewards

A promotion has one or more (`rewards`), and all of them apply:

- **`DISCOUNT`** — `kind` (`PERCENT` 1-100 or `AMOUNT` in cents), `value`, optional `target`.
  Without a target it is taken off the cart, with one off the matching lines.
- **`GIFT`** — `CUSTOM` (a title, default «Mystery box», and an optional picture from our own
  storage: the contents stay a secret) or `PRODUCT` (a variant from the catalogue, free), and
  a `quantity`. A catalogue gift whose variant has gone or is out of stock at the moment of
  joining is skipped; the rest of the promotion still applies.
- **`PROMO_CODE`** — at most one per promotion. A template for a personal code: validity
  (`valid_days` from issue, **or** `valid_from` + `valid_until`), its own conditions and its
  own rewards, which are only `DISCOUNT`/`GIFT` (a code that hands out codes would never
  end).

### Once per customer, and when a customer joins

A customer takes part in a promotion **once**. The database holds this: a partial unique index
on `order_promotions (promotion_id, user_id) WHERE released_at IS NULL`, and a
`SELECT … FOR UPDATE` on the user row when there is something to join, so two tabs or two
orders of one customer cannot both join. Cancelling the order (or an edit that stops meeting
the conditions) sets `released_at` and the customer may take part again.

- **Discount and gift: at checkout, `PENDING`.** The cart already shows them (the preview
  runs the same engine), and the order is created holding them.
- **Promo code: at payment, `CONFIRMED`.** The participation is made at checkout like any
  other, but the code itself is issued only when the order is paid for
  ([below](#issued-promo-codes)).

`OrderPromotion` is the order's part in one promotion **or** its use of one promo code (a CHECK
makes exactly one of `promotion_id`/`promo_code_id` set). It stores the **title and the
rewards as a snapshot** — editing the promotion later does not rewrite what an order was
promised — plus `sort_order` and `item_scopes` (which order lines each line-targeted discount
landed on: reward index → line ids). With the scopes, `order_totals(order)` counts the money
from the order alone, without asking the promotion or the catalogue.

### The arithmetic

The order of operations is fixed, each step taking from what the one before left (so the total
never goes below zero). The code is `app/orders/discounts.py` and nowhere else; the site
never adds anything up:

1. the owner's discounts on lines (anchored, as in [Discounts](#discounts));
2. promotions' and codes' discounts **on lines** (`promo_item_discounts`), in `sort_order`;
   a discount is split over the matching lines in proportion to what each has left, the
   rounding leftovers going to the first lines with room;
3. the owner's discount on the order, off the lines as they now stand (its anchor is taken
   from the remainder after step 2);
4. promotions' and codes' **cart-wide** discounts (`promo_order_discounts`), one after another
   in `sort_order`. A promo code goes last: `CODE_SORT_ORDER` is a million.

Promotions' discounts have **no anchor**: they are recounted from the order as it is, for as
long as the order holds them. `OrderTotals` carries `promo_items_discount_cents`,
`promo_order_discount_cents` and the share of each layer (`promo_by_layer`). A reward whose
`item_scopes` entry is an empty list is a target nothing matched (discount 0), not a cart-wide
one.

All matching promotions fire, not the best one. The cart's own preview
(`CartResponse.promotions`) and the checkout use the same engine and arithmetic, so the cart
and the order made of it agree.

### How a recount decides (`PENDING`)

`OrderPromotionsService.refresh(order)` runs on checkout, on every edit of a `PENDING` order
(customer's, admin's, a reprice, a product dropped) and on restore. It tries:

- the promotions the order **already holds** — their conditions are the promotion's own, the
  rewards are the order's snapshot — **even if the promotion has ended, been switched off or
  archived since**: the customer was promised it; and
- the promotions running **now**, which the order does not hold and the customer has not
  joined elsewhere.

What holds stays; what no longer meets its conditions is released (`released_at`, and its
`order_gifts` are deleted — the row stays as history); a finished promotion never attaches
afresh. The pure decision is `promotions/engine.py` (`evaluate`, no session, no clock — the
caller chooses which offers to try). It also returns **shortfalls**: «ещё 300 сом и 2 товара
до акции» (`missing_cents`, `missing_quantity`), only for a promotion whose every condition is
a whole-cart `SUBTOTAL` or `QUANTITY` (no target, no `CONTAINS`): a hint promises that adding
anything wins it, which a promotion about chosen products, categories or brands cannot keep.

The site warns before an edit that would lose a promotion
(`POST /orders/{id}/edit-preview`, [frontend.md](frontend.md#promotions)).

**An order holding a gift certificate gets no promotions and no admin discounts.** While a
live (`RESERVED` or `USED`) `order_certificates` row exists, `refresh` tries no promotion: it
joins nothing, and what the order held is released along with its gifts; only the customer's
own promo-code participation stays, and it is counted before the certificate's amount.
Applying the certificate does that release and takes the owner's discounts off (the site
warns first through `edit-preview`); taking it off lets promotions return through the usual
recount, but the discounts stay gone. An admin discount on such an order is
`409 order_has_certificate`. Details in [Redeeming a certificate](#redeeming-a-certificate).

### Frozen from the bill

`refresh` does nothing outside `PENDING`. From `AWAITING_PAYMENT` the set of promotions on the
order is **frozen**: the bill is a sum. An owner's edit of the composition in
`AWAITING_PAYMENT`/`CONFIRMED` still recounts the money against the participations the order
already holds, but a new line is not added to any target (`item_scopes` is not refreshed) and
nothing is joined or released.

### Cancel, restore, release

`release_all(order, was_status=…)` runs on every way an order ends: cancelled by the customer,
by the owner, emptied by `drop_product`, or its account erased. It sets `released_at` on
every participation and then:

- **The total is recounted without the promotions only when the order was `PENDING`.** An
  order with a bill keeps the billed sum.
- **The code it held goes back to `ACTIVE`** — a `RESERVED` one, and a `USED` one too when
  this very order spent it (an owner cancelling a paid order: the customer gets the code
  back, the money is settled by hand). A code past `expires_at` comes back as any unused
  expired code does: `ACTIVE` in the database, `EXPIRED` as shown, not usable. The code row
  is locked (`FOR UPDATE`) while it is given back. An owner's `DELETE` of the order returns
  only a `RESERVED` code; a spent one stays `USED` (deleting is not cancelling, and a cycle
  delete leaves it `USED` too). Deleting an order also leaves the promo codes it earned
  as they are; cancel it first to revoke them. Whatever the path, a code whose _earning_
  order is cancelled never comes back: it ends `REVOKED` instead of `ACTIVE`, whichever of
  the two orders was cancelled first.
- **Codes the order earned** and nobody has used (`ACTIVE`) become `REVOKED`; a `USED` one
  stays. A `RESERVED` earned code: if a `PENDING` order holds it, that participation is
  released (sum recounted, `revision` +1) and the code revoked; if an order with a bill holds
  it, it is left alone — the bill already promised it.
- A **customer's restore** of a cancelled order is a plain recount. It does not give a code
  back (it is already `ACTIVE` and free for the next checkout).
- **The owner undoing a cancellation** (`CANCELLED_BY_OWNER` → `PENDING`) first tries to take
  again the codes that cancel let go of (`OrderPromotionsService.reattach_codes`, before the
  recount): the code is locked and attached again — `RESERVED` by the order — only if it is
  still the customer's, `ACTIVE`, inside its dates and its conditions hold for the order's
  lines. Otherwise (used by another order, expired, conditions gone) it is dropped quietly:
  the order simply has no code and its total is the plain one. A paid order that comes back
  to `PENDING` is unpaid again, so the code is `RESERVED` and is spent once more when it is
  paid. Codes the order _earned_ are not restored: one revoked by the cancellation stays
  `REVOKED`, a `USED` one stays `USED`. Known limit: "released together by the cancel" is
  the participations with the latest `released_at`, so when the cancel released nothing, the
  undo may take again a code the order had dropped earlier through an edit, if it is still free.
  A cancelled order shows the code its cancellation released only if it had been billed or
  paid (`confirmed_at`/`paid_at` set), since only then its total keeps the discount
  (`release_all` recounts a `PENDING` order without it); the code carries its own current
  status, so it may read as used by another order. A cancelled `PENDING` order shows no code.

### Issued promo codes

`PromoCode`: 8 characters from `ABCDEFGHJKLMNPQRSTUVWXYZ23456789` (no `0/O/1/I`), `user_id`
(personal), `promotion_id`, `source_order_id`, a **snapshot** of the template's `conditions`
and `rewards`, `valid_from`, `expires_at`, `status`, `used_order_id`, `reminded_at`.

| Status     | Meaning                                                                                                  |
| ---------- | -------------------------------------------------------------------------------------------------------- |
| `ACTIVE`   | Issued, waiting to be used.                                                                              |
| `RESERVED` | On an order (entered at checkout or later); that order is not paid yet.                                  |
| `USED`     | The order that held it was paid for.                                                                     |
| `REVOKED`  | The order that earned it was cancelled before the code was used.                                         |
| `EXPIRED`  | **Computed**, never stored: an `ACTIVE` code whose `expires_at` has passed. Only an unused code expires. |

- **Issuing.** `PromoCodesService.on_paid` runs when an order becomes `CONFIRMED`
  (`PaymentsService.review` on accept, and the owner's manual status change): the code the
  order held becomes `USED`, and every live participation whose snapshot has a `PROMO_CODE`
  reward earns a code. It is idempotent: a partial unique index on
  `promo_codes (promotion_id, user_id) WHERE status <> 'REVOKED'` makes the second attempt
  (event racing the sweep) read as "already issued", and a revoked code does not block
  earning it again. The sweep `issue_missing_promo_codes` covers a paid order whose event
  failed (`CONFIRMED`/`READY`/`COMPLETED` with a live participation and no code).
  A fixed-window template whose `valid_until` has already passed when the order is paid
  still issues its code (it shows as `EXPIRED`), but the customer is not sent the bot message.
- **Entering.** `POST /cart/promo-code/check` validates against the cart and writes nothing;
  `checkout` takes `promo_code`, locks the code row, checks **before** the order is created
  (a refusal leaves no order and an untouched cart), and attaches it as an `order_promotions`
  row with `promo_code_id` titled «Промокод XXXXXXXX» — the code becomes `RESERVED` with
  `used_order_id` set. One live order per code (`uq_order_promotions_live_code`). Input is
  normalised (upper case, whitespace removed; a dash is part of the code). A code is attached only because the
  customer entered it: at checkout, or on a placed order.
- **On a placed order.** `POST /orders/{id}/promo-code` (`OrdersService.add_promo_code`) puts a
  code of either kind on an order the customer may still edit (`isEditable`), by checkout's
  rules and with its refusals; an owner code's once-per-cycle rule reads the **order's** cycle.
  It applies at once (no separate check), and a refusal leaves the order as it was. One code
  per order: `409 order_has_promo_code` until the held one is taken off with
  `DELETE /orders/{id}/promo-code`, which frees the code (an expired one comes back expired).
  Both take the order's `revision` and move it. The lines do not change, so the admin's
  discounts stay and the promotions are **not** asked again: typing a code must not lose a
  promotion unwarned. Known limit: an admin's `AMOUNT` discount on the order is settled against what
  a line-targeted code leaves, as on any recount, and does not grow back when the code is taken off.
- **Refusals**, in order: unknown, someone else's or `REVOKED` → `404 promo_code_not_found`
  (a stranger's code looks exactly like a missing one); `USED`/`RESERVED` →
  `409 promo_code_already_used`; past `expires_at` → `409 promo_code_expired`; before
  `valid_from` → `409 promo_code_not_yet_valid`; conditions not met, an empty cart included →
  `409 promo_code_conditions_not_met`; a cart or order of gift certificates only (nothing to
  discount, whatever the code asks) → `409 promo_code_goods_only`.
- **One field, two kinds.** The check and checkout read the typed string first as a gift
  certificate's code (`GIFT` prefix, case/spaces/dashes free; no prefix is never a certificate),
  then as a promo code. The order has a slot for each: a certificate is reserved at checkout
  through the redemption core (`certificateCode`, or the `promoCode` field when it reads as a
  certificate) after the lines are in, so the order gets no promotions, only the promo code;
  the check answers `kind` and, for a certificate, what it would cover.
- **While `PENDING`** an attached code is kept as long as the conditions from its snapshot hold,
  **even if it has expired since** (the same promise a promotion keeps); a new expired one
  cannot be attached. If the conditions stop holding the participation is released and the
  code is `ACTIVE` again; it does not re-attach by itself.
- **Reading.** `GET /me/promo-codes` lists every code the customer has had, newest first,
  `REVOKED` included (the page says why a code is gone). It also lists the **personal owner
  codes** assigned to the customer (next section), but never general ones. A switched-off personal
  code stays listed (as used) while an order of theirs holds it; one never used disappears.

### Owner's promo codes

The owner can also make a code by hand (`/admin/promo-codes`). It is **not** a `PromoCode`
row: it is a `Promotion` whose `code` is set (`is_code`), with an internal slug
`promo-code-<uuid hex>` that is never served. So the rules are the promotions' own: the same
conditions and rewards (checked on write the same way), the same window (`starts_at`, and
`ends_at` or open-ended), enabled/disabled, the derived `promotion_status`, archive-vs-delete
and the participants list. The differences:

- **Never automatic.** Every query that picks promotions for a cart leaves code rows out
  (`active_promotions`, the carousel/sitemap/public page reads, `unannounced_promotions`), and
  `/admin/promotions*` answers 404 for a code row just as `/admin/promo-codes*` does for an
  automatic one. A code joins an order only when the customer types it, at checkout or on a
  placed order.
- **Rewards: `DISCOUNT` and `GIFT` only**, the same `CodeReward` an issued code gives. No
  `PROMO_CODE` reward: a code does not hand out codes.
- **General or personal.** No rows in `promotion_code_users`: any customer may use it. Rows:
  only those customers (one or many, up to `MAX_PROMO_CODE_ASSIGNEES`). Taking a customer off
  the list closes the code to them but leaves an order that already holds it alone.
- **How many times.** `uses_per_customer` is how many times **each** customer may use it (1 by
  default, up to `MAX_PROMO_CODE_USES`), or NULL: no limit, until it is switched off or ends.
  Either way **never twice in one cycle**. On use the code becomes an ordinary `order_promotions`
  participation (`promotion_id` set, `promo_code_id` NULL) carrying its order's cycle
  (`code_cycle_id`); the once-per-cycle rule is the database's
  (`uq_order_promotions_live_code_cycle`), the count is `usable`'s, under the customer's row
  lock. Every live participation counts as a use — in a `PENDING` order too. Cancelling the order
  releases the participation, which gives the use (and the cycle) back.
- **Format and uniqueness.** The string is normalised (upper case, whitespace removed — and
  nothing else: `LETO-2026` and `LETO2026` are two codes) and must be 4-16 characters of any
  kind, Cyrillic and punctuation included (`422 promo_code_invalid`), except strings that start with `GIFT-` or read as a gift certificate's code (`GIFTABCDEFGH`, `gift abcd efgh`), which belong to certificates. The owner may type `0/O/1/I`; only generated codes (the form's `SULU-` plus 5
  characters, or the server's 8 when the API is sent `code: null`; the same alphabet as
  issued codes) avoid them. A string is unique **across both kinds**
  (`promotions.code`, archived rows included, and `promo_codes.code`), because the customer
  types one string into one field: `409 promo_code_taken`. `PromoCodesService._issue` skips a
  generated string an owner code holds. The owner may change or regenerate the string later;
  orders keep the old one in their title snapshot.
- **Refusals**, in the same order as issued codes: missing, archived, switched off or someone
  else's personal code → `404 promo_code_not_found` (a paused campaign is not revealed);
  every use spent by this customer → `409 promo_code_already_used`; one of their orders in the
  cycle the order goes into already holds it → `409 promo_code_used_this_cycle`; past
  `ends_at` → `promo_code_expired`; before `starts_at` → `promo_code_not_yet_valid`; conditions
  not met → `promo_code_conditions_not_met`, with no order created. `OwnerCodesService.usable`
  locks the customer's row for update (the lock `refresh` takes), and a unique violation that
  still gets through maps to `promo_code_used_this_cycle`, not a 500.
- **Counted last.** A participation through an owner code carries `CODE_SORT_ORDER` and the
  title «Промокод XXXX», so its cart-wide discount is taken after every promotion's, like an
  issued code's. While `PENDING` a held owner code stays while its conditions hold, even after
  the window ended; a recount never attaches one. The owner undoing a cancellation takes it
  again (`reattach_codes`) if the customer may still use it, and drops it quietly otherwise.
- **Delete/archive.** Unused: the row is deleted. Ever used (a participation, released ones
  included): archived (`deleted_at`), still unusable, and its string stays taken.
- **The customer sees** a personal code on `/promocodes` (and in the checkout quick-pick) as
  `ACTIVE` (uses left and none in this cycle), `RESERVED`/`USED` (an order in this cycle holds
  it, or every use is spent — unpaid/paid) or `EXPIRED`. The check
  answer for an open-ended code has `expiresAt: null`, as does `IOrderPromoCode` on the site.

### Gifts

A gift is **not** an `order_items` line priced at zero: it is an `order_gifts` row (`kind`
`CUSTOM`/`PRODUCT`, title and picture snapshot, `product_id`/`variant_id` set null if the
catalogue loses them, `quantity`), tied to the participation that brought it
(`order_promotion_id`, cascade). That keeps it out of the arithmetic, the export, composition
edits and `ADMIN_EDITABLE_STATUSES`. In the cart a gift is a **virtual line** in
`promotions.gifts` — nothing is written to `cart_items`. Releasing a participation deletes its gifts.

The owner finds them in three places: `GET /admin/checklist` (catalogue gifts join the
purchase rows, summed with the same variant and priced from the catalogue, since the shop
buys them; custom gifts are a separate `customGifts` block — nothing to buy, something to
pack), the admin order table, and the new-order message in Telegram. The xlsx order export is
unchanged: it is the customers' orders.

### What the discount rules above now mean

[Discounts](#discounts) are still the owner's act on a placed order, and an owner's edit still
takes them off. Promotions are the opposite: automatic, recounted while `PENDING`, never
anchored. A customer's own edit does not take a promotion off; it ends only when its
conditions stop holding.

### Known limitations

- `POST /orders/{id}/edit-preview` reports lost and gained **promotions** by `promotion_id`,
  which includes a held owner code; an **issued** code an edit would detach (it has no
  `promotion_id`) is not mentioned.
- Codes have no brute-force limit beyond the global rate limit (300/min). The space is
  32^8 and a stranger's code answers the same as a missing one.
- The «code issued» Telegram message is **not retried**: the code row is the record, and
  `/promocodes` shows it whether or not the message arrived
  ([telegram.md](telegram.md#promotions-and-promo-codes)).
- An owner code has **no total cap** ("the first 100"): the limit is per customer
  (`uses_per_customer`), with no limit on customers. The admin's «Использован» mark on a personal
  code is an estimate from the total (`participantsCount` ≥ customers × uses).
- An issued code and an owner code live in different tables (`promo_codes`, `promotions`), so no
  unique index spans both. Creating or editing an owner code checks `promo_codes` too
  (`code_string_taken`) and issuing skips strings an owner code holds, so a duplicate needs two
  such inserts to race. If it ever happens, `resolve_code` gives the string to the customer the
  issued code belongs to and the owner code to everyone else.
- A customer **is told** (Telegram, `personal_promo_code`) when a personal code becomes theirs:
  created switched on for them, added to its customers, or switched on while theirs — each
  customer separately. The message says how often it works (once, N times or every cycle, never
  twice in one). An edit
  that changes neither (title, dates, rules) is silent, and so is a code they have already
  used. Nothing is stamped: a code switched off and on again is announced again. General codes
  are never sent to anyone.
- Orders the owner places on a customer's behalf (`AdminOrderDialog`) take no promo code.
- A gift picture the admin uploads and then abandons stays in storage.
- There is no list page `/promotions` (only the carousel on `/catalog` and `/`, and each promotion's
  own page) and no "Акция" badge on product cards; both were deferred.

## Catalog banners

The carousel above the catalogue and on the home page, below «Заявка вместо оплаты».
Its slides are **running promotions with a mobile banner** and **the owner's own news**, in
one order the owner arranges in the admin's «Баннеры». Where it lives: `apps/api/app/banners/`
([backend.md](backend.md#catalog-banners)); the site side is in
[frontend.md](frontend.md#catalog-banners).

- **A promotion's slide is derived, not stored.** Its title, pictures, slug and window are read
  from the promotion when the feed is built, so editing a promotion cannot drift from its
  slide. The owner stores only a decision (`promotion_banner_settings`: `show_in_carousel`,
  `position`). **No row means «shown, not yet placed»** — which is also what a promotion made
  by an older release looks like after a rollback, so a release can be rolled back safely.
- **News is a row** (`news_banners`): a title, optional text, link and button label, optional
  mobile/desktop pictures, an optional window `[starts_at, ends_at)` (a missing bound is open)
  and `is_enabled`. With a mobile picture it is a picture slide; without one, a text card in
  the same proportions, so a news item needs no designer. At most **20** (`MAX_NEWS_BANNERS`,
  switched-off ones included). News is deleted for good — nothing refers to it.
- **The feed** (`BannersService.feed`, `GET /banners`) is one function: a promotion is in it
  when it is _running_ (`running_promotion_filters`, the same definition the cart and the
  sitemap use), has a mobile banner and is not hidden by the owner; a news item when it is
  enabled and inside its window. Archived promotions and the owner's promo codes are never in it.
- **Order.** One numeric space `position` for both kinds. Items without a position («new,
  not placed») come first, newest first; then by `position`; ties by newest, then id. So a
  new promotion or news item appears **first** until the owner places it.
- **State in the admin list** (derived like `promotion_status`, checked in this order):
  `PROMOTION_OFF` (the promotion is switched off), `FINISHED` («Завершена»; for news «Истекла»),
  `SCHEDULED`, `NO_IMAGE` (a promotion without a mobile banner), `HIDDEN` (the owner's switch
  is off), `SHOWN`.
- **Hiding a slide is not switching the promotion off.** `show_in_carousel = false` only takes
  the slide out of the carousel; the promotion keeps running and its discount keeps applying.
  Switching a promotion off removes both, but its `show_in_carousel` and `position` are kept,
  so switching it back on returns the slide to its place.
- **Reordering** sends the whole list of keys (`promotion:<id>` / `news:<id>`) and is refused
  with `banner_order_mismatch` when the set differs from the current one — the list changed
  under the owner. It never touches `Promotion.sort_order`.
- **Links** of a news item: a path on this site (`/…`, not `//…`) or an `https://` address;
  nothing else (`http:`, `javascript:`, `data:`). An external link opens in a new tab.
- **Access**: any admin (`ADMIN` or `SUPER_ADMIN`), like the promotions. News is not announced in Telegram.
- A start or end by the clock reaches the storefront within the ISR backstop (≤ 60 s), like
  a promotion's.

## Money

Integer `*_cents` everywhere, never floats. `orders.total_cents` is what the order costs,
after any discount; a gift certificate never lowers it, and what the customer transfers is that
less what the certificate paid ([Gift certificates](#gift-certificates)); `discount_value` of an `AMOUNT` discount is cents too, and of a
`PERCENT` one whole percent (see [Discounts](#discounts)). `MAX_PRICE_CENTS = 2 000 000 000` because
`products.price_cents` is a 32-bit `INTEGER`; `orders.total_cents` was widened to `BIGINT`.
Currency is a setting (`CURRENCY`, default `KGS`) and appears in export headers.

## Wishlist

Saved products, **cycle-independent** — the only place to keep items while no cycle is open,
and where closed cycles' carts land. Capped at `MAX_WISHLIST_ITEMS = 200` (`wishlist_full`):
it is returned whole on every call, including after each add, so an unbounded one turns a
heart press into an ever-growing response.

**A certificate design is never saved.** `POST /wishlist/items` answers
`409 product_kind_mismatch`; `/wishlist/merge` and `/wishlist/preview` skip a design
silently, like a withdrawn product (refusing a whole merge on login would lose the rest of
the guest's list); the list itself and the deadline rescue filter `GOODS_ONLY`. There are no
back-in-stock notifications to filter: nothing in the bot enumerates wishlists.

## Wanted products

A wish for something the catalog does not have, typed where the search came back empty:
under the header suggestions when nothing matched at all, and under the catalog grid when
it found fewer than three products (`WANTED_PROMPT_MAX_RESULTS`). `POST /wanted-products`
stores a row and the owner is told over Telegram
(`messages.wanted_product_for_owner`); there is no admin screen, because what this turns
into is a line on the next cycle's shopping list. A wish is free text with no link to a
product, so there is nothing to match against designs; the catalogue search that triggers
the prompt already excludes certificates.

**An account is required.** The form still sits under a search that works without one, but
a guest sees a «Войти через Telegram» button in its place, which leads to `/login` and back.
The form asks for the text only: the server copies the name and the number off the account,
because the owner answers a wish by that number and a number typed into a public form is
whatever the writer chose. `POST /wanted-products` goes through `require_live_user`, so an
erased account's leftover token gets `not_authenticated` too. **The cycle is irrelevant on
purpose**: the wish is worth most between cycles, when
adding a product is still possible.

The row keeps its own copy of the name and the phone rather than reading them back through
`user_id`, so **erasing an account deletes its wishes outright** (see "Erasing an account") —
that copy is precisely the personal data the erasure is about. Rows left from before wishes
required an account have `user_id` null and stay.

## Shared limits

All in `app/common/limits.py`, shared rather than duplicated per schema:

| Limit                       | Value         | Why                                          |
| --------------------------- | ------------- | -------------------------------------------- |
| `MAX_ITEM_QUANTITY`         | 999           | Nobody means a thousand of anything here.    |
| `MAX_WISHLIST_ITEMS`        | 200           | Wishlist is returned whole on every call.    |
| `MAX_PRICE_CENTS`           | 2 000 000 000 | 32-bit `INTEGER` column.                     |
| `MAX_VOLUME_ML`             | 10 000        | No five-litre cosmetics; same 32-bit column. |
| `MAX_WANTED_MESSAGE_LENGTH` | 1 000         | A wish stays one readable Telegram message.  |
