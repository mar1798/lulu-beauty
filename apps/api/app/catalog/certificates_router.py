"""Admin endpoints for gift certificate designs.

A design is a `Product` of kind `GIFT_CERTIFICATE`, so its photos go through the regular
`/admin/products/{id}/images` endpoints (they never look at the kind, and a design has no
volume or shade for a photo to be tagged with). Everything else lives here, because the
rules differ: no brand or category, and the variants are face values that are never edited.

An id of the other kind is `409 product_kind_mismatch` on every route, the answer the goods
`PATCH` already gives for a design.
"""

import uuid

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.dependencies import CurrentUser, require_admin
from app.catalog.certificate_sale import (
    CertificatesNotOnSaleError,
    certificates_on_sale,
    require_certificates_on_sale,
)
from app.catalog.certificate_schemas import (
    CertificateDesignCreateRequest,
    CertificateDesignResponse,
    CertificateDesignUpdateRequest,
    FaceValueRequest,
    PublicCertificateResponse,
)
from app.catalog.indexnow import product_urls, submit_urls
from app.catalog.models import ProductKind
from app.catalog.results import FaceValueSpec
from app.catalog.serializers import certificate_response, public_certificate_response
from app.catalog.service import (
    CertificateFieldNotAllowedError,
    DuplicateFaceValueError,
    EmptyVariantsError,
    FaceValueImmutableError,
    FaceValueInvalidError,
    ProductKindMismatchError,
    ProductNotFoundError,
    ProductService,
    SlugAlreadyExistsError,
    SlugInHistoryError,
    TooManyVariantsError,
)
from app.db import get_session
from app.orders.service import OrdersService
from app.telegram.notify import notify_orders_item_dropped

router = APIRouter(prefix="/admin/certificates/designs", tags=["certificates"])
public_router = APIRouter(tags=["certificates"])


@public_router.get("/certificates", response_model=list[PublicCertificateResponse])
async def list_public_designs(
    session: AsyncSession = Depends(get_session),
) -> list[PublicCertificateResponse]:
    """The designs on sale: live, with at least one live face value, newest first.

    Not paginated (a shop has a handful of designs). A face value that is out of stock is
    listed with `inStock: false`, as goods list an unavailable volume; a design where none
    is available is still listed, flagged out of stock. A design's page is
    `GET /products/{slug}`, which answers for certificates too.

    `404 certificates_not_on_sale` while the storefront switch is off, which the site turns
    into `notFound` (an empty list would be indistinguishable from "no designs yet").
    """
    try:
        require_certificates_on_sale()
    except CertificatesNotOnSaleError as error:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "certificates_not_on_sale") from error
    designs = await ProductService(session).list_certificates()
    return [public_certificate_response(design) for design in designs if design.live_variants]


# What `ProductService` refuses about a design, and the status and code each reaches the
# form as. Every one of them is the form's to fix, never a 500 out of the unique index.
_ERRORS: dict[type[Exception], tuple[int, str]] = {
    ProductNotFoundError: (status.HTTP_404_NOT_FOUND, "product_not_found"),
    ProductKindMismatchError: (status.HTTP_409_CONFLICT, "product_kind_mismatch"),
    SlugAlreadyExistsError: (status.HTTP_409_CONFLICT, "slug_already_exists"),
    SlugInHistoryError: (status.HTTP_409_CONFLICT, "slug_in_history"),
    EmptyVariantsError: (status.HTTP_409_CONFLICT, "product_variants_empty"),
    TooManyVariantsError: (status.HTTP_409_CONFLICT, "too_many_variants"),
    FaceValueImmutableError: (status.HTTP_409_CONFLICT, "certificate_face_value_immutable"),
    FaceValueInvalidError: (status.HTTP_422_UNPROCESSABLE_ENTITY, "face_value_invalid"),
    DuplicateFaceValueError: (status.HTTP_422_UNPROCESSABLE_ENTITY, "duplicate_face_value"),
    # The request schema forbids extra fields, so this is a safety net for a caller that
    # reaches the service some other way.
    CertificateFieldNotAllowedError: (
        status.HTTP_422_UNPROCESSABLE_ENTITY,
        "certificate_field_not_allowed",
    ),
}


def _http_error(error: Exception) -> HTTPException:
    code, detail = _ERRORS[type(error)]
    return HTTPException(code, detail)


def _announce(background_tasks: BackgroundTasks, slugs: list[str | None]) -> None:
    """Tell IndexNow about a design's page - only while the storefront is on.

    While the switch is off the page answers 404, and announcing a 404 is pointless. The
    goods router does the same unconditionally; a design's page just may not exist yet.
    """
    if certificates_on_sale():
        background_tasks.add_task(submit_urls, product_urls(slugs))


def _specs(rows: list[FaceValueRequest] | None) -> list[FaceValueSpec] | None:
    if rows is None:
        return None
    return [
        FaceValueSpec(face_value_cents=row.face_value_cents, in_stock=row.in_stock, id=row.id)
        for row in rows
    ]


@router.get("", response_model=list[CertificateDesignResponse])
async def list_designs(
    include_deleted: bool = Query(default=False, alias="includeDeleted"),
    session: AsyncSession = Depends(get_session),
    _admin: CurrentUser = Depends(require_admin),
) -> list[CertificateDesignResponse]:
    designs = await ProductService(session).list_certificates(include_deleted)
    return [certificate_response(design) for design in designs]


@router.post("", response_model=CertificateDesignResponse, status_code=status.HTTP_201_CREATED)
async def create_design(
    body: CertificateDesignCreateRequest,
    background_tasks: BackgroundTasks,
    session: AsyncSession = Depends(get_session),
    _admin: CurrentUser = Depends(require_admin),
) -> CertificateDesignResponse:
    try:
        product = await ProductService(session).create_certificate(
            body.name,
            body.slug,
            _specs(body.face_values) or [],
            body.description,
            body.description_html,
            body.search_name,
            body.alt_names,
        )
    except tuple(_ERRORS) as error:
        raise _http_error(error) from error

    response = certificate_response(product)
    await session.commit()
    _announce(background_tasks, [product.slug])
    return response


@router.get("/{design_id}", response_model=CertificateDesignResponse)
async def get_design(
    design_id: uuid.UUID,
    include_deleted: bool = Query(default=False, alias="includeDeleted"),
    session: AsyncSession = Depends(get_session),
    _admin: CurrentUser = Depends(require_admin),
) -> CertificateDesignResponse:
    try:
        product = await ProductService(session).get_certificate(
            design_id, include_deleted=include_deleted
        )
    except (ProductNotFoundError, ProductKindMismatchError) as error:
        raise _http_error(error) from error
    return certificate_response(product)


@router.patch("/{design_id}", response_model=CertificateDesignResponse)
async def update_design(
    design_id: uuid.UUID,
    body: CertificateDesignUpdateRequest,
    background_tasks: BackgroundTasks,
    session: AsyncSession = Depends(get_session),
    _admin: CurrentUser = Depends(require_admin),
) -> CertificateDesignResponse:
    updates = body.model_dump(exclude_unset=True)
    # `face_values` is not a column: the service reconciles it as a list.
    updates.pop("face_values", None)

    service = ProductService(session)
    try:
        # Read before the write: "which values went" is only answerable against the old list.
        before = await service.get_certificate(design_id)
        # The address the design had: a renamed one is announced at both.
        old_slug = before.slug
        before_live = {variant.id for variant in before.live_variants}
        product = await service.update_certificate(design_id, updates, _specs(body.face_values))
    except tuple(_ERRORS) as error:
        raise _http_error(error) from error

    # A face value taken off the list is the same news as a volume taken off a product:
    # the orders still awaiting confirmation lose that line. No repricing or renaming - a
    # face value is never edited, only added or withdrawn.
    withdrawn = before_live - {variant.id for variant in product.live_variants}
    drops = await OrdersService(session).drop_variants(list(withdrawn))

    response = certificate_response(product)
    await session.commit()
    background_tasks.add_task(notify_orders_item_dropped, drops)
    _announce(background_tasks, [product.slug, old_slug])
    return response


@router.delete("/{design_id}", status_code=status.HTTP_204_NO_CONTENT)
async def archive_design(
    design_id: uuid.UUID,
    background_tasks: BackgroundTasks,
    session: AsyncSession = Depends(get_session),
    _admin: CurrentUser = Depends(require_admin),
) -> None:
    """Soft delete: leaves the storefront and the orders awaiting confirmation, like goods."""
    service = ProductService(session)
    try:
        slug = (await service.soft_delete(design_id, kind=ProductKind.GIFT_CERTIFICATE)).slug
    except (ProductNotFoundError, ProductKindMismatchError) as error:
        raise _http_error(error) from error

    drops = await OrdersService(session).drop_product(design_id)
    await session.commit()
    background_tasks.add_task(notify_orders_item_dropped, drops)
    _announce(background_tasks, [slug])


@router.post("/{design_id}/restore", response_model=CertificateDesignResponse)
async def restore_design(
    design_id: uuid.UUID,
    background_tasks: BackgroundTasks,
    session: AsyncSession = Depends(get_session),
    _admin: CurrentUser = Depends(require_admin),
) -> CertificateDesignResponse:
    service = ProductService(session)
    try:
        product = await service.restore(design_id, kind=ProductKind.GIFT_CERTIFICATE)
    except (ProductNotFoundError, ProductKindMismatchError) as error:
        raise _http_error(error) from error

    response = certificate_response(product)
    await session.commit()
    _announce(background_tasks, [product.slug])
    return response
