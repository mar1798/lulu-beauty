import uuid
from datetime import UTC, datetime

from fastapi import APIRouter, Depends, HTTPException, Query, status
from fastapi.responses import Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.dependencies import CurrentUser, get_current_user, require_admin
from app.certificates.models import GiftCertificate
from app.certificates.pdf_service import build_pdf_for, designs_with_template
from app.certificates.schemas import (
    AdminCertificatePageResponse,
    AdminCertificateResponse,
    AdminCertificatesSummary,
    CertificateBuyer,
    CertificateExtendRequest,
    CertificateResponse,
    CertificateRevokeRequest,
    CertificateState,
    certificate_response,
)
from app.certificates.service import (
    CertificatePartiallyUsedError,
    CertificateReservedError,
    CertificateRevokedError,
    CertificatesService,
    CertificateValidUntilError,
)
from app.db import get_session

router = APIRouter(tags=["certificates"])
admin_router = APIRouter(tags=["admin-certificates"])


@router.get("/me/certificates", response_model=list[CertificateResponse])
async def list_my_certificates(
    session: AsyncSession = Depends(get_session),
    current_user: CurrentUser = Depends(get_current_user),
) -> list[CertificateResponse]:
    """Every gift certificate the customer bought, newest first.

    Revoked and expired ones included: the page shows why a code stopped working, and
    `state` says which is which (the client may group by it). Only the caller's own
    (`buyer_id`), never anyone else's code. Not paginated - a buyer holds a handful. Not behind
    the storefront switch: the codes of orders already paid must stay readable.

    `uses` lists what spent the code, newest first; an order that is not the caller's carries
    no order id (see `CertificatesService.uses_for`).
    """
    now = datetime.now(UTC)
    service = CertificatesService(session)
    certificates = await service.list_for_buyer(current_user.id)
    names = await service.design_names({c.product_id for c in certificates if c.product_id})
    balances = await service.balances(certificates)
    uses = await service.uses_for([c.id for c in certificates], viewer_id=current_user.id)
    with_pdf = await designs_with_template(
        session, {c.product_id for c in certificates if c.product_id}
    )
    return [
        certificate_response(
            certificate,
            balance_cents=balances[certificate.id],
            design_name=names.get(certificate.product_id) if certificate.product_id else None,
            uses=uses[certificate.id],
            now=now,
            pdf_available=certificate.product_id in with_pdf,
        )
        for certificate in certificates
    ]


@router.get("/me/certificates/{certificate_id}/pdf")
async def my_certificate_pdf(
    certificate_id: uuid.UUID,
    session: AsyncSession = Depends(get_session),
    current_user: CurrentUser = Depends(get_current_user),
) -> Response:
    """The certificate as a printable PDF, built on request.

    Only the buyer's own: someone else's id is the same `404 certificate_not_found` as an
    unknown one, so ids cannot be probed. `404 certificate_pdf_unavailable` when the design
    has no template. The API does not refuse revoked or expired ones, but the site
    offers «Скачать PDF» only for active certificates.
    """
    certificate = await CertificatesService(session).get(certificate_id)
    if certificate is None or certificate.buyer_id != current_user.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "certificate_not_found")
    content = await build_pdf_for(session, certificate)
    if content is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "certificate_pdf_unavailable")
    return Response(
        content,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'attachment; filename="certificate-{certificate.code}.pdf"',
            "Cache-Control": "private, no-store",
        },
    )


async def _admin_rows(
    service: CertificatesService, certificates: list[GiftCertificate], now: datetime
) -> list[AdminCertificateResponse]:
    names = await service.design_names({c.product_id for c in certificates if c.product_id})
    balances = await service.balances(certificates)
    uses = await service.uses_for([c.id for c in certificates], viewer_id=None)
    buyers = await service.buyers(certificates)
    rows = []
    for certificate in certificates:
        base = certificate_response(
            certificate,
            balance_cents=balances[certificate.id],
            design_name=names.get(certificate.product_id) if certificate.product_id else None,
            uses=uses[certificate.id],
            now=now,
        )
        buyer = buyers.get(certificate.buyer_id) if certificate.buyer_id else None
        rows.append(
            AdminCertificateResponse(
                **base.model_dump(),
                buyer=(
                    CertificateBuyer(id=buyer.id, name=buyer.name, phone=buyer.phone)
                    if buyer is not None
                    else None
                ),
            )
        )
    return rows


async def _locked(service: CertificatesService, certificate_id: uuid.UUID) -> GiftCertificate:
    certificate = await service.get(certificate_id, for_update=True)
    if certificate is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "certificate_not_found")
    return certificate


@admin_router.get("/admin/certificates", response_model=AdminCertificatePageResponse)
async def list_certificates_admin(
    state: CertificateState | None = Query(default=None),
    buyer_id: uuid.UUID | None = Query(default=None, alias="buyerId"),
    # Bounded like the other admin searches: an unindexed ILIKE over the buyer's columns.
    buyer: str | None = Query(default=None, max_length=255),
    code: str | None = Query(default=None, max_length=64),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100, alias="pageSize"),
    session: AsyncSession = Depends(get_session),
    _admin: CurrentUser = Depends(require_admin),
) -> AdminCertificatePageResponse:
    """The register of every issued certificate, newest first.

    `state` filters by the derived state, `buyerId` by the exact buyer, `buyer` by a part of
    the buyer's name or phone, `code` by the whole code (any typing of it) or a part of one.
    `summary` is the live part of the whole register, whatever the filters.
    """
    now = datetime.now(UTC)
    service = CertificatesService(session)
    certificates, total = await service.list_register(
        state=state.value if state else None,
        buyer_id=buyer_id,
        buyer=buyer,
        code=code,
        page=page,
        page_size=page_size,
        now=now,
    )
    active_count, outstanding_cents = await service.outstanding(now)
    return AdminCertificatePageResponse(
        items=await _admin_rows(service, certificates, now),
        total=total,
        page=page,
        page_size=page_size,
        summary=AdminCertificatesSummary(
            active_count=active_count, outstanding_cents=outstanding_cents
        ),
    )


@admin_router.post(
    "/admin/certificates/{certificate_id}/revoke", response_model=AdminCertificateResponse
)
async def revoke_certificate_admin(
    certificate_id: uuid.UUID,
    body: CertificateRevokeRequest | None = None,
    session: AsyncSession = Depends(get_session),
    _admin: CurrentUser = Depends(require_admin),
) -> AdminCertificateResponse:
    """Takes a certificate back. Idempotent: an already revoked one answers 200 unchanged.

    One spent from is `409 certificate_partially_used` until the body says
    `{"remainder": true}` - the owner's explicit «отозвать остаток», which forfeits what is
    left. A certificate an open order holds a reservation on is `409 certificate_reserved`
    (either way) until that order is paid or cancelled. The buyer is not messaged; the owner
    settles it with them.
    """
    service = CertificatesService(session)
    certificate = await _locked(service, certificate_id)
    try:
        await service.revoke_by_admin(
            certificate, remainder=body.remainder if body is not None else False
        )
    except CertificateReservedError as error:
        raise HTTPException(status.HTTP_409_CONFLICT, "certificate_reserved") from error
    except CertificatePartiallyUsedError as error:
        raise HTTPException(status.HTTP_409_CONFLICT, "certificate_partially_used") from error
    await session.commit()
    return (await _admin_rows(service, [certificate], datetime.now(UTC)))[0]


@admin_router.post(
    "/admin/certificates/{certificate_id}/extend", response_model=AdminCertificateResponse
)
async def extend_certificate_admin(
    certificate_id: uuid.UUID,
    body: CertificateExtendRequest,
    session: AsyncSession = Depends(get_session),
    _admin: CurrentUser = Depends(require_admin),
) -> AdminCertificateResponse:
    """Makes a certificate valid through the end of `validUntil` (a date, shop time).

    Clears `remindedAt`, so the buyer gets the expiry reminder for the new date. Works on an
    expired one too. 409 `certificate_revoked` for a revoked one; 422
    `certificate_valid_until_invalid` for a day already over or more than five years away.
    The buyer is not messaged.
    """
    service = CertificatesService(session)
    certificate = await _locked(service, certificate_id)
    try:
        await service.extend(certificate, body.valid_until)
    except CertificateRevokedError as error:
        raise HTTPException(status.HTTP_409_CONFLICT, "certificate_revoked") from error
    except CertificateValidUntilError as error:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT, "certificate_valid_until_invalid"
        ) from error
    await session.commit()
    return (await _admin_rows(service, [certificate], datetime.now(UTC)))[0]
