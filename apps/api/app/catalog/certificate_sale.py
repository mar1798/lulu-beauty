"""The storefront switch for gift certificates: `GIFT_CERTIFICATES_ON_SALE`, off by default.

The storefront stays off until the owner turns it on; the admin works regardless.
While the switch is off:

- `GET /certificates` is `404 certificates_not_on_sale` (not an empty list, so the site can
  tell "not on sale" from "no designs yet" and answer `notFound`);
- a design's `GET /products/{slug}` is the same 404 as an unknown slug, behind a former
  slug and for an archived design alike;
- adding a face-value variant to the cart is refused with `409 certificates_not_on_sale`,
  before anything is written. A certificate line already in a cart is unorderable: quietly
  hidden from the cart, guest preview, merge and checkout (it stays stored), and it comes
  back when the switch is on.

The admin endpoints and orders already placed never look at the switch. The setting is read
on every call, never cached, so tests (and a restart with the new value) see it at once.
"""

from app.config import settings


class CertificatesNotOnSaleError(Exception):
    """A customer-facing certificate operation while the storefront is switched off."""


def certificates_on_sale() -> bool:
    return settings.gift_certificates_on_sale


def require_certificates_on_sale() -> None:
    if not certificates_on_sale():
        raise CertificatesNotOnSaleError
