"""A variant's barcode (`ProductVariant.gtin`, SEO_PLAN.md 8.4) through every path that
writes it: the admin form (create and PATCH), the import and the export's round trip."""

from datetime import UTC, datetime

import pytest
from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.catalog.import_service import CatalogImportService
from app.catalog.models import Product
from app.catalog.results import VariantSpec
from app.catalog.router import _variant_specs
from app.catalog.schemas import ProductVariantRequest
from app.catalog.serializers import product_response
from app.catalog.service import GtinDuplicateError, GtinTakenError, ProductService
from app.export.products import CatalogExportService
from tests.integration.factories import make_product

EAN_A = "4006381333931"
EAN_B = "8809598454385"
UPC_C = "036000291452"


def _spec(volume_ml: int | None, gtin: str | None, **extra: object) -> VariantSpec:
    return VariantSpec(
        volume_ml=volume_ml,
        price_cents=100000 if volume_ml != 50 else 150000,
        in_stock=True,
        gtin=gtin,
        gtin_given=True,
        **extra,  # type: ignore[arg-type]
    )


async def _serum(session: AsyncSession, slug: str = "serum", *gtins: str | None) -> Product:
    first, second = (gtins + (None, None))[:2]
    return await ProductService(session).create(
        name="Serum",
        slug=slug,
        description=None,
        brand="Lulu",
        price_cents=100000,
        category_id=None,
        in_stock=True,
        variants=[_spec(30, first), _spec(50, second)],
    )


def _gtins(product: Product) -> dict[int | None, str | None]:
    return {variant.volume_ml: variant.gtin for variant in product.live_variants}


async def test_create_stores_a_barcode_per_variant(db_session: AsyncSession) -> None:
    product = await _serum(db_session, "serum", EAN_A, EAN_B)

    assert _gtins(product) == {30: EAN_A, 50: EAN_B}
    assert [variant.gtin for variant in product_response(product).variants] == [EAN_A, EAN_B]


async def test_a_row_that_does_not_mention_it_keeps_it(db_session: AsyncSession) -> None:
    product = await _serum(db_session, "serum", EAN_A, EAN_B)
    service = ProductService(db_session)
    ids = {variant.volume_ml: variant.id for variant in product.live_variants}

    # An older client: no `gtin` in the rows at all.
    await service.update(
        product.id,
        {},
        [
            VariantSpec(volume_ml=30, price_cents=110000, in_stock=True, id=ids[30]),
            VariantSpec(volume_ml=50, price_cents=150000, in_stock=True, id=ids[50]),
        ],
    )
    assert _gtins(product) == {30: EAN_A, 50: EAN_B}

    # Sent as null, it clears.
    await service.update(
        product.id, {}, [_spec(30, None, id=ids[30]), _spec(50, EAN_B, id=ids[50])]
    )
    assert _gtins(product) == {30: None, 50: EAN_B}


async def test_two_variants_can_swap_barcodes(db_session: AsyncSession) -> None:
    """No unique index to trip over halfway through the UPDATEs."""
    product = await _serum(db_session, "serum", EAN_A, EAN_B)
    ids = {variant.volume_ml: variant.id for variant in product.live_variants}

    await ProductService(db_session).update(
        product.id, {}, [_spec(30, EAN_B, id=ids[30]), _spec(50, EAN_A, id=ids[50])]
    )
    await db_session.flush()

    assert _gtins(product) == {30: EAN_B, 50: EAN_A}


async def test_one_barcode_twice_in_one_product_is_refused(db_session: AsyncSession) -> None:
    with pytest.raises(GtinDuplicateError):
        await _serum(db_session, "serum", EAN_A, EAN_A)


async def test_a_upc_and_its_ean_spelling_are_the_same_barcode(db_session: AsyncSession) -> None:
    with pytest.raises(GtinDuplicateError):
        await _serum(db_session, "serum", UPC_C, "0" + UPC_C)


async def test_a_barcode_of_another_product_is_refused(db_session: AsyncSession) -> None:
    await _serum(db_session, "serum", EAN_A)
    await db_session.flush()

    with pytest.raises(GtinTakenError):
        await _serum(db_session, "other-serum", None, EAN_A)


async def test_a_withdrawn_product_keeps_its_barcode(db_session: AsyncSession) -> None:
    """So that restoring it never has to choose between two owners of one barcode."""
    withdrawn = await _serum(db_session, "serum", EAN_A)
    withdrawn.deleted_at = datetime.now(UTC)
    await db_session.flush()

    with pytest.raises(GtinTakenError):
        await _serum(db_session, "other-serum", EAN_A)


async def test_a_withdrawn_variant_frees_its_barcode(db_session: AsyncSession) -> None:
    product = await _serum(db_session, "serum", EAN_A, EAN_B)
    ids = {variant.volume_ml: variant.id for variant in product.live_variants}
    await ProductService(db_session).update(product.id, {}, [_spec(30, EAN_A, id=ids[30])])
    await db_session.flush()

    other = await _serum(db_session, "other-serum", EAN_B)

    assert _gtins(other)[30] == EAN_B


def test_the_router_answers_a_wrong_barcode_with_its_own_code() -> None:
    row = ProductVariantRequest.model_validate(
        {"volumeMl": 30, "priceCents": 100, "gtin": "4006381333932"}
    )

    with pytest.raises(HTTPException) as caught:
        _variant_specs([row])

    assert caught.value.status_code == 422
    assert caught.value.detail == "gtin_invalid"


def test_the_router_tells_an_omitted_barcode_from_a_cleared_one() -> None:
    omitted, cleared, typed = _variant_specs(
        [
            ProductVariantRequest.model_validate({"volumeMl": 30, "priceCents": 100}),
            ProductVariantRequest.model_validate({"volumeMl": 50, "priceCents": 100, "gtin": ""}),
            ProductVariantRequest.model_validate(
                {"volumeMl": 70, "priceCents": 100, "gtin": "4006 3813 33931"}
            ),
        ]
    ) or [None, None, None]

    assert omitted is not None and (omitted.gtin, omitted.gtin_given) == (None, False)
    assert cleared is not None and (cleared.gtin, cleared.gtin_given) == (None, True)
    assert typed is not None and (typed.gtin, typed.gtin_given) == (EAN_A, True)


# --- import -------------------------------------------------------------------------------


async def _import(session: AsyncSession, csv: str) -> list[tuple[int, str]]:
    summary, _, _ = await CatalogImportService(session).import_file("x.csv", csv.encode())
    return [(error.row, error.message) for error in summary.errors]


async def _reload(session: AsyncSession, slug: str) -> Product:
    session.expire_all()
    return (
        await session.execute(
            select(Product).where(Product.slug == slug).options(selectinload(Product.variants))
        )
    ).scalar_one()


async def test_import_sets_a_barcode_per_row_and_an_empty_cell_clears_it(
    db_session: AsyncSession,
) -> None:
    await make_product(db_session, slug="cream", variants=[(30, 1000, True), (50, 1500, True)])

    errors = await _import(
        db_session,
        f"name,slug,price,volume,штрихкод\nCream,cream,10,30,{EAN_A}\nCream,cream,15,50,{EAN_B}\n",
    )
    assert errors == []
    assert _gtins(await _reload(db_session, "cream")) == {30: EAN_A, 50: EAN_B}

    errors = await _import(db_session, "name,slug,price,volume,gtin\nCream,cream,10,30,\n")
    assert errors == []
    assert _gtins(await _reload(db_session, "cream")) == {30: None, 50: EAN_B}


async def test_a_file_without_the_column_leaves_it_alone(db_session: AsyncSession) -> None:
    await _serum(db_session, "serum", EAN_A, EAN_B)
    await db_session.flush()

    errors = await _import(db_session, "name,slug,price,volume\nSerum,serum,1200,30\n")

    assert errors == []
    assert _gtins(await _reload(db_session, "serum")) == {30: EAN_A, 50: EAN_B}


async def test_a_revived_variant_gives_up_a_barcode_taken_meanwhile(
    db_session: AsyncSession,
) -> None:
    """Withdrawn, the 50 ml freed EAN_B and another product took it; a price list without
    a barcode column then brings the 50 ml back. The file is applied, the revived variant
    comes back without the barcode, and the row says why."""
    product = await _serum(db_session, "serum", EAN_A, EAN_B)
    ids = {variant.volume_ml: variant.id for variant in product.live_variants}
    await ProductService(db_session).update(product.id, {}, [_spec(30, EAN_A, id=ids[30])])
    await db_session.flush()
    await _serum(db_session, "other-serum", EAN_B)
    await db_session.flush()

    errors = await _import(
        db_session, "name,slug,price,volume\nSerum,serum,1000,30\nSerum,serum,1500,50\n"
    )

    assert len(errors) == 1
    assert errors[0][0] == 3
    assert "без штрихкода" in errors[0][1] and "other-serum" in errors[0][1]
    revived = await _reload(db_session, "serum")
    assert _gtins(revived) == {30: EAN_A, 50: None}
    assert _gtins(await _reload(db_session, "other-serum"))[30] == EAN_B


async def test_import_reports_a_wrong_barcode_per_row(db_session: AsyncSession) -> None:
    errors = await _import(db_session, "name,slug,price,ean\nCream,cream,10,4006381333932\n")

    assert len(errors) == 1
    assert errors[0][0] == 2
    assert errors[0][1].startswith("штрихкод не распознан")


async def test_import_refuses_a_barcode_another_product_has(db_session: AsyncSession) -> None:
    await _serum(db_session, "serum", EAN_A)
    await db_session.flush()

    errors = await _import(db_session, f"name,slug,price,gtin\nCream,cream,10,{EAN_A}\n")

    assert len(errors) == 1
    assert "уже указан у товара serum" in errors[0][1]


async def test_import_lets_a_barcode_move_once_its_holder_gave_it_up(
    db_session: AsyncSession,
) -> None:
    await _serum(db_session, "serum", EAN_A, EAN_B)
    await db_session.flush()

    # The 30 ml row clears it first; the 50 ml row may then take it.
    errors = await _import(
        db_session,
        f"name,slug,price,volume,gtin\nSerum,serum,1000,30,\nSerum,serum,1500,50,{EAN_A}\n",
    )

    assert errors == []
    assert _gtins(await _reload(db_session, "serum")) == {30: None, 50: EAN_A}


async def test_import_refuses_one_barcode_for_two_rows_of_a_file(db_session: AsyncSession) -> None:
    errors = await _import(
        db_session,
        f"name,slug,price,volume,gtin\nCream,cream,10,30,{EAN_A}\nCream,cream,15,50,{EAN_A}\n",
    )

    assert [row for row, _ in errors] == [3]


async def test_a_barcode_without_a_shade_column_is_refused_for_shades(
    db_session: AsyncSession,
) -> None:
    await ProductService(db_session).create(
        name="Помада",
        slug="pomada",
        description=None,
        brand="Lulu",
        price_cents=70000,
        category_id=None,
        in_stock=True,
        variants=[
            VariantSpec(volume_ml=None, price_cents=70000, in_stock=True, shade="01 Nude"),
            VariantSpec(volume_ml=None, price_cents=70000, in_stock=True, shade="05 Rose"),
        ],
    )
    await db_session.flush()

    errors = await _import(db_session, f"name,slug,price,gtin\nПомада,pomada,700,{EAN_A}\n")

    assert len(errors) == 1
    assert "штрихкод указывается для каждого тона" in errors[0][1]


async def test_export_writes_it_and_the_import_reads_it_back(db_session: AsyncSession) -> None:
    await _serum(db_session, "serum", EAN_A, None)
    await db_session.flush()

    content, _ = await CatalogExportService(db_session).export_products()
    summary, _, _ = await CatalogImportService(db_session).import_file("catalog.xlsx", content)

    assert summary.errors == []
    assert _gtins(await _reload(db_session, "serum")) == {30: EAN_A, 50: None}
