import uuid
from typing import Annotated

from fastapi import (
    APIRouter,
    BackgroundTasks,
    Depends,
    File,
    Form,
    HTTPException,
    Query,
    UploadFile,
    status,
)
from fastapi.responses import JSONResponse
from pydantic import Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.dependencies import CurrentUser, require_admin
from app.catalog.brands import (
    BrandMergeSelfError,
    BrandNameTakenError,
    BrandNotFoundError,
    BrandService,
    BrandSlugTakenError,
)
from app.catalog.certificate_sale import certificates_on_sale
from app.catalog.gtin import InvalidGtinError, normalize_gtin
from app.catalog.import_service import CatalogImportService
from app.catalog.indexnow import product_urls, submit_urls
from app.catalog.models import Product, ProductKind
from app.catalog.results import ImageArrangement, VariantSpec
from app.catalog.schemas import (
    BrandAdminResponse,
    BrandListItemResponse,
    BrandMergeRequest,
    BrandMovedResponse,
    BrandPageResponse,
    BrandUpdateRequest,
    CategoryCreateRequest,
    CategoryDetailResponse,
    CategoryResponse,
    CategoryUpdateRequest,
    ImportSummaryResponse,
    ProductCreateRequest,
    ProductImageResponse,
    ProductImagesArrangeRequest,
    ProductMovedResponse,
    ProductResponse,
    ProductUpdateRequest,
    ProductVariantRequest,
    SearchSuggestResponse,
    require_shade,
)
from app.catalog.serializers import (
    brand_admin_response,
    brand_list_item_response,
    brand_page_response,
    category_detail_response,
    category_response,
    image_response,
    product_response,
    suggest_response,
)
from app.catalog.service import (
    CategoryNestingError,
    CategoryNotFoundError,
    CategoryParentNotFoundError,
    CategoryService,
    DuplicateVariantVolumeError,
    EmptyVariantsError,
    FeaturedLimitError,
    GtinDuplicateError,
    GtinTakenError,
    ImageArrangementError,
    ImageTagUnknownError,
    ProductHasVariantsError,
    ProductImageNotFoundError,
    ProductKindMismatchError,
    ProductNotFoundError,
    ProductService,
    ShadeMissingError,
    ShadePricesDifferError,
    SlugAlreadyExistsError,
    SlugInHistoryError,
    TooManyImagesError,
    TooManyVariantsError,
    clean_tags,
)
from app.catalog.sorting import (
    CATALOG_ORDERS,
    DEFAULT_ORDER,
    CatalogSort,
    ProductOrder,
    SortDirection,
    SortField,
)
from app.common.limits import (
    MAX_IMAGE_ALT_LENGTH,
    MAX_PRODUCT_IMAGES,
    MAX_PRODUCT_VARIANTS,
    MAX_VOLUME_ML,
)
from app.common.schemas import PageResponse
from app.common.uploads import read_image, read_within
from app.db import get_session
from app.orders.service import OrdersService
from app.storage.service import discard_files, storage_service
from app.telegram.notify import notify_orders_item_dropped, notify_orders_repriced

router = APIRouter(tags=["catalog"])

MAX_IMPORT_BYTES = 10 * 1024 * 1024

# Everything `ProductService` refuses about a list of variants, and the code each one
# reaches the owner's form as. All of them are the form's to fix, so all are 409s the
# UI can point at a row with — never a 500 out of the unique index at flush.
_VARIANT_ERRORS = (
    EmptyVariantsError,
    DuplicateVariantVolumeError,
    TooManyVariantsError,
    ProductHasVariantsError,
    ShadeMissingError,
    ShadePricesDifferError,
    GtinDuplicateError,
    GtinTakenError,
)
_VARIANT_ERROR_CODES = {
    EmptyVariantsError: "product_variants_empty",
    DuplicateVariantVolumeError: "variant_volume_duplicate",
    TooManyVariantsError: "too_many_variants",
    ProductHasVariantsError: "product_has_variants",
    ShadeMissingError: "variant_shade_missing",
    ShadePricesDifferError: "variant_shade_prices_differ",
    GtinDuplicateError: "variant_gtin_duplicate",
    GtinTakenError: "gtin_taken",
}


def _hidden_design(product: Product) -> bool:
    """A certificate design while the storefront switch is off (`certificate_sale`)."""
    return product.kind == ProductKind.GIFT_CERTIFICATE and not certificates_on_sale()


def _variant_specs(variants: list[ProductVariantRequest] | None) -> list[VariantSpec] | None:
    """The request's variant rows as the service's own shape — None when it sent none.

    The barcode is checked here rather than by the schema, so that a wrong one reaches
    the form as `gtin_invalid` (422) and not as pydantic's English. A row that does not
    mention it keeps the variant's own (`gtin_given`).
    """
    if variants is None:
        return None
    try:
        return [
            VariantSpec(
                volume_ml=variant.volume_ml,
                price_cents=variant.price_cents,
                in_stock=variant.in_stock,
                shade=variant.shade,
                id=variant.id,
                gtin=normalize_gtin(variant.gtin),
                gtin_given="gtin" in variant.model_fields_set,
            )
            for variant in variants
        ]
    except InvalidGtinError as error:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "gtin_invalid") from error


def _variant_http_error(error: Exception) -> HTTPException:
    return HTTPException(status.HTTP_409_CONFLICT, _VARIANT_ERROR_CODES[type(error)])


@router.get("/categories", response_model=list[CategoryResponse])
async def list_categories(session: AsyncSession = Depends(get_session)) -> list[CategoryResponse]:
    categories = await CategoryService(session).list()
    return [category_response(category) for category in categories]


@router.get("/categories/{slug}", response_model=CategoryDetailResponse)
async def get_category(
    slug: str, session: AsyncSession = Depends(get_session)
) -> CategoryDetailResponse:
    """A category with the owner's text, for its page. No former slugs: a renamed category
    is a plain 404, as its page has always been."""
    try:
        category = await CategoryService(session).get_by_slug(slug)
    except CategoryNotFoundError as error:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "category_not_found") from error
    return category_detail_response(category)


@router.get("/admin/categories", response_model=list[CategoryDetailResponse])
async def list_admin_categories(
    session: AsyncSession = Depends(get_session),
    _admin: CurrentUser = Depends(require_admin),
) -> list[CategoryDetailResponse]:
    """The public list plus each category's text, which the editor needs."""
    categories = await CategoryService(session).list()
    return [category_detail_response(category) for category in categories]


@router.post(
    "/admin/categories",
    response_model=CategoryDetailResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_category(
    body: CategoryCreateRequest,
    session: AsyncSession = Depends(get_session),
    _admin: CurrentUser = Depends(require_admin),
) -> CategoryDetailResponse:
    try:
        category = await CategoryService(session).create(
            body.name, body.slug, body.sort_order, body.parent_id, body.description
        )
    except SlugAlreadyExistsError as error:
        raise HTTPException(status.HTTP_409_CONFLICT, "slug_already_exists") from error
    except CategoryParentNotFoundError as error:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "category_parent_not_found") from error
    except CategoryNestingError as error:
        raise HTTPException(status.HTTP_409_CONFLICT, "category_nesting_too_deep") from error

    await session.commit()
    return category_detail_response(category)


@router.patch("/admin/categories/{category_id}", response_model=CategoryDetailResponse)
async def update_category(
    category_id: uuid.UUID,
    body: CategoryUpdateRequest,
    session: AsyncSession = Depends(get_session),
    _admin: CurrentUser = Depends(require_admin),
) -> CategoryDetailResponse:
    updates = body.model_dump(exclude_unset=True)
    try:
        category = await CategoryService(session).update(category_id, updates)
    except CategoryNotFoundError as error:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "category_not_found") from error
    except SlugAlreadyExistsError as error:
        raise HTTPException(status.HTTP_409_CONFLICT, "slug_already_exists") from error
    except CategoryParentNotFoundError as error:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "category_parent_not_found") from error
    except CategoryNestingError as error:
        raise HTTPException(status.HTTP_409_CONFLICT, "category_nesting_too_deep") from error

    await session.commit()
    return category_detail_response(category)


@router.delete("/admin/categories/{category_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_category(
    category_id: uuid.UUID,
    session: AsyncSession = Depends(get_session),
    _admin: CurrentUser = Depends(require_admin),
) -> None:
    try:
        await CategoryService(session).delete(category_id)
    except CategoryNotFoundError as error:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "category_not_found") from error

    await session.commit()


@router.get("/brands", response_model=list[str])
async def list_brands(session: AsyncSession = Depends(get_session)) -> list[str]:
    return await ProductService(session).list_brands()


@router.get("/brand-pages", response_model=list[BrandListItemResponse])
async def list_brand_pages(
    session: AsyncSession = Depends(get_session),
) -> list[BrandListItemResponse]:
    """The `/brands` hub: every brand with a live product, by name.

    Not `GET /brands`: that one is the list of names the catalogue filter and the home
    page read, and a previous release still reads it in that shape. The two answer
    different screens and change for different reasons.
    """
    return [
        brand_list_item_response(entry) for entry in await BrandService(session).public_directory()
    ]


@router.get(
    "/brands/{slug}",
    response_model=BrandPageResponse,
    responses={status.HTTP_404_NOT_FOUND: {"model": BrandMovedResponse}},
)
async def get_brand(
    slug: str, session: AsyncSession = Depends(get_session)
) -> BrandPageResponse | JSONResponse:
    """A brand's page, or why this address has none.

    The brand comes back even with no live products (`productCount` 0) — whether such a
    page is worth showing is the site's call. A slug the brand used to have is a 404
    `brand_moved` with the current slug beside the code, exactly like `product_moved`:
    the site turns it into a permanent redirect. Anything else is `brand_not_found`.
    """
    service = BrandService(session)
    entry = await service.by_slug(slug)
    if entry is None:
        moved = await service.moved_to(slug)
        if moved is not None:
            return JSONResponse(
                status_code=status.HTTP_404_NOT_FOUND,
                content=BrandMovedResponse(slug=moved.slug).model_dump(),
            )
        raise HTTPException(status.HTTP_404_NOT_FOUND, "brand_not_found")
    return brand_page_response(entry)


@router.get("/products", response_model=PageResponse[ProductResponse])
async def list_products(
    category: str | None = Query(default=None),
    brand: str | None = Query(default=None, min_length=1, max_length=255),
    in_stock: bool | None = Query(default=None),
    q: str | None = Query(default=None, min_length=1, max_length=255),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    # Newest first unless asked otherwise. An unknown value is a 422 rather than a quiet
    # fall back to the default: a link with a mistyped `sort` should look broken, not
    # silently show a different order than the one it claims.
    sort: CatalogSort = Query(default=CatalogSort.NEW),
    # The owner's picks for the home page's hero (`is_featured`).
    featured: bool | None = Query(default=None),
    session: AsyncSession = Depends(get_session),
) -> PageResponse[ProductResponse]:
    products, total = await ProductService(session).list_public(
        category, in_stock, page, page_size, q, brand, CATALOG_ORDERS[sort], featured=featured
    )
    return PageResponse(
        items=[product_response(product) for product in products],
        total=total,
        page=page,
        page_size=page_size,
    )


@router.get("/search/suggest", response_model=SearchSuggestResponse)
async def suggest_search(
    # One character is a question too: the catalogue is small and mostly Cyrillic, where
    # a single letter already narrows it usefully, and the groups are capped at five rows
    # each anyway. Only an empty `q` is refused, because it asks for the whole catalogue.
    #
    # Below three characters the trigram indexes cannot help (a trigram needs three
    # characters to exist), so such a query is a sequential scan by construction. Fine at
    # this size; if the catalogue grows past a few thousand products, raise this floor
    # rather than hoping for an index.
    q: str = Query(min_length=1, max_length=255),
    session: AsyncSession = Depends(get_session),
) -> SearchSuggestResponse:
    """What the header search offers mid-typing: categories, brands, a few products.

    Separate from `GET /products?q=` rather than a flag on it. That endpoint answers
    the catalog page — paginated, filtered, whole products — while this one answers a
    dropdown, and the two differ in every part of the response.
    """
    return suggest_response(await ProductService(session).suggest(q))


@router.get(
    "/products/{slug}",
    response_model=ProductResponse,
    responses={status.HTTP_404_NOT_FOUND: {"model": ProductMovedResponse}},
)
async def get_product(
    slug: str, session: AsyncSession = Depends(get_session)
) -> ProductResponse | JSONResponse:
    """A live product, or the reason this address has none.

    The two failures are answered apart on purpose. A slug the catalogue never had is a
    404 — there is nothing at this address and never was. A slug whose product the owner
    withdrew is a 410: the address is known, the product is not on sale, and the site
    turns that into a redirect instead of a dead end, because a URL that collected search
    signals is worth more than the row behind it (`docs/seo.md`). Withdrawal is *not*
    permanent here — the xlsx import revives a product it meets again — so the redirect
    the site sends is temporary, whatever 410 usually implies.

    A slug the product *used to* have is a third answer: 404 `product_moved`, with the
    current slug beside the code, and the site turns it into a permanent redirect — a
    rename, unlike a withdrawal, is not undone by the next round. Not a 3xx from here:
    `fetch` would follow it on its own, and the page would render the product under the
    old address instead of redirecting to the new one. A withdrawn product behind an old
    slug is `product_gone`, exactly as behind its current one.
    """
    service = ProductService(session)
    product = await service.get_by_slug(slug, include_deleted=True)
    # While the certificate storefront is off a design does not exist for the public: the
    # same 404 as an unknown slug, whether it is reached by its slug, an old one, or archived.
    if product is not None and _hidden_design(product):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "product_not_found")
    if product is None:
        moved = await service.moved_to(slug)
        if moved is not None and _hidden_design(moved):
            raise HTTPException(status.HTTP_404_NOT_FOUND, "product_not_found")
        if moved is not None and moved.deleted_at is not None:
            raise HTTPException(status.HTTP_410_GONE, "product_gone")
        if moved is not None:
            return JSONResponse(
                status_code=status.HTTP_404_NOT_FOUND,
                content=ProductMovedResponse(slug=moved.slug).model_dump(),
            )
        raise HTTPException(status.HTTP_404_NOT_FOUND, "product_not_found")
    if product.deleted_at is not None:
        raise HTTPException(status.HTTP_410_GONE, "product_gone")
    return product_response(product)


@router.get("/admin/brands", response_model=list[str])
async def list_brands_admin(
    include_deleted: bool = Query(default=False, alias="includeDeleted"),
    session: AsyncSession = Depends(get_session),
    _admin: CurrentUser = Depends(require_admin),
) -> list[str]:
    """Same list as the public one, but it can cover soft-deleted products.

    The admin list has a "show deleted" switch, and a brand left only on
    deleted products would otherwise be unpickable there.
    """
    return await ProductService(session).list_brands(include_deleted)


@router.get("/admin/brands/directory", response_model=list[BrandAdminResponse])
async def list_brand_directory(
    session: AsyncSession = Depends(get_session),
    _admin: CurrentUser = Depends(require_admin),
) -> list[BrandAdminResponse]:
    """The brand directory with what the admin panel edits: spellings and product counts.

    Apart from `/admin/brands`, which stays a list of names for the product form and the
    filter — the two answer different screens and change for different reasons.
    """
    return [brand_admin_response(stats) for stats in await BrandService(session).directory()]


@router.patch("/admin/brands/{brand_id}", response_model=BrandAdminResponse)
async def update_brand(
    brand_id: uuid.UUID,
    body: BrandUpdateRequest,
    session: AsyncSession = Depends(get_session),
    _admin: CurrentUser = Depends(require_admin),
) -> BrandAdminResponse:
    service = BrandService(session)
    try:
        brand = await service.update(
            brand_id,
            name=body.name,
            slug=body.slug,
            alt_names=body.alt_names,
            aliases=body.aliases,
            description=body.description,
        )
    except BrandNotFoundError as error:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "brand_not_found") from error
    except BrandNameTakenError as error:
        raise HTTPException(status.HTTP_409_CONFLICT, "brand_name_taken") from error
    except BrandSlugTakenError as error:
        raise HTTPException(status.HTTP_409_CONFLICT, "brand_slug_taken") from error

    response = brand_admin_response(await service.stats(brand))
    await session.commit()
    return response


@router.post("/admin/brands/{brand_id}/merge", response_model=BrandAdminResponse)
async def merge_brand(
    brand_id: uuid.UUID,
    body: BrandMergeRequest,
    session: AsyncSession = Depends(get_session),
    _admin: CurrentUser = Depends(require_admin),
) -> BrandAdminResponse:
    """Fold the brand in the path into `targetId`, and answer with the brand that stays."""
    service = BrandService(session)
    try:
        brand = await service.merge(brand_id, body.target_id)
    except BrandNotFoundError as error:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "brand_not_found") from error
    except BrandMergeSelfError as error:
        raise HTTPException(status.HTTP_409_CONFLICT, "brand_merge_self") from error

    response = brand_admin_response(await service.stats(brand))
    await session.commit()
    return response


@router.get("/admin/products", response_model=PageResponse[ProductResponse])
async def list_products_admin(
    category: str | None = Query(default=None),
    brand: str | None = Query(default=None, min_length=1, max_length=255),
    in_stock: bool | None = Query(default=None, alias="inStock"),
    q: str | None = Query(default=None, min_length=1, max_length=255),
    include_deleted: bool = Query(default=False, alias="includeDeleted"),
    # "Which three are on the home page" — what the owner needs to know when a new pick is
    # refused for the limit.
    featured: bool | None = Query(default=None),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100, alias="pageSize"),
    # A column and a direction apart, unlike the storefront's finished choices: the
    # admin table sorts by clicking a header, and a second click turns it around.
    sort: SortField = Query(default=DEFAULT_ORDER.field),
    order: SortDirection = Query(default=DEFAULT_ORDER.direction),
    session: AsyncSession = Depends(get_session),
    _admin: CurrentUser = Depends(require_admin),
) -> PageResponse[ProductResponse]:
    products, total = await ProductService(session).list_admin(
        category,
        in_stock,
        page,
        page_size,
        q,
        include_deleted,
        brand,
        ProductOrder(sort, order),
        featured=featured,
    )
    return PageResponse(
        items=[product_response(product, include_hidden=True) for product in products],
        total=total,
        page=page,
        page_size=page_size,
    )


@router.get("/admin/products/{product_id}", response_model=ProductResponse)
async def get_product_by_id(
    product_id: uuid.UUID,
    session: AsyncSession = Depends(get_session),
    _admin: CurrentUser = Depends(require_admin),
) -> ProductResponse:
    try:
        product = await ProductService(session).get_by_id(product_id, kind=ProductKind.PRODUCT)
    except ProductNotFoundError as error:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "product_not_found") from error
    except ProductKindMismatchError as error:
        raise HTTPException(status.HTTP_409_CONFLICT, "product_kind_mismatch") from error
    return product_response(product, include_hidden=True)


@router.post("/admin/products", response_model=ProductResponse, status_code=status.HTTP_201_CREATED)
async def create_product(
    body: ProductCreateRequest,
    background_tasks: BackgroundTasks,
    session: AsyncSession = Depends(get_session),
    _admin: CurrentUser = Depends(require_admin),
) -> ProductResponse:
    try:
        product = await ProductService(session).create(
            body.name,
            body.slug,
            body.description,
            body.brand,
            body.price_cents,
            body.category_id,
            body.in_stock,
            body.volume_ml,
            _variant_specs(body.variants),
            body.description_html,
            body.is_featured,
            body.shade_label,
            body.search_name,
            body.alt_names,
        )
    except SlugAlreadyExistsError as error:
        raise HTTPException(status.HTTP_409_CONFLICT, "slug_already_exists") from error
    except SlugInHistoryError as error:
        raise HTTPException(status.HTTP_409_CONFLICT, "slug_in_history") from error
    except CategoryNotFoundError as error:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "category_not_found") from error
    except FeaturedLimitError as error:
        raise HTTPException(status.HTTP_409_CONFLICT, "featured_limit_reached") from error
    except _VARIANT_ERRORS as error:
        raise _variant_http_error(error) from error

    response = product_response(product, include_hidden=True)
    await session.commit()
    background_tasks.add_task(submit_urls, product_urls([product.slug]))
    return response


@router.patch("/admin/products/{product_id}", response_model=ProductResponse)
async def update_product(
    product_id: uuid.UUID,
    body: ProductUpdateRequest,
    background_tasks: BackgroundTasks,
    session: AsyncSession = Depends(get_session),
    _admin: CurrentUser = Depends(require_admin),
) -> ProductResponse:
    updates = body.model_dump(exclude_unset=True)
    # `variants` is not a column: it is handled by the service as a list, not assigned.
    updates.pop("variants", None)

    service = ProductService(session)
    try:
        # The address the product had: a renamed one is announced at both, the old one
        # now answering with a redirect to the new.
        old_slug = (await service.get_by_id(product_id)).slug
    except ProductNotFoundError as error:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "product_not_found") from error
    # Read before the write, because "which prices moved" and "which volumes went" are
    # only answerable against the old lists — and after the update the rows hold the new
    # ones. Two cheap queries on a path the owner walks by hand.
    before = await service.variant_prices(product_id)
    before_live = await service.live_variant_ids(product_id)
    before_shades = await service.variant_shades(product_id)
    try:
        product = await service.update(product_id, updates, _variant_specs(body.variants))
    except ProductNotFoundError as error:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "product_not_found") from error
    except SlugAlreadyExistsError as error:
        raise HTTPException(status.HTTP_409_CONFLICT, "slug_already_exists") from error
    except SlugInHistoryError as error:
        raise HTTPException(status.HTTP_409_CONFLICT, "slug_in_history") from error
    except CategoryNotFoundError as error:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "category_not_found") from error
    except FeaturedLimitError as error:
        raise HTTPException(status.HTTP_409_CONFLICT, "featured_limit_reached") from error
    except ProductKindMismatchError as error:
        raise HTTPException(status.HTTP_409_CONFLICT, "product_kind_mismatch") from error
    except _VARIANT_ERRORS as error:
        raise _variant_http_error(error) from error

    # A price edit is not only a catalog edit: orders still awaiting confirmation quote
    # these volumes, and leaving them on the old price means the owner charges one number
    # while the customer sees another. Only PENDING ones move — see `reprice_variants`.
    moved = {
        variant.id: variant.price_cents
        for variant in product.live_variants
        if variant.id in before and before[variant.id] != variant.price_cents
    }
    orders = OrdersService(session)
    # A shade renamed in place is the same variant under its corrected name, and the
    # orders waiting for confirmation follow it — see `rename_variants`. Before the
    # repricing, because a price notice quotes the line's shade: renamed and repriced in
    # one save, it would otherwise name the misspelling the owner just corrected.
    await orders.rename_variants(
        {
            variant.id: variant.shade
            for variant in product.live_variants
            if variant.id in before_shades and before_shades[variant.id] != variant.shade
        }
    )
    changes = await orders.reprice_variants(moved)

    # A volume dropped from the list is the same news as a product taken out of the
    # catalog, and it used to be no news at all: the storefront stopped offering it and
    # the cart dropped it silently, while orders waiting for an answer kept the line —
    # leaving the owner to reconcile a request for something they no longer sell.
    withdrawn = before_live - {variant.id for variant in product.live_variants}
    drops = await orders.drop_variants(list(withdrawn))

    response = product_response(product, include_hidden=True)
    await session.commit()
    background_tasks.add_task(notify_orders_repriced, changes)
    background_tasks.add_task(notify_orders_item_dropped, drops)
    background_tasks.add_task(submit_urls, product_urls([product.slug, old_slug]))
    return response


@router.delete("/admin/products/{product_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_product(
    product_id: uuid.UUID,
    background_tasks: BackgroundTasks,
    session: AsyncSession = Depends(get_session),
    _admin: CurrentUser = Depends(require_admin),
) -> None:
    try:
        slug = (await ProductService(session).soft_delete(product_id)).slug
    except ProductNotFoundError as error:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "product_not_found") from error
    except ProductKindMismatchError as error:
        raise HTTPException(status.HTTP_409_CONFLICT, "product_kind_mismatch") from error

    # The owner isn't going to buy a discontinued product, so it leaves the orders that
    # are still waiting for their answer. Confirmed and later ones keep it: those are a
    # record of what was agreed (see `drop_product`).
    drops = await OrdersService(session).drop_product(product_id)

    await session.commit()
    background_tasks.add_task(notify_orders_item_dropped, drops)
    background_tasks.add_task(submit_urls, product_urls([slug]))


@router.post("/admin/products/{product_id}/restore", response_model=ProductResponse)
async def restore_product(
    product_id: uuid.UUID,
    background_tasks: BackgroundTasks,
    session: AsyncSession = Depends(get_session),
    _admin: CurrentUser = Depends(require_admin),
) -> ProductResponse:
    try:
        product = await ProductService(session).restore(product_id)
    except ProductNotFoundError as error:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "product_not_found") from error
    except ProductKindMismatchError as error:
        raise HTTPException(status.HTTP_409_CONFLICT, "product_kind_mismatch") from error

    response = product_response(product, include_hidden=True)
    await session.commit()
    background_tasks.add_task(submit_urls, product_urls([product.slug]))
    return response


@router.post(
    "/admin/products/{product_id}/images",
    response_model=ProductImageResponse,
    status_code=status.HTTP_201_CREATED,
)
async def upload_product_image(
    product_id: uuid.UUID,
    file: UploadFile = File(...),
    alt: str | None = Form(default=None, max_length=MAX_IMAGE_ALT_LENGTH),
    # Which variants the photo shows, a field per tag; none is "any" (see
    # `ProductImage.volumes_ml`). Bounded by the variants they have to name.
    volumes_ml: list[Annotated[int, Field(gt=0, le=MAX_VOLUME_ML)]] = Form(
        default=[], alias="volumesMl", max_length=MAX_PRODUCT_VARIANTS
    ),
    # The length is checked once normalised, as `require_shade` checks it for the form.
    shades: list[str] = Form(default=[], max_length=MAX_PRODUCT_VARIANTS),
    # Shown for no variant (`ProductImage.hidden`) — the tags are ignored then. A field
    # of its own because a form cannot send an empty list, and no tags is already "any".
    hidden: bool = Form(default=False),
    session: AsyncSession = Depends(get_session),
    _admin: CurrentUser = Depends(require_admin),
) -> ProductImageResponse:
    compressed = await read_image(file)

    service = ProductService(session)
    try:
        product = await service.get_by_id(product_id)  # 404 up front, before touching storage
    except ProductNotFoundError as error:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "product_not_found") from error
    # The cheap refusals before the file is written: a gallery that is full, or a tag the
    # product has no variant for, would otherwise leave a stored file nothing points at.
    if len(product.images) >= MAX_PRODUCT_IMAGES:
        raise HTTPException(status.HTTP_409_CONFLICT, "too_many_images")
    try:
        volumes, tag_shades = (
            ([], [])
            if hidden
            else clean_tags(volumes_ml, [require_shade(shade) for shade in shades])
        )
    except ValueError as error:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "shade_too_long") from error
    try:
        ProductService.require_known_tags(product, volumes, tag_shades)
    except ImageTagUnknownError as error:
        raise HTTPException(status.HTTP_409_CONFLICT, "image_variant_unknown") from error

    # `add_image` checks both again, against the gallery read afresh: another request may
    # have filled it or withdrawn the variant since, and then the file is discarded below.
    key = await storage_service.save(f"image{compressed.extension}", compressed.content)
    try:
        image = await service.add_image(
            product_id, storage_service.url_for(key), alt, volumes, tag_shades, hidden
        )
    except ProductNotFoundError as error:
        await discard_files([storage_service.url_for(key)])
        raise HTTPException(status.HTTP_404_NOT_FOUND, "product_not_found") from error
    except TooManyImagesError as error:
        await discard_files([storage_service.url_for(key)])
        raise HTTPException(status.HTTP_409_CONFLICT, "too_many_images") from error
    except ImageTagUnknownError as error:
        await discard_files([storage_service.url_for(key)])
        raise HTTPException(status.HTTP_409_CONFLICT, "image_variant_unknown") from error

    await session.commit()
    return image_response(image)


@router.put(
    "/admin/products/{product_id}/images",
    response_model=list[ProductImageResponse],
)
async def arrange_product_images(
    product_id: uuid.UUID,
    body: ProductImagesArrangeRequest,
    session: AsyncSession = Depends(get_session),
    _admin: CurrentUser = Depends(require_admin),
) -> list[ProductImageResponse]:
    """The gallery's order and every photo's tags, saved together — see `arrange_images`."""
    try:
        images = await ProductService(session).arrange_images(
            product_id,
            [
                ImageArrangement(
                    id=entry.id,
                    volumes_ml=tuple(entry.volumes_ml),
                    shades=tuple(entry.shades),
                    hidden=entry.hidden,
                    alt=entry.alt,
                    alt_given="alt" in entry.model_fields_set,
                )
                for entry in body.images
            ],
        )
    except ProductNotFoundError as error:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "product_not_found") from error
    except ImageArrangementError as error:
        raise HTTPException(status.HTTP_409_CONFLICT, "product_images_mismatch") from error
    except ImageTagUnknownError as error:
        raise HTTPException(status.HTTP_409_CONFLICT, "image_variant_unknown") from error

    response = [image_response(image) for image in images]
    await session.commit()
    return response


@router.delete(
    "/admin/products/{product_id}/images/{image_id}", status_code=status.HTTP_204_NO_CONTENT
)
async def delete_product_image(
    product_id: uuid.UUID,
    image_id: uuid.UUID,
    background_tasks: BackgroundTasks,
    session: AsyncSession = Depends(get_session),
    _admin: CurrentUser = Depends(require_admin),
) -> None:
    try:
        url = await ProductService(session).delete_image(product_id, image_id)
    except ProductImageNotFoundError as error:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "product_image_not_found") from error

    await session.commit()
    # None when an order still shows this file: the row goes, the file stays.
    background_tasks.add_task(discard_files, [url] if url is not None else [])


@router.post("/admin/catalog/import", response_model=ImportSummaryResponse)
async def import_catalog(
    background_tasks: BackgroundTasks,
    file: UploadFile = File(...),
    session: AsyncSession = Depends(get_session),
    _admin: CurrentUser = Depends(require_admin),
) -> ImportSummaryResponse:
    content = await read_within(file, MAX_IMPORT_BYTES, "import_file_too_large")

    summary, changes, slugs = await CatalogImportService(session).import_file(
        file.filename or "", content
    )
    await session.commit()
    # After the commit, exactly as the hand-edit path does it: a message telling somebody
    # their order now costs more must not go out ahead of the transaction that made it so.
    background_tasks.add_task(notify_orders_repriced, changes)
    background_tasks.add_task(submit_urls, product_urls(slugs))
    return summary
