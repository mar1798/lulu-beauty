"""The PDF of an issued certificate: its design's template with this code drawn on it.

Built on request and never stored: the code, the face value and the expiry are all on the
certificate row, and a stored file would go stale the day the owner extends the expiry or
swaps the picture. Takes a session for the reads only, never commits.
"""

import uuid
from collections.abc import Iterable

import anyio.to_thread
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.certificates.models import GiftCertificate, GiftCertificateTemplate
from app.certificates.pdf import CertificateTexts, build_certificate_pdf
from app.certificates.template import BoxesSpec
from app.storage.service import storage_service


async def designs_with_template(
    session: AsyncSession, product_ids: Iterable[uuid.UUID]
) -> set[uuid.UUID]:
    """Which of these designs have a template, i.e. whose certificates have a PDF."""
    ids = set(product_ids)
    if not ids:
        return set()
    rows = await session.scalars(
        select(GiftCertificateTemplate.product_id).where(
            GiftCertificateTemplate.product_id.in_(ids)
        )
    )
    return set(rows)


async def build_pdf_for(session: AsyncSession, certificate: GiftCertificate) -> bytes | None:
    """The certificate's PDF, or None when its design has no template (or the picture's
    file is gone from the storage)."""
    if certificate.product_id is None:
        return None
    template = await session.scalar(
        select(GiftCertificateTemplate).where(
            GiftCertificateTemplate.product_id == certificate.product_id
        )
    )
    if template is None:
        return None
    image = await storage_service.read_by_url(template.image_url)
    if image is None:
        return None
    texts = CertificateTexts(
        code=certificate.code,
        face_value_cents=certificate.face_value_cents,
        valid_until=certificate.valid_until,
    )
    boxes = BoxesSpec.model_validate(template.boxes)
    # Off the event loop: drawing a page over a large picture is CPU work.
    return await anyio.to_thread.run_sync(build_certificate_pdf, image, boxes, texts)
