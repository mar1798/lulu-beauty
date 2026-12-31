# `apps/api` — the FastAPI backend

Python 3 + FastAPI + PostgreSQL 16, SQLAlchemy 2.0 async (`asyncpg`) + Alembic, dependencies
managed with **`uv`** (`pyproject.toml` + committed `uv.lock`). It is not an npm workspace and
`npm run check` / `npm test` do not cover it.

Comments and docstrings here are **English**; only user-facing strings are Russian
(`telegram/messages.py`, `export/service.py`, `export/products.py`, `catalog/import_service.py`,
`orders/service.py`). See [conventions.md](conventions.md#language).

## Commands

Run from `apps/api`:

```bash
uv sync                                        # install into .venv per uv.lock
uv run uvicorn app.main:app --reload --port 3001
uv run pytest                                  # tests   (see docs/testing.md first)
uv run ruff check .                            # lint
uv run mypy app                                # strict = true
uv run alembic revision --autogenerate -m "…"  # commit the generated file
uv run alembic upgrade head
uv run python -m app.scripts.seed              # upsert the SUPER_ADMIN owner
```

**Run all three of `pytest` / `ruff` / `mypy` before finishing any `apps/api` change.**

## Application wiring

`app/main.py::create_app()` builds the app. Middleware order matters:

1. `RateLimitMiddleware` — added **first** so it runs _inside_ CORS. A 429 without CORS
   headers reads as a network failure in the browser.
2. `BodySizeLimitMiddleware` — outer bound `MAX_BODY_BYTES = 20 MB`, before route parsing.
3. `CORSMiddleware` — `CORS_ORIGIN`.

Then every router, plus `/files` mounted as static (product images from local disk) — via
`ImmutableStaticFiles` (`app/common/static.py`), not plain `StaticFiles`, so a hit carries
`Cache-Control: public, max-age=31536000, immutable`. The names are uuid4 and a file is never
rewritten (replacing a photo stores a new one), so the promise holds. Plain `StaticFiles` sends
only `ETag`, which costs a round trip per photo per page view and caps Next's image optimiser at
`minimumCacheTTL`.

`lifespan` starts and stops the Telegram bot (long polling, or webhook registration when
configured) and the APScheduler jobs.

`app/config.py::Settings` is instantiated **at import time**, and several fields have no
default — `DATABASE_URL`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `TELEGRAM_BOT_TOKEN`,
`TELEGRAM_BOT_USERNAME`, `OWNER_PHONE`, `OWNER_NAME`. Importing `app.*` without them set fails
immediately, which is why `tests/conftest.py` and `.github/workflows/api.yml` both seed
placeholders. Full list: [environment.md](environment.md).

## Module layout

Each domain module under `app/` is roughly `router.py` / `service.py` / `schemas.py` /
`models.py`:

| Module          | Contents                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `auth/`         | Telegram sign-in (session/claim/widget/mini-app), refresh, logout, JWT issuing, `telegram_identity.py` HMAC verification, role dependencies.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `users/`        | `/users/me`, admin user list and role changes.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `catalog/`      | Categories, products and their variants (volumes), images, xlsx/csv import, serializers, `rich_text.py` (description HTML cleaning), `indexnow.py`, gift certificate designs (`certificates_router.py`, `certificate_schemas.py`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `cart/`         | Cart and lines — one per variant; one cart per cycle plus one cycle-less cart per user (gift certificates only). Goods need an open cycle. `cycle_transfer.py`: `adopt_cycleless_carts` / `park_certificates`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `orders/`       | Checkout, customer edit/cancel/restore, admin status changes, repricing.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `cycles/`       | Cycle CRUD, `reminders.py` (stage definitions), `scheduler_service.py` (sweeps).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `certificates/` | Gift certificates, issued per paid unit or granted by an admin: `models.py` (`GiftCertificate`), `codes.py` (`GIFT-XXXX-XXXX` generation, typed-input normalisation), `service.py` (`CertificatesService`: `issue`, `grant`, `on_paid`, `issue_missing`, `revoke`, `revoke_by_admin`, `extend`, `list_register`, `outstanding`, reads; `issue_missing_certificates` sweep entry, run by the scheduler's `certificate_sweep`). `template*.py`, `pdf.py`, `pdf_service.py` (the buyer's PDF: reads the template and its picture, builds), `fonts/`: the PDF template and builder (see "The PDF template of a design"). `router.py` / `schemas.py`: the customer's `GET /me/certificates` and the owner's register (`admin_router`: `GET`/`POST /admin/certificates`, `.../{id}/revoke`, `.../{id}/extend`). See "The `gift_certificates` table" below. |
| `promotions/`   | Promotions, their rules and the order/cart side of them — see "Promotions and promo codes" below.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `banners/`      | The catalogue carousel: the feed (`GET /banners`), the owner's list, order and news items — see "Catalog banners" below.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `wishlist/`     | Saved products, cycle-independent.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `wanted/`       | Wishes for products the catalog does not stock, written under an empty search. Write-only.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `payments/`     | Payment receipts sent to the bot and the owner's verdict on them; accepting one moves the order to CONFIRMED and stamps `orders.paid_at`. No router — the bot is its only door.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `checklist/`    | Lines the owner adds to a cycle's purchase list by hand (`checklist_extras`) and the shared "bought" ticks (`checklist_marks`); `GET /admin/checklist` itself is in `export/`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `export/`       | xlsx purchase list (`service.py`) and the catalogue export (`products.py`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `telegram/`     | Bot, handlers, keyboards, Russian messages, notifications, throttling, webhook.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `storage/`      | Local disk file storage for images.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `common/`       | `CamelModel`, `PageResponse`, phone normalization, model mixins, limits, rate limit, body limit.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `health/`       | `GET /health` with a real `SELECT 1`; `503` when the DB is unreachable.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |

Two files that are easy to forget:

- **`app/models.py`** is an import hub registering every SQLAlchemy model on `Base.metadata`.
  **Add each new model here** or Alembic autogenerate silently misses its table.
- **`app/db.py`** holds the async `engine` / `async_session`, the declarative `Base`, and the
  `get_session` dependency.

## Endpoints

Public and customer-facing:

| Method                        | Path                                          | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ----------------------------- | --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`                         | `/health`                                     | Real DB check; `503` if unreachable. Rate-limit exempt.                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `POST`                        | `/auth/telegram/session`                      | Opens a sign-in session, returns the bot link + poll secret.                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `POST`                        | `/auth/telegram/claim`                        | Claims a session the bot confirmed.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `POST`                        | `/auth/telegram/widget`                       | Trades a Telegram Login Widget signature for tokens.                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `POST`                        | `/auth/telegram/mini-app`                     | Same, for Mini App `initData`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `POST`                        | `/auth/refresh`, `/auth/logout`               |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `GET`                         | `/categories`, `/brands`                      | `/brands`: names of the directory's brands that have live products (see "Brand directory").                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `GET`                         | `/products`                                   | Paged. Query params **snake_case**: `in_stock`, `page_size`. `sort`: `new` (default), `price_asc`, `price_desc`. `brand`: a name, slug, alias or Russian spelling.                                                                                                                                                                                                                                                                                                                                                                |
| `GET`                         | `/products/{slug}`                            | Live product; 410 `product_gone` if withdrawn; 404 `product_moved` + current `slug` for a former slug.                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `GET`                         | `/certificates`                               | Gift certificate designs on sale (see "Public certificate endpoints").                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `GET`                         | `/brand-pages`                                | The `/brands` hub: brands with a live product, by name — `name`, `slug`, `altNames`, `productCount`, `hasDescription` (see "Brand directory").                                                                                                                                                                                                                                                                                                                                                                                    |
| `GET`                         | `/brands/{slug}`                              | A brand page: `name`, `slug`, `altNames`, `description`, `productCount`; 404 `brand_moved` + current `slug` for a former slug; 404 `brand_not_found`.                                                                                                                                                                                                                                                                                                                                                                             |
| `GET`                         | `/categories/{slug}`                          | A category page: the `/categories` fields plus `description` (the owner's text, `null` until written); 404 `category_not_found`. `/categories` leaves it out.                                                                                                                                                                                                                                                                                                                                                                     |
| `GET`                         | `/search/suggest`                             | Header search: categories + brands + 5 products. `q` 1–255.                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `GET`                         | `/cycles/active`                              |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `GET`/`PATCH`/`DELETE`        | `/users/me`                                   | `PATCH`: `name`, `deliveryAddress`, `deliveryNote` (the last two nullable). `DELETE` erases the account — see "Erasing an account".                                                                                                                                                                                                                                                                                                                                                                                               |
| `GET`                         | `/users/me/deletion`                          | Whether the caller may erase, and what blocks it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `GET`/`POST`/`PATCH`/`DELETE` | `/cart`, `/cart/items[/{variant_id}]`         | 409 `no_active_cycle` for **goods** without an open cycle; a gift certificate goes into the user's cycle-less cart instead. A line is a **volume**: `POST` takes `variantId`, and `PATCH`/`DELETE` address one.                                                                                                                                                                                                                                                                                                                   |
| `GET`/`POST`/`DELETE`         | `/wishlist`, `/wishlist/items[/{product_id}]` | Cycle-independent.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `POST`                        | `/cart/preview`, `/wishlist/preview`          | **Public.** A guest's browser cart/wishlist priced from the catalogue; stores nothing.                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `POST`                        | `/cart/merge`, `/wishlist/merge`              | After sign-in. Cart: larger quantity wins, 409 `cart_cycle_changed` for a cart of another cycle; with no open cycle only certificates are merged. Wishlist: adds the missing.                                                                                                                                                                                                                                                                                                                                                     |
| `POST`                        | `/wanted-products`                            | A wish for something the catalog lacks. Signed-in (live account); strict rate-limit budget.                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `POST`                        | `/cart/promo-code/check`                      | Signed-in. Validates what was typed in the one code field (`{code}`) against the cart, writes nothing. Answers `kind` `PROMO_CODE` or `CERTIFICATE` (a `GIFT`-shaped string; `certificate` carries the amount it would cover). Refusals: promo-code ones, `certificate_*` / `order_has_certificate`, and 409 `cart_is_empty`; without an open cycle the cycle-less cart is read, so a certificate code gives `certificate_not_payable_by_certificate` and a promo code `promo_code_goods_only`. See "Promotions and promo codes". |
| `POST`                        | `/orders/checkout`                            | Body `note`, optional `promoCode` and `certificateCode` (a GIFT-shaped `promoCode` moves to the certificate slot). Both are checked and reserved with the order, certificate through the redemption core, with its refusals (`certificate_*`, `order_has_certificate`); a refusal creates nothing.                                                                                                                                                                                                                                |
| `GET`                         | `/promotions`, `/promotions/{slug}`           | **Public.** Running promotions only (sitemap, the page); anything else, archived or not started included, is a 404. The carousel reads `GET /banners` instead.                                                                                                                                                                                                                                                                                                                                                                    |
| `GET`                         | `/banners`                                    | **Public.** The carousel's slides in order: running promotions with a mobile banner and live news. See "Catalog banners".                                                                                                                                                                                                                                                                                                                                                                                                         |
| `GET`                         | `/me/promo-codes`                             | Every code the caller was ever given, newest first, `REVOKED` included, plus the personal owner codes assigned to them.                                                                                                                                                                                                                                                                                                                                                                                                           |
| `GET`                         | `/me/certificates/{id}/pdf`                   | The buyer's certificate as a PDF, built on request. See "The buyer's list".                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `GET`                         | `/me/certificates`                            | The certificates the caller holds (bought, or granted by an admin), newest first, revoked and expired included. See "The buyer's list".                                                                                                                                                                                                                                                                                                                                                                                           |
| `POST`                        | `/orders/{id}/edit-preview`                   | The customer's edit run and rolled back: which promotions it would take off or bring. Body `revision`, `itemId` or `variantId`, `quantity` (0 removes a line).                                                                                                                                                                                                                                                                                                                                                                    |
| `GET`                         | `/orders`, `/orders/{id}`                     |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `PATCH`                       | `/orders/{id}`                                | Note only.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `POST`/`PATCH`/`DELETE`       | `/orders/{id}/items[/{item_id}]`              | Add / change quantity / remove. `POST` takes `variantId`; a gift certificate variant is `409 product_kind_mismatch`.                                                                                                                                                                                                                                                                                                                                                                                                              |
| `POST`/`DELETE`               | `/orders/{id}/promo-code`                     | Put a code on a placed order (`{revision, code}`) / take it off (`revision` in the query). Returns the order.                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `POST`/`DELETE`               | `/orders/{id}/certificate`                    | Pay a placed order with a gift certificate (`{revision, code}`) / take it off (`revision` in the query). See "Redeeming".                                                                                                                                                                                                                                                                                                                                                                                                         |
| `POST`                        | `/orders/{id}/cancel`, `/orders/{id}/restore` |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |

The three item edits and both promo code calls take the order's `revision` as the page read it (`DELETE` in the query
string): one stale by a discount given since is `409 order_changed`, so a discount never
comes off unwarned.

Owner-only (`ADMIN` or `SUPER_ADMIN`, checked on the API — the frontend gate is UX only).
`PATCH /admin/users/{id}/role` is the one exception: **SUPER_ADMIN only**.

| Method   | Path                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET`    | `/admin/users`, `/admin/brands`, `/admin/brands/directory`, `/admin/categories` (with `description`), `/admin/products`, `/admin/products/{id}`, `/admin/certificates/designs[/{id}]`, `/admin/certificates` (the register), `/admin/orders`, `/admin/orders/cycles`, `/admin/cycles`, `/admin/cycles/{id}/deletion`, `/admin/checklist`, `/admin/export/orders`, `/admin/export/products`                                                                                                             |
| `PATCH`  | `/admin/users/{id}/role`, `/admin/brands/{id}`, `/admin/categories/{id}`, `/admin/products/{id}`, `/admin/certificates/designs/{id}`, `/admin/cycles/{id}`, `/admin/orders/{id}/status`                                                                                                                                                                                                                                                                                                                |
| `PUT`    | `/admin/products/{id}/images` (the gallery's order and photo tags, whole), `/admin/orders/{id}/items` (an order's composition, whole), `/admin/orders/{id}/discount` (a line's or the order's discount; `null` removes it), `/admin/checklist/marks` (one tick, idempotent)                                                                                                                                                                                                                            |
| `POST`   | `/admin/brands/{id}/merge`, `/admin/categories`, `/admin/products`, `/admin/products/{id}/restore`, `/admin/certificates/designs`, `/admin/certificates/designs/{id}/restore`, `/admin/certificates` (grant a certificate), `/admin/certificates/{id}/revoke`, `/admin/certificates/{id}/extend`, `/admin/products/{id}/images`, `/admin/catalog/import`, `/admin/cycles`, `/admin/cycles/{id}/close`, `/admin/export/links`, `/admin/orders`, `/admin/orders/{id}/message`, `/admin/checklist/extras` |
| `DELETE` | `/admin/categories/{id}`, `/admin/products/{id}` (soft), `/admin/certificates/designs/{id}` (soft), `/admin/products/{id}/images/{image_id}`, `/admin/cycles/{id}`, `/admin/orders/{id}` (`409 order_has_certificates` while the order holds live certificates: cancel it first), `/admin/checklist/extras/{id}`, `/admin/checklist/marks?cycleId=`                                                                                                                                                    |

The `/admin/certificates/designs` rows are described under "Certificate design endpoints" below.

**Promotions** (`require_admin`, like the rows above):
`GET`/`POST /admin/promotions` (`GET` takes `includeDeleted`), `GET`/`PUT`/`DELETE
/admin/promotions/{id}`, `PATCH /admin/promotions/{id}/enabled`, `POST`/`DELETE
/admin/promotions/{id}/banner?variant=mobile|desktop`, `GET /admin/promotions/{id}/participants`
and `POST /admin/promotions/gift-image`. **The carousel's admin**, the same way:
`GET /admin/banners`, `PATCH /admin/banners/promotions/{id}`, `PUT /admin/banners/order` and the
news item's `POST /admin/banners/news`, `GET`/`PUT`/`DELETE /admin/banners/news/{id}`,
`PATCH …/enabled`, `POST`/`DELETE …/image?variant=mobile|desktop` — see "Catalog banners".
**The owner's promo codes**, the same way:
`GET`/`POST /admin/promo-codes` (`GET` takes `includeDeleted`), `GET`/`PUT`/`DELETE
/admin/promo-codes/{id}`, `PATCH /admin/promo-codes/{id}/enabled` and
`GET /admin/promo-codes/{id}/participants`. Details below.

`POST /admin/orders/{id}/discount/preview` is the `PUT .../discount` above with the same
body, rolled back instead of committed: it answers with the sum the order would come to, or
with the same refusal, and tells nobody. The discount dialog shows the sum from it.

`GET /export/download/{token}` takes no session: the token from `POST /admin/export/links`
is the authorisation — see "Export" in [domain.md](domain.md#export).

`POST /telegram/webhook` is mounted always but 404s unless `TELEGRAM_USE_WEBHOOK` + url +
secret are all set. Rate-limit exempt.

Upload ceilings: images 15 MB (`jpeg`/`png`/`webp`), import file 10 MB, outer body 20 MB.

### Erasing an account

`DELETE /users/me` answers `204` and erases the caller's own account — never one named in
the request. It refuses with `403 account_not_deletable` for any account with admin rights
(either role — it is demoted first), `404 user_not_found` for a row already erased, and
`409 account_has_unfinished_orders` while the caller has a `CONFIRMED` or `READY` order.
When it withdrew pending orders, the owner is told after the commit
(`notify_account_deleted`), as every other notification is.

`GET /users/me/deletion` answers the same rule in advance (`isDeletable`, `blockingOrders`)
so the account page can disable the button and name the orders instead of letting the
person confirm an erasure that then fails. Both go through one query,
`UsersService.deletion_blockers` — the check and the answer must not be able to disagree.

`UsersService.delete_account` overwrites the identifying columns and stamps `deleted_at`
rather than deleting the row, because orders cascade off it. The whole rule — what is
overwritten, what is deleted outright, what happens to orders, and who may not be erased —
is in [domain.md](domain.md#erasing-an-account). It also clears `grant_note` and `gift_message` on the
certificates the person holds, after flushing the user row, so that a grant running at the same moment
is either seen or refused (see `grant` under "The `order_certificates` table"). Anything that reads a profile must treat
`deleted_at IS NOT NULL` as "no such user", and it belongs in the query rather than at the
point the answer is drawn — a filter the next reader has to remember is a filter that will
be forgotten. `UsersService.get`, `list_page`, `OrdersService.load_customers`,
`recipients.get_users` and `notify._load_customer` all do it, which is what keeps the
placeholder name and the filled-in phone out of the admin order list and out of a message
to the owner.

### A product photo is added, not replaced

`POST /admin/products/{id}/images` appends to the gallery (multipart `file`, `alt`, and the
optional tags as repeated fields — one `volumesMl` or `shades` per tag — plus `hidden=true`
for a photo shown nowhere, since a form cannot send an empty list). The cheap refusals — a full gallery, a tag the product
has no variant for — are checked before the file is written, and a refusal after the write
removes the file again, so a refused upload leaves nothing on disk. `PUT
/admin/products/{id}/images` takes `{"images": [{id, volumesMl, shades, hidden, alt?}, …]}` — the
whole gallery in its new order. `alt` is applied only to the photos that send the key (blank or
null clears it), so a client that saves only order and tags keeps every caption; both endpoints
cap it at `MAX_IMAGE_ALT_LENGTH` (255, the column). See "A product has a gallery" in [domain.md](domain.md).

### Product photos are re-encoded on upload

`POST /admin/products/{id}/images` does not store what it receives. `app/catalog/image_compression.py`
scales the longest side down to `MAX_DIMENSION = 2000`, applies the upload's EXIF rotation to the
pixels (and drops the rest of the EXIF with it), and re-encodes it as WebP at quality 82 — a
15 MB PNG out of a camera lands in `uploads` as a few hundred kilobytes. The stored extension
therefore comes from the compressor, never from the content type or the filename. The scaling
runs **before** the rotation on purpose: it lets the decoder skip straight to a reduced image,
so a 24 MP photo is never held at its own size. The box is square, which is what makes the order
safe — if it ever stops being square, the two steps have to swap back.

A picture that is already smaller than its own re-encode (something somebody saved as WebP
already) is kept exactly as it arrived — but only when it is nothing but pixels. A file that
carries EXIF, XMP, an ICC profile or a comment, or that has anything glued on past the marker
that ends the image, is re-encoded instead. That path is the only one that would hand an
upload's own bytes to the disk, and those bytes are where a GPS tag or an appended payload
would ride along.

Three more consequences worth remembering:

- The declared content type is only a first filter. `Image.open` is given an explicit
  `formats=["JPEG", "PNG", "WEBP"]` allowlist, so a TIFF or an ICO under a
  `Content-Type: image/png` is refused rather than quietly converted — the parsers for the
  formats nobody here uploads are the ones that collect the CVEs. A file that fails to decode
  is a `400 image_unreadable`, not a 415.
- The cost of a photo is its pixel count, not its size on the wire: a flat 40 MP PNG travels in
  128 KB and still costs a few hundred megabytes to decode. Hence `MAX_PIXELS = 24_000_000`,
  refused as `413 image_too_many_pixels` — a distinct code from `image_too_large`, which is
  about bytes the owner can actually see.
- The work is CPU- and memory-bound, so it runs in a worker thread (`anyio.to_thread`) behind
  its own `DECODE_LIMITER` of 2. The API is one process shared with the bot and the scheduler,
  a second spent decoding on the event loop is a second everything else waits, and the default
  thread pool would have allowed forty simultaneous decodes on a 4 GB box that also runs
  Postgres.

## Patterns to match

**Services are classes constructed with an `AsyncSession`** (`OrdersService(session)`,
`CycleSchedulerService(session)`). They mutate but **do not commit** — the caller (a router
dependency or a scheduler job) owns the transaction boundary. Side effects that must not
survive a rollback (any `notify_*`) fire _after_ the commit.

**Wire format.** Request/response schemas subclass `common.schemas.CamelModel`, so JSON is
camelCase while Python stays snake_case. `PageResponse[T]` is the paging envelope.
`GET /admin/orders` takes `withoutCycle=true` (orders with `cycle_id IS NULL`, certificates bought
between cycles); together with `cycleId` it is `422 cycle_filter_conflict`. The same parameter
narrows the summary, `GET /admin/export/orders` and `POST /admin/export/links` (body field
`withoutCycle`), with the same refusal. `GET /admin/orders` extends the page envelope (`AdminOrderPageResponse`) with a `summary` of `itemCount`
(units, summed over `quantity`, not order lines) and `totalCents` across **every** order the filters match, not
the page — the table's "Итого" row; the order count is the envelope's `total`. Like the
export, it counts cancelled orders whenever the status filter lets them in.
`GET /admin/users` extends it too (`AdminUserPageResponse`) with `customersTotal`: every
registered, non-erased `CUSTOMER`, regardless of the search — the number next to the page
title. The envelope's `total` is the search's row count, admins included.

> Query parameters are **not** covered by that, and the casing is inconsistent
> purpose-by-accident: public `GET /products` takes `in_stock` / `page_size`, admin
> `GET /admin/products` takes `inStock` / `pageSize` / `includeDeleted` via `Query(alias=…)`.
> Both take `featured` (one word, so the same either way) and `sort`, but with different values — see [Catalogue order](#catalogue-order).
> **Check the router before adding a param on the frontend.**

**Errors** are `raise HTTPException(status, "<machine_code>")` — snake_case codes, never human
text. The Russian message for each code lives in
`apps/website/src/services/apiErrors.ts`, so **every new code needs an entry there** or the
user sees a status-based placeholder. See [recipes.md](recipes.md#add-an-api-error-code).

Codes currently raised:

```
active_cycle_exists       admin_only                auth_session_expired
auth_session_not_found    cart_cycle_changed        cart_is_empty
brand_merge_self          brand_moved               brand_name_taken
brand_not_found           brand_slug_taken
cart_item_not_found
category_nesting_too_deep category_not_found        category_parent_not_found
checklist_extra_not_found
cycle_already_closed      cycle_closed_recently     cycle_filter_conflict
cycle_has_orders          cycle_not_closed          cycle_not_found
cycle_orders_changed
discount_exceeds_total    discount_rounds_to_zero
export_link_invalid       invalid_refresh_token     invalid_token
last_order_item           line_not_discountable     no_active_cycle           not_authenticated
order_changed             order_discount_no_room    order_has_receipt
order_item_not_found      order_not_discountable
order_not_editable        order_not_found           order_not_restorable
order_status_not_assignable  order_without_cycle
order_status_transition_invalid                     super_admin_immutable
super_admin_not_assignable                          super_admin_only
featured_limit_reached
product_gone              product_image_not_found   product_not_found
product_has_variants      product_variants_empty    slug_already_exists
product_moved             slug_in_history
product_kind_mismatch     certificate_face_value_immutable
certificate_line_frozen
face_value_invalid        duplicate_face_value
certificate_face_value_not_found
certificate_field_not_allowed  certificate_partially_used
certificate_reserved
template_not_found         template_image_too_small  template_boxes_invalid
certificate_pdf_unavailable
certificate_not_found     certificate_revoked       certificate_valid_until_invalid
order_has_certificates
certificate_expired       certificate_empty         certificate_not_payable_by_certificate
order_has_certificate
too_many_variants         variant_volume_duplicate
telegram_account_not_linked                         telegram_auth_expired
telegram_auth_invalid     telegram_webhook_forbidden
unsupported_image_type    user_not_found            wishlist_full
wishlist_item_not_found
promotion_not_found       promotion_slug_taken      promotion_ends_before_start
promotion_code_window_past
promotion_invalid_rules   promo_code_not_found      promo_code_expired
promo_code_not_yet_valid  promo_code_already_used   promo_code_conditions_not_met
promo_code_taken          promo_code_invalid        promo_code_user_not_found
promo_code_used_this_cycle  promo_code_goods_only
```

(plus `image_unreadable`, `image_too_large`, `image_too_many_pixels`, `import_file_too_large`,
`request_body_too_large`, `rate_limited`,
`deadline_must_be_future`, raised from routers/middleware in the same shape.)

`product_gone` is the odd one out: it is the only code whose status is **410**, raised by
public `GET /products/{slug}` when the slug belongs to a product the owner withdrew. A slug
the catalogue never had is still a 404. The site needs the two apart — it redirects the first
and 404s the second, so a withdrawn product's URL keeps whatever search signals it collected
([seo.md](seo.md#urls-that-survive-a-buying-round)). The redirect is temporary, because
withdrawal here is not: the xlsx import revives a product it meets again, and the admin can
restore one by hand.

`product_moved` is the third answer of the same endpoint: the slug is not anyone's current
one, but it is in `product_slug_history` — a slug the product had before the owner renamed
it. It is a 404 so that a client unaware of the code reads it as "not here", and the body is
the usual envelope plus the address to go to: `{"detail": "product_moved", "slug": "<current>"}`
(`ProductMovedResponse`, returned as a `JSONResponse` from the route, since `HTTPException`
carries nothing beside `detail`). Not a 3xx: the site fetches with `fetch`, which would follow
it silently and render the product under the old URL. The site turns it into a permanent
redirect ([seo.md](seo.md#urls-that-survive-a-buying-round)). If the product behind the old
slug has been withdrawn, the answer is `product_gone`, as behind its current slug.

`slug_in_history` (409) is the admin form's refusal to create a product on — or rename
another product to — a slug that is in that history. See "Product slug history" below.

The variant codes are all 409s the owner's product form can point at a row with: an
empty list of variants, the same (volume, shade) twice, past `MAX_PRODUCT_VARIANTS`, a flat
price/volume/stock sent to a product sold in several, a shade on some rows but not all
(`variant_shade_missing`), two prices for the shades of one volume
(`variant_shade_prices_differ`), one barcode on two rows (`variant_gtin_duplicate`) and a
barcode another product's live variant already has (`gtin_taken`). The alternative to the
second one is a 500 out of the partial unique index at flush. A barcode that is not one
(wrong length, letters, a check digit that does not add up) is `422 gtin_invalid`, raised by
the router rather than by pydantic, so the form gets a code instead of an English sentence.

**Money** is integer `*_cents`. **Products are soft-deleted**, and so are their variants.
See [domain.md](domain.md).

## Product slug history

`product_slug_history` (migration `2216686c74a3`, expanding: a new table only) maps each
former product slug (primary key, so unique) to the product (`product_id`, FK
`ON DELETE CASCADE`, indexed) plus `created_at`. Rules, all in `ProductService`:

- **Written only by `update`**, the admin PATCH — the one path that renames a product. The
  xlsx/csv import is keyed by slug, so it never renames; it only creates and updates. The row
  is added to the caller's session next to the rename itself, so both commit or neither does.
- **Rows point at the product, not at the next slug**, so a chain A → B → C needs no walk:
  A and B both name the product, whose slug is C. `moved_to(slug)` is one join.
- **A live slug never redirects.** A product taking back one of its own former slugs deletes
  that row (and records the one it leaves). The public lookup also reads `products` first, so
  even a row left behind by a race loses to a live product.
- **A former slug is reserved for its product.** Creating a product on it, or renaming another
  product to it, is `409 slug_in_history`; the import reports such a row as a row error naming
  the current slug and applies the rest of the file. Refusal was chosen over "the new product
  wins and the row is dropped" because the likely way to hit it is a price list written before
  the rename: taking the slug over would silently create a twin of the renamed product and kill
  the redirect the history exists for. This matches the old rule for withdrawn products — a
  soft-deleted product keeps its slug too. To free a former slug on purpose, delete its row in
  the database. A slug that belongs to a certificate design (current or former, live or
  archived) is a row error too (`_load_certificate_slugs`); the import's own lookups filter
  `GOODS_ONLY`.
- Renames made before this table existed left nothing behind. A row can be inserted by hand
  (`INSERT INTO product_slug_history (slug, product_id) VALUES (...)`); nothing checks the old
  slug against `SLUG_PATTERN`, so a legacy slug with a colon works as well.

## Product search name

`products.search_name` (migration `7b3e9d41c2a8`, expanding: one nullable column) is the
owner's short name for the product page's `<title>` (`SEO_PLAN.md`, 8.1; the rule is in
[domain.md](domain.md#a-product-is-sold-in-variants-volumes-and-shades), the title formula in
[seo.md](seo.md#metadata)). It travels as `searchName` on `ProductResponse` (public and
admin alike: the site's `getStaticProps` builds the title from the public product), on
`ProductCreateRequest` and on `ProductUpdateRequest`, where `null` or a blank string clears
it. Both requests run it through `require_search_name` in `catalog/schemas.py`: trimmed,
inner whitespace collapsed, blank → `None`, longer than `MAX_SEARCH_NAME_LENGTH` (60) → 422.
The import shares `normalize_search_name` and reports the length as a row error; the catalogue
export writes it as the `searchName` column right after `name`, so it survives the round trip.

## Certificate columns

The business rules of gift certificates are in [domain.md](domain.md#gift-certificates); this
section and the next ones are the code reference (columns, services, endpoints, error codes).

`products.kind` (the `product_kind` enum, server default `PRODUCT`) and
`product_variants.face_value_cents` came with `b8c2e4f6a130`, which recreates
`uq_product_variants_live_key` with that column. It refuses no row the previous release writes,
but the `Migration guard` reports the unique index, so **the release carrying it needs the
`[contracting]` marker**; the migration's docstring says why it is safe.

`order_items.product_face_value_cents` (`c4a9e1d27b58`, a plain nullable column, expanding) is
the line's snapshot of the variant's face value, NULL for goods. It is set in the one place a
line is built from a variant (`_snapshot_line` in `orders/service.py`, shared by checkout, the customer's add-line, and the admin's new order and order edit), carried into `OrderItemDrop`, `OrderPriceChange`, `DiscountLoss` and
`LostDiscount`, and exposed as `productFaceValueCents` on the customer and admin order item
and on the cart item. `product_label(name, volume_ml, shade, face_value_cents)` renders
«Подарочный сертификат, 3 000 сом» when it is set; the money formatter lives in `app/money.py`
(`telegram/messages.py` imports it). The purchase list groups by face value too.

`ProductService.create_certificate` / `update_certificate` own the certificate designs
(`kind = GIFT_CERTIFICATE`), taking `FaceValueSpec` lines (`catalog/results.py`) instead of
`VariantSpec`, and routing around `_apply_specs`/`_variant_key`, which key on `(volume, shade)`
for goods only. A face value is a variant priced at itself, with no volume, shade or barcode;
the product's price is the cheapest. Stock is per face value only (`FaceValueSpec.in_stock`);
the product's own `in_stock` is derived from the values and is not an editable field. Values are immutable: an update adds, withdraws or revives
variants by value, and a line addressing an existing variant by `id` with another value raises
`FaceValueImmutableError`. The goods `update` raises `ProductKindMismatchError` for a
certificate, and `update_certificate` for goods; goods-only fields in its dict raise
`CertificateFieldNotAllowedError`. The goods `PATCH /admin/products/{id}` maps
`ProductKindMismatchError` to `409 product_kind_mismatch`; the certificate endpoints map the
rest (see "Certificate design endpoints" below).

### The `gift_certificates` table

Migration `63e98f9277df` (expanding: one new table, its enum `gift_certificate_status` and
indexes) and `app/certificates/models.py` (`GiftCertificate`, imported in `app/models.py`).
One row is one issued code, self-contained: `code` (`String(16)`, unique, `GIFT-XXXX-XXXX`;
uniqueness against `promo_codes.code` and `promotions.code` is application code), `face_value_cents`,
`valid_from`/`valid_until` (CHECK `valid_until > valid_from`), `status` (`ACTIVE` | `REVOKED`;
expiry is the date, not a status), `revoked_at`, `reminded_at`. The balance is never stored.

Migration `d4f7a2c9e815` (expanding: four nullable columns) adds what a certificate granted by
hand carries, all NULL on a bought one: `request_id` (unique, the draft key, like
`orders.request_id`), `granted_by_id` (FK `users.id`, `SET NULL`, deferrable like `buyer_id`),
`grant_note` and `gift_message` (`String(300)`; the note is for the register only). A granted row
has no source columns and `unit_index = 0` (NULL item ids never collide in the unique index below).
Only granted rows have a `request_id`, so it is what tells a gift (`isGift`) from a code whose
order was deleted.

- **Links are nullable `SET NULL`** (`product_id`, `variant_id`, `source_order_id`,
  `source_order_item_id`, `buyer_id`): the code outlives its order, line, design and buyer.
  The last three are `DEFERRABLE INITIALLY DEFERRED`, otherwise one cascading delete is
  refused by Postgres. The reachable path is `CyclesService.delete`: deleting a cycle
  cascades orders -> order_items in one statement, firing two SET NULL actions on one
  certificate row. The app does not `DELETE FROM users` (erasure anonymises). This is the
  codebase's first DEFERRABLE FK: a bad buyer/source id fails at commit (in the caller),
  not at flush; unique indexes are not deferred. Deleting a product together with its
  variants in one statement is still refused, as for `order_items`; designs are archived,
  so nothing does it.
- **Idempotent issuing**: `unit_index` (0..quantity-1) and the partial unique
  `uq_gift_certificates_live_unit (source_order_item_id, unit_index) WHERE status <> 'REVOKED'`.
  A revoked certificate frees its unit only for a new payment (another `valid_from`): while the
  order keeps the same `paid_at`, a revoked code still covers the unit, so nothing re-issues it.
- Indexes: `buyer_id`, `source_order_id`, and the partial `ix_gift_certificates_active_expiry
(valid_until) WHERE status = 'ACTIVE'` for the reminder sweep.

### The `order_certificates` table

The part of one order paid with one certificate (`OrderCertificate`; the service is
`CertificateRedemptionService`, see "Redeeming" below). Columns: `order_id`, `certificate_id`, `amount_cents` (> 0),
`status` (`RESERVED` | `USED` | `RELEASED`), timestamps. The balance of a certificate stays
computed: face value minus its live (non-`RELEASED`) rows.

- `order_id` is nullable, `ON DELETE SET NULL`, deferred like `source_order_id` (the owner can
  delete a single order with `DELETE /admin/orders/{id}`, which has no status guard, and a cycle
  delete removes orders in one statement). The row survives as spend history and a `USED` row
  still counts against the balance, so deleting a paid order never restores it; NULLs are
  distinct in the partial unique index. `certificate_id` is `NO ACTION`: certificates are
  never deleted, and deleting one that has rows fails instead of restoring a balance.
- `uq_order_certificates_live_order (order_id) WHERE status <> 'RELEASED'`: one live row per
  order; a released row is history and frees the slot.

#### Redeeming

`app/certificates/redemption.py`, `CertificateRedemptionService(session)` (mutates and flushes, never
commits). `OrdersService` owns the customer-facing flow; the service owns the rows.

- `POST /orders/{id}/certificate` (`{revision, code}`) / `DELETE /orders/{id}/certificate?revision=`:
  the promo-code pair's twin, same gate (`_get_editable`: the customer's own order, PENDING in an open
  cycle, `revision` current), answers the order. The code is normalised (`GIFT` prefix required, the rest
  free). `POST /orders/{id}/edit-preview` takes `certificateCode` as the third kind of target (instead of
  `itemId`/`variantId`, no `quantity`) and answers what applying would lose (`lostPromotions`) and the
  `certificateCents` it would cover; it is the real edit rolled back, refusals included.
- Refusals are `CertificateError`s (`code` + `status_code`, like `PromoCodeError`), checked in this
  order: `409 certificate_not_payable_by_certificate` (the order has a certificate line, read off
  `product_face_value_cents`), `409 order_has_certificate` (a live row exists), `404 certificate_not_found`
  (unknown, not `GIFT`-shaped, or `REVOKED`), `409 certificate_expired` (`valid_until <= now`, read after the
  row lock), `409 certificate_empty` (no available balance). A refusal leaves the order untouched.
- Applying (`OrdersService.add_certificate`): reserve (`RESERVED` row) -> clear the order's own and every
  line's admin discount -> `OrderPromotionsService.refresh` (it sees the live row and keeps **only the
  customer's promo codes**, issued or the owner's; every automatic promotion is released with its gifts, and
  none joins while the certificate is on) -> recount the total -> `settle`. The discounts that came off are
  returned as a `CertificateDiscountLoss` and the router queues `notify_certificate_discount_lost` after the
  commit (the owner is told, like for `notify_discount_lost`). Taking it off (`remove_certificate`) releases the row and recounts like any
  PENDING edit, so the promotions that still qualify come back; the discounts do not.
- Amount: `min(available balance, order.total_cents)`, where the total is the one after the promo code.
  `total_cents` is never lowered by a certificate. `settle(order)` redoes it under the certificate's row
  lock; `OrdersService._recount`, `add_promo_code` and `remove_promo_code` call it, so it follows every
  recount **while the order is `PENDING`**; from the bill on it is frozen, whatever happens to the lines.
  A reservation the total leaves nothing for is released; an expired or revoked certificate keeps what a
  reservation already holds.
- Balance: `CertificatesService.balance`/`balances` = `face_value_cents` - the `RESERVED` and `USED` rows
  (`reserved=False`: `USED` only, which is what the expiry reminder reads, so a code that is only reserved
  is still reminded about; a `USED` row given back clears `reminded_at`).
- Locks: **orders first, the certificate last.** `reserve` and `settle` lock the certificate row
  (`SELECT ... FOR UPDATE`) while the caller holds the order, so two orders racing for one balance queue
  on the certificate and the second reads what the first left. `release` takes no certificate lock (it only
  adds to the balance).
- Release: `release(order, cancelled=True)` on the customer's cancel, the owner's cancel (`update_status`),
  `drop_product` cancelling an emptied order and the account erasure (`UsersService.delete_account`) frees a
  `RESERVED` **or `USED`** row and sets `released_by_cancel` (migration `f2d6b8a41c79`); plain `release`
  (taking the certificate off, `OrdersService.delete`) frees `RESERVED` only. Delete: an unpaid order takes its
  reservation with it (the row's `order_id` goes NULL like any); a `USED` row stays as history and keeps
  counting against the balance. Releasing a `USED` row (and `reattach` re-holding one) also clears the
  certificate's `reminded_at`, since the sweep stamps a code with no `USED` balance as reminded. On a revoked
  or expired certificate the released amount is not spendable (an extend brings an expired one back); the
  owner settles that by hand.
- `mark_used(order)`: `RESERVED` -> `USED`, called where `PromoCodesService.on_paid` is (`PaymentsService.review`
  accept, `update_status` marking a `CONFIRMED` order paid), whatever the certificate's date or status.
- `reattach(order)`: back to `PENDING` (`update_status` from `CANCELLED_BY_OWNER`, the customer's `restore`),
  before the recount: re-reserves the row the cancel released (or flips a live `USED` row) under the
  certificate lock if it is `ACTIVE`, unexpired and has balance (`min(available, total)`), else drops it.
- The bill and full coverage: `update_status` settles once before leaving `PENDING` (to `AWAITING_PAYMENT`
  or `CONFIRMED`), which freezes the amount (`settle` is a no-op past `PENDING`). The bill shows «Оплачено
  сертификатом GIFT-…: N сом» and «К переводу: M сом» (the receipt caption, the rejection text and the
  receipt-choice buttons quote the same sum to transfer). An order the certificate covers whole goes
  `PENDING` -> `CONFIRMED` (`AWAITING_PAYMENT` is redirected there; naming `CONFIRMED` on an order that is not
  covered is `StatusTransitionError`) with `paid_at` and the same on-paid hooks as any payment (`mark_used`,
  `PromoCodesService.on_paid`). `OrdersService.paid_now` and `paid_by_certificate` tell the callers (the bot
  handler, the admin router), who pass them to `notify_order_status` after the commit: only that transition
  is announced as «оплачена сертификатом» (a hand-marked payment after an edit lowered the total is a normal
  one). `OrderResponse` and `AdminOrderResponse` carry `certificate` (`code`, `amountCents`).

`app/certificates/` (`CertificatesService(session)`, mutates and flushes, never commits):
`issue(order, item, unit_index, *, valid_from, valid_until)` creates one row from the order line
(face value from `order_items.product_face_value_cents`; `NotACertificateLineError` for goods)
and returns it, or **`None` when that unit is covered** (a live certificate, or one of any status with `valid_from` equal to this payment's `paid_at`) - so a caller
notifies exactly what the call returned. The check goes first, the partial unique index
backs it inside a savepoint, so a racing verdict and sweep cannot duplicate. `await revoke(c)` (flushes) sets
`REVOKED`/`revoked_at` (False if already). Reads: `get_by_code(raw, for_update=)` (accepts
any typed form), `get(id, for_update=)`, `list_for_buyer`, `list_for_order` (grouped by line, units
ascending, a re-issued unit after its revoked predecessor). `revoke` expects a row locked by
`get`/`get_by_code` with `for_update=True`. `issue` raises `ValueError` for an item of another
order, a unit outside `0 <= unit < quantity` or an empty validity window, and re-raises any
`IntegrityError` that is not a unique violation. The code string comes from
`generate_certificate_code()` (8 characters of the promo-code alphabet, `secrets`) and is
retried (5 tries) while `code_string_taken` - which now covers `promo_codes.code`,
`promotions.code` and `gift_certificates.code` - says it is held.
`on_paid(order)` issues a code for every unit of every certificate line (`valid_from = order.paid_at`,
`valid_until = certificate_valid_until(paid_at)`, i.e. the end of the day (23:59:59.999999 in
`CYCLE_TIMEZONE`, stored in UTC, inclusive) that is `add_months(paid_at, 3)` in shop time - own
month arithmetic, no `dateutil` dependency, day clamped) and returns only the rows it created;
it raises `ValueError` when `order.paid_at` is unset (callers stamp it first). A code the sweep
issues late keeps the payment's window - validity runs from `paid_at`, not from issue.
Call sites: `PaymentsService.review` on accept (`ReviewedReceipt.issued_certificates`) and
`OrdersService.update_status` for an order marked paid by hand (`OrdersService.issued_certificates`),
both next to `PromoCodesService.on_paid`, before the commit. `on_unpaid(order)` revokes the order's `ACTIVE` certificates (locked `FOR UPDATE` by
`source_order_id`), returns those revoked, leaves `REVOKED` ones alone, and raises
`CertificatePartiallyUsedError` (carrying the blocking certificates) _before revoking anything_
when `_is_used` says any was spent from or is held for an open order (any non-`RELEASED` `order_certificates` row). `OrdersService.update_status`
calls it on a change to `CANCELLED_BY_OWNER` or `PENDING`, last, after the status and promotion writes (order first, certificates last); the refusal is all-or-nothing only because callers roll back instead of committing, so a new caller must do the same and commit or queue nothing before the raise. The router
and the bot's order button map the error to `409 certificate_partially_used` / an alert.
`grant(...)` makes a gift (`(certificate, created)`): a repeat of the `request_id` is looked up
first and returns that row with `created = False`; otherwise the recipient must be a live user, the
design a live certificate design (`ProductService.get_certificate`), the face value one of its
`live_variants` (`in_stock` is not checked) and the day pass `chosen_valid_until`, the same check
`extend` uses. The code is taken like `issue`'s, inserted in a savepoint; a unique violation on
`request_id` means a parallel request won, and its row is returned. The recipient's row is locked
`FOR NO KEY UPDATE`: it still queues with an account erasure (which therefore either sees the new
certificate and clears its texts or is seen by the grant), but lets through the `KEY SHARE` the
deferred `granted_by_id` check takes at commit, so two admins granting to each other do not
deadlock.

`design_names(product_ids)` maps design ids to names (archived designs included) for the buyer's list.

`issue_missing(limit=SWEEP_BATCH)` /
`issue_missing_certificates(session)` is the sweep: orders in `PAID_STATUSES` with `paid_at`
set and a line with an uncovered unit (no live code and none for this payment), each locked
`FOR UPDATE` inside a savepoint and passed to `on_paid`; a failing order is logged and skipped,
so it cannot block the batch. Revoking a code therefore never makes the sweep hand out another.
The scheduler job `certificate_sweep` (`_run_certificate_sweep`) commits and logs what it issued.

`normalize_certificate_code(raw)` turns `giftabcdefgh`, `GIFT.ABCD.EFGH` or `gift abcd efgh`
into `GIFT-ABCD-EFGH`, or `None` if it cannot be one. The `GIFT` prefix is required (case,
separators, full-width and Cyrillic look-alike letters are tolerated), so a bare 8-character
body is never a certificate and cannot be confused with a promo code.

#### The buyer's list

`GET /me/certificates` (`certificates/router.py`, `get_current_user`, like `/me/promo-codes`; the global
rate limiter applies) returns `CertificateResponse[]` for `buyer_id == caller`, newest first (`list_for_buyer`).
Other buyers' codes never appear. Not paginated. Fields (camelCase): `id`, `code`, `faceValueCents`, `balanceCents`
(`CertificatesService.balance`), `validFrom`, `validUntil`, `status` (`ACTIVE`|`REVOKED`, stored), `state`
(derived at answer time: `REVOKED`, else `EXPIRED` when `validUntil <= now`, else `SPENT` when the balance is 0,
else `ACTIVE`), `designName` (null when the design row is gone), `sourceOrderId` (null when the order was
deleted, and on a gift), `isGift`, `giftMessage`, `pdfAvailable` (the design has a template, so the PDF below exists), `uses` (`{orderId, isOwnOrder, amountCents, status RESERVED|USED, createdAt}`, newest first, read from
the live `order_certificates` rows by `CertificatesService.uses_for`: `RELEASED` rows are not listed. `isOwnOrder`
is true only when the caller placed the order; for anyone else's - a recipient's, or one deleted since - `orderId`
is null and `isOwnOrder` false, so the buyer gets a date, an amount and a status and no order id, number, name or
contents. The balance counts the same rows (RESERVED and USED), so it matches `balance()`) and `createdAt`. Revoked and expired codes stay in the list so the buyer sees why a code
stopped working; the site groups by `state`.

`GET /me/certificates/{id}/pdf` (`attachment`, `application/pdf`, `Cache-Control: private, no-store`) draws the
certificate's code, face value and `validUntil` over its design's template (`pdf_service.build_pdf_for`, off the
event loop with `anyio.to_thread`). It is **built on request and never stored**: the expiry can be extended and the
owner can swap the picture, so a stored file would go stale. Another buyer's id is the same `404 certificate_not_found`
as an unknown one (ids cannot be probed); a design without a template, or whose picture file is gone from storage, is
`404 certificate_pdf_unavailable`. The API does not refuse revoked or expired certificates, but the site offers «Скачать PDF» only for active ones. The same
`build_pdf_for` feeds the bot's document ([telegram.md](telegram.md)); `designs_with_template` answers `pdfAvailable`
for a whole list in one query.

#### The admin register

`admin_router` in `certificates/router.py` (`require_admin`; the `/admin/certificates/designs...` routes of
the design endpoints are separate and do not clash). Bodies and fields are camelCase.

- `GET /admin/certificates` - every issued certificate, newest first, paginated like `/admin/orders`
  (`page`, `pageSize` 1-100, default 20) into `{items, total, page, pageSize, summary}`. Filters:
  `state` (`ACTIVE` | `EXPIRED` | `REVOKED` | `SPENT`, the derived state in SQL: ACTIVE = stored ACTIVE,
  `valid_until > now` and a balance left, EXPIRED = stored ACTIVE and `valid_until <= now`; SPENT = stored ACTIVE, unexpired, with nothing left after the `RESERVED` and `USED` rows),
  `buyerId` (exact user), `buyer` (part of the buyer's name or phone, wildcards escaped) and `code` (a typing
  that normalises to a certificate code is an exact match, anything else is a part of one, hyphens and spaces
  ignored). An item is the buyer's `CertificateResponse` plus `buyer` (`{id, name, phone}`, null when the link is
  gone), `grantNote` and `grantedBy` (`{id, name}` of the admin who granted it; both null on a bought one, and
  never in `/me/certificates`); `designName` and `sourceOrderId` are already in it. `summary` is `{activeCount, outstandingCents}` over the
  whole register, whatever the filters: `activeCount` and `outstandingCents` count the live certificates with a balance above zero (ACTIVE, not expired) and
  sum face value less the `RESERVED` and `USED` rows (`CertificatesService.outstanding`).
- `POST /admin/certificates`, body `{"requestId", "userId", "designId", "variantId", "validUntil", "note"?,
"message"?}` - grants a new code and answers the register row: **201** for a new one, **200** for a repeat of
  `requestId` (the first certificate, whatever else the body says). `note` is folded into one line, `message`
  keeps its line breaks; a blank one is null, over 300 characters after cleaning is a validation 422.
  `404 user_not_found` (unknown or erased), `404 product_not_found` (no such design, or archived),
  `409 product_kind_mismatch` (goods), `404 certificate_face_value_not_found`,
  `422 certificate_valid_until_invalid`. Only a new code queues `notify_certificates_issued` after the commit.
- `POST /admin/certificates/{id}/revoke`, body `{"remainder": false}` (optional) - locks the row, revokes it,
  answers the updated row. Idempotent: an already revoked one is 200 and `revoked_at` is kept. One spent from
  (`_is_used`: any non-`RELEASED` `order_certificates` row, a reservation included) is `409 certificate_partially_used` unless `remainder` is true, the
  owner's explicit «отозвать остаток», which forfeits what is left. A reservation held by an open order
  (`RESERVED` row) is `409 certificate_reserved` either way, until that order is paid or cancelled. Unknown id: `404 certificate_not_found`.
- `POST /admin/certificates/{id}/extend`, body `{"validUntil": "YYYY-MM-DD"}` - valid through the end of that day
  in the shop's timezone (`end_of_shop_day`, the same rule as issuing), `reminded_at` cleared. Works on an expired
  one; `409 certificate_revoked` for a revoked one; `422 certificate_valid_until_invalid` when that day is already
  over or more than five years ahead. An earlier date than the current validity is accepted (the owner may shorten).

The buyer is not messaged about revoking or extending; the owner settles it with them. All three writes commit
in the router.

### Certificate design endpoints

`app/catalog/certificates_router.py`, all owner-only (`require_admin`), prefix
`/admin/certificates/designs`. Bodies are camelCase (`CamelModel`) with `extra="forbid"`: a
goods-only field (`brand`, `categoryId`, `volumeMl`, `variants`, ...) is a pydantic 422, not
silently ignored. Schemas live in `catalog/certificate_schemas.py`.

| Method   | Path                       | Does                                                                                             |
| -------- | -------------------------- | ------------------------------------------------------------------------------------------------ |
| `GET`    | `.../designs`              | every design, live first then newest first; `?includeDeleted=true` adds archived. No paging      |
| `POST`   | `.../designs`              | create: `name`, `slug`, `description`/`descriptionHtml`, `searchName`, `altNames`, `faceValues`  |
| `GET`    | `.../designs/{id}`         | one live design; `?includeDeleted=true` also an archived one (the admin's read-only view)        |
| `PATCH`  | `.../designs/{id}`         | same fields, all optional; `faceValues` is a full replacement when present                       |
| `DELETE` | `.../designs/{id}`         | archive (soft delete); drops the design from orders still awaiting confirmation (`drop_product`) |
| `POST`   | `.../designs/{id}/restore` | un-archive; returns the design                                                                   |

A face value line is `{id?, faceValueCents, inStock}`; the response lists them as
`faceValues: [{id, faceValueCents, inStock}]` beside `priceCents` (the cheapest), `inStock`
(any value is), `images`, `deletedAt`, `createdAt`, `updatedAt`. A `PATCH` that withdraws
values runs `OrdersService.drop_variants` and, after the commit, `notify_orders_item_dropped`,
like the goods `PATCH` - without the repricing and renaming, since a value is never edited.

#### The PDF template of a design

`certificates/template_router.py` (same prefix, owner-only), `template_service.py`,
`template.py` (boxes), `pdf.py` (builder). A design's template is one row of
`gift_certificate_templates` (migration `a3f7c1d9e582`, expanding: a new table, unique on
`product_id`): `image_url`, `width_px`/`height_px` and `boxes` (JSONB).

| Method   | Path                      | Does                                                                                           |
| -------- | ------------------------- | ---------------------------------------------------------------------------------------------- |
| `GET`    | `.../{id}/template`       | `{imageUrl, widthPx, heightPx, boxes}`; `404 template_not_found` without one                   |
| `PUT`    | `.../{id}/template`       | multipart `file`: first upload (default boxes) or replacement (boxes kept, old file discarded) |
| `PUT`    | `.../{id}/template/boxes` | `{code, faceValue, expiry}` replaced whole; `422 template_boxes_invalid`                       |
| `DELETE` | `.../{id}/template`       | drops the row and the file (after the commit)                                                  |
| `GET`    | `.../{id}/preview.pdf`    | sample: `GIFT-XXXX-XXXX`, the first face value in display order, an expiry three months out    |

Reads (`GET` template, `preview.pdf`) accept an archived design, so its template stays visible; `PUT`/`DELETE` need a live one (`404 product_not_found`).
The picture goes through `read_image` like a product photo (JPEG/PNG/WebP, 15 MB, pixel ceiling,
re-encoded, stored in the `uploads` volume), plus `422 template_image_too_small` below 400 px on
the short side. A box is `{x, y, w, h, fontSize, color, align, bold}`: `x`/`y`/`w`/`h` are fractions
of the image from the top left and must stay inside it, `fontSize` is a fraction of the image
height (0.005..0.2), `color` is `#RRGGBB`, `align` is `left|center|right`.

`build_certificate_pdf(image, boxes, texts)` is a pure function over bytes: the page is the
picture's aspect with its longer side at A4's 842 pt, the picture is drawn over the whole page
(flattened onto white if it has alpha), and each text is placed in its box, vertically centred and
shrunk (never below 6 pt) when it is wider than the box. The face value is written by
`format_price` (`3 000 сом`), the expiry as `dd.mm.yyyy` in the shop's timezone. Cyrillic needs a
real font: DejaVu Sans (Regular and Bold) is **vendored** in `app/certificates/fonts/` with its
licence (`LICENSE-DejaVu.txt`), so the image, `uv run` and the tests all find it with nothing
installed on the host. `reportlab` draws, `pypdf` reads it back in tests.

An id of the other kind answers `409 product_kind_mismatch` on every route of the designs
router. The goods side is the mirror: `GET /admin/products` lists `kind = PRODUCT` only
(`includeDeleted` and `total` included), and `GET`/`PATCH`/`DELETE /admin/products/{id}` and
`POST /admin/products/{id}/restore` answer `409 product_kind_mismatch` for a design, before
any write, IndexNow submit or order drop. `ProductService.soft_delete` and
`restore` take a `kind` (goods by default; the designs router passes `GIFT_CERTIFICATE`).
`get_by_id` takes an optional `kind`: without one it answers for either kind, which the PATCH
(refused in `update`) and image routes rely on, and the goods `GET` passes `PRODUCT`. The
image endpoints are kind-agnostic by design. An unknown id, or an archived one
without `includeDeleted` on `GET`, is `404 product_not_found`. Codes: `slug_already_exists`/`slug_in_history` (409),
`product_variants_empty`/`too_many_variants` (409), `face_value_invalid` (422, not positive,
above `MAX_PRICE_CENTS`, or not a whole number of soms - `% 100 != 0`), `duplicate_face_value` (422), `certificate_face_value_immutable`
(409, an `id` sent with another amount). `certificate_field_not_allowed` is the service's
refusal and is unreachable over HTTP while the schemas forbid extra fields.

**Photos have no endpoints of their own**: a design's gallery is managed through
`/admin/products/{id}/images` (upload, `PUT` arrange, `DELETE`), which look the product up by id
without regard to kind. A design has no volume or shade, so the photo tags stay empty (a tag
would be `409 image_variant_unknown`). A design's page is announced to IndexNow like a product's
(`submit_urls(product_urls(...))` in a background task after the commit on create, `DELETE` and
restore, `[slug, old_slug]` on `PATCH`).

### Public certificate endpoints

`GET /certificates` (`public_router` in `certificates_router.py`, no auth, not paginated):
the live designs that have at least one live face value, **newest first** (the admin list's
order, archived ones excluded). Each is a `PublicCertificateResponse`: `id`, `name`, `slug`,
`description`, `descriptionHtml`, `priceCents` (the cheapest face value), `inStock` (any
value is), `images` (same shape as the goods', hidden photos left out) and `faceValues`
`[{id, faceValueCents, inStock}]` in the owner's order. `faceValues[].id` is the **variant
id**, which is what `POST /cart/items` takes. An out-of-stock value is listed with
`inStock: false`, as goods list an unavailable volume. There is no caching layer or ETag on
the public catalogue endpoints, so none was added here.

Certificates are **excluded from the storefront catalogue**: `GET /products` (every filter, sort
and the `total`), `GET /search/suggest` (products, brands, categories) and the public brand
names, counts and directory skip them. The condition is `GOODS_ONLY` in `catalog/models.py`
(`Product.kind == PRODUCT`); `ProductService._filtered_query(goods_only=True)` applies it for
the public listing and suggest, and any new storefront query over `products` must reuse it.
The admin goods listing (`/admin/products`) applies it too; designs have `/admin/certificates/designs`. There is no facets endpoint:
the filters are computed from the listing and the directories above.

A design's page is the ordinary `GET /products/{slug}` (same
404/410/`product_moved` answers, slug history included): `ProductResponse.kind` is `PRODUCT` or `GIFT_CERTIFICATE`,
and each variant carries `faceValueCents` (null for goods; equal to `priceCents` for a
design). Putting a face value in the cart needs no special case: it is a variant with no
volume or shade; without an open cycle it goes into the cycle-less cart (goods still answer `no_active_cycle`).

## Carts and orders without a cycle

`carts.cycle_id` and `orders.cycle_id` are **nullable** (`b8e1d4a7c302`): a gift certificate can be
requested while no cycle is open (rules in [domain.md](domain.md#the-order-cycle)). The existing
`UNIQUE (user_id, cycle_id)` does not catch NULLs, so a user's one cycle-less cart is kept by the
partial unique index `uq_carts_user_without_cycle ON carts (user_id) WHERE cycle_id IS NULL`; a race
on creating it is an `IntegrityError` handled like the cycle one. The `orders.cycle_id` foreign
key keeps `ON DELETE CASCADE` (an order without a cycle has nothing to be deleted with).
Models are `Mapped[uuid.UUID | None]`, and `OrderResponse.cycle_id` and the admin schemas are
optional.

**The release carrying `b8e1d4a7c302` needs the `[contracting]` marker** in its merge commit, like
`b8c2e4f6a130`: the migration only drops two `NOT NULL`s and adds an index, but the `Migration
guard` reports the unique index on an existing table. It is safe because the index covers only
rows with `cycle_id IS NULL` and the previous release never writes one. The risk is on a rollback
after the first order outside a cycle: the old code reads `cycle_id = NULL` into schemas that
require a UUID, so the pages listing such orders answer 500. Cancel those orders (or move them
into a cycle) by hand before rolling back.

Code map: `CartService` resolves the "current cart" (`_find_cart` / `_find_or_create_cart` take
`cycle_id: UUID | None`); `adopt_cycleless_carts` and `park_certificates` are **functions in
`app/cart/cycle_transfer.py`, not `CartService` methods** (`CyclesService` needs them and
`CartService` already imports it): the first runs in `CyclesService.create` / the reopening in
`update`, the second in `CycleSchedulerService.rescue_carts`. `OrdersService.checkout` locks the
cycle-less cart and creates `Order(cycle_id=None)`; `customer_flags` has its own branch
(`_cycleless_flags`). `PUT /admin/orders/{id}/items` on such an order refuses a goods line with
`409 order_without_cycle` (`OrderWithoutCycleError`); the certificate lines in it stay frozen.

## Variant barcode

`product_variants.gtin` (migration `c5d8e2a7f190`, expanding: one nullable `String(14)` and a
plain partial index on `lpad(gtin, 14, '0')`) is the barcode off the package, per variant
(`SEO_PLAN.md`, 8.4; what the site does with it is in [seo.md](seo.md#structured-data-json-ld)).
`catalog/gtin.py` holds the rules, mirrored for the form in
`packages/widgets/src/utils/gtin.ts`:

- **Stored normalised**: digits only, spaces and dashes dropped, a spreadsheet's trailing
  `.0` dropped; 8, 12, 13 or 14 digits (EAN-8, UPC-A, EAN-13, GTIN-14) with a valid GS1 check
  digit. The length is kept, not padded, because the markup names the property by it.
- **Compared padded** (`gtin_key`, GTIN-14 with leading zeros), so a UPC-A and the same number
  written as a zero-led EAN-13 are one barcode.
- **Unique across live variants**, withdrawn products included, enforced by the service
  (`ProductService._require_unique_gtins`, on the rows as the reconcile leaves them) and by
  the import (its own index of holders, kept current row by row) — **not** by a unique
  index. The variants list is reconciled in place, and an index checked row by row would
  refuse an ordinary swap of two barcodes halfway through the UPDATEs. A withdrawn product
  keeps its barcodes so that restoring it can never meet a second owner of one; a withdrawn
  _variant_ frees its barcode. An import row that revives a withdrawn variant whose barcode
  was taken meanwhile revives it without the barcode and reports the row.
- **On the wire** it is `gtin` on `ProductVariantResponse` (public too: the product page
  writes it into the JSON-LD) and on `ProductVariantRequest`. A request row that omits the
  key keeps the variant's barcode (`VariantSpec.gtin_given`), so a client that predates the
  field cannot wipe it; `null` or blank clears it.
- **Import/export**: the `gtin` column (aliases `штрихкод`, `штрих-код`, `штрихкод (ean)`,
  `ean`, `ean13`, `barcode`), per variant row like stock; details in
  [domain.md](domain.md#a-product-is-sold-in-variants-volumes-and-shades). The export writes
  it last, as a text cell, so Excel keeps every digit.

## Brand directory

The rules are in [domain.md](domain.md#brands-live-in-a-directory); this is where they live.
Migration `e3b5c8a1d407` (expanding) adds the `brands` table, `products.brand_id` (nullable FK,
`ON DELETE SET NULL`, indexed) and `products.alt_names` (`text[]`, `NOT NULL DEFAULT '{}'`), and
backfills: one brand per distinct `products.brand`, grouping strings that differ only by case,
spaces or punctuation, named after the spelling most of the group's products use, and every
product of the group pointed at it with its string rewritten to that name. The grouping rule is
a pure function in the migration (`plan_brands`), tested together with the backfill in
`tests/integration/test_brand_directory_db.py`, which loads the migration file by path.

`brands`: `id`, `name`, `name_key` (unique — `brand_key(name)`, lower-case letters and digits
only, computed in Python, not by the database), `slug` (unique, `SLUG_PATTERN`), and three
`text[]` lists, assigned whole: `alt_names` (public Russian spellings), `aliases` (former names,
import/filter matching only) and `former_slugs` (the brand page's redirect, phase 3.2), plus
`description` (`text`, nullable — the owner's text for the brand page, plain paragraphs split by
a blank line; added by the expanding migration `a9d4f6b2c318`) and `created_at`/`updated_at`.

**`products.brand` is kept, and kept equal to `brands.name`.** The previous release reads only
the string, so every write keeps it in step: `ProductService.create`/`update` and the import set
both the relationship (`Product.brand_entry`, `lazy="selectin"` — every product response carries
it) and the string; `BrandService.update` (a rename) and `merge` rewrite the string of every
product of the brand with one `UPDATE`. A product the previous release inserts after a rollback
has the string and no `brand_id`; it is still listed by name, found by the `?brand=` filter
(which ORs the directory's ids with the old case-insensitive string comparison) and given a
brand the next time it is saved. The suggestion dropdown and the order export still read the
string, which is why it must never drift. Dropping the column is a later, contracting release.

Code: `app/catalog/brands.py` — `brand_key`, `match_brand` (name, then aliases, then Russian
spellings), `BrandIndex` (the import's in-memory directory, which creates unknown brands as the
file is read, like `CategoryIndex`) and `BrandService` (`find_or_create`, `ids_for_filter`,
`names`, `directory`, `public_directory`, `by_slug`, `moved_to`, `update`, `merge`). Slugs come from `app/catalog/slugs.py::slugify`
(moved out of the import), numbered `-2`, `-3` on a collision with any current or former slug.

Endpoints (admin):

- `GET /admin/brands/directory` → `BrandAdminResponse[]`: `id`, `name`, `slug`, `altNames`,
  `aliases`, `description`, `productCount` (live products). `GET /admin/brands` stays a list of names for the
  product form and the filter.
- `PATCH /admin/brands/{id}` with `name`, `slug`, `altNames`, `aliases`, `description` (each
  optional, none nullable; lists replace whole; `description: ""` erases the text). The text is
  tidied (`normalize_description`: `\n` line endings, trailing spaces and extra blank lines
  dropped) and capped at `MAX_BRAND_DESCRIPTION_LENGTH = 2000` characters after tidying. A rename adds the old name to `aliases` by itself; a new slug
  keeps the old one in `former_slugs`. `404 brand_not_found`; `409 brand_name_taken` when the
  name or any alias or Russian spelling already means another brand (no key may belong to two);
  `409 brand_slug_taken` when the slug is another brand's current or former one.
- `POST /admin/brands/{id}/merge` with `targetId`: moves the brand's products to the target,
  adds its name and aliases to the target's aliases, its Russian spellings to the target's, its
  slugs to the target's `former_slugs`, deletes it, and answers the target. The target keeps its
  own `description`; it takes the source's only when it has none. `409 brand_merge_self`,
  `404 brand_not_found`.

Endpoints (public, the brand pages of `SEO_PLAN.md` 3.2):

- `GET /brand-pages` → `BrandListItemResponse[]`: `name`, `slug`, `altNames`, `productCount`,
  `hasDescription` — only brands with at least one live (not soft-deleted) product, ordered by
  `lower(name)`. Not `GET /brands`: that stays a list of names for the catalogue filter and the
  home page, which the previous release reads in that shape.
- `GET /brands/{slug}` → `BrandPageResponse`: `name`, `slug`, `altNames`, `description`,
  `productCount` (live). A brand with no live products still answers (count 0); the site turns
  that into a 404. A former slug answers `404 {"detail": "brand_moved", "slug": "<current>"}`
  (`BrandMovedResponse`), shaped like `product_moved`, and the site redirects permanently. Former
  slugs are unique across brands (`taken_slugs`), so the lookup is one brand or none. Anything
  else is `404 brand_not_found`.
- The brand's products come from `GET /products?brand=<slug>`: `ids_for_filter` resolves the
  slug first.

Public: `ProductResponse` carries `brandInfo: {name, slug, altNames} | null` beside the old
`brand` string, and `altNames` (the product's own). Limits in `app/common/limits.py`:
`MAX_ALT_NAME_LENGTH = 60`, `MAX_PRODUCT_ALT_NAMES = 3`, `MAX_BRAND_ALT_NAMES = 10`,
`MAX_BRAND_ALIASES = 50`. Product alt names go through `require_product_alt_names` (trimmed,
inner spaces collapsed, blanks dropped, one per `brand_key`); `null` in a PATCH is a 422, `[]`
clears.

Promotions target brands **by name string** (`Target.brands`), compared with
`normalize_brand`, which is `brand_key`. `load_line_tags` joins the product's `Brand` and hands
the engine `brand_keys` — the keys of its name, aliases and Russian spellings — so a promotion
keeps matching across the migration's spelling rewrite, a rename and a merge.

The import's `BrandIndex` never adds a brand to the session itself: a new brand gets there by
cascade with the product given it, and `discard_unused` drops (expunges, or deletes if already
flushed) the ones no product ended up with before the import flushes.

## Promotions and promo codes

Rules and meaning: [domain.md](domain.md#promotions). What lives where in
`apps/api/app/promotions/`:

| File                                                   | Contents                                                                                                                                                                |
| ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `models.py`                                            | `Promotion`, `OrderPromotion`, `OrderGift`, `PromoCode`; `promotion_status` (derived).                                                                                  |
| `rules.py`                                             | Conditions, rewards and `Target` as pydantic discriminated unions; `load_*`/`dump_*` for the JSONB columns; `promo_code_expiry`.                                        |
| `engine.py`                                            | `evaluate(lines, offers, already_joined=…)` — pure, no session, no clock. Returns `applied` and `shortfalls`.                                                           |
| `service.py`, `router.py`                              | The owner's CRUD, banners, participants, plus the two public reads. `schemas.py` holds the request/response shapes (`GiftImageResponse`, …).                            |
| `orders.py`                                            | `OrderPromotionsService` (`refresh`, `release_all`, `attach_code`/`check_code`), `preview_cart`, `resolve_gifts`, `item_scopes`.                                        |
| `order_schemas.py`                                     | What orders and the cart say about promotions (`OrderPromotionResponse`, `OrderGiftResponse`, `CartPromotionsResponse`).                                                |
| `codes.py`                                             | `PromoCodesService` (issue, `usable`, list), `code_status`, `issue_missing_promo_codes`; `generate_code`, `normalize_code`, `validate_owner_code`, `code_string_taken`. |
| `code_errors.py`, `code_schemas.py`, `codes_router.py` | The `PromoCodeError` subclasses (each carries its `code` and `status_code`, routers return them as is); `GET /me/promo-codes`.                                          |
| `owner_codes.py`                                       | `OwnerCodesService` (the owner's CRUD over `Promotion` rows with a `code`, `usable`, `personal_for_user`), `resolve_code`, `OwnerCodeDraft`, `handed_to`.               |
| `owner_code_schemas.py`, `owner_codes_router.py`       | `PromoCodeWriteRequest`, `AdminPromoCodeResponse`; the `/admin/promo-codes*` routes.                                                                                    |
| `sweep.py`                                             | The read-only queries of `_run_promotion_sweep`: `unannounced_promotions`, `expiring_promo_codes`.                                                                      |

`app/common/uploads.py` (`read_image`, `read_within`) is the shared way an upload is read and
re-encoded; catalogue photos, banners and gift pictures all go through it.

API responses carrying rewards must be built from the model instances `load_*` returns, never from raw dicts: response validation runs without the trusted context.

**Tables** (migrations `310c104e5d85_add_promotions`, `5b1d7c93a0e4_order_promotions_scopes` and
`a4d9e7b2c615_promotions_owner_promo_codes`, all expanding: new tables and columns that are
nullable or have a default):

- `promotions` — `conditions`/`rewards` JSONB, a CHECK `ends_at > starts_at`, a partial index
  on `(starts_at, ends_at)` for "enabled and not archived". `ends_at` became nullable in
  `8c3e5a1f2d74` (open-ended promotions); the CHECK lets NULL through. `a4d9e7b2c615` added
  `code` (NULL: an automatic promotion; set: an owner's promo code, unique through
  `uq_promotions_code`, archived rows included) and `assigned_user_id` (a personal code's
  customer; FK `ON DELETE CASCADE`, indexed). Both nullable with no default, so the migration
  passes the release guard. `c5e81f3a9d42` added `uses_per_customer` (an owner code's uses per
  customer, `server_default 1`, NULL for no limit; the column type is
  `Integer().evaluates_none()`, because the ORM would otherwise drop an explicit `None` from the
  INSERT and the default would make an unlimited code single-use) and the table
  `promotion_code_users (promotion_id, user_id)` — the customers a personal code is given to,
  filled from `assigned_user_id`. That column is **legacy**: nothing reads it, and it is still
  written (the first customer) only so a rolled-back release keeps personal codes personal.
  Drop it in a later, contracting release. **Every query that picks automatic promotions filters
  `Promotion.code IS NULL`** (`automatic()`): `active_promotions`, `PromotionsService._running`
  and `list_all`, `unannounced_promotions`. `PromotionsService.get`/`set_enabled`/`delete`/
  `participants` take `owner_code=` and answer `PromotionNotFoundError` for the other kind, so
  `/admin/promotions/{id}` is 404 for a code row and `/admin/promo-codes/{id}` for a plain
  promotion. `PromotionCodeUser` is imported in `app/models.py`.
- `order_promotions` — CHECK that exactly one of `promotion_id`/`promo_code_id` is set;
  **partial unique** `uq_order_promotions_live_participant (promotion_id, user_id) WHERE
released_at IS NULL AND promotion_id IS NOT NULL AND code_cycle_id IS NULL` (once per customer),
  `uq_order_promotions_live_code_cycle (promotion_id, user_id, code_cycle_id) WHERE released_at IS
NULL AND code_cycle_id IS NOT NULL` (an owner code: once per customer per cycle — `code_cycle_id`
  is set only on an owner code's participation, to its order's cycle) and
  `uq_order_promotions_live_code (promo_code_id) WHERE released_at IS NULL AND promo_code_id IS
NOT NULL` (one live order per code). The promotion FK has **no `ON DELETE`** — that is why a
  promotion with history is archived. `sort_order` and `item_scopes` came with the second
  migration, `code_cycle_id` with `c5e81f3a9d42`. That migration recreates the first index
  with the extra `code_cycle_id IS NULL` and adds the second; neither refuses a row the previous
  release writes (it never sets `code_cycle_id`), but the `Migration guard` reports both unique
  indexes, so **the release carrying it needs the `[contracting]` marker** — the migration's
  docstring says why it is safe.
- `order_gifts` — cascades from the order and from its `order_promotion`; the product and
  variant FKs are `SET NULL`.
- `promo_codes` — `code` unique, CHECK `expires_at > valid_from`; **partial unique**
  `uq_promo_codes_live_owner (promotion_id, user_id) WHERE status <> 'REVOKED'` (idempotent
  issue, but a revoked code can be earned again) and a partial index on `expires_at WHERE
status = 'ACTIVE'` for the reminder sweep. `source_order_id`/`used_order_id` are `SET NULL`.
- Enums `gift_kind` and `promo_code_status`; `EXPIRED` is not in the database.

`Order.promotions` and `Order.gifts` are `lazy="selectin"`, so any response about an order
sees the live participations and the gifts; `orders/models.py` imports
`app.promotions.models` at its very end so the relationships resolve in unit tests that do not
import `app.models`. Codes are read with a separate query (`OrdersService.load_codes`) rather
than a relationship, which would go stale inside the transaction.

**Owner endpoints**

- `POST /admin/promotions`, `PUT /admin/promotions/{id}` — `PromotionWriteRequest`: `slug`,
  `title`, `descriptionHtml`, `startsAt`, `endsAt`, `isEnabled`, `announce`, `sortOrder`,
  `conditions`, `rewards`. `PUT` replaces everything but the banners. Responses carry
  the derived `status`, `participantsCount` (live participations) and `announcedAt`.
- `DELETE /admin/promotions/{id}` — `200 {deleted}`: `true` when the row was removed, `false` when
  it was archived because somebody had taken part (the page words its toast from this).
  Files of a deleted promotion's banners are removed after the commit.
- `POST /admin/promotions/{id}/banner?variant=mobile|desktop` (multipart `file`) puts a banner up
  and removes the file it replaced from disk after the commit; `DELETE` takes it down. The
  mobile banner is what puts a promotion in the carousel; the API does not demand it. The
  carousel's order and the owner's «hide from the carousel» switch are **not** on the promotion:
  they live in `promotion_banner_settings` (see "Catalog banners"), and `PromotionResponse`
  only carries `showInCarousel` (default `true`) for the card's «Карусель: …» line.
- `POST /admin/promotions/gift-image` — stores a picture for a free gift and returns `{url}`.
  **Writes nothing to the database**: the form holds a gift as a row before the promotion
  exists, and the address goes into `GIFT.imageUrl` on save, where only our own storage is
  accepted. That host check is **write-time only**: stored rules and the order / promo-code
  snapshots are read through `load_*` with a `trusted` validation context that skips it, so
  changing `PUBLIC_FILES_BASE_URL` later does not make saved promotions unreadable. An abandoned
  picture stays in storage.
- `GET /admin/promotions/{id}/participants?page=&pageSize=` — who took part (live and
  released), through which order and status, and what they were promised (the snapshot).
  A `PageResponse` (newest first, `pageSize` ≤ 100): participants are uncapped.
- `GET /admin/orders/{id}`, `GET /admin/orders` rows and the customer's own order responses
  carry the new fields below.

"Duplicate" in the admin table has no endpoint: the form is opened prefilled from the
existing promotion (`?from=<id>`).

**Owner's promo codes** (`/admin/promo-codes`, rules in
[domain.md](domain.md#owners-promo-codes)):

- `GET /admin/promo-codes?includeDeleted=` — unpaginated, like promotions; `AdminPromoCodeResponse`
  has `code`, `assignedUsers` (each `id`, `name`, `phone`, `telegramLinked`, `isDeleted`; empty
  for a general code), `usesPerCustomer` (`null`: no limit), `status` (the promotions' derived
  one) and `participantsCount` (every live use, by every customer).
- `POST /admin/promo-codes`, `PUT /admin/promo-codes/{id}` — `PromoCodeWriteRequest`: `code`
  (`null`: generate; on a PUT, replace with a new one), `title`, `descriptionHtml`, `startsAt`,
  `endsAt` (optional), `isEnabled`, `assignedUserIds` (up to `MAX_PROMO_CODE_ASSIGNEES`,
  deduplicated; empty: general), `usesPerCustomer` (1-`MAX_PROMO_CODE_USES`, default 1, `null`:
  no limit), `conditions`, `rewards` (`CodeReward`s: a `PROMO_CODE` reward is a plain `422`).
  Each customer newly given an enabled code gets the bot's message (`handed_to`).
- `PATCH /admin/promo-codes/{id}/enabled`, `DELETE /admin/promo-codes/{id}` (`200 {deleted}`, as for
  promotions), `GET /admin/promo-codes/{id}/participants?page=&pageSize=`.
- The customer is picked with `GET /admin/users?q=` (no endpoint of its own); a gift picture
  goes through `POST /admin/promotions/gift-image`.
- Applying: `resolve_code` (`owner_codes.py`) tries the customer's issued codes first, then the
  owner's, and takes the `cycle_id` the order goes into (the cart check passes the collecting
  cycle, or `None` when there is none). The cart check, `checkout` and `POST /orders/{id}/promo-code` use it;
  `OrderPromotionsService.attach_owner_code` makes the participation with `code_cycle_id` set.
  `preview_cart` leaves the owner code's id out of the customer's «already joined» set, since
  `usable` has already ruled on reuse. `OrderPromoCodeResponse.expiresAt` is **nullable** (an open-ended
  owner code); `AppliedCodePreview.code` is a `PromoCode | Promotion`.
- `GET /me/promo-codes` appends the personal owner codes given to the caller
  (`OwnerCodesService.personal_for_user`). The status comes from the order that stands for the
  code: one in the collecting cycle holding it, or — once every use is spent, or the code is
  switched off — the latest one (`RESERVED`/`USED`); with uses left and none in this cycle the
  code is `ACTIVE` (or `EXPIRED`). A switched-off personal code is listed only while one of the
  caller's orders holds it. `PromoCodeResponse` carries `isOwnerCode` (its `promotionTitle` is then the
  code's own name) and `descriptionHtml` (the owner's note; `null` for an issued code).

**New fields.** `OrderResponse`/`AdminOrderResponse`: `promotions` (live participations, each
with `discountCents`), `gifts`, `promoItemsDiscountCents`, `promoOrderDiscountCents`,
`promoCode` (the code the order holds or spent, issued or the owner's: an owner's shows the string
and rewards the order took and the code's own conditions; `promotions[].isPromoCode` marks its
participation, which for an owner's code has a `promotionId`) and `issuedPromoCodes` (codes it earned,
revoked ones too). `CartResponse.promotions`: `applied`, `hints` («ещё N сом и M товаров», whole-cart promotions only), `gifts`,
`itemsDiscountCents`, `orderDiscountCents`, `discountCents`, `payableCents`; `totalCents`
stays price × quantity. The block is in every cart answer, the guest `POST /cart/preview`
too (a guest has joined nothing, so "once per customer" only shows after sign-in).
`POST /cart/promo-code/check` answers `kind` (`PROMO_CODE` | `CERTIFICATE`), then for a promo
code `code`, `discountCents`, `gifts`, `cartTotalCents`, `payableCents` and `promotions` counted
with the code; for a gift certificate `certificate` (`code`, `amountCents` it would cover now,
`validUntil`), `code` null and the sums the cart's own. The one field is told apart by
`normalize_certificate_code` (`GIFT` prefix required; case, spaces and separators free): a
string that normalises is a certificate and answers `CertificateError`s (`certificate_*`,
`order_has_certificate`), anything else is a promo code. `checkout` takes `promoCode` and
`certificateCode`: a `promoCode` that reads as a certificate is moved to the certificate slot
(one field on the site), `certificateCode` serves a client with both; both certificate-shaped is
`409 order_has_certificate`. A promo code on a cart or order of certificates only is
`409 promo_code_goods_only`. `GET /admin/checklist` gets
`customGifts`.

**Error codes**

| Code                            | Status | Raised                                                                                                                                                                              |
| ------------------------------- | ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `promotion_not_found`           | 404    | Unknown id/slug, or on the public read a promotion that is not running.                                                                                                             |
| `promotion_slug_taken`          | 409    | Another promotion has the slug (a lost race at flush too).                                                                                                                          |
| `promotion_ends_before_start`   | 422    | `endsAt` is not after `startsAt`.                                                                                                                                                   |
| `promotion_code_window_past`    | 422    | A promo-code reward's fixed window ended; on update only a new/changed one.                                                                                                         |
| `promotion_invalid_rules`       | 409    | A rule names a product, category or gift variant the catalogue lacks.                                                                                                               |
| `promo_code_not_found`          | 404    | No such code, someone else's, `REVOKED`, a disabled or archived owner code — indistinguishable on purpose. On `/admin/promo-codes/{id}`: an unknown id or an automatic promotion's. |
| `promo_code_expired`            | 409    |                                                                                                                                                                                     |
| `promo_code_not_yet_valid`      | 409    |                                                                                                                                                                                     |
| `promo_code_already_used`       | 409    | `USED`, or `RESERVED` by another order; for an owner code, every use spent.                                                                                                         |
| `promo_code_used_this_cycle`    | 409    | An owner code with uses left that an order of the customer's in this cycle already holds (a lost race for the index too).                                                           |
| `promo_code_conditions_not_met` | 409    | Including an empty cart.                                                                                                                                                            |
| `promo_code_goods_only`         | 409    | A promo code on a cart or order of gift certificates only (a mixed one is fine); instead of `promo_code_conditions_not_met`.                                                        |
| `order_has_promo_code`          | 409    | `POST /orders/{id}/promo-code` on an order already holding a code.                                                                                                                  |
| `promo_code_taken`              | 409    | Owner code string used by another owner code (archived too) or an issued one.                                                                                                       |
| `promo_code_invalid`            | 422    | Owner code string is not 4-16 characters after removing whitespace, or starts with `GIFT-` / reads as a certificate code (`GIFTXXXXXXXX`).                                          |
| `promo_code_user_not_found`     | 422    | One of the newly given `assignedUserIds` is unknown or an erased account.                                                                                                           |

Structural mistakes in the rules (an unknown type, a percent over 100, two `PROMO_CODE`
rewards, a bad code term) are plain pydantic `422`s without a code. The website has Russian
text for each code, per scope, in `apiErrors.ts` (`promoCode.check`, `promoCodes.load`, `order.promoCode.*`, and the
`admin.promotion*` and `admin.promoCode*` areas).

**Known limitations**: no brute-force limit on `POST /cart/promo-code/check` beyond the global
rate limit; `edit-preview` says nothing about an **issued** promo code (an owner code is reported like a promotion).

## Catalogue order

Both listings are newest first unless asked otherwise (`app/catalog/sorting.py`), and they
ask differently. The storefront's `GET /products?sort=` takes one of three finished choices
— `new`, `price_asc`, `price_desc` — because a buyer has no use for "oldest first" or "by
name". The admin `GET /admin/products` takes a column and a direction apart,
`sort=name|price|created` and `order=asc|desc`, because its table sorts by clicking a
header and a second click turns it around. An unknown value is a 422 on both, not a quiet
fall back. Everything reduces to a `ProductOrder`, and only that reaches the query.

"Price" is `price_cents`, the cheapest live volume — the same "от N ₽" the card shows.
"Newest" is `created_at`, which an xlsx import writes as **one** value for every product it
creates (`now()` is the start of the transaction). So the order always ends on tie-breakers
— the name, then the id — or a paginated listing would repeat one product on page two and
skip another. Tests that care about age set `created_at` by hand for the same reason: inside
one test transaction every product is the same age. Two partial btrees carry the new orders,
`ix_products_live_created_at` and `ix_products_live_price_cents`, beside the name one.

## Catalogue search

`q` is **one field over three things**: it matches a product's name, its brand, or its
category's name (`ProductService._filtered_query`). That holds for the admin listing too —
`GET /admin/products?q=` shares the same builder, so a query naming a category returns
everything in it, which is what the admin product picker and the product list now do. A
section's name brings its subcategories along, exactly as `category=` does (see
[domain.md](domain.md#categories-nest-one-level-deep)). The category arm is a plain list of ids
resolved first by `_search_category_ids`, not a join and not an EXISTS: a join would collide
with the one `category=` may already have made, and a subquery inside the `OR` makes the
whole disjunction unindexable — the planner then reads every product row, the name arm
included. Wildcards the user typed are escaped, not stripped — "50%" means a name containing
"50%".

### Punctuation is ignored on both sides

The pattern does not run against `name`, `brand` and `categories.name` but against
normalised twins of them — `name_norm`, `brand_norm`, `category.name_norm` — and the query
is normalised the same way by `like_pattern`. Normalising only the query would have changed
nothing: the punctuation sits in the **data** too, so `dral` could never have reached
`Dr.Althea` however clean the query was. With both sides stripped, `dral`, `dr althea`,
`dr.althea` and `DR-ALTHEA` are one query, and `Round Lab` and `Round-Lab` are one product.

The rule is `app/catalog/search.py`: `NOISE` lists the characters dropped — spaces,
hyphens and dashes, dots, commas, apostrophes, quotes, brackets, slashes. Two things are
deliberately **not** in it. `%` and `_` stay, because they are LIKE wildcards that
`like_pattern` escapes, and dropping them from the data would make a search for "50%" match
a plain "50". And `ё` stays `ё` — folding it onto `е`, like transliterating "Роунд Лаб"
onto "Round Lab", is a different decision that this rule does not make.

A query that is _only_ noise — `-`, `...`, a lone space — normalises to an empty string,
and an empty query filters nothing, so the listing comes back whole. That falls out of the
rule rather than being decided separately, and it is the better of the two outcomes: the
alternative is answering a stray keystroke with an empty catalogue.

The columns are **generated** (`translate(...)` stored, no `lower()` — matching is `ILIKE`
already, and a stored expression must be immutable). That is what keeps them honest: the
xlsx import and the admin forms both write names, and a column either could leave stale
would be a search that quietly stops finding things.

The standing risk is that the rule is written twice — in Python for the query, in SQL for
the columns (and a third time, frozen, in the migration that created them, because a stored
generated column keeps the expression it was made with). They drift silently; a search that
returns nothing is the only symptom. `test_normalisation_matches_the_database` is the guard:
it compares every stored `*_norm` against `normalize_search` of its source.

Two partial trigram GIN indexes carry it, `ix_products_live_name_norm_trgm` and
`ix_products_live_brand_norm_trgm`, and with the id list the three arms combine into one
`BitmapOr` (the third uses `ix_products_category_id`). An infix `ILIKE '%…%'` rules out any
btree, so without them every search read the whole table. Both are partial on
`deleted_at IS NULL`, the condition every public listing carries. `pg_trgm` is a _trusted_
extension, so the migration creates it without superuser.

They replaced the pair on the raw columns rather than joining it: nothing does an infix
match on `name`/`brand` any more, so keeping those would have meant four GIN indexes
rebuilt on every product write — the whole cost of an xlsx import — for no reader. The
plain btrees beside them stay; they serve the name ordering and the exact-match brand
filter, neither of which is a search. `categories.name_norm` gets no index at all: the
table is tens of rows, and `_search_category_ids` reads all of them by design.

Note also that a query shorter than three characters cannot use a trigram index at all — a
trigram needs three characters to exist — so one- and two-letter searches are sequential
scans by construction. That is affordable at this catalogue's size and is the price of
answering the first keystroke.

`GET /search/suggest?q=` answers the header dropdown and is deliberately **not** a flag on
`GET /products`: it returns three groups (up to 5 categories, 5 brands, 5 products), a
product there is trimmed to one image, and the whole thing is unpaged. Products with the
query in their **name** are ordered ahead of those matched only by brand or category — five
rows are the entire dropdown, and a literal hit must not be crowded out of them. A category
is offered only when its own name matches and it still has a live product behind it, in
itself or in a subcategory, and brands collapse by case the
same way `/brands` does — with the difference that the brand query is capped in SQL as well
(`BRAND_CASING_HEADROOM` times the group size, since the collapsing happens after the
fetch): this one runs on every debounced keystroke, and a one-letter query must not drag
back the whole brand list to throw all but five of it away. `q` is one character minimum
(only an empty query is refused) and 255 maximum. A product row also carries
`priceVaries`: when its variants cost different amounts, `priceCents` is the cheapest of
them, and the row says "от N" exactly as the catalogue card does. Not `variantCount > 1`
(still sent, for older clients): a lipstick in ten shades has ten variants and one price.

## Catalog banners

Rules and meaning: [domain.md](domain.md#catalog-banners). `apps/api/app/banners/`:

| File         | What it holds                                                                                                                                                           |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `models.py`  | `PromotionBannerSetting` (PK = `promotion_id`, FK `ON DELETE CASCADE`, `show_in_carousel`, `position`), `NewsBanner`, `BannerKind`, `BannerState`, `news_banner_state`. |
| `links.py`   | `is_valid_banner_link`: `/path` or `https://host` only.                                                                                                                 |
| `schemas.py` | `NewsBannerWriteRequest`, `BannerShownRequest`, `NewsBannerEnabledRequest`, `BannerOrderRequest`, `BannerSlideResponse`, `AdminBannerItemResponse`.                     |
| `service.py` | `BannersService` (`feed`, `admin_items`, `set_promotion_shown`, `reorder`, news CRUD and pictures), the errors, `arrange` (the one sort).                               |
| `router.py`  | `GET /banners` and the admin `/admin/banners*` routes; the router commits and hands removed files to `discard_files` after the commit.                                  |

- **One migration, expanding** (`b83e9006c6fe_add_banners`): two new tables, no change to an
  existing one, and a backfill that places today's promotions in today's order
  (`sort_order, starts_at DESC, id`) so the carousel looks the same on release day.
- `running_promotion_filters(now)` in `promotions/models.py` is the single definition of
  «running»; `PromotionsService._running` and the feed both use it.
- A promotion's settings row is created on the owner's first decision about it
  (`INSERT … ON CONFLICT (promotion_id) DO UPDATE`), never by `Promotion` creation, so
  the older release (which does not know the table) and the new one coexist.
- `PUT /admin/banners/order` takes `{keys}` — **all** of them; a different set is
  `409 banner_order_mismatch`, a malformed or duplicated key is 422. Precedent:
  `arrange_product_images`.
- Errors: `404 banner_not_found` (news), `404 promotion_not_found` (not there, an owner's code
  or archived), `409 banner_order_mismatch`, `409 too_many_news_banners`,
  `422 banner_ends_before_start`, `422 banner_link_invalid`, plus the image codes of
  `read_image`.

## Rate limiting

`app/common/rate_limit.py` — an in-process token bucket with two budgets:
`RATE_LIMIT_PER_MINUTE` for everything and the stricter `RATE_LIMIT_AUTH_PER_MINUTE` for the
anonymous surface that writes rows, the `/auth/` prefix (`STRICT_PREFIX`), and for
`POST /wanted-products` (`STRICT_PATHS`), which needs an account but turns each call into a
row and a message in the owner's chat. `/health` and `/telegram/webhook` are exempt.

Authenticated callers are keyed by the `sub` in their access token, anonymous ones by address
— taken from `X-Forwarded-For` only when `RATE_LIMIT_TRUST_FORWARDED_FOR` is on. State is
per worker, so more than one uvicorn worker gives each caller each worker's budget.

## Migrations

`migrations/env.py` reads `DATABASE_URL` from `app.config.settings` and uses `Base.metadata`
as `target_metadata`. Generate with `alembic revision --autogenerate` and **commit the file
under `migrations/versions/`** — the Docker image only runs `alembic upgrade head`, it never
generates.

**One release, one expanding migration.** Production runs `alembic upgrade head` on every
container start and nothing ever runs `downgrade`, so rolling the code back to the previous
tag leaves the new schema in place. A migration that only adds — a nullable column, a table,
an index — stays compatible with the previous release, which makes that rollback safe. Drops,
renames and `NOT NULL` on an existing column don't: they belong in the _next_ release, once
the one that stopped writing the old shape has lived in production. A release that breaks
this rule can only be undone through `deploy/restore.sh`. So does a `NOT NULL` column the
database cannot fill by itself, and a uniqueness, check or primary key rule added to an
existing table: the previous release inserts rows the new schema refuses. (Uniqueness on a
nullable column the same migration adds, with nothing in the database filling it, is fine —
the old code leaves it NULL, and NULLs don't collide.) A `server_default` or a `Computed`
settles the `NOT NULL` column — the database supplies the value for the rows the old code inserts, and
a generated column it could not name even if it knew about it. The rule is enforced on every release by the
`Migration guard` job, which parses `upgrade()` in each migration the release touches
(`.github/scripts/check-migrations.py` — runnable by hand before the release PR, and run as a
warning by the `API` job on every push to `development`). It runs **before** the tag, so a
merge it refuses is simply not a release: nothing is named or built, and the finding comes
back on the next one instead of sliding behind a spent tag. The only way past it is a
`[contracting]` marker in the merge commit, which has to be written when the merge is
made rather than after the guard has spoken. See "Releases" in
[deployment.md](deployment.md).

## Docker

`apps/api/Dockerfile` is a multi-stage `uv` build (builder → runtime, non-root user) whose
build context is **`apps/api` itself** (`docker-compose.yml` sets `build.context: apps/api`),
so unlike the frontend it depends on nothing else in the monorepo. On start it runs
`alembic upgrade head` and serves on 3001. Product images live in the named `uploads` volume
— don't `docker compose down -v` unless you intend to orphan the `product_images` rows.
