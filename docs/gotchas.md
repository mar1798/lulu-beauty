# Gotchas

Traps this repo is known to contain. Each is something that fails in a way that doesn't point
at its cause.

## Repository-wide

**`apps/api` is invisible to npm.** It has no `package.json`, isn't a workspace, and
`npm run check` / `npm test` do not touch it. Run `ruff`, `mypy` and `pytest` separately.

**npm only.** `packageManager: npm@10.9.0`, committed `package-lock.json`, CI runs `npm ci`.
pnpm or yarn will produce a lockfile nothing else uses.

**Turbo caches `npm run check` and `npm test`.** A cache hit replays the old output, so a green
run right after a change that should have failed may be a replay: verify with
`npx turbo run check --force` (or `npm run check -- --force`).

## `apps/website`

**`src/сonfig.ts` is spelled with a Cyrillic `с` (U+0441)**, and so is the import specifier
`@/сonfig`. Typing an ASCII `c` gives an unresolved module that looks like a path mistake.
Copy the path from an existing import.

**`dev` and `build` must keep `--webpack`.** Next 16 defaults to Turbopack, but the
vanilla-extract plugin wired in here is the webpack one.

**A new widget comes out `undefined` in dev, even after a restart.** React says "Element type
is invalid … got: undefined", and nothing in the code is wrong: `optimizePackageImports`
rewrites `import { X } from 'widgets/organisms'` into a direct import by reading the barrel's
export map, and the dev server keeps that map in its persistent webpack cache
(`apps/website/.next/dev/cache/webpack`). A folder added to the barrel after the cache was
written is missing from the old map, so `X` resolves to nothing. `next build` and the tests are
unaffected. Stop `dev`, `rm -rf apps/website/.next/dev/cache/webpack`, start it again.

**The dev server reloads itself every ~90 seconds when opened from a phone or Telegram.** Not
a crash: Next 16 blocks `/_next/*` (including the HMR websocket) for any origin but
`localhost`, the HMR client retries 25 times and then calls `location.reload()`. Private
network ranges are already allowed in `next.config.js`; a tunnel hostname goes in
`NEXT_DEV_ORIGINS`.

**Telegram's in-app browser on iOS clips `fixed` and `sticky`.** WKWebView there hands the
page the full window height but paints fixed and sticky elements only inside the area below
Telegram's own address pill, clipped at its edge. While that bar is expanded the two areas
agree; once it collapses on scroll the window grows upward and the fixed area does not, so a
stuck header ends up with a strip of scrolling page content above it. Nothing in JS reports
the offset — `innerHeight`, `clientHeight`, `visualViewport.height` all agree, `offsetTop` is
`0`, `getBoundingClientRect().top` is `0` — and nothing can cover the strip either: neither a
`::before` on the header nor a separate `fixed` element is painted there. The only fix is not
to stick at all, which is what `isPinned={false}` does (`useTelegramWebview` →
`Header.css.ts`'s `unpinned`). The browser is recognised solely by `window.TelegramWebviewProxy`:
its user-agent is plain Mobile Safari and `document.referrer` is empty.

**A new third-party script, iframe or API host needs a CSP edit** in `next.config.js`, or it
silently fails in the browser. `X-Frame-Options` is deliberately absent — it cannot express
"allow Telegram only", which `frame-ancestors` does, and the site runs as a Mini App inside
`web.telegram.org`.

**SWR `fallback` keys must go through `unstable_serialize`.** `useSWR` accepts tuples, but
`fallback` looks up the serialized form; a raw tuple never matches, with no error.

**`fallback` and `fallbackData` are revalidated on mount by default**, so prefilling a key
from `getStaticProps` does not, by itself, remove the request — it just moves it into the
hydration second. Skipping it is only safe while the page is fresh: `isFreshFallback` /
`isFreshRender` in `services/swrFallback.ts` answer that from the render time stamped next
to the prefill.

**An ISR page is not "at most `revalidate` seconds old".** Next serves the stale copy
_immediately_ and regenerates in the background, so the first visitor of a product nobody
opened for a week gets week-old HTML. With mount revalidation switched off unconditionally,
that visitor saw the collection closed (and the add-to-cart button disabled) while it was
open, until a reload fetched the regenerated page — production, 09.2026. Anything baked into
static props that can change must be re-checked when the page is older than `revalidate`.

**`fallback: true` on `catalog/[slug]` hung production.** A slug with no product answered
nothing at all — no 404, no skeleton, the connection just sat open — while the very same URL
answered `404` in 0.3s to a bot user-agent, because Next renders blocking for bots whatever
`fallback` says. It is `fallback: 'blocking'` now, which is that working path for everyone;
don't move it back. Worth remembering when reading the page: in production the prerendered
paths are always empty (the image builds with no API), so _every_ product page takes the cold
path, and whatever that path does is what visitors get.

**`revalidate: 60` costs a minute _and_ an extra request.** ISR serves the stale page to
the request that finds the entry expired and regenerates in the background, so the page is
fresh only from the next one — which reads as "the edit didn't save". Admin mutations
therefore call `refreshPublicPages` (`services/endpoints/revalidate.ts`); a new one that
changes the catalog has to do the same.

**A server-side module is not a singleton across pages.** Next's server build gives each page
and API route its own copy of what it imports, so a module-level cache reset from one entry
leaves every other entry's copy alone. Shared state goes on `globalThis` under a
`Symbol.for` — see `services/staticData.ts`.

**Don't hand `onIdle` a `timeout` unless the work really has a deadline.** A bare
`requestIdleCallback` waits for genuine idle; a timeout forces the work through while the page
is still settling. Giving `usePrefetchRoutes` a 2 s deadline cost `/catalog` 1.8 s of LCP in
Lighthouse — prefetching three routes right as the first screen was finishing.

**Query-parameter casing is inconsistent by accident.** Public `GET /products` takes
`in_stock` / `page_size`; admin `GET /admin/products` takes `inStock` / `pageSize` /
`includeDeleted`. Both take `featured` and `sort`, the latter with different values (and the
admin one adds `order`).
Check the router.

**A new backend error code without an entry in `src/services/apiErrors.ts`** shows the user a
status-based placeholder instead of an explanation.

**Admin chunks are publicly fetchable.** The `/admin/*` gate is a client-side redirect for UX;
authorization is on the API. Never put a secret in the admin UI.

**No page a person opens uses `getServerSideProps`**, deliberately. The only exceptions are
`sitemap.xml` and `llms.txt`, which are not pages and render nothing — they write XML or text
into `res` for crawlers. Adding one to a real page changes what `next build` produces and what the
deployment has to run.

## `packages/widgets`

**Never import `next/*`.** Storybook has no Next runtime; adapters come through
`ServicesContext`.

**Don't hand-edit barrel `index.ts` files.** They're generated by `barrelsby` from
`.barrelsby.json`; run `npm run barrels`.

**`themes/tokens.ts` must import `../lib/rem` and `../lib/shadow` directly, never the `lib`
barrel.** The barrel pulls `lib/color.ts`, which imports `contract.css.ts`, closing an
initialization cycle: `color` initializes before `vars` is ready.

**Theme colors are `'R, G, B'` channel strings**, because `color()` composes `rgb()`/`rgba()`
from them. A hex value there produces invalid CSS silently.

**A new public subpath needs entries in both `exports` and `typesVersions`** in
`package.json`. One without the other resolves at runtime but not for types, or vice versa.

**Use `renderWidget`, not bare `render`, in tests** — otherwise anything touching
`AppLink`/`AppImage` fails on an empty `ServicesContext`.

**`preflight.css.ts` declares `color-scheme: light` on `html`, and it has to stay there.**
There is one theme (`themes/light.css.ts`); without the declaration a visitor whose system is
in dark mode gets the UA's dark rendering for everything the browser paints itself —
scrollbars, autofill, native controls — on top of a light page. The visible symptom was the
Telegram Login Widget on `/login`: an embedded document inherits `color-scheme` from its
embedder, so Telegram's iframe painted a dark backdrop that showed through the corners of the
rounded button as black wedges.

**That declaration only covers Chromium — WebKit does not propagate `color-scheme` into a
cross-origin iframe.** Telegram's frame declares `:root { color-scheme: light dark }` of its
own (`telegram.org/css/widget-frame.css`), so on iOS — where every browser, Chrome included,
is WebKit — a phone in dark mode paints the frame's canvas black around the light button, and
nothing on our side can reach inside: the canvas is opaque, so neither a background under the
iframe nor a blend mode covers it. What does work is scissors: the button fills the iframe
(191×40 at `data-size=large`), so `styles.telegramWidget` clips the wrapper to the same pill
and the black survives only as a hairline along the right edge.

**No Tailwind, no Radix, no shadcn runtime.** Reference implementations are hand-ported into
vanilla-extract. Never run `shadcn add` here.

**motion's `initial` ends up in the static HTML, and hydration never takes it back.** Two
consequences, both of which have already bitten: a block rendered on the server with an
`initial` of `opacity: 0` is invisible to the visitor until hydration finishes (that is why
`Appear`, `Alert` and `HomeHero` animate in CSS), and a `prefers-reduced-motion` branch that
renders a node _without_ stating its final state leaves the server's `opacity: 0` /
`transform` stuck forever — React does not reconcile attributes on an existing node, and a
class cannot beat an inline style. Setting `style` via props doesn't help either; it is not
applied during hydration. Either keep the motion node and use `initial={false}
animate="visible"` (see `Reveal`), or clear the leftovers from the node itself after the
commit (see `useStillNode`, used by `Parallax`, `DecorField`, `HomeHero`).

## `apps/api`

**A new model not imported in `app/models.py` is silently missing from autogenerated
migrations.** The migration applies cleanly; the table just never appears.

**`Product.variants` is a relationship, and reading it after a plain `select(Product)` is a
`MissingGreenlet`, not a lazy load.** Anything that serializes a product — `product_response`
reads `live_variants` — or walks its volumes has to load them eagerly
(`selectinload(Product.variants)`). The catalogue service, the wishlist, the export and the
import all do; a new query that returns products needs it too.

**`products.price_cents`, `volume_ml` and `in_stock` are derived and will lie if written
directly.** They are recomputed from the live variants by
`ProductService.refresh_display_fields`, which is the only place that should assign them. Set
a price on the product and the next variant edit overwrites it — while the storefront keeps
offering the variant's own price, because that is what the cart charges.

**A product sold in several variants has `volume_ml IS NULL`**, exactly like a product that
has no volume at all (pads, a sheet mask) — and a lipstick in ten shades of no particular
volume looks the same too. They are told apart by `variants`, not by the column — a query that
reads "no volume" off `volume_ml` alone answers all three the same.

**"Several variants" is not "several prices".** Shades share their volume's price, so "от" is
`hasPriceRange(variants)`, never `variants.length > 1`; the same goes for "several volumes",
which is `variantVolumes(variants).length > 1` — a foundation in two volumes has six variants.

**A gallery edit in the same session needs a fresh collection.** `product.images` is loaded
once per session; `ProductService.add_image` appends through the collection and gallery edits
reload it with `populate_existing`, because a row added beside a product already in the
identity map leaves `product.images` stale for everything later in the request.

**`Settings` is instantiated at import time**, and several fields have no default. Anything
importing `app.*` without them fails immediately — including Alembic. That's why
`tests/conftest.py` and the CI workflow seed placeholders.

**`uv run pytest` can silently skip every DB test.** The `tests/integration/` suite skips
itself when Postgres isn't reachable, so a green local run proves less than it looks.

**`uv run pytest` can also wipe your dev database.** `conftest.py` only `setdefault`s
`DATABASE_URL`, so an exported one wins — and the fixture `TRUNCATE`s every table per test.
(`apps/api/.env` does _not_ win here: the `setdefault` runs before pydantic-settings loads,
and a real environment variable outranks the dotenv file. Which is luck, not a guarantee —
export that variable for one command and the suite is pointed at your dev data.) Use a
dedicated `lulu_test` database — [testing.md](testing.md).

**Reading a column with a SQL-side `onupdate` after a flush is a 500, not a lazy load.**
`TimestampMixin.updated_at` is set by `onupdate=func.now()`, so the new value exists only
inside the UPDATE statement; SQLAlchemy leaves the attribute expired afterwards, and the
implicit reload that follows the next read of it raises `MissingGreenlet` on an async
session. Anything serializing a row it has just written hits this — it took `POST
/admin/products/{id}/restore` and `PATCH /admin/products/{id}` down once `ProductResponse`
grew an `updated_at` for the sitemap. The mixin now carries
`__mapper_args__ = {"eager_defaults": True}`, which makes the flush add RETURNING to the
same statement; a new model with a server-side `onupdate` outside that mixin needs its own.

**A subquery inside an `OR` costs you every index in the query.** Catalogue search matches
name, brand and category under one `q`, and writing the category arm as
`Product.category.has(...)` puts a hashed SubPlan in the disjunction, which makes the whole
of it unindexable — a sequential scan over `products`, the name arm included. So the ids are
resolved first (`ProductService._search_category_ids`) and the arm becomes
`category_id IN (…)`: the three then combine into one `BitmapOr`. Measured on 20k rows, the
difference is `Seq Scan (cost=0.00..35467.00)` against `Bitmap Heap Scan (cost=118.92..312.20)`.

**Services must not commit.** The caller owns the transaction; notifications go out _after_
the commit, or a rolled-back state gets announced and cannot be retracted.

**More than one uvicorn worker multiplies the rate limit.** The token bucket is per-process
state, so each caller gets each worker's budget.

**`RATE_LIMIT_TRUST_FORWARDED_FOR=true` is only safe behind the website's proxy.** Expose the
API directly with it on and the header hands every caller unlimited identities.

**Local dev needs its own bot.** Telegram delivers updates one way per token: point
`TELEGRAM_BOT_TOKEN` at the production bot and long polling answers
`TelegramConflictError: can't use getUpdates method while webhook is active`, because
production holds the webhook. The bot still replies in the chat — production is answering —
so the only visible symptom is a `/login` tab that polls until the session expires. Create a
second bot in @BotFather and set `TELEGRAM_BOT_TOKEN` + `TELEGRAM_BOT_USERNAME` in
`apps/api/.env` and `NEXT_PUBLIC_TELEGRAM_BOT_USERNAME` in `apps/website/.env`. Never run
`deleteWebhook` on the production token to unblock yourself — that takes down sign-in and
every notification in production until the webhook is registered again. `telegram_chat_id` is
the Telegram user id and is the same across bots, so existing local accounts still match; the
contact still has to be shared once with the new bot, since binding happens there.

**Long polling makes `uvicorn --reload` awkward while working on the bot** — this is why the
webhook mode exists, and why webhook registration failure falls back to polling rather than
raising (a bad bot setting must not take `/health` down).

**Only `hash` is excluded from the string Telegram's Mini App HMAC covers** — `signature`
(the Ed25519 field for third-party validation) is hashed with the rest. Excluding it made
every real Mini App login a 401 `telegram_auth_invalid`, and a test that appends
`signature` after signing will agree with that bug. aiogram's `check_webapp_signature`
is the reference.

**A new storefront query over `products` must apply `GOODS_ONLY`** (`catalog/models.py`), or
gift certificate designs leak into it - listings, search, sitemaps, counts, the wishlist, the
import's lookups ([domain.md](domain.md#gift-certificates)). A design is a `Product` row, so
nothing else keeps it out.

**Tests that reach a certificate through the public API or the cart need the
`certificates_on_sale` fixture** (`tests/conftest.py`). `GIFT_CERTIFICATES_ON_SALE` is off by
default, so without it `GET /certificates` is a 404, a design's product page is a 404 and a
face value is refused (`certificates_not_on_sale`) or hidden from the cart - which reads as a
bug in the test, not in the switch.

## Docker and data

**`docker compose down -v` orphans product images.** They live in the named `uploads` volume
while `product_images` rows live in the database; dropping one leaves the other dangling.

**Nothing in `npm run dev:*` passes `--build`.** After changing `apps/api/Dockerfile` or its
dependencies, run `docker compose up --build api` yourself.

**`Ctrl+C` after `npm run dev:all` stops only the frontend.** The api was started with `-d`;
stop it with `npm run dev:api:stop`.

**`NEXT_PUBLIC_*` is baked in at build time.** Changing one in production needs an image
rebuild, not a restart.

**`API_BASE_URL` is baked in at build time too — only for the `/files/*` rewrite.** `rewrites()`
runs during `next build` and its result lands in `.next/routes-manifest.json`; the standalone
server reads that file and never re-runs `next.config.js`. A runtime `environment:` entry is
enough for `getStaticProps` and the API routes, but not for the rewrite, so the prod image
gets the same value as a build arg as well. Without it the manifest keeps the default
`http://localhost:3001`, where nothing listens inside the website container: every `/files/*`
answers **500** and `/_next/image` reports **400 "The requested resource isn't a valid image"** —
a broken photo whose cause is nowhere near the image code.
