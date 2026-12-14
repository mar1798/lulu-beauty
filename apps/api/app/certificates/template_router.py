"""Admin endpoints for a design's PDF template: the picture, the boxes, and a sample PDF.

Under `/admin/certificates/designs/{id}`. The picture goes through the same intake as a
product photo (`read_image`: type, size, pixel ceiling, re-encode) and is kept in the same
`uploads` volume. Writes need a live certificate design (`404 product_not_found`,
`409 product_kind_mismatch` otherwise); reads (the template, the sample PDF) accept an
archived one too, so the owner can still look at what a restored design would carry.
"""

import io
import uuid
from typing import Any

import anyio.to_thread
from fastapi import (
    APIRouter,
    BackgroundTasks,
    Body,
    Depends,
    File,
    HTTPException,
    UploadFile,
    status,
)
from fastapi.responses import Response
from PIL import Image
from pydantic import ValidationError
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.dependencies import CurrentUser, require_admin
from app.catalog.service import ProductKindMismatchError, ProductNotFoundError, ProductService
from app.certificates.models import GiftCertificateTemplate
from app.certificates.pdf import (
    SAMPLE_CODE,
    CertificateTexts,
    build_certificate_pdf,
    sample_valid_until,
)
from app.certificates.template import BoxesSpec
from app.certificates.template_service import TemplateNotFoundError, TemplateService
from app.common.schemas import CamelModel
from app.common.uploads import read_image
from app.db import get_session
from app.storage.service import discard_files, storage_service

router = APIRouter(prefix="/admin/certificates/designs", tags=["certificates"])

# The shortest side a template picture may have. Below it the PDF prints as a smudge, and
# the owner would only find out on paper.
MIN_TEMPLATE_SIDE_PX = 400


class TemplateResponse(CamelModel):
    image_url: str
    width_px: int
    height_px: int
    boxes: BoxesSpec


def _response(template: GiftCertificateTemplate) -> TemplateResponse:
    return TemplateResponse(
        image_url=template.image_url,
        width_px=template.width_px,
        height_px=template.height_px,
        boxes=BoxesSpec.model_validate(template.boxes),
    )


async def _require_design(
    session: AsyncSession, design_id: uuid.UUID, *, include_deleted: bool = False
) -> None:
    try:
        await ProductService(session).get_certificate(design_id, include_deleted=include_deleted)
    except ProductNotFoundError as error:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "product_not_found") from error
    except ProductKindMismatchError as error:
        raise HTTPException(status.HTTP_409_CONFLICT, "product_kind_mismatch") from error


def _not_found() -> HTTPException:
    return HTTPException(status.HTTP_404_NOT_FOUND, "template_not_found")


@router.get("/{design_id}/template", response_model=TemplateResponse)
async def get_template(
    design_id: uuid.UUID,
    session: AsyncSession = Depends(get_session),
    _admin: CurrentUser = Depends(require_admin),
) -> TemplateResponse:
    await _require_design(session, design_id, include_deleted=True)
    try:
        return _response(await TemplateService(session).require(design_id))
    except TemplateNotFoundError as error:
        raise _not_found() from error


@router.put("/{design_id}/template", response_model=TemplateResponse)
async def put_template_image(
    design_id: uuid.UUID,
    background_tasks: BackgroundTasks,
    file: UploadFile = File(...),
    session: AsyncSession = Depends(get_session),
    _admin: CurrentUser = Depends(require_admin),
) -> TemplateResponse:
    """Uploads the picture, or replaces it. The boxes of a replaced picture are kept.

    A first upload starts from a default layout the owner then moves. Fractions stay
    meaningful across a replacement, so a picture of another size lands the boxes at the
    same relative places, which is the owner's cue to adjust rather than start over.
    """
    await _require_design(session, design_id)  # 404 before the file is read or stored
    compressed = await read_image(file)
    try:
        with Image.open(io.BytesIO(compressed.content)) as picture:
            width, height = picture.size
    except OSError as error:  # not expected: it was just encoded by the compressor
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "image_unreadable") from error
    if min(width, height) < MIN_TEMPLATE_SIDE_PX:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "template_image_too_small")

    key = await storage_service.save(f"template{compressed.extension}", compressed.content)
    url = storage_service.url_for(key)
    try:
        template, previous = await TemplateService(session).set_image(design_id, url, width, height)
        response = _response(template)
        await session.commit()
    except BaseException:
        await discard_files([url])
        raise
    if previous is not None:
        background_tasks.add_task(discard_files, [previous])
    return response


@router.put("/{design_id}/template/boxes", response_model=TemplateResponse)
async def put_template_boxes(
    design_id: uuid.UUID,
    body: Any = Body(default=None),
    session: AsyncSession = Depends(get_session),
    _admin: CurrentUser = Depends(require_admin),
) -> TemplateResponse:
    """Replaces all three boxes at once: `code`, `faceValue`, `expiry`.

    Read as any JSON value and validated here so that a box outside the image or a bad
    colour is the machine code `template_boxes_invalid`, not pydantic's list of messages.
    """
    await _require_design(session, design_id)
    try:
        boxes = BoxesSpec.model_validate(body)
    except ValidationError as error:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT, "template_boxes_invalid"
        ) from error
    try:
        template = await TemplateService(session).set_boxes(design_id, boxes)
    except TemplateNotFoundError as error:
        raise _not_found() from error
    response = _response(template)
    await session.commit()
    return response


@router.delete("/{design_id}/template", status_code=status.HTTP_204_NO_CONTENT)
async def delete_template(
    design_id: uuid.UUID,
    background_tasks: BackgroundTasks,
    session: AsyncSession = Depends(get_session),
    _admin: CurrentUser = Depends(require_admin),
) -> None:
    await _require_design(session, design_id)
    try:
        url = await TemplateService(session).delete(design_id)
    except TemplateNotFoundError as error:
        raise _not_found() from error
    await session.commit()
    background_tasks.add_task(discard_files, [url])


@router.get("/{design_id}/preview.pdf")
async def preview_pdf(
    design_id: uuid.UUID,
    session: AsyncSession = Depends(get_session),
    _admin: CurrentUser = Depends(require_admin),
) -> Response:
    """A sample of the design's PDF: `GIFT-XXXX-XXXX`, its first face value, an expiry three
    months out. `404 template_not_found` when the design has no template (or its file is gone)."""
    try:
        design = await ProductService(session).get_certificate(design_id, include_deleted=True)
    except ProductNotFoundError as error:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "product_not_found") from error
    except ProductKindMismatchError as error:
        raise HTTPException(status.HTTP_409_CONFLICT, "product_kind_mismatch") from error
    try:
        template = await TemplateService(session).require(design_id)
    except TemplateNotFoundError as error:
        raise _not_found() from error
    image = await storage_service.read_by_url(template.image_url)
    if image is None:
        raise _not_found()

    variants = design.live_variants or design.variants
    face_value = variants[0].face_value_cents if variants else None
    texts = CertificateTexts(
        code=SAMPLE_CODE,
        face_value_cents=face_value or 300000,
        valid_until=sample_valid_until(),
    )
    # Off the event loop: drawing a page over a 2000px picture is a fraction of a second of CPU.
    content = await anyio.to_thread.run_sync(
        build_certificate_pdf, image, BoxesSpec.model_validate(template.boxes), texts
    )
    return Response(
        content,
        media_type="application/pdf",
        headers={"Content-Disposition": 'inline; filename="certificate-preview.pdf"'},
    )
