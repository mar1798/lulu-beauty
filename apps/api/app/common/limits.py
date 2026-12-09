"""Domain limits shared across modules.

They live here rather than next to whichever schema happened to need one first: the
cart and an already-placed order hold the same lines, and a ceiling enforced on one
side but not the other is not a ceiling — it just moves where the overflow lands.
"""

# Nobody means a thousand of anything in this shop, and the order edit endpoints
# refuse to set a quantity above this, so the cart must not be able to check one out.
MAX_ITEM_QUANTITY = 999

# A wishlist is a shortlist, not a second catalog: it is returned whole on every call
# (including after each add), so an unbounded one turns a heart press into an
# ever-growing response. Well past any real use, low enough to stay one payload.
MAX_WISHLIST_ITEMS = 200

# Lines a guest's cart may send in one go (`POST /cart/preview`, `/cart/merge`). The
# guest cart lives in the browser and arrives whole on every look at it, so this is a
# ceiling on the request rather than on shopping: no real cart holds a hundred volumes.
MAX_GUEST_CART_LINES = 100

# products.price_cents is a 32-bit INTEGER: anything past this reaches Postgres as an
# out-of-range value and fails the whole request (a whole catalog import) at flush time.
MAX_PRICE_CENTS = 2_000_000_000

# Millilitres — the optional caption on a product card ("50 мл", "500 мл"). There is no
# five-litre cosmetics, and a typo like "50000" on the storefront reads as the shop's
# mistake rather than the customer's; the column behind it is the same 32-bit INTEGER.
MAX_VOLUME_ML = 10_000

# How many variants one product may be sold in — every volume times every shade. Volumes
# alone are two or three ("30 мл" and "50 мл"), but a foundation comes in forty shades and
# sometimes in two sizes of each, so the ceiling is set by that: it exists so that a bad
# import or a stuck form cannot grow a product page without bound, not to police the shop.
MAX_PRODUCT_VARIANTS = 100

# A shade's name — "05 Rose", "21 Light Beige". The column behind it is String(64), well
# past any name a brand prints on a tube; past that a typed value would fail at flush.
MAX_SHADE_LENGTH = 64

# Photos in one product's gallery. The page shows them one at a time with thumbnails, and
# photos can be tied to a volume or a shade, so a product in a handful of shades needs
# room for one picture of each — but not a camera roll.
MAX_PRODUCT_IMAGES = 20

# A photo's alt text — what a screen reader and a search engine read for it. The column
# is String(255); a caption, not a description, so the ceiling is the column's.
MAX_IMAGE_ALT_LENGTH = 255

# Products the owner may pin to the home page's hero. Not a policy but the layout: the
# hero shows a row of three cards, and a fourth pick would simply never be seen.
MAX_FEATURED_PRODUCTS = 3

# A wish written where the search came back empty ("нужен крем такой-то"). Long enough for
# a few products with shades, short enough to stay one readable Telegram message — which is
# where the owner actually reads it.
MAX_WANTED_MESSAGE_LENGTH = 1000

# A product description, counted in the characters a reader sees — not in the HTML the
# admin editor sends, whose tags would make the same text "longer" the more it is
# formatted. The form counts the same way and shows the owner the remainder.
MAX_DESCRIPTION_LENGTH = 2000

# The HTML itself, counted raw: a ceiling on the request, not on the owner. Ten times the
# text leaves room for any formatting a real description has, and stops a pasted page of
# markup from being parsed at all.
MAX_DESCRIPTION_HTML_LENGTH = 20_000

# Conditions and rewards in one promotion (and in one promo code's template). A promotion
# is read in full on every cart look and every checkout, so the lists are short by
# ceiling, not by courtesy: no real offer has ten conditions joined by "и".
MAX_PROMOTION_CONDITIONS = 10
MAX_PROMOTION_REWARDS = 10

# Entries in one target — the products, categories or brands a condition or a discount
# is about. A whole brand or category is one entry, so this caps hand-picked products.
MAX_PROMOTION_TARGET_ENTRIES = 200

# Units of one gift. A gift is a sample or a box, not a second order.
MAX_GIFT_QUANTITY = 10

# How long a promo code may be valid for when given as a number of days from issue.
MAX_PROMO_CODE_VALID_DAYS = 365

# How many times one customer may use one owner's code (once per cycle at most). Unlimited
# is its own setting (no number), so the ceiling only stops a typo like 1000.
MAX_PROMO_CODE_USES = 100

# Customers one personal owner's code is given to. The form picks them one by one; a code
# for a crowd is a general one.
MAX_PROMO_CODE_ASSIGNEES = 200

# Own news in the catalogue carousel, switched-off ones included. The carousel is read whole
# on every page build and a slide is a thing the owner looks after by hand, so the ceiling is
# a handful of screens, not a feed.
MAX_NEWS_BANNERS = 20

# A news slide's texts. The title is also the picture's alt text; the text is clipped to three
# lines on the slide, so a longer one would only be paid for in the payload. The columns
# behind them are wider (255 / 500 / 64), so a limit change never needs a migration.
MAX_NEWS_TITLE_LENGTH = 120
MAX_NEWS_TEXT_LENGTH = 300
MAX_NEWS_CTA_LENGTH = 40

# A product's short name for search results (`Product.search_name`) — "Тонер B:Lab 9:1
# Perfect Balance". It is the head of the product page's `<title>`, which a search engine
# shows up to about 60 characters, and the price has to fit after it: a name as long as the
# whole budget defeats the field's only purpose. The column is wider (255), so a change
# here never needs a migration.
MAX_SEARCH_NAME_LENGTH = 60

# "Как ещё называют": the Russian spellings people search a brand or a product by ("Б Лаб",
# "тонер 9:1"; `SEO_PLAN.md`, 8.2). Each is shown on the product page under the heading and
# goes into `alternateName`, so it is a short phrase, not a paragraph. A product carries a
# few at most — the plan asks for one to three real ones, not every transliteration anyone
# could think of. A brand may have a few more, because its list also absorbs whatever the
# owner learns from Search Console over time. The columns are wider (255), so a change here
# never needs a migration.
MAX_ALT_NAME_LENGTH = 60
MAX_PRODUCT_ALT_NAMES = 3
MAX_BRAND_ALT_NAMES = 10
# Other spellings of a brand the import recognises ("Centelian24" after a merge into
# "Centellian24"). Never shown anywhere; they grow by one with every merge and rename.
MAX_BRAND_ALIASES = 50

# The owner's words about a brand on its page (`SEO_PLAN.md`, 3.2): two to four sentences of
# facts now, the 150-250 words of 3.3 later. Plain text, paragraphs split by blank lines;
# the same ceiling as a product description, which is the same kind of text.
MAX_BRAND_DESCRIPTION_LENGTH = 2000

# Articles (`/guides`, `SEO_PLAN.md`, phase 7). The title is the page's H1 and the head of its
# `<title>`, which a search engine shows up to about 60 characters; a heading longer than two
# lines on a phone is not a heading. The lead is one or two sentences: the hub shows it under
# the title and the meta description is cut from it (160). The body is the article itself,
# plain text with the owner's minimal markup — a long guide is 1,500-3,000 words, about
# 10,000-20,000 characters. The columns are wider or unbounded, so a change never needs a
# migration.
MAX_ARTICLE_TITLE_LENGTH = 120
MAX_ARTICLE_LEAD_LENGTH = 300
MAX_ARTICLE_BODY_LENGTH = 20_000
# Linked products and categories of one article. The plan asks for at least two products and
# one category; an article is a guide, not a catalogue page, and every linked product is a
# card the page draws.
MAX_ARTICLE_PRODUCTS = 24
MAX_ARTICLE_CATEGORIES = 10
