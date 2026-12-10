"""IndexNow: tells Bing, Yandex and the other participating engines that a page changed.

Without it a new product waits for the next crawl, which for a small shop is weeks; with it
Bing (the index ChatGPT search and Copilot answer from) and Yandex learn about it within
minutes. One POST to `api.indexnow.org` reaches every participating engine — they share
submissions among themselves (`SEO_PLAN.md`, 9.2; `docs/seo.md`, "IndexNow").

The key is not a secret: the engines check ownership by fetching it from the site, at
`{site}/{INDEXNOW_KEY}.txt` — `apps/website/public/<key>.txt`, which must hold exactly the
key. Changing it means renaming that file in the same release (`test_indexnow.py` checks the
two agree).

Like the Telegram notices, a submission runs as a background task after the commit — the
page has to say the new thing by the time an engine comes to look — and it never raises: a
search engine being down is not a reason to fail, or even to mention, the owner's save.
"""

import asyncio
import json
import logging
import urllib.error
import urllib.request
from collections.abc import Iterable
from urllib.parse import urlsplit

from app.config import settings

logger = logging.getLogger("app.catalog.indexnow")

INDEXNOW_KEY = "fe2f3ac66ad375f0355dfe8254480c2b"
ENDPOINT = "https://api.indexnow.org/indexnow"

# Where the storefront serves a product (`apps/website/src/pages/catalog/[slug].tsx`).
PRODUCT_PATH = "/catalog/"

# The protocol's ceiling per request. A catalogue import is the only caller that comes near
# it, and a shop of a few hundred products never will; the slice is there so that a bigger
# file is cut short rather than refused whole.
MAX_URLS = 10_000

TIMEOUT_SECONDS = 10


def product_url(slug: str) -> str:
    return f"{settings.website_base_url.rstrip('/')}{PRODUCT_PATH}{slug}"


def product_urls(slugs: Iterable[str | None]) -> list[str]:
    """Each slug's product page once, in order; `None` (no old slug) is skipped."""
    return [product_url(slug) for slug in dict.fromkeys(s for s in slugs if s)]


def site_host() -> str | None:
    """The host submissions are made for, or None when this API must not submit at all.

    Only production, and only on a public https address: the development and test
    environments point at localhost, and a submission from them would at best be refused
    and at worst announce a page nobody can reach. `INDEXNOW_ENABLED=false` is the switch
    for anything else — a second server copying production's settings, say.
    """
    if not settings.indexnow_enabled or settings.environment != "production":
        return None
    parts = urlsplit(settings.website_base_url)
    host = parts.hostname
    if parts.scheme != "https" or host is None or host == "localhost" or "." not in host:
        return None
    return parts.netloc


def _post(payload: bytes) -> int:
    request = urllib.request.Request(
        ENDPOINT,
        data=payload,
        method="POST",
        headers={"Content-Type": "application/json; charset=utf-8"},
    )
    with urllib.request.urlopen(request, timeout=TIMEOUT_SECONDS) as response:  # noqa: S310
        return int(response.status)


async def submit_urls(urls: list[str]) -> None:
    """Submits the pages to IndexNow. Never raises; a failure is a log line.

    A withdrawn product's address is submitted too: the protocol is for removed pages as
    much as new ones, and the engine then finds the redirect to the catalogue sooner.
    """
    host = site_host()
    if host is None or not urls:
        return
    base = settings.website_base_url.rstrip("/")
    payload = json.dumps(
        {
            "host": host,
            "key": INDEXNOW_KEY,
            "keyLocation": f"{base}/{INDEXNOW_KEY}.txt",
            "urlList": urls[:MAX_URLS],
        }
    ).encode()
    try:
        # urllib blocks; the API is one event loop serving the shop and the bot.
        status = await asyncio.to_thread(_post, payload)
    except urllib.error.HTTPError as error:
        # 403 — the key file is not reachable or does not hold the key; 422 — a URL is not
        # on this host. Both are configuration, and worth a warning rather than silence.
        logger.warning("IndexNow refused %d URL(s): HTTP %s", len(urls), error.code)
        return
    except (urllib.error.URLError, TimeoutError, OSError):
        logger.warning("IndexNow unreachable; %d URL(s) not submitted", len(urls), exc_info=True)
        return
    logger.info("IndexNow accepted %d URL(s) (HTTP %s)", len(urls), status)
