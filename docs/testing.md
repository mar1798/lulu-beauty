# Testing

Three suites, none of which covers another.

| Package            | Runner                   | Command                                                         |
| ------------------ | ------------------------ | --------------------------------------------------------------- |
| `packages/widgets` | vitest + Testing Library | `npm test -w widgets` (or `npm test` from the root, via turbo)  |
| `apps/api`         | pytest + pytest-asyncio  | `uv run pytest` from `apps/api`                                 |
| `apps/website`     | vitest + Testing Library | `npm test -w website` — hooks only; the rest is `npm run check` |

## ⚠️ Never point the API suite at your dev database

`apps/api/tests/conftest.py` only **`setdefault`s** `DATABASE_URL`, so an environment variable
you exported yourself wins. (The value in `apps/api/.env` does not: the `setdefault` runs
before pydantic-settings loads, and a real environment variable outranks the dotenv file —
which is luck rather than a guarantee.) The `db_session` fixture
`TRUNCATE`s **every table** before each test, so a stray `DATABASE_URL` empties the database
you develop against: accounts, catalog, orders and all.

Use a dedicated database. Once:

```bash
docker compose exec db psql -U lulu -d postgres -c 'CREATE DATABASE lulu_test'
cd apps/api
DATABASE_URL='postgresql+asyncpg://lulu:lulu@localhost:5432/lulu_test' uv run alembic upgrade head
```

Then every run:

```bash
DATABASE_URL='postgresql+asyncpg://lulu:lulu@localhost:5432/lulu_test' uv run pytest
```

## `apps/api`

`asyncio_mode = "auto"`, `testpaths = ["tests"]`.

Most of the suite is **deliberately DB-free** — pure schema, service and unit tests. The
DB-backed tests live under `tests/integration/` and **skip themselves** when Postgres isn't
reachable. That means:

> A green local `uv run pytest` may have skipped every integration test.

CI provides the Postgres service that turns them on (`.github/workflows/api.yml`).

The `db_session` fixture disposes the engine's connection pool at the start of every test:
pytest-asyncio gives each test a fresh event loop, and asyncpg connections are bound to the
loop they were opened on — a pooled connection from a previous test's loop raises "another
operation is in progress" the moment it's used.

`tests/integration/factories.py` builds domain objects for those tests. `make_product` always
gives the product at least one variant — that is an invariant of the catalogue, not a detail
of the admin form — and takes `variants=[(volume_ml, price_cents, in_stock), …]` for a product
sold in several. A product in shades is easiest built through `ProductService.create` with
`VariantSpec(…, shade=…)`, as `tests/integration/test_shades_db.py` does — that also runs the
shade rules the factory would skip. `make_product_image` takes `volumes_ml`/`shades` tags. `make_product(brand=…)` resolves the brand
through the brand directory as the service does (the product gets `brand_id`, and its string is
the brand's name); `legacy_brand=True` writes the string alone — what a product saved by the
release before the directory looks like.
`variant_id(product)` is how a test names the volume a cart or an order is about; asked for a product sold in several without naming one, it fails rather than guessing.

Single test:

```bash
uv run pytest tests/test_orders_router.py::test_name
```

## `packages/widgets`

Config in `vite.config.ts`, setup in `src/testing/setup.ts` (`@testing-library/jest-dom`).

**Use `renderWidget` from `src/testing/render.tsx`, not bare `render`.** It wraps the tree in
the same `StoryWrapper` Storybook uses; without it any component reaching for `AppLink` or
`AppImage` fails on an empty `ServicesContext`.

The component generator (`npm run generate -w widgets`) scaffolds a test file alongside the
story — the story is the primary dev loop, the test is for behavior worth locking down.

Single file:

```bash
cd packages/widgets && npx vitest run src/atoms/button/Button.test.tsx
```

## `apps/website`

Config in `vitest.config.mts` (`jsdom`, the `@/` alias, `src/**/*.test.ts`). Not for pages or
markup — that is `widgets`' job, and the site only assembles it. It is for hooks whose logic
typechecks while being wrong: `useChecklistMarks.test.ts` drives real SWR with deferred
requests to pin down what happens when several ticks are in flight at once. Mock
`@/services/endpoints/*` with `vi.mock`, and give each test its own SWR cache
(`SWRConfig` with `provider: () => new Map()`).

```bash
cd apps/website && npx vitest run src/hooks/useChecklistMarks.test.ts
```

One test checks a static file instead: `src/utils/robotsTxt.test.ts` parses
`public/robots.txt` by the RFC 9309 grouping rules and asserts that every named AI crawler
gets exactly the `*` group's `Disallow` list (see [seo.md](seo.md#robotstxt)). It reads the
file from disk, so it opts out of `jsdom` with a `// @vitest-environment node` first line.

`src/utils/csp.test.ts` does the same for `next.config.js`: it `require`s the config (through
`next-compose-plugins`, called with a build phase) and reads the headers `headers()` returns —
the Google Analytics hosts in the report-only CSP, no Ads hosts, and the `Referrer-Policy`
(see [frontend.md](frontend.md#nextconfigjs)).

`src/components/Analytics.test.ts` is the one component test, and it renders no markup: it
mounts the GA4 component with `next/router`, `next/script` and `@/сonfig` mocked (the
measurement ID through `vi.hoisted`, since the module reads it on import) and asserts what
lands in `window.dataLayer` across route changes (see [frontend.md](frontend.md#analytics)).

## What CI actually runs

- `node.js.yml`: `npm ci` → `npm run check` → `npm test`. Types and lint are not the tests:
  the vitest suites in `packages/widgets` and `apps/website` cover behavior that typechecks
  perfectly while being wrong.
- `api.yml`: `ruff` → `mypy` → `alembic upgrade head` → `pytest`, with a real Postgres, so the
  integration tests execute there.
