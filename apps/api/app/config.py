from typing import Literal
from urllib.parse import urlsplit

from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    database_url: str
    port: int = 3001

    environment: Literal["development", "test", "production"] = "development"
    cors_origin: str = "http://localhost:3000"
    # Where the bot's link buttons point. Same host as cors_origin in practice, but kept
    # apart on purpose: one is a security boundary, the other is a public address, and
    # the day the site sits behind a CDN they stop being the same string.
    website_base_url: str = "http://localhost:3000"
    # The "write a review" link of the shop's Google Business Profile. Empty until the
    # profile is verified — Google hands out the link only then — and while empty the
    # thanks after pickup simply carries no review button.
    google_review_url: str = ""
    # IndexNow submissions after a product is saved (app/catalog/indexnow.py). On by
    # default, but they only ever go out from ENVIRONMENT=production on a public https
    # WEBSITE_BASE_URL; this is the switch for turning them off there.
    indexnow_enabled: bool = True
    # The gift certificate storefront (`app/catalog/certificate_sale.py`). Off until the
    # owner's go-live: while off, `GET /certificates` and a design's product page answer
    # 404, adding a face-value variant is refused with `409 certificates_not_on_sale`, and
    # a line already in a cart is quietly hidden from the cart, preview, merge and checkout
    # (it comes back when the switch is on). The admin works either way.
    gift_certificates_on_sale: bool = False

    @field_validator("google_review_url")
    @classmethod
    def _review_url_is_https(cls, value: str) -> str:
        """Refuses a malformed link at startup rather than at the first pickup.

        Telegram rejects a message whose url button it can't parse — the whole message,
        not the button — so a typo here would silently cost every customer the thanks
        and be noticed only in the logs.
        """
        value = value.strip()
        if not value:
            return value
        parts = urlsplit(value)
        if parts.scheme != "https" or not parts.netloc or any(c.isspace() for c in value):
            raise ValueError("GOOGLE_REVIEW_URL must be an https:// link or empty")
        return value

    jwt_access_secret: str
    jwt_access_ttl_seconds: int = 900
    jwt_refresh_secret: str
    jwt_refresh_ttl_seconds: int = 60 * 60 * 24 * 30

    # A sign-in link is meant to be opened right away; five minutes covers "let me find
    # my phone" without leaving a working key lying around in a chat.
    auth_session_ttl_seconds: int = 300

    # How long a dead sign-in row is kept after it stops being usable. Not a second TTL:
    # a spent session can no longer let anybody in, but its row is what «Это не я» needs
    # to know whose sessions to end, and that offer has to outlive the login itself.
    # A day is the span in which somebody notices a message they did not expect.
    auth_session_retention_seconds: int = 60 * 60 * 24

    # One uvicorn worker serves the shop, the bot and the scheduler off the same pool,
    # so the ceiling here is what the whole process can have open at once, not per-request
    # concurrency. Kept well under Postgres' default 100 connections.
    db_pool_size: int = 10
    db_max_overflow: int = 10

    telegram_bot_token: str
    telegram_bot_username: str

    # Webhook instead of polling. Off by default, and deliberately: a webhook needs a
    # public HTTPS address, which local development doesn't have. All three are required
    # together — with a url but no secret the endpoint would accept updates from anyone
    # who guessed its path, so `bot.start()` refuses the mode and stays on polling.
    telegram_use_webhook: bool = False
    telegram_webhook_url: str = ""
    telegram_webhook_secret: str = ""

    owner_phone: str
    owner_name: str

    cycle_timezone: str = "Asia/Bishkek"
    currency: str = "KGS"

    storage_driver: Literal["local"] = "local"
    upload_dir: str = "./uploads"
    public_files_base_url: str = "http://localhost:3001/files"

    scheduler_enabled: bool = True
    scheduler_interval_seconds: int = 300

    # Per-caller HTTP budgets (see app/common/rate_limit.py). The general one is sized for
    # a page of catalog plus its images, the strict one for signing in — which is a handful
    # of calls, and the only anonymous surface here that writes to the database.
    rate_limit_enabled: bool = True
    rate_limit_per_minute: int = 300
    rate_limit_auth_per_minute: int = 20
    # Whether `X-Forwarded-For` may be believed. True because the API is meant to sit
    # behind the website's proxy, where it is the only thing that tells two visitors
    # apart; turn it off if the API is ever reachable directly, since the header is then
    # attacker-chosen and would hand every caller unlimited identities.
    rate_limit_trust_forwarded_for: bool = True


settings = Settings()  # type: ignore[call-arg]  # fields are sourced from env/.env at runtime
