"""A gift certificate design in the catalogue: creation, face values, refusals."""

import uuid

import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from app.catalog.models import Product, ProductKind
from app.catalog.results import FaceValueSpec
from app.catalog.service import (
    CertificateFieldNotAllowedError,
    DuplicateFaceValueError,
    EmptyVariantsError,
    FaceValueImmutableError,
    FaceValueInvalidError,
    ProductKindMismatchError,
    ProductService,
)
from tests.integration.factories import make_product

pytestmark = pytest.mark.usefixtures("certificates_on_sale")


def _values(*cents: int) -> list[FaceValueSpec]:
    return [FaceValueSpec(face_value_cents=value) for value in cents]


async def _certificate(session: AsyncSession, *cents: int) -> Product:
    return await ProductService(session).create_certificate(
        name="Gift certificate",
        slug="gift",
        face_values=_values(*(cents or (300000, 500000))),
        description="A gift",
    )


def _live(product: Product) -> dict[int, uuid.UUID]:
    return {v.face_value_cents: v.id for v in product.live_variants if v.face_value_cents}


async def test_create_makes_one_variant_per_face_value(db_session: AsyncSession) -> None:
    product = await _certificate(db_session, 500000, 300000, 1000000)

    assert product.kind is ProductKind.GIFT_CERTIFICATE
    assert product.brand is None and product.category_id is None
    assert product.volume_ml is None
    # In list order; a variant costs its face value, the product its cheapest one.
    assert [v.face_value_cents for v in product.live_variants] == [500000, 300000, 1000000]
    for variant in product.live_variants:
        assert variant.price_cents == variant.face_value_cents
        assert variant.volume_ml is None and variant.shade is None and variant.gtin is None
    assert product.price_cents == 300000
    assert product.in_stock is True


@pytest.mark.parametrize("bad", [0, -100])
async def test_a_non_positive_face_value_is_refused(db_session: AsyncSession, bad: int) -> None:
    with pytest.raises(FaceValueInvalidError):
        await _certificate(db_session, 300000, bad)


async def test_empty_and_repeated_face_values_are_refused(db_session: AsyncSession) -> None:
    service = ProductService(db_session)
    with pytest.raises(EmptyVariantsError):
        await service.create_certificate(name="Certificate", slug="gift", face_values=[])
    with pytest.raises(DuplicateFaceValueError):
        await _certificate(db_session, 300000, 300000)


async def test_update_adds_and_withdraws_face_values(db_session: AsyncSession) -> None:
    product = await _certificate(db_session, 300000, 500000)
    kept = _live(product)[500000]

    await ProductService(db_session).update_certificate(product.id, {}, _values(500000, 1000000))

    live = _live(product)
    assert set(live) == {500000, 1000000}
    assert live[500000] == kept  # the same row stayed
    withdrawn = [v for v in product.variants if v.deleted_at is not None]
    assert [v.face_value_cents for v in withdrawn] == [300000]
    assert product.price_cents == 500000


async def test_a_withdrawn_face_value_comes_back_as_itself(db_session: AsyncSession) -> None:
    service = ProductService(db_session)
    product = await _certificate(db_session, 300000, 500000)
    original = _live(product)[300000]
    await service.update_certificate(product.id, {}, _values(500000))

    await service.update_certificate(product.id, {}, _values(300000, 500000))

    assert _live(product)[300000] == original
    assert len(product.variants) == 2
    assert all(v.deleted_at is None for v in product.variants)


async def test_a_changed_face_value_on_an_existing_variant_is_refused(
    db_session: AsyncSession,
) -> None:
    product = await _certificate(db_session, 300000)
    variant_id = _live(product)[300000]

    with pytest.raises(FaceValueImmutableError):
        await ProductService(db_session).update_certificate(
            product.id, {}, [FaceValueSpec(face_value_cents=400000, id=variant_id)]
        )

    assert _live(product) == {300000: variant_id}


async def test_the_same_id_with_its_own_value_is_a_plain_keep(db_session: AsyncSession) -> None:
    product = await _certificate(db_session, 300000)
    variant_id = _live(product)[300000]

    await ProductService(db_session).update_certificate(
        product.id,
        {"name": "New name"},
        [FaceValueSpec(face_value_cents=300000, in_stock=False, id=variant_id)],
    )

    assert product.name == "New name"
    assert _live(product) == {300000: variant_id}
    assert product.in_stock is False


async def test_goods_fields_are_refused_for_a_certificate(db_session: AsyncSession) -> None:
    product = await _certificate(db_session)
    service = ProductService(db_session)

    for field, value in (
        ("brand", "Round Lab"),
        ("category_id", None),
        ("volume_ml", 50),
        ("price_cents", 1),
        ("kind", ProductKind.PRODUCT),
    ):
        with pytest.raises(CertificateFieldNotAllowedError):
            await service.update_certificate(product.id, {field: value})


async def test_the_goods_update_refuses_a_certificate(db_session: AsyncSession) -> None:
    product = await _certificate(db_session)

    with pytest.raises(ProductKindMismatchError):
        await ProductService(db_session).update(product.id, {"name": "Other"})


async def test_the_certificate_update_refuses_goods(db_session: AsyncSession) -> None:
    goods = await make_product(db_session, slug="serum")

    with pytest.raises(ProductKindMismatchError):
        await ProductService(db_session).update_certificate(goods.id, {"name": "Other"})


async def test_goods_are_unaffected(db_session: AsyncSession) -> None:
    goods = await make_product(
        db_session, slug="serum", variants=[(30, 1000, True), (50, 1800, True)]
    )

    updated = await ProductService(db_session).update(goods.id, {"name": "Serum 2"})

    assert updated.kind is ProductKind.PRODUCT
    assert updated.price_cents == 1000
    assert all(v.face_value_cents is None for v in updated.live_variants)


async def test_the_product_stock_flag_is_not_editable_for_a_certificate(
    db_session: AsyncSession,
) -> None:
    product = await _certificate(db_session)

    with pytest.raises(CertificateFieldNotAllowedError):
        await ProductService(db_session).update_certificate(product.id, {"in_stock": False})


async def test_stock_is_derived_from_the_face_values(db_session: AsyncSession) -> None:
    service = ProductService(db_session)
    product = await service.create_certificate(
        name="Gift certificate",
        slug="gift",
        face_values=[
            FaceValueSpec(face_value_cents=300000, in_stock=False),
            FaceValueSpec(face_value_cents=500000, in_stock=False),
        ],
    )
    assert product.in_stock is False

    await service.update_certificate(
        product.id,
        {},
        [
            FaceValueSpec(face_value_cents=300000, in_stock=False),
            FaceValueSpec(face_value_cents=500000, in_stock=True),
        ],
    )
    assert product.in_stock is True


async def test_create_stores_search_name_and_alt_names(db_session: AsyncSession) -> None:
    product = await ProductService(db_session).create_certificate(
        name="Gift certificate",
        slug="gift",
        face_values=_values(300000),
        search_name="certificate",
        alt_names=["gift card"],
    )

    assert product.search_name == "certificate"
    assert product.alt_names == ["gift card"]
