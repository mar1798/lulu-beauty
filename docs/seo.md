# SEO

What the site tells crawlers, and where each piece of it is written. The work follows
`SEO_PLAN.md` at the repo root (Russian, addressed to the owner); `SEO_AUDIT.md` records the
state everything started from. This document describes what is **shipped**, not what is
planned.

## robots.txt

`apps/website/public/robots.txt`, static. Public: the home page, the catalogue, product
pages, category pages (`/catalog/category/<slug>`), the brand hub and brand pages (`/brands`, `/brands/<slug>`), the gift certificate list (`/certificates`, once there is a design), the trust pages (`/delivery`, `/about`, `/contacts`), `/privacy` and `/llms.txt`. Everything behind sign-in is disallowed (`/cart`, `/checkout`,
`/account`, `/orders`, `/wishlist`, `/promocodes`, `/login`), and so are `/admin` and `/api/`.
`/promocodes` also carries `<meta name="robots" content="noindex">`, like the other account pages.
Promotion pages (`/promotions/<slug>`) are public and not disallowed. A brand page without the
owner's text, and a category page with fewer than two products, are kept out of the index by
their own `noindex, follow` meta tag, never by robots.txt: a disallowed page cannot show the crawler its `noindex`, nor its links to products.

AI crawlers are named explicitly and allowed (SEO_PLAN.md, 9.1), so the decision is written
down and a careless edit cannot quietly close the door. Search and answer bots
(`OAI-SearchBot`, `ChatGPT-User`, `PerplexityBot`, `Perplexity-User`, `Claude-SearchBot`,
`Claude-User`, `Bingbot`, `YandexBot`) bring visits and citations; training bots (`GPTBot`,
`ClaudeBot`, `Google-Extended`, `CCBot`) are allowed too — the owner's decision of 08.12.2026:
the shop wants models to know Sululu, and nothing on the public pages is secret.

They all sit in **one group with `*`**: consecutive `User-agent:` lines form a single group
sharing one rule list. That is load-bearing. A crawler that finds a group naming it ignores
the `*` group entirely (RFC 9309, 2.2.1), so a separate `User-agent: GPTBot` group would need
its own copy of every `Disallow`, and the copies would drift. A new private path is added
once, under that shared group. `src/utils/robotsTxt.test.ts` parses the file by the RFC rules
and fails if any named bot's rules differ from `*`'s, or if a public page is blocked for it.
To ever block one bot, give it its own group **with the full `Disallow` list repeated** plus
its extra rule, and update that test.

`/privacy` is deliberately **not** disallowed. The bot links it in its first message and
people look for it by name; a policy hidden from search is a policy that cannot do the one
job it has.

The `Sitemap:` line spells out `https://sululu.store/sitemap.xml`. A static file cannot
interpolate `NEXT_PUBLIC_SITE_URL`, and robots.txt is only ever read on the production host,
so the absolute production URL is the honest value — not a bug to be fixed with a dynamic
route.

## sitemap.xml

`apps/website/src/pages/sitemap.xml.ts` — one of the two `getServerSideProps` in the app (the other
is `llms.txt.ts`, below). It writes
XML into `res` and closes the response; the default export is a component that renders `null`
and is never reached.

It lists the static pages (`STATIC_SITEMAP_ENTRIES` in `src/utils/sitemap.ts`: the home page,
`/catalog`, `/brands`, `/delivery`, `/about`, `/contacts`, `/privacy`), one URL per **running
promotion**, one URL per **indexable category page** and per **indexable brand page** (see
"Category pages" and "Brand pages"), and one URL per product, walking `GET /products` in pages
of 100 (the endpoint's ceiling) until `total` is reached, with a 50-page stop so a bad `total`
cannot spin forever. `GET /products` excludes gift certificate designs, so they come from
`GET /certificates` instead (`collectCertificateEntries`, `certificateSitemapEntries`): when there
are designs, `/certificates` plus each design page `/catalog/<slug>` (with its primary photo, no
`lastmod` — the public response carries no modification date) are listed. With no designs, or
when that call fails, the sitemap has none of these entries, and the failure does not fail the
sitemap. Cached for an hour at the edge (`s-maxage=3600`), the same staleness the
catalogue's ISR already accepts.

Two decisions worth keeping:

- **`<lastmod>` on products only, from the database.** It is the product's `updatedAt`, which
  the public product response now carries; a build date or "today" would be a fabrication, and
  Google stops trusting `lastmod` across the whole file once it catches one. The home page and
  the catalogue have no honest modification date of their own — both are assembled out of the
  whole catalogue — so they carry no tag. `/privacy` and the trust pages carry none either: a static page
  has no machine-readable modification date, and the build date would be a fabrication. `<changefreq>` and `<priority>` are never written:
  Google has ignored them since 2023.
- **API failure answers `503`, not a short sitemap.** A map missing half the catalogue reads
  as "those URLs are gone". A `503` with `Retry-After` is re-fetched; a truncated list is
  believed.

**Promotions** (`collectPromotionEntries`) come from the public `GET /promotions`, which returns
only what is running now, so a page that answers 404 (not started, finished, switched off,
archived) is never in the map. They sit between the static entries and the products and carry
**no `<lastmod>`**: the public response has no honest modification date. Unlike the catalogue,
a failure of that list does **not** return `503` — promotions are a temporary extra, and a
crawler that misses them once simply re-reads the map in an hour; a short map costs nothing,
because nothing was ever "removed from" it as far as a crawler can tell.

**Images.** The `urlset` declares Google's image namespace
(`xmlns:image="http://www.google.com/schemas/sitemap-image/1.1"`), and every product with a
photo carries one `<image:image><image:loc>` — its **primary** photo, the one the card,
`og:image` and the first JSON-LD image already use (`SEO_PLAN.md`, 8.4: most visits arrive
through photo search). Only that one: the rest of the gallery is other angles of the same jar.
The URL is the API's absolute one (`PUBLIC_FILES_BASE_URL`, on the site's own host behind
the `/files/*` rewrite); a root-relative one would be completed with the site URL. No
`<image:title>`/`<image:caption>`: Google stopped reading them in 2022. The XML is built by
the pure `buildSitemap` in `src/utils/sitemap.ts`, tested in `sitemap.test.ts`.

**Brand pages** (`collectBrandEntries`, filtered by `brandSitemapEntries`) come from
`GET /brand-pages`, and only those that are indexable — the owner's text and at least two
products — are listed; a `noindex` page in the map would contradict itself. No `<lastmod>`: the
public response has no modification date. Like promotions, a failure of that list leaves them
out rather than returning `503`.

**Category pages** (`collectCategoryEntries`, `categorySitemapPaths` in
`src/utils/categoryPages.ts`) are listed when indexable — at least two live products, a
section counting its subcategories'. The counts come from the same product walk that lists the
products (each product carries its `categoryId`), so the map makes one extra request, `GET
/categories`, not one per category. No `<lastmod>`; a failure of the category list leaves them
out, like brands.

A product missing from the current buying round stays in the map: its page is alive and
answers 200, and striking the URL out would tell the crawler it is gone. Only withdrawn
products leave, because they have left the catalogue itself.

## llms.txt

`apps/website/src/pages/llms.txt.ts` (`SEO_PLAN.md`, 9.5) — a short Markdown file for AI
systems, following the llms.txt convention (llmstxt.org): one `# Sululu` H1, a one-line `>`
summary, then `##` sections — how to order and pay, delivery and returns, origin, contacts,
the main pages — and, when the API answers, the **indexable** brand pages, the same filter
the sitemap uses (`isListedBrandIndexable`). Every link is absolute
(`NEXT_PUBLIC_SITE_URL`): the file is read away from the site.

It is a route like the sitemap, not a file in `public/`: the pure `buildLlmsTxt` in
`src/utils/llmsTxt.ts` takes the short facts (where, how long, delivery cost, payment, how to
order, confirmation, returns, the barcode line) from `src/utils/shopFacts.ts`, the page
descriptions from `infoPages.ts`, Instagram and the bot from `contacts.ts` (no bot username in
the environment, no bot line), and the brand list from the API, so that part
follows the site by themselves. A few sentences are **repeated by hand**, as on `/delivery` and
`/about`: delivery to the regions and Kazakhstan through intermediaries, the cost depending on
the address, pickup by arrangement, and Korean brands coming straight from Korea. When one of
those facts changes, edit `llmsTxt.ts` together with the pages (the list is in "Trust pages").
The file states nothing beyond the owner's facts — no delivery price, no phone, and «напрямую
из Кореи» only about Korean brands — and `llmsTxt.test.ts` holds it to the checkable part of
that: no long dash, no phone-like number, no forbidden price claim, every link absolute,
Kazakhstan present.

When the certificate storefront is on (`GET /certificates` answers with at least one design) the
«Страницы» section gains one line for `/certificates`; off, or on any failure, there is no line
(`hasCertificates` in `buildLlmsTxt`).

Served as `text/plain; charset=utf-8` (what the convention's adopters serve; a browser shows
it instead of downloading it), cached like the sitemap (`s-maxage=3600`). A failing brand
list leaves that section out; there is no `503`, because the rest of the file needs
no API. robots.txt does not block it, and `robotsTxt.test.ts` lists it among the public paths.
The major AI systems do not officially read llms.txt; it is cheap, and that is the whole case
for it.

## Metadata

`apps/website/src/components/PageMeta.tsx` renders the tags: `SiteMeta` in `_app` carries the
constant part, `PageMeta` overrides per page by `key`. The `og:image` rule is in
[frontend.md](frontend.md#link-previews-and-icons).

The **copy** lives apart from both, in `apps/website/src/utils/seo.ts`, because every page
type shares the same formulas and the same length budget. Brand pages keep their copy in
`src/utils/brandPages.ts` and category pages in `src/utils/categoryPages.ts` (pure, like
`promotionSeo.ts` and `infoPages.ts`) under the same budget.

`<link rel="canonical">` comes free with `PageMeta`: it is built from the same `path` prop as
`og:url`, so the two can never disagree, and every public page is self-canonical. `path` is a
**path**, never a query string — the catalogue's `?brand=`, `?q=`, `?sort=` and `?page=`
select a view on the client out of one and the same static HTML, so `/catalog` is the honest
canonical for all of them. A lone `?category=<slug>` never gets that far — the server
308-redirects it to its category page (see "Category pages"). Absolute URLs come from `NEXT_PUBLIC_SITE_URL`, which is what Next
would otherwise call `metadataBase`.

A product title is `{name}, {volume} - {price}, купить в Бишкеке | Sululu` (`SEO_PLAN.md`,
8.1). `{name}` is the product's **search name** (`searchName`, the owner's short name such as
"Тонер B:Lab 9:1 Perfect Balance") when it has one, otherwise brand and name as before;
`{price}` is `2 240 сом`, or `от 1 500 сом` when the variants cost different amounts
(`hasPriceRange`). The volume is added only to the brand-and-name form: the
owner writes the short name, and puts a volume in it if it matters.

The title is assembled from a ladder of variants, longest first, and the first one fitting 60
characters wins; what drops off, in order, is the shop name, then the volume, then
"купить в Бишкеке". **The price drops last — in fact never**: it is the most frequent question
in Search Console (`SEO_AUDIT.md`, A.4 and A.8), and the old ladder, which dropped it before
the city, left it out of nearly every product title because Korean names eat the budget on
their own. The product's name is never cut either, so a long name without a search name ends
as `{name} - {price}`, often past 60 characters. That is deliberate: a search engine
truncates the tail of a long title but still reads all of it, whereas a name chopped mid-word
is wrong in the result list itself. The search name is what fixes it — up to about 45
characters the price is visible, up to about 30 "купить в Бишкеке" fits too; the admin form
says so, and the schema caps it at 60.

Descriptions are `{brand} {name} по выгодной цене - {price}.`, then the first sentence of the
product's `description` if the owner wrote one, then the delivery line («Доставка по Бишкеку,
Кыргызстану и в Казахстан.», Kazakhstan named since 8.5 — a fifth of the impressions come from
there; the older «заявка через Telegram» was dropped, since the request is made on the site and
only the confirmation and the bill come through Telegram) — value first, because
the tail is what gets cut. The delivery line is appended only when it fits whole: half of it
reads worse than none of it. When the owner's description **already starts with the
product's name** — the full one, the one without the brand, or the search name, compared
case-insensitively with punctuation and `ё` folded away and on a whole-word boundary — the
opening becomes `Выгодная цена - {price}.` instead, and the name arrives in the next sentence
from the description itself; repeated, a long name used to take half of the 160 characters.
That sentence is looked for only after the matched name, so a period inside the name
("Dr. Althea 345 Relief Cream") does not end it early and cut the name off. When only the
brandless name matched, the brand would vanish from the snippet, so the opening keeps it:
`{brand} по выгодной цене - {price}.`. The formulas are tested in `src/utils/seo.test.ts`.

Nothing in these formulas is invented. A product with no description simply gets a shorter
one, built from brand, name and price. Filling `description` for the catalogue is the owner's
task and the single biggest lever left (`SEO_PLAN.md`, phase 4).

The gift certificate list `/certificates` is a public static page (ISR, 60 seconds) with fixed
copy in `pages/certificates.tsx`: title «Подарочные сертификаты Sululu - купить в Бишкеке» (48
characters, no price: the page has several face values), a 152-character description that says
what the visitor does (pick a face value, send a request, pay by transfer, get the code in the
bot and forward it), and the usual self-`canonical` and `og:*` from `PageMeta` with the site
image. Its structured data is `BreadcrumbList` plus an `ItemList` of the designs
(`certificateListLd`: addresses and names only, no prices, like `productListLd`); each design's
page carries the `Product` with the offers (`certificateLd`). A list of designs is not a page of
one product, so it deliberately carries no `Offer`, no rating and no review.

A gift-certificate design page has its own, shorter formulas (`certificateTitle` and
`certificateDescription` in `src/utils/certificatePages.ts`). The title is
`{name} - подарочный сертификат | Sululu`, fitted to 60 characters by a ladder: the
`| Sululu` suffix goes first and the name is never cut. The words «подарочный сертификат»
are not appended when the name already contains «сертификат». The name is the product's
`searchName` when the owner set one. The description is `{name}: подарочный сертификат
Sululu, {price}.` (`{name} от Sululu, {price}.` when the name already contains «сертификат»), where the price reads «от …» when there are several face values; the
payment-and-Telegram tail is added only when the whole text fits in 160 characters,
otherwise the head alone is clamped at a word boundary. The `Product` node's `description` falls back to the same text when the owner wrote none. Tested in `certificatePages.test.ts`.

`description` is plain text even though the owner writes it with formatting: the API derives
it from the editor's HTML on save, one line per paragraph, heading or list item
([domain.md](domain.md#a-description-has-two-forms)). So neither the meta tag nor the
JSON-LD ever sees markup. The first-sentence rule splits on sentence punctuation, not on
lines, so a description that _opens_ with a subheading or a list folds its first line into
the sentence after it.

One claim in the copy is a fact about the catalogue, not a slogan, and stops being true if the
catalogue changes: that the four sections are face care, hair care, sets and gadgets. The copy
used to call the whole catalogue Korean; it no longer does, because the range isn't only Korean
any more.

### Trust pages

`/delivery` («Доставка и оплата»), `/about` («О магазине») and `/contacts` («Контакты») are
plain SSG pages (`SEO_PLAN.md`, phase 5), built on the `InfoTemplate` widget through
`components/InfoPage.tsx`, which renders `PageMeta`, the visible `Breadcrumbs` and their
`BreadcrumbList` (Главная > the page) from one array. Path, `h1`, `<title>` and description
live in `src/utils/infoPages.ts` — pure, like `promotionSeo.ts`, so the sitemap and
`infoPages.test.ts` read it without mocks; the test holds every title to 60 characters and
every description to 140–160. The footer links all three on every page (column
«Покупателям», from the same `INFO_PAGES`), and the footer note and the home page's CTA note
(`components/DeliveryNote.tsx`) link «Доставка - по Бишкеку, регионам и в Казахстан» to
`/delivery`.

The short facts in the pages' summaries live once in `src/utils/shopFacts.ts` (pure, tested in
`shopFacts.test.ts`), and the same fragments build the **«Коротко о покупке» block on every
product page** (`SEO_PLAN.md`, 8.5): four lines, identical for all products, each label a link
to the section that explains it —

| Line         | Says                                                                                                                                            | Links to            |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- | ------------------- |
| Доставка     | Bishkek, regions of Kyrgyzstan and Kazakhstan, up to 5 working days, cost agreed separately; returns only for defects, within 3 days of receipt | `/delivery`         |
| Оплата       | after the request is confirmed, by card transfer (О!Деньги, Бакай Банк, MBank, Simbank)                                                         | `/delivery#payment` |
| Как заказать | a request on the site while the round is open; confirmation and bill in Telegram                                                                | `/about#cycle`      |
| Проверка     | the barcode on the package lets you check the producer and the country                                                                          | `/about#barcode`    |

There is deliberately **no origin line**. «Напрямую из Кореи» is true only of Korean brands,
and the catalogue does not know a brand's country, so on a Bioderma page such a line would
read as a claim about Bioderma; the barcode line is true for every product and sits one screen
above «Откуда товар» on `/about`. The block is the `PurchaseFacts` molecule, rendered with the page (ISR), so it is in the HTML. It
sits **last on the page, under the «Похожие товары» shelf** (since 10.12.2026; before that it
was under the buy buttons): the product and the shelves are what the visitor came for, the
purchase facts are reference for whoever reads on. `ProductDetails` still has the
`purchaseFacts` slot, but the site no longer fills it.

The returns clause rides on the delivery line (`RETURN_POLICY`, 8.6) rather than a fifth line:
the block stays at four, `/delivery` explains returns under `#returns`, and without it the
`MerchantReturnPolicy` markup (see "Structured data") would state something the product page
does not show. `RETURN_DAYS` is the one number both the text and the markup read, and
`RETURN_POLICY` is the one wording the card and the `/delivery` summary share: the customer
**reports** the defect within the window («сообщите о нём в течение 3 дней»), as the owner put it.

**A quotable sentence on every product page** (`SEO_PLAN.md`, 9.3). Search snippets and AI
answers lift one or two sentences from a page, so the product page carries one that stands on
its own, right under the description, in the smallest muted type (to the eye it repeats the
name and price above; it stays visible, since text hidden from visitors reads as spam to search
engines): «{brand} {name} ({Russian spellings}) - {category}, {volume}. Цена в
Sululu - {price}, доставка по Бишкеку, регионам Кыргызстана и в Казахстан.»
`productSummary` in `src/utils/productSummary.ts` (pure, tested in `productSummary.test.ts`)
builds it from fields only, and every part without data is left out rather than filled in:

- brand and name are `productFullName`, as in the markup; the parenthesis is the
  `productAltNames` list, the only place the page shows the Russian spellings, and absent when
  there are none;
- "what it is" is the product's **subcategory name** as the owner wrote it («Тонер», «Крем»;
  lower-cased unless it is an abbreviation like «SPF» or «BB крем»). The catalogue has no
  product-type field, so nothing is guessed from the name. Only a category with a parent section
  counts: sections and top-level categories («Уход за лицом», «Гаджеты», «Наборы косметики»,
  «Anti-age») name a shelf, not the product, and «X - гаджеты» says nothing. A product outside a
  subcategory, or a subcategory the name already contains («…лосьон для тела» in «Лосьон»), gets
  no such part;
- the volume appears only when the product has a single one;
- the price is the product's `priceCents` — the cheapest variant — with «от» when the variants
  cost different amounts: the rule of `productTitle`, and the lowest of the `ProductGroup`
  variant prices in the markup. It does not follow the variant selector: the sentence is in the
  server HTML, and the chosen variant exists only after hydration;
- a product out of every round (`inStock` false) gets «(сейчас товара нет в сборе)», the
  wording of the note under its buttons, so the quote does not read as "on sale now". Whether
  a round is open is not in the sentence: it changes without regenerating the page, and the
  catalogue price does not depend on it;
- the delivery tail is `DELIVERY_ROUTE` from `shopFacts.ts` — no delivery price (there is none)
  and no time (it counts from the round's close and does not fit the sentence).

With neither category nor volume the two halves join with a colon into one sentence. It is
passed to `ProductDetails` as the `summary` string, rendered as the smallest muted text under the
owner's description: the H1 and the price sit above it, so to the eye it is a recap, but it
stays visible text — hidden text is what search engines penalise, and the `alternateName`
markup relies on it (see "Russian spellings").

**The home FAQ** (`src/utils/homeFaq.ts`, `HOME_FAQ`) answers the questions Search Console
shows people asking — «Это оригинал?», «Сколько стоит доставка?», «Доставляете ли в
Казахстан?», «Как оплатить?» — only from the owner's facts and with the `shopFacts.ts`
fragments: Korean brands come straight from Korea plus the barcode line (nothing about other
brands, no promise to spot fakes); delivery cost agreed separately and depending on the
address, up to 5 working days from the round's close; Kazakhstan through intermediary
couriers; card transfer to the four banks after confirmation, the bill and the receipt in the
bot. Each links to `/delivery` (or `#payment`) or `/about#origin`. «Как оплатить?» replaced the
older «Почему нельзя оплатить на сайте?», so payment is answered once. Only the two delivery
questions mention delivery: «Из чего складывается цена?» names the item's cost and
**logistics** (bringing the goods in), not «доставка», which would read as the customer's
delivery being both in the price and agreed separately; a test keeps «доставк» out of every
other answer. `homeFaq.test.ts` also checks that the `FAQPage` answers equal the visible text with the link label in place of
`{link}`. The accordion unmounts a collapsed answer, so the answers reach the server HTML only
through the `FAQPage` markup; the questions are in the HTML, the answers appear on click.

**Every claim on these pages comes from the owner's facts table** in `SEO_PLAN.md`, section 6
(«Факты владельца (08.12.2026)»), or from how the shop actually works (`domain.md`: the
buying round, the bill and the receipt in the bot). So: delivery to Bishkek, the regions of
Kyrgyzstan and Kazakhstan (the last two through intermediary couriers), up to 5 working days
from the close of the round, the cost "agreed separately, depends on the address" — **no
number**, because there is none — pickup by arrangement, transfer to a card (О!Деньги, Бакай
Банк, MBank, Simbank), returns only for defects reported within 3 days. `/about` says Korean
brands come straight from Korea and says **nothing** about where the other brands come from;
the barcode line is the owner's soft wording (the barcode lets you check the producer and the
country) and promises nothing about spotting fakes. There is no biography, founding year,
team or warehouse. `/contacts` lists the Instagram and the bot — no phone, no address, and
therefore no `LocalBusiness`/`PostalAddress` markup. The bot's name comes from
`NEXT_PUBLIC_TELEGRAM_BOT_USERNAME` (`telegramBotUrl` in `utils/contacts.ts`), as everywhere
else. When the facts change, the table in the plan, `utils/shopFacts.ts`, the pages' prose, the
meta descriptions in `utils/infoPages.ts`, `DeliveryNote`, the home FAQ answers in
`utils/homeFaq.ts` and the hand-written lines of `/llms.txt` (`utils/llmsTxt.ts`, see
"llms.txt") change together.

### Promotion pages

`/promotions/[slug]` is self-canonical like every public page. The `<title>` is «<название> -
акция Sululu»; the description is the owner's text with the tags stripped (block ends become
spaces) and cut to 160 characters at a word boundary, and without any text it is the title
and the end date — nothing is invented (`utils/promotionSeo.ts`, the only copy of these
formulas, kept apart from `seo.ts` so it stays pure and tested). The preview image is the
desktop banner, otherwise the mobile one, and no image when there is no banner. The page emits
a `BreadcrumbList` (Главная > Каталог > the promotion), built from the same array as the
visible `Breadcrumbs`; there is no `Offer`/`Event` markup, since a promotion's terms are not
a product price. A promotion that stops running becomes a 404 as soon as the admin's save
triggers revalidation (`/api/revalidate`), not after the 60-second backstop. See
[frontend.md](frontend.md#promotions).

## Structured data (JSON-LD)

Nodes are built in `apps/website/src/utils/jsonLd.ts` and rendered by
`apps/website/src/components/JsonLd.tsx`, one `<script type="application/ld+json">` per node,
in the body rather than through `next/head` — a crawler reads the block anywhere in the
document, and `next/head` would only add its key-based deduplication to the picture. CSP does
not apply: `ld+json` is a data block, the browser never executes it.

What each page carries:

| Page                               | Nodes                                                                                                                                               |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| every page (`_app`)                | `OnlineStore`: `logo`/`image`, `sameAs` to the Instagram and the bot, `hasMerchantReturnPolicy`                                                     |
| `/`                                | `FAQPage`, built from the same `HOME_FAQ` array that renders the section                                                                            |
| `/catalog`                         | `ItemList` of the products currently on screen                                                                                                      |
| `/catalog/[slug]`                  | `Product` + `Offer`, or `ProductGroup` + `hasVariant`; `BreadcrumbList`                                                                             |
| `/catalog/[slug]` (a gift design)  | `Product` (no brand, GTIN, size or colour) + `Offer`/`AggregateOffer` (`certificateLd`); `BreadcrumbList` Главная > Подарочные сертификаты > design |
| `/certificates`                    | `BreadcrumbList` + `ItemList` of the designs (`certificateListLd`), no prices                                                                       |
| `/catalog/category/[slug]`         | `BreadcrumbList` + `ItemList` of the category's products                                                                                            |
| `/brands`, `/brands/[slug]`        | `BreadcrumbList` (+ `ItemList` of the brand's products on a brand page)                                                                             |
| `/promotions/[slug]`               | `BreadcrumbList`                                                                                                                                    |
| `/delivery`, `/about`, `/contacts` | `BreadcrumbList` (Главная > the page)                                                                                                               |

The rule the whole file is written around: **markup states only what the same page shows a
visitor.** So there is no `aggregateRating` or `review` (the shop has no real reviews), no
`shippingDetails` (there is no delivery price; see below), and no
`BreadcrumbList` on the catalogue, which draws no breadcrumb trail. The product page builds
one array and feeds it to both the visible `Breadcrumbs` and the markup, because two copies
drift apart at the first edit; the FAQ nodes take the page's own array for the same reason,
reproducing the `{link}` substitution `FaqAccordion` performs so the answer text matches what
is rendered word for word.

Details that are decisions, not accidents:

- **Out of stock is `PreOrder`, not `OutOfStock`.** For this shop a product is not sold out,
  it is outside the current buying round, and the page says so and invites the visitor to the
  next one.
- **The price is in som, not cents.** The database and API keep integer `*_cents`; `Offer`
  wants the unit amount, and `priceUnits` converts, dropping `.00`.
- **A product sold in several variants is a `ProductGroup`** (`SEO_PLAN.md`, 8.4), the shape
  Google documents for variants in its merchant-listing structured data: `productGroupID`
  (the product id), `variesBy` (`https://schema.org/size` when there are several volumes,
  `https://schema.org/color` when there are several shades) and `hasVariant`, one `Product`
  per variant with its own name ("…, 50 мл, 05 Rose"), `sku` (the variant id), barcode,
  `size`, `color`, first photo (`imagesForVariant`, the gallery's own rule) and `Offer` —
  price, availability, seller. This replaced the `AggregateOffer` with a price range the page
  used to carry: a range has no single item for a barcode to belong to, and Google's
  variant docs do not use it. It applies to every product with more than one variant, a
  lipstick in ten shades at one price included. A product in a single variant stays a
  `Product` with one `Offer`, its barcode on the `Product`.
- **Every variant has its own URL**, `/catalog/<slug>?variant=<id>` (`variantUrl`), which the
  `Offer` carries. Google requires that for variants on one page: the URL must open the page
  on that variant, with its price, stock and photos. `pages/catalog/[slug].tsx` reads
  `?variant=` from `router.query` (after hydration — the page is static, so the first frame is
  the default variant) and writes the visitor's choice back with a shallow `router.replace`,
  so a shared link keeps the shade. The canonical URL stays the bare path, as Google asks for
  the group. Every variant's price is visible on the page through the selector.
- **A shade is `color`, except a scent.** A product whose shades are called "Аромат"
  (`shadeLabel: 'SCENT'`) gets neither `color` nor `variesBy` color — a scent is not a colour,
  and schema.org has no property for it; its variants differ by name. The `<title>` and the
  meta description still say "от" when the variants cost different amounts, and carry the
  volumes ("30 / 50 мл") in place of the single one such a product no longer has.
- **The barcode (`gtin`) is written only when filled**, under the property its length names:
  `gtin13` for an EAN-13, `gtin8`, `gtin12`, `gtin14` (`gtinProperty` in
  `packages/widgets/src/utils/gtin.ts`; the generic `gtin` would only appear for a length the
  API never stores). It sits on the variant's `Product` (or on the single `Product`), never on
  an `Offer`. It is not shown on the page — it identifies the item rather than describing
  it, the same way `sku` does — and it is the strongest key Google has for matching our
  page to the photo in Lens and to the same item elsewhere (`SEO_AUDIT.md`, A.7). Filling it
  is the owner's job, starting with the top products of `SEO_AUDIT.md`, A.4.
- **The store node has an `@id`** (`<siteUrl>/#store`), and each `Offer` refers to it instead
  of repeating the organisation — one seller entity across the whole site.
- **The return policy is defined once, on the store** (`SEO_PLAN.md`, 8.6):
  `OnlineStore.hasMerchantReturnPolicy`, not a copy inside every `Offer`. Google documents an
  organization-level `MerchantReturnPolicy` for a policy that covers all products, uses it for
  merchant listings when the product has none of its own, and keeps the `Offer`-level one for
  exceptions — and a `ProductGroup` of ten shades would otherwise carry ten identical copies.
  The store node is on every page, product pages included. It says exactly the owner's facts:
  `applicableCountry` KG and KZ,
  `MerchantReturnFiniteReturnWindow` with `merchantReturnDays` 3 (`RETURN_DAYS` in
  `shopFacts.ts`, the same number the page prints), and `merchantReturnLink` to
  `/delivery#returns`. "Only for defects" has no schema.org value, so the link carries it; and
  nothing the owner did not say is claimed — no `returnFees` (free or not is unknown), no
  `refundType` (money or exchange is unknown), no `returnMethod`, no `itemCondition`
  (`DamagedCondition` means damaged, not defective, and would read as a condition on the item),
  no `returnPolicyCountry` (where a returned item goes is not in the owner's facts — a defect
  reported from Kazakhstan might be refunded without shipping anything back; if the owner
  confirms returns go to the shop in Kyrgyzstan, add `returnPolicyCountry: 'KG'`).
  The product page shows the clause in «Коротко о покупке» (see "Trust pages").
- **No shipping markup at all, on purpose.** Google's `OfferShippingDetails` (the `Offer`'s
  `shippingDetails`) requires `shippingRate` with a `value` or `maxValue`, and the owner has no
  delivery price — "agreed separately, depends on the address". `0` would mean free shipping,
  and an invented number is worse. The organization-level shipping policy
  (`OnlineStore.hasShippingService` → `ShippingService` → `ShippingConditions`) does not
  formally require a rate, but without one it would say only "ships to KG and KZ", and the one
  time fact, "up to 5 working days **from the close of the buying round**", does not fit
  `handlingTime`/`transitTime`, which count from the order. To add it the owner needs to give a
  price per zone — Bishkek, the regions of Kyrgyzstan, Kazakhstan — fixed or at least a
  maximum (`maxValue`); the time can then go in as transit time from the round's close with
  handling left out, after checking it in the Rich Results Test.
- **The `Product` description** is the owner's text when it exists, otherwise the same string
  `<meta name="description">` gets: brand, name, price. Nothing is invented either way.
- **`logo` is not the favicon.** The `OnlineStore` node points at `/logo.png` (180×180, over
  Google's 112px floor), which feeds the organisation's card — not the small icon beside a
  result. That one Google fetches from `favicon.ico` when it crawls the home page, and no
  markup can hand it over; a stale index simply keeps the grey globe until the next crawl.
- **`alternateName` only where the page shows it.** The `Product` node carries the product's
  "как ещё называют" (`altNames`), its `Brand` node the brand's Russian spellings from the
  directory; both appear only when non-empty, and both are exactly what the visible sentence
  under the description says (see "Russian spellings" below). Nothing goes into `keywords` or hidden text.
- **The primary photo is sorted first** in `image[]`, so the crawler's preferred image is the
  one the catalogue and `og:image` already show.

Verify with Google's Rich Results Test after any change here; the nodes are readable straight
out of `curl <url> | grep ld+json`.

## Photos and alt text

The main way people reach the shop is a photo search (`SEO_AUDIT.md`, A.3), and Google knows
about a photo only what sits next to it. So:

- **`alt` names the product** (`productImageAlt` in `packages/widgets/src/utils/imageAlt.ts`):
  "{brand} {name}", the brand left out when the name already starts with it, plus the shade
  and/or volume when the photo's tags (`docs/domain.md`) meet in **exactly one** variant —
  "Lulu Velvet Lipstick, 05 Rose", "Lulu Serum, 50 мл". An untagged photo, or one of two
  shades, gets brand and name alone. Never the description. Used by the product gallery, the
  catalogue card and `og:image:alt`, so all three say the same.
- **The owner's own alt wins.** The gallery dialog has an alt field per photo; when it is
  filled, it is used as is ("Текстура на руке" says more than any formula). The code never
  put the description into `alt` — the fallback used to be the bare product name — so if a
  live page shows description text there, it is an alt the owner typed, and clearing it
  hands the photo to the formula.
- **Size.** Uploads are re-encoded once to WebP and scaled down to **2000 px** on the long
  side (`catalog/image_compression.py`), never up. The URL in the JSON-LD, `og:image` and the
  sitemap is that stored file itself (`PUBLIC_FILES_BASE_URL/<key>`), not a `next/image`
  resize, so a photo uploaded at 1200 px or more is served at 1200 px or more. A smaller
  upload stays smaller: nothing in the code can enlarge it, and the fix is re-uploading a
  bigger photo.
- **`/files/*` is not disallowed** in `robots.txt`: photos are crawlable, which Lens needs.

## Russian spellings

People search Latin brands in Cyrillic — "б лаб тонер", "пом 7", "доктор алтея" — and the
pages used to carry only the Latin name (`SEO_AUDIT.md`, A.4; `SEO_PLAN.md`, 8.2). Two lists
feed one answer:

- the brand's `altNames` in the brand directory ("Б Лаб", "Би Лаб" for B:Lab), edited on
  `/admin/brands` ([domain.md](domain.md#brands-live-in-a-directory));
- the product's own `altNames`, "как ещё называют" ("тонер 9:1"), up to three, in the product
  form and the import.

The product page shows them **in the parenthesis of the sentence under the description**
(`productSummary`, above), brand first, joined with " / " and de-duplicated ignoring case
(`productAltNames` in `packages/widgets/src/utils/altNames.ts`). No spellings, no parenthesis.
There is no separate line under the H1: the owner found it distracting (15.12.2026). The
sentence is therefore what keeps `alternateName` honest — drop the parenthesis and the markup
has to go with it.
The same two lists become `alternateName` on `Product` and on its `Brand` in the JSON-LD. They
are deliberately **not** in `<meta name="keywords">` (ignored by Google) and never hidden
(penalised); they are not in the `<title>` or the description either, which `searchName`
already shapes (8.1).

Nothing is filled in by code: only spellings that actually occur in Search Console or in
customers' questions belong there, and the owner enters them (plan rule 2).

The brand directory also gives every brand a slug (`b-lab`, `dr-althea`, `pom7`), and keeps
former slugs; the brand pages are built on them (see "Brand pages"), where the same Russian
spellings are a small visible line at the bottom. The catalogue's
`?brand=` filter keeps taking the brand's **name** (the links on the home page and in the
search dropdown use it, and old URLs must keep working); it also accepts the slug, a former
name or a Russian spelling, all resolved to the same brand on the API.

## Brand pages

`SEO_PLAN.md`, 3.2, the minimal version. `/brands` lists every brand with at least one live
product, alphabetically, each with its product count (`BrandIndex`); the Russian spellings are
on the brands' own pages.
`/brands/<slug>` shows:

- the H1 «{Бренд} в Бишкеке»;
- the owner's text about the brand (`brands.description`), as plain paragraphs. **Code never
  writes it** (plan rule 2): the owner fills it on `/admin/brands`;
- every live product of the brand in the catalogue's card grid;
- «Коротко о покупке» (`BRAND_PURCHASE_FACTS`): how ordering by buying round works, prices
  called «выгодные» with the reason (bought together for the round) and **no comparison** with
  other shops, delivery including Kazakhstan, payment. No origin line: the catalogue does not
  know a brand's country, and «напрямую из Кореи» is true only of Korean brands;
- the Russian spellings as the last, smallest line — «B:Lab (Б Лаб, Би Лаб)» — when the brand
  has any: out of the shopper's way, but visible, never hidden;
- breadcrumbs «Главная / Бренды / {Бренд}» with `BreadcrumbList`, and an `ItemList` of the
  products (`productListLd`). The hub has breadcrumbs and `BreadcrumbList` too.

**Indexing rule.** A brand page is indexable only when the brand has the owner's text **and**
at least two live products (`isBrandIndexable`, `MIN_INDEXABLE_PRODUCTS`). Otherwise it renders
`<meta name="robots" content="noindex, follow">` (`PageMeta`'s `isNoindex`) — open to people
and to the crawler's link-following, out of the results until it says something a product page
does not — and stays out of the sitemap. The hub is always indexable. A brand whose products
are all withdrawn has no page (404) and is not on the hub.

**Meta.** Title `{brand} ({first Russian spelling}) в Бишкеке - купить | Sululu`, the ladder
dropping the shop name, then the spelling, then «купить» to fit 60 characters. Description
`{brand} ({spellings}) в Бишкеке по выгодным ценам: {N товаров} в каталоге.` plus the order
line and the delivery route, the first variant that fits 160 (tested to land in 140–160 for
the Search Console brands in `brandPages.test.ts`).

**Addresses.** A brand slug changed on `/admin/brands` stays in `former_slugs`; the API answers
it with `404 brand_moved` and the current slug, and the page redirects permanently (308), the
same mechanism as renamed products below. A merge moves the merged brand's slugs to the target,
so its old page redirects to the target's.

**Links in.** The brand badge above a product's H1 links the brand page, and so does the
«Другие товары {Бренд}» shelf under the product (see "Product page: breadcrumbs and shelves");
the footer's «Магазин» column links `/brands` — the least intrusive place, since the header
keeps its three main sections and the catalogue's brand filter stays a filter.

## Category pages

`SEO_PLAN.md`, 3.1. Every category has a static page (ISR, `fallback: 'blocking'`,
`revalidate: 60`, like brand pages) at **`/catalog/category/<slug>`**
(`pages/catalog/category/[slug].tsx`, helpers in `src/utils/categoryPages.ts`).

**Why not `/catalog/<slug>`, as the plan asks.** That segment already belongs to products, and
the API does not keep slugs unique across products and categories: a category named like a
product would silently shadow it (or the other way round), and nothing would warn. One segment
deeper never collides with a product, stays under `/catalog` (the address reads like the
breadcrumbs), and needs no new uniqueness rule in the API. Slugs are the existing ones; nothing
was renamed.

What a page shows:

- the H1 is the category's name as the owner wrote it. Not «{Категория} в Бишкеке», as on
  brand pages: the names are product types in the singular («Крем», «Тонер», «Сыворотка»),
  and «Крем в Бишкеке» reads like one jar. The city is in the title and the description;
- breadcrumbs «Главная / Каталог / {Раздел} / {Подкатегория}» (the section level only for a
  subcategory) with `BreadcrumbList`, built from one array; an `ItemList` of the products;
- a subcategory has its own flat URL by its own slug. A **section** shows its own products and
  its subcategories' — exactly what `?category=<section>` has always returned — and links each
  subcategory that has products (the `CategoryTiles` chips of the home page);
- **every** product of the category on one page, in the catalogue's card grid, capped at 300
  like brand pages. There is no pagination, so every product is linked from the static HTML
  and there are no `?page=` variants needing a canonical. Descriptions are stripped from the
  page data (the grid does not show them); the largest section on the dev data, 61 products,
  is about 60 KB of `__NEXT_DATA__`;
- «Коротко о покупке» (`CATEGORY_PURCHASE_FACTS`, the same lines as `BRAND_PURCHASE_FACTS`):
  ordering by buying round, «выгодные» prices without comparison, delivery including
  Kazakhstan, payment. No origin line — a category mixes Korean and other brands;
- the owner's text (3.3), when there is one: `categories.description`, written in
  `/admin/categories` (edit a row, «Текст для страницы категории», up to 2000 characters),
  plain paragraphs split by a blank line, tidied like a brand's (`normalize_description`).
  It sits above the grid as paragraphs, like a brand's, and comes from
  `GET /categories/{slug}` — the public `GET /categories` list does not carry texts, since
  the home page and the catalogue put that list in their HTML. A 404 from that call (the
  site deployed a minute ahead of the API) renders the page without text, not a 404. The
  text does not affect indexing or the meta description; code never writes one.

The page takes no filters: any query string is ignored and the canonical is the clean path.

**Indexing rule.** Indexable with at least two live products, a section counting its
subcategories' (`isCategoryIndexable`, `MIN_INDEXABLE_CATEGORY_PRODUCTS`); otherwise `noindex,
follow` and out of the sitemap. Unlike brand pages, no text is required: a list of the toners
in stock answers «тонер Бишкек» by itself and no other page on the site gives that list,
whereas a brand query expects words about the brand, which the plan makes a condition. With one
product a category page would be a thin copy of that product's page, hence the same threshold
of two. An empty category answers 200 with the "tell us what you're looking for" form, not 404,
because the home page tiles link every section; an unknown slug is a 404.

**Meta.** Title `{name} ({section}) - купить в Бишкеке | Sululu`, the ladder dropping the shop
name, then the section, then «купить» to fit 60; the name is never cut. The section in
brackets is there because «Крем» alone is ambiguous (there is a «Крем для тела» too).
Description `{name} ({section}) в Бишкеке по выгодным ценам: {N товаров} в каталоге.` plus the
order line and the delivery route, the first variant fitting 160. The ladder keeps the floor by
construction (the full order-and-delivery tail alone is over 140, and a shorter variant is only
taken when the longer one overflowed 160), so `categoryPages.test.ts` checks the fixture
categories and, separately, every generated name of 1–49 characters with and without a
section; a name longer than about 49 characters would overflow 160 (today's longest is 22).

**The old `/catalog?category=<slug>`** — with `category` as its only parameter — is a **308 to
`/catalog/category/<slug>`**, sent by `apps/website/src/proxy.ts` (Next 16's renamed
middleware, matcher `/catalog` only) via `legacyCategoryRedirectPath`. A canonical alone could
not do it reliably: the catalogue is static and sees its query only after hydration, so the
server HTML says `/catalog` and a script-swapped canonical would disagree with it — Google may
then take either one or neither, and its guidance is not to change the canonical with
JavaScript. The redirect does not break the catalogue's filter: choosing a category there is a
shallow client-side navigation that never reaches the server, so the proxy only sees entry
requests (search results, bookmarks, old links) and `_next/data` fetches of a non-shallow
client navigation, which Next turns into a client-side redirect itself. A `next.config.js`
redirect was not used because Next appends the original query to the destination
(`…/tonery?category=tonery`). The proxy does not check the slug exists (that would be an API
call per request): an unknown slug lands on the category page's 404 instead of the empty
catalogue it used to show. A category below the indexing threshold is redirected all the
same — to a `noindex, follow` page; the old URL was never a page of its own (its canonical was
`/catalog`), so nothing indexable is lost.

`?category=` combined with any other parameter (brand, search, sort, page) stays a catalogue
view with the catalogue's canonical, `/catalog`, the same in the server HTML and after
hydration. Links that are plain category links now point at the pages — the section tiles on
the home page and the «Категории» group of the header search — while the catalogue's category
select stays a filter, like the brand select next to it; reloading a view the filter left at a
lone `?category=` lands on the category page.

**Addresses.** Categories have **no slug history**: a slug changed in `/admin/categories` turns
the old page into a 404 (the admin revalidates the old and the new path and both sections at
once). Building `former_slugs` for categories, as brands have, waits until it is needed —
change category slugs rarely.

**Links in.** Home page section tiles and the header search suggestions; on every product
page, the breadcrumbs (section and subcategory), the category badge above the H1 and the
«Похожие товары» shelf's link (see the next section).

## Product page: breadcrumbs and shelves

`SEO_PLAN.md`, 3.4. Helpers in `src/utils/productPages.ts`, the page is
`pages/catalog/[slug].tsx`.

**Breadcrumbs** are «Главная / Каталог / {Раздел} / {Подкатегория} / {Товар}», the category
levels linking the category pages — the same links `categoryBreadcrumbs` builds for the
category page itself, so the two trails agree. A product in a section with no subcategory has
one category level; a product with no category (or one that no longer exists) gets
«Главная / Каталог / {Товар}». One array (`productBreadcrumbs`) feeds the visible
`Breadcrumbs` and the `BreadcrumbList`.

**The brand is not in the trail**, although the plan's example puts it there («… / Уход за
лицом / Anua / товар»). Breadcrumbs state the site's hierarchy, and `/brands/anua` is not a
child of the «Уход за лицом» page: a product belongs to one category tree, and a brand cuts
across all of them. A `BreadcrumbList` with the brand inside the category chain would claim a
nesting no page on the site has (and a Google result would show it). The brand is linked from
the product in two other places instead: the badge above the H1 and the brand shelf below.

**Explicit category link.** The category badge above the H1 links the product's own category
page (`ProductDetails`'s `categoryHref`), next to the brand badge that already linked the brand.
The breadcrumbs make the link explicit too, but they sit above the gallery in small type; the
badge is where a reader looks for «what is this», and it costs nothing.

**Shelves under the product** (the `ProductShelf` widget — the catalogue's `ProductGrid` with a
section heading, so the cards are the same, actions included):

- «Другие товары {Бренд}» — up to four other live products of the brand, with «Все товары
  {Бренд}» to `/brands/<slug>`. Only for a product whose brand is in the directory
  (`brandInfo`): without a slug there is no page to link.
- «Похожие товары» — up to four from the product's own category (the subcategory; for a product
  filed straight under a section, the section with its subcategories, as the filter does),
  without the product itself and without anything already on the brand shelf, with «Все товары
  категории «{Категория}»» to the category page.

A shelf with nothing to show is not rendered — no heading over emptiness. Data comes in
`getStaticProps`, so the links are in the server HTML: two `GET /products` calls (`brand=<slug>`
and `category=<slug>`, `page_size=12`, the catalogue's default order — newest first), run in
parallel once the product is known. Twelve leaves room for the exclusions (the product and up
to four brand products) and for the shelf order: **in stock first, then the catalogue's
default order** (`shelfOrder`, a stable sort), so a shelf offers what can be bought in this
round, the result is deterministic for a given catalogue, and a large category's shelf shows
its newest arrivals rather than a fixed handful. "In stock first" applies to those twelve, not
to the whole category — the API has no stock-first order, and fetching whole categories for a
shelf of four was not worth it. A failed call leaves its shelf empty and the product page
alive. Shelf cards carry no descriptions and only the card's photo (`shelfProduct`), so eight
of them add a few kilobytes to `__NEXT_DATA__`.

**Freshness.** Saving a product revalidates its own page, not the shelves of the others that
show it: those follow on the 60-second `revalidate` backstop, the same as brand and category
pages after a product edit. Rebuilding every product of a brand on each save was not worth it
for a shelf.

## URLs that survive a buying round

The catalogue is rewritten before every buying round (сбор), and a product URL that
disappears takes every signal it collected with it. Three states, three answers:

| State                                                  | API                     | The page                                                                              |
| ------------------------------------------------------ | ----------------------- | ------------------------------------------------------------------------------------- |
| in the catalogue, not in this round (`inStock: false`) | 200                     | 200, "нет в сборе" plus the wishlist; `PreOrder` in the markup; stays in the sitemap  |
| withdrawn by the owner (soft-deleted)                  | 410 `product_gone`      | 307 to `/catalog`; out of the sitemap                                                 |
| renamed: a slug the product used to have               | 404 `product_moved`     | 308 (permanent) to `/catalog/<current slug>`; only the current slug is in the sitemap |
| never existed                                          | 404 `product_not_found` | 404                                                                                   |

The redirect is **temporary, not the 301 `SEO_PLAN.md` asks for**, and that is deliberate.
Withdrawal is reversible by design here: the xlsx import revives a product it meets again
(`apps/api/app/catalog/import_service.py`), and the admin has a restore button. A permanent
redirect is cached by browsers for as long as they feel like, so a product returning in the
next round would open as the catalogue for everyone who saw it withdrawn. The destination is
`/catalog` rather than the product's brand or category: the 410 carries no body, so the site
cannot tell which brand or category page to pick.

The 410 carries no body, so the site cannot pick a cleverer destination today — and should
not: the price and stock of a withdrawn product are nobody's business.

A **renamed** product is the opposite case, and gets the permanent redirect (`SEO_PLAN.md`,
8.3). Every admin rename leaves the old slug in `product_slug_history`; the API answers it
with `product_moved` and the current slug, and `getStaticProps` in `pages/catalog/[slug].tsx`
returns `redirect: { permanent: true }` — Next sends that as 308, which search engines treat
like 301. A chain of renames lands on the last slug in one hop, and a renamed product that is
later withdrawn answers `product_gone` behind every slug it ever had. The admin already
revalidates the slug a product had before an edit, so the old page turns into the redirect at
once. The rules for the table — a former slug is never live and never given to another
product — are in [backend.md](backend.md#product-slug-history).

Two consequences of the redirect being permanent:

- **Do not rename a product back and forth.** A browser that cached A → B and then meets
  B → A after a rename back loops until its cache is cleared. Taking back an old slug works on
  the server side (its history row goes away), but it should be rare.
- **Only renames from this change on are recorded.** Slugs changed earlier left no trace and
  still 404, unless a row is added by hand.

What `SEO_PLAN.md` asks for here and the shop cannot honestly do yet:

- **The date of the next round.** The API only knows the _active_ cycle; there is no upcoming
  one to name, and inventing a date is worse than omitting it.
- **A "notify me when it is back" button.** There is no per-product subscription in the
  backend. What does exist is the announcement every linked customer gets when a round opens
  (`notify_cycle_opened`), and the wishlist sitting next to the button — which is what the
  page now says, in those words.

## IndexNow

`apps/api/app/catalog/indexnow.py` (`SEO_PLAN.md` 9.2). When a product is created, edited,
withdrawn or restored in the admin, or a price list touches it, the API tells IndexNow its
address — one POST to `api.indexnow.org`, which passes it on to every participating engine
(Bing, Yandex, Seznam, Naver). Bing is the one that matters: ChatGPT search and Copilot answer
from its index, and without a ping a new product waits weeks for the next crawl.

- **What is sent.** Absolute `https://<site>/catalog/<slug>` URLs. A renamed product goes at
  both addresses (the old one now answers with the 301, see "URLs that survive a buying
  round"); a withdrawn one too, since the protocol is for removed pages as well. An import
  sends every product the file created or updated, once each. Brands, categories and photos
  send nothing. Gift certificate designs are announced like goods: the admin create, archive,
  restore and update of a design send its `/catalog/<slug>` address (both addresses on a rename).
- **When.** A background task after the commit, like the Telegram notices: the page must
  already say the new thing when the engine comes to look. A failure (engine down, `403`,
  `429`) is a warning in the API log and nothing else — the owner's save never fails over it.
- **Where from.** Only `ENVIRONMENT=production` with a public `https://` `WEBSITE_BASE_URL`;
  development and tests never submit. `INDEXNOW_ENABLED=false` turns it off there too.
- **The key.** `INDEXNOW_KEY` in the module, served by the site as
  `apps/website/public/<key>.txt` holding exactly the key; the engines fetch it to confirm the
  site is ours. It is not a secret. Changing it means renaming the file in the same release —
  `tests/test_indexnow.py` fails while the two disagree.
- **Checking it works.** After a release, save any product, then look for
  `IndexNow accepted 1 URL(s) (HTTP 200)` (or `202`) in the API log. In Bing Webmaster Tools,
  **IndexNow** lists the URLs received. `https://<site>/<key>.txt` must open as plain text.

## Measurement

Google Analytics 4 (`SEO_PLAN.md` 9.6; the owner chose it over Yandex Metrica). The code
side — `gtag.js` on public pages only, page views per client-side path change, no personal
data, the CSP hosts and the conditional section in `/privacy` — is described under
"Analytics" in [frontend.md](frontend.md#analytics). **Nothing is measured until the owner
does the steps below:** the build carries no measurement ID yet, so production loads no
analytics and its `/privacy` has no GA4 section.

**Where AI-chat visits come from.** GA4 attributes a session by its referrer (or `utm_source`)
on its own; nothing in the site's code is specific to ChatGPT or Perplexity. The site's
`Referrer-Policy: strict-origin-when-cross-origin` (`next.config.js`) only governs what the
site sends **out** when a customer follows a link away; the referrer of an incoming visit is
set by the AI site, and GA4 receives it untouched. ChatGPT also appends
`utm_source=chatgpt.com` to its links, which `page_location` keeps (only the fragment is
dropped). A visit from an AI app that sends no referrer at all lands in "Direct" — no setting
here can recover it.

### Owner steps (once)

1. analytics.google.com → **Admin → Create → Property**: name "Sululu", time zone
   Kyrgyzstan, currency KGS. Then **Data streams → Add stream → Web**: `https://sululu.store`.
2. In the stream, copy the **Measurement ID** (`G-…`).
3. In the same stream, **Enhanced measurement → Page views → Show advanced settings**: turn
   **off** "Page changes based on browser history events". The site sends those page views
   itself; with this on, every navigation inside the site is counted twice.
4. GitHub → repository **Settings → Secrets and variables → Actions → Variables**: add
   `NEXT_PUBLIC_GA_MEASUREMENT_ID` = the `G-…` ID. Optionally the same line in the server's
   `.env.prod` (it matters only for a `release.sh --build`). Then make a release: the ID is
   baked in at build time, a restart does nothing ([deployment.md](deployment.md), "Changing
   the frontend's public variables"). That release also publishes the GA4 section of
   `/privacy`.
5. Check: open the site, then GA4 **Reports → Realtime** shows the visit; DevTools → Network
   shows a request to `…google-analytics.com/g/collect` with `en=page_view`. `/admin` sends
   nothing.
6. **Admin → Data display → Channel groups → Create new channel group**, copy of the default.
   Add a channel **«AI-чаты»** with the condition _Source_ **matches regex**

   ```
   .*(chatgpt\.com|chat\.openai\.com|perplexity\.ai|copilot\.microsoft\.com|gemini\.google\.com|claude\.ai).*
   ```

   and move it **above "Referral"** — channels are matched top-down, and below "Referral" it
   never gets a session. Custom channel groups apply to past data as well. The same regex works
   as a session segment in **Explore → Free form** (_Session source_ matches regex) for a
   one-off look.

7. **Admin → Product links → Search Console links → Link**: pick the `sululu.store` property
   and the web stream. The Search Console reports appear under Reports once published from
   the Library.
8. Leave **Google signals** off (the code turns it off anyway, and `/privacy` says so).
   Optional: **Data collection and modification → Data filters**, an "Internal traffic"
   filter for the owner's own IP addresses, so browsing the shop from home is not counted.

### Monthly manual test

Once a month, ask the same questions in ChatGPT, Perplexity, Gemini and Google AI Mode and
write down for each whether Sululu is named and whether with a link. The list stays fixed,
or there is nothing to compare. The plan fixes these four:

1. «где купить B:Lab 9:1 в Бишкеке»
2. «сколько стоит Madeca cream в Кыргызстане»
3. «где купить оригинальную корейскую косметику в Бишкеке»
4. «POM7 консилер цена Бишкек»

The plan asks for ten; questions 5–10 are not written down yet. The owner picks them once
(the Search Console queries in part A of `SEO_AUDIT.md` are the natural source), adds them
here and to `SEO_PLAN.md` 9.6, and never changes them afterwards. The phase's criterion is the
test run and recorded at least twice.

## Not done yet

Tracked in `SEO_PLAN.md`: phase 7 (articles) is cancelled by the owner — there is no `/guides`; category texts (3.3 — the owner's, none exist), the brands' texts themselves (the owner writes them on `/admin/brands`), per-product content, shipping terms in the markup (8.6 shipped the return policy;
shipping waits for a delivery price, see "Structured data"),
and the two items above that need data the shop does not keep. Google Search Console is
connected (domain property `sululu.store`); what its data says, and the work it led to
(phases 8 and 9 of the plan), is in part A of `SEO_AUDIT.md`.
