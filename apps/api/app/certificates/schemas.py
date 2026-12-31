"""What the API says about gift certificates to the customer who bought them."""

import enum
import uuid
from datetime import date, datetime

from pydantic import ValidationInfo, field_validator

from app.certificates.models import GiftCertificate, GiftCertificateStatus
from app.common.schemas import CamelModel, PageResponse
from app.common.text import multi_line, single_line

# The width of `grant_note` and `gift_message`.
MAX_GRANT_TEXT_LENGTH = 300


class CertificateState(enum.StrEnum):
    """What the buyer sees, derived at the moment of the answer; never stored.

    Precedence: REVOKED, then EXPIRED, then SPENT, else ACTIVE.
    """

    ACTIVE = "ACTIVE"
    # `valid_until` is not later than now (the end of the last valid day has passed).
    EXPIRED = "EXPIRED"
    # Taken back (by the owner, or because the order that paid for it was cancelled).
    REVOKED = "REVOKED"
    # Not expired or revoked, but nothing is left to spend.
    SPENT = "SPENT"


class CertificateUseStatus(enum.StrEnum):
    """Mirrors `order_certificates.status`."""

    RESERVED = "RESERVED"
    USED = "USED"
    RELEASED = "RELEASED"


class CertificateUseResponse(CamelModel):
    """One order the certificate paid (or is holding money for).

    A certificate can be spent by its recipient from their own order, which the buyer cannot
    open: `is_own_order` says whether the order is the caller's, and `order_id` is null for
    a foreign one, so the buyer never receives another customer's order id. (The admin
    register shows every order as openable.)
    """

    order_id: uuid.UUID | None
    is_own_order: bool
    amount_cents: int
    status: CertificateUseStatus
    created_at: datetime


class CertificateResponse(CamelModel):
    """A certificate on the customer's «Мои сертификаты» page."""

    id: uuid.UUID
    code: str
    face_value_cents: int
    balance_cents: int
    valid_from: datetime
    valid_until: datetime
    # The stored status (ACTIVE | REVOKED) and the derived `state` the page shows.
    status: GiftCertificateStatus
    state: CertificateState
    # The design it was sold as; null when the design is gone.
    design_name: str | None
    # The order that paid for it; null when that order was deleted.
    source_order_id: uuid.UUID | None
    # The live `order_certificates` rows, newest first.
    uses: list[CertificateUseResponse]
    # Whether `GET /me/certificates/{id}/pdf` has a file to give: the design has a template.
    pdf_available: bool = False
    # Granted by an admin rather than bought: no order stands behind it.
    is_gift: bool = False
    # The admin's words to the recipient of a gift. The admin-only note is not here.
    gift_message: str | None = None
    created_at: datetime


def certificate_state(
    certificate: GiftCertificate, balance_cents: int, now: datetime
) -> CertificateState:
    if certificate.status is GiftCertificateStatus.REVOKED:
        return CertificateState.REVOKED
    if certificate.valid_until <= now:
        return CertificateState.EXPIRED
    if balance_cents <= 0:
        return CertificateState.SPENT
    return CertificateState.ACTIVE


def certificate_response(
    certificate: GiftCertificate,
    *,
    balance_cents: int,
    design_name: str | None,
    uses: list[CertificateUseResponse],
    now: datetime,
    pdf_available: bool = False,
) -> CertificateResponse:
    return CertificateResponse(
        id=certificate.id,
        code=certificate.code,
        face_value_cents=certificate.face_value_cents,
        balance_cents=balance_cents,
        valid_from=certificate.valid_from,
        valid_until=certificate.valid_until,
        status=certificate.status,
        state=certificate_state(certificate, balance_cents, now),
        design_name=design_name,
        source_order_id=certificate.source_order_id,
        uses=uses,
        pdf_available=pdf_available,
        is_gift=certificate.request_id is not None,
        gift_message=certificate.gift_message,
        created_at=certificate.created_at,
    )


class CertificateBuyer(CamelModel):
    """Who bought it, as the admin lists show a customer."""

    id: uuid.UUID
    name: str
    phone: str


class CertificateGranter(CamelModel):
    """The admin who granted a gift certificate."""

    id: uuid.UUID
    name: str


class AdminCertificateResponse(CertificateResponse):
    """A row of the owner's register: the buyer's own fields plus who the buyer is.

    `buyer` is null when the link is gone (a deleted user row); an erased account shows
    its placeholder name and phone.
    """

    buyer: CertificateBuyer | None
    # Both null unless the certificate was granted by hand.
    grant_note: str | None
    granted_by: CertificateGranter | None


class AdminCertificatesSummary(CamelModel):
    """The whole register's live part, whatever the filters: ACTIVE and not expired."""

    active_count: int
    # What the shop still owes in goods (face value minus what was spent or reserved).
    outstanding_cents: int


class AdminCertificatePageResponse(PageResponse[AdminCertificateResponse]):
    summary: AdminCertificatesSummary


class CertificateRevokeRequest(CamelModel):
    # The owner's explicit «отозвать остаток» for a certificate already spent from.
    remainder: bool = False


class CertificateExtendRequest(CamelModel):
    # The last day it works, in shop time (the end of that day).
    valid_until: date


class CertificateGrantRequest(CamelModel):
    """`POST /admin/certificates`: a new code given to a customer, with no order behind it."""

    # The draft key, like the one of an order placed for a customer: a repeat issues nothing.
    request_id: uuid.UUID
    user_id: uuid.UUID
    design_id: uuid.UUID
    variant_id: uuid.UUID
    # The last day it works, in shop time (the end of that day).
    valid_until: date
    # For the admin register only.
    note: str | None = None
    # To the recipient.
    message: str | None = None

    # Cleaned first, measured after: blank is "none", and padding does not eat the limit.
    @field_validator("note", "message")
    @classmethod
    def _optional_text(cls, value: str | None, info: ValidationInfo) -> str | None:
        if value is None:
            return None
        clean = single_line(value) if info.field_name == "note" else multi_line(value)
        if len(clean) > MAX_GRANT_TEXT_LENGTH:
            raise ValueError(f"не длиннее {MAX_GRANT_TEXT_LENGTH} символов")
        return clean or None
