"""Model → response mapping for catalog entities.

Lives outside the router because it is not the router's alone: the wishlist returns
whole products, and a second hand-written copy of this mapping is exactly how a field
added to ProductResponse ends up populated on one endpoint and missing on the other.
"""

from app.catalog.brands import BrandStats, PublicBrand
from app.catalog.certificate_schemas import (
    CertificateDesignResponse,
    FaceValueResponse,
    PublicCertificateResponse,
)
from app.catalog.images import primary_image
from app.catalog.models import Brand, Category, Product, ProductImage
from app.catalog.results import CatalogSuggestions
from app.catalog.schemas import (
    BrandAdminResponse,
    BrandListItemResponse,
    BrandPageResponse,
    BrandSummaryResponse,
    CategoryDetailResponse,
    CategoryResponse,
    ProductImageResponse,
    ProductResponse,
    ProductVariantResponse,
    SearchSuggestResponse,
    SuggestCategoryResponse,
    SuggestProductResponse,
)


def category_response(category: Category) -> CategoryResponse:
    return CategoryResponse(
        id=category.id,
        name=category.name,
        slug=category.slug,
        sort_order=category.sort_order,
        parent_id=category.parent_id,
    )


def category_detail_response(category: Category) -> CategoryDetailResponse:
    return CategoryDetailResponse(
        id=category.id,
        name=category.name,
        slug=category.slug,
        sort_order=category.sort_order,
        parent_id=category.parent_id,
        description=category.description,
    )


def image_response(image: ProductImage) -> ProductImageResponse:
    return ProductImageResponse(
        id=image.id,
        url=image.url,
        alt=image.alt,
        sort_order=image.sort_order,
        is_primary=image.is_primary,
        volumes_ml=list(image.volumes_ml or []),
        shades=list(image.shades or []),
        hidden=image.hidden,
    )


def brand_summary(brand: Brand | None) -> BrandSummaryResponse | None:
    if brand is None:
        return None
    return BrandSummaryResponse(
        name=brand.name, slug=brand.slug, alt_names=list(brand.alt_names or [])
    )


def brand_admin_response(stats: BrandStats) -> BrandAdminResponse:
    brand = stats.brand
    return BrandAdminResponse(
        id=brand.id,
        name=brand.name,
        slug=brand.slug,
        alt_names=list(brand.alt_names or []),
        aliases=list(brand.aliases or []),
        description=brand.description,
        product_count=stats.product_count,
    )


def brand_list_item_response(entry: PublicBrand) -> BrandListItemResponse:
    brand = entry.brand
    return BrandListItemResponse(
        name=brand.name,
        slug=brand.slug,
        alt_names=list(brand.alt_names or []),
        product_count=entry.product_count,
        has_description=bool(brand.description),
    )


def brand_page_response(entry: PublicBrand) -> BrandPageResponse:
    brand = entry.brand
    return BrandPageResponse(
        name=brand.name,
        slug=brand.slug,
        alt_names=list(brand.alt_names or []),
        description=brand.description,
        product_count=entry.product_count,
    )


def _images(product: Product, include_hidden: bool) -> list[ProductImageResponse]:
    if include_hidden:
        return [image_response(image) for image in product.images]
    primary = primary_image(product.images)
    return [
        image_response(image).model_copy(update={"is_primary": image is primary})
        for image in product.images
        if not image.hidden
    ]


def _face_values(product: Product) -> list[FaceValueResponse]:
    return [
        FaceValueResponse(
            id=variant.id,
            face_value_cents=variant.face_value_cents or variant.price_cents,
            in_stock=variant.in_stock,
        )
        for variant in product.live_variants
    ]


def product_response(product: Product, *, include_hidden: bool = False) -> ProductResponse:
    """The product as an endpoint returns it.

    Hidden photos (`ProductImage.hidden`) only with `include_hidden`, which is for the
    admin endpoints: the storefront never sees them, and the first photo it does see is
    its primary one, whatever place the hidden ones take in the gallery.
    """
    images = _images(product, include_hidden)
    return ProductResponse(
        id=product.id,
        name=product.name,
        slug=product.slug,
        description=product.description,
        description_html=product.description_html,
        brand=product.brand,
        brand_info=brand_summary(product.brand_entry),
        alt_names=list(product.alt_names or []),
        search_name=product.search_name,
        price_cents=product.price_cents,
        volume_ml=product.volume_ml,
        category_id=product.category_id,
        in_stock=product.in_stock,
        kind=product.kind,
        is_featured=product.is_featured,
        shade_label=product.shade_label,
        # Only the live ones: a withdrawn volume still has a row (orders quote it), but
        # it is not something the storefront may offer or the admin form may show back.
        variants=[
            ProductVariantResponse(
                id=variant.id,
                volume_ml=variant.volume_ml,
                shade=variant.shade,
                price_cents=variant.price_cents,
                in_stock=variant.in_stock,
                gtin=variant.gtin,
                face_value_cents=variant.face_value_cents,
            )
            for variant in product.live_variants
        ],
        deleted_at=product.deleted_at,
        created_at=product.created_at,
        updated_at=product.updated_at,
        images=images,
    )


def certificate_response(product: Product) -> CertificateDesignResponse:
    """A certificate design for the admin: every photo, the live face values only."""
    return CertificateDesignResponse(
        id=product.id,
        name=product.name,
        slug=product.slug,
        description=product.description,
        description_html=product.description_html,
        search_name=product.search_name,
        alt_names=list(product.alt_names or []),
        price_cents=product.price_cents,
        in_stock=product.in_stock,
        face_values=_face_values(product),
        images=[image_response(image) for image in product.images],
        deleted_at=product.deleted_at,
        created_at=product.created_at,
        updated_at=product.updated_at,
    )


def public_certificate_response(product: Product) -> PublicCertificateResponse:
    """A certificate design for the storefront: no hidden photos, no admin fields."""
    return PublicCertificateResponse(
        id=product.id,
        name=product.name,
        slug=product.slug,
        description=product.description,
        description_html=product.description_html,
        price_cents=product.price_cents,
        in_stock=product.in_stock,
        face_values=_face_values(product),
        images=_images(product, include_hidden=False),
    )


def suggest_response(suggestions: CatalogSuggestions) -> SearchSuggestResponse:
    return SearchSuggestResponse(
        categories=[
            SuggestCategoryResponse(name=category.name, slug=category.slug)
            for category in suggestions.categories
        ],
        brands=suggestions.brands,
        products=[
            SuggestProductResponse(
                id=product.id,
                name=product.name,
                slug=product.slug,
                brand=product.brand,
                price_cents=product.price_cents,
                variant_count=len(product.live_variants),
                price_varies=len({variant.price_cents for variant in product.live_variants}) > 1,
                in_stock=product.in_stock,
                image_url=None if (image := primary_image(product.images)) is None else image.url,
                image_alt=None if image is None else image.alt,
            )
            for product in suggestions.products
        ],
    )
