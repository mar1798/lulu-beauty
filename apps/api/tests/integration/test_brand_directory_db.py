"""The brand directory (SEO_PLAN.md, 8.2): the migration's backfill, the admin edits and
merges, how the import and the `?brand=` filter find a brand, and `products.brand` kept
equal to the brand's name for the previous release.
"""

import importlib.util
from datetime import UTC, datetime
from pathlib import Path
from types import ModuleType

import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.catalog.brands import (
    BrandMergeSelfError,
    BrandNameTakenError,
    BrandService,
    BrandSlugTakenError,
)
from app.catalog.import_service import CatalogImportService
from app.catalog.models import Brand, Product
from app.catalog.serializers import product_response
from app.catalog.service import ProductService
from app.export.products import CatalogExportService
from app.promotions.engine import Line, line_matches
from app.promotions.orders import load_line_tags
from app.promotions.rules import Target
from tests.integration.factories import make_product

MIGRATION = (
    Path(__file__).resolve().parents[2]
    / "migrations"
    / "versions"
    / "e3b5c8a1d407_add_brand_directory.py"
)


def _migration() -> ModuleType:
    spec = importlib.util.spec_from_file_location("brand_directory_migration", MIGRATION)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


async def _brands(session: AsyncSession) -> dict[str, Brand]:
    result = await session.execute(select(Brand))
    return {brand.name: brand for brand in result.scalars().all()}


async def _import(session: AsyncSession, content: str) -> None:
    summary, _, _ = await CatalogImportService(session).import_file("catalog.csv", content.encode())
    assert summary.errors == []


# --- the migration ---------------------------------------------------------------------


def test_the_plan_groups_only_case_space_and_punctuation() -> None:
    planned = _migration().plan_brands(
        [
            ("RoundLab", 2),
            ("Round Lab", 1),
            ("ROUNDLAB", 1),
            ("Centelian24", 1),
            ("Centellian24", 3),
            ("Dr.Althea", 1),
            ("Dr Althea", 1),
            ("   ", 4),
        ]
    )

    assert [(brand.name, brand.slug, brand.spellings) for brand in planned] == [
        ("Centelian24", "centelian24", ("Centelian24",)),
        ("Centellian24", "centellian24", ("Centellian24",)),
        # A tie goes to the alphabetically first spelling.
        ("Dr Althea", "dr-althea", ("Dr Althea", "Dr.Althea")),
        # The spelling most products use.
        ("RoundLab", "roundlab", ("ROUNDLAB", "Round Lab", "RoundLab")),
    ]


def test_the_plan_numbers_a_slug_two_brands_would_share() -> None:
    planned = _migration().plan_brands([("B:Lab", 1), ("B-Lab", 1), ("B Lab!", 1), ("Б Лаб", 1)])

    # "B:Lab", "B-Lab" and "B Lab!" are one key; "Б Лаб" is another brand to the rule (the
    # owner gives it to B:Lab as a Russian spelling), and its slug happens to be the same.
    assert sorted((brand.name, brand.slug) for brand in planned) == [
        ("B Lab!", "b-lab"),
        ("Б Лаб", "b-lab-2"),
    ]


async def test_the_backfill_points_every_product_at_its_brand(db_session: AsyncSession) -> None:
    for slug, brand in [
        ("a", "RoundLab"),
        ("b", "RoundLab"),
        ("c", "round lab"),
        ("d", "Centelian24"),
        ("e", "Centellian24"),
        ("f", "  "),
        ("g", None),
    ]:
        await make_product(db_session, slug=slug, brand=brand, legacy_brand=True)

    connection = await db_session.connection()
    await connection.run_sync(_migration().backfill)
    db_session.expire_all()

    brands = await _brands(db_session)
    assert sorted(brands) == ["Centelian24", "Centellian24", "RoundLab"]
    rows = (
        await db_session.execute(
            select(Product.slug, Product.brand, Product.brand_id).order_by(Product.slug)
        )
    ).all()
    assert [(slug, brand) for slug, brand, _ in rows] == [
        ("a", "RoundLab"),
        ("b", "RoundLab"),
        # Rewritten to the brand's name, so the string the old release reads agrees.
        ("c", "RoundLab"),
        ("d", "Centelian24"),
        ("e", "Centellian24"),
        ("f", "  "),
        ("g", None),
    ]
    ids = {slug: brand_id for slug, _, brand_id in rows}
    assert ids["a"] == ids["b"] == ids["c"] == brands["RoundLab"].id
    assert ids["d"] == brands["Centelian24"].id
    assert ids["e"] == brands["Centellian24"].id
    assert ids["f"] is None and ids["g"] is None


# --- the product form ------------------------------------------------------------------


async def test_create_finds_the_brand_by_any_spelling(db_session: AsyncSession) -> None:
    await make_product(db_session, slug="known", brand="Round Lab")
    service = ProductService(db_session)

    product = await service.create("Toner", "toner", None, "  ROUNDLAB ", 1000, None, True)

    assert product.brand == "Round Lab"
    assert product.brand_entry is not None and product.brand_entry.name == "Round Lab"
    assert len(await _brands(db_session)) == 1


async def test_create_makes_an_unknown_brand_with_a_latin_slug(db_session: AsyncSession) -> None:
    product = await ProductService(db_session).create(
        "Toner", "toner", None, "Dr.Althea", 1000, None, True
    )

    assert product.brand_entry is not None
    assert (product.brand_entry.name, product.brand_entry.slug) == ("Dr.Althea", "dr-althea")


async def test_update_moves_the_product_and_its_string(db_session: AsyncSession) -> None:
    await make_product(db_session, slug="other", brand="B:Lab")
    product = await make_product(db_session, slug="toner", brand="Lulu")

    await ProductService(db_session).update(product.id, {"brand": "b lab"})

    assert product.brand == "B:Lab"
    assert product.brand_entry is not None and product.brand_entry.name == "B:Lab"


async def test_the_response_carries_the_brand_and_the_alt_names(db_session: AsyncSession) -> None:
    product = await make_product(db_session, slug="toner", brand="B:Lab", alt_names=["тонер 9:1"])
    assert product.brand_entry is not None
    await BrandService(db_session).update(product.brand_entry.id, alt_names=["Б Лаб", "Би Лаб"])

    response = product_response(await ProductService(db_session).get_by_id(product.id))

    assert response.brand == "B:Lab"
    assert response.brand_info is not None
    assert response.brand_info.model_dump(by_alias=True) == {
        "name": "B:Lab",
        "slug": "b-lab",
        "altNames": ["Б Лаб", "Би Лаб"],
    }
    assert response.alt_names == ["тонер 9:1"]


async def test_alt_names_are_set_and_cleared_through_the_form(db_session: AsyncSession) -> None:
    service = ProductService(db_session)
    product = await service.create(
        "Toner", "toner", None, "B:Lab", 1000, None, True, alt_names=["тонер 9:1"]
    )
    assert product.alt_names == ["тонер 9:1"]

    await service.update(product.id, {"name": "Другое имя"})
    assert product.alt_names == ["тонер 9:1"]

    await service.update(product.id, {"alt_names": []})
    assert product.alt_names == []


# --- the admin directory ---------------------------------------------------------------


async def test_a_rename_rewrites_the_string_and_keeps_the_old_name(
    db_session: AsyncSession,
) -> None:
    product = await make_product(db_session, slug="cream", brand="Centelian24")
    assert product.brand_entry is not None
    service = BrandService(db_session)

    brand = await service.update(product.brand_entry.id, name="Centellian24", slug="centellian24")

    assert product.brand == "Centellian24"
    assert brand.aliases == ["Centelian24"]
    assert (brand.slug, brand.former_slugs) == ("centellian24", ["centelian24"])

    # An old price list still spelling it the old way lands on the renamed brand.
    await _import(db_session, "name,slug,price,brand\nКрем,cream,99,centelian24\n")
    assert product.brand == "Centellian24"
    assert sorted(await _brands(db_session)) == ["Centellian24"]


async def test_a_spelling_or_slug_of_another_brand_is_refused(db_session: AsyncSession) -> None:
    lab = await make_product(db_session, slug="toner", brand="B:Lab")
    other = await make_product(db_session, slug="cream", brand="Lulu")
    assert lab.brand_entry is not None and other.brand_entry is not None
    service = BrandService(db_session)
    await service.update(lab.brand_entry.id, alt_names=["Б Лаб"], slug="blab")

    with pytest.raises(BrandNameTakenError):
        await service.update(other.brand_entry.id, alt_names=["б-лаб"])
    with pytest.raises(BrandNameTakenError):
        await service.update(other.brand_entry.id, name="B Lab")
    with pytest.raises(BrandSlugTakenError):
        await service.update(other.brand_entry.id, slug="blab")
    # The slug B:Lab had before is still B:Lab's: a brand page will redirect it.
    with pytest.raises(BrandSlugTakenError):
        await service.update(other.brand_entry.id, slug="b-lab")


async def test_merge_moves_products_names_and_addresses(db_session: AsyncSession) -> None:
    typo = await make_product(db_session, slug="cream", brand="Centelian24")
    right = await make_product(db_session, slug="serum", brand="Centellian24")
    assert typo.brand_entry is not None and right.brand_entry is not None
    service = BrandService(db_session)
    await service.update(typo.brand_entry.id, alt_names=["Центелиан"])
    source_id, target_id = typo.brand_entry.id, right.brand_entry.id

    target = await service.merge(source_id, target_id)

    assert target.aliases == ["Centelian24"]
    assert target.alt_names == ["Центелиан"]
    assert target.former_slugs == ["centelian24"]
    assert await db_session.get(Brand, source_id) is None
    rows = (await db_session.execute(select(Product.brand, Product.brand_id))).all()
    assert set(rows) == {("Centellian24", target_id)}
    assert (await service.stats(target)).product_count == 2

    # The import and an old `?brand=` link both keep finding the merged name.
    await _import(db_session, "name,slug,price,brand\nКрем,cream,99,Centelian24\n")
    assert sorted(await _brands(db_session)) == ["Centellian24"]
    _, total = await ProductService(db_session).list_public(None, None, 1, 20, brand="Centelian24")
    assert total == 2


async def test_a_promotion_keeps_a_merged_or_renamed_brand(db_session: AsyncSession) -> None:
    typo = await make_product(db_session, slug="cream", brand="Centelian24")
    right = await make_product(db_session, slug="serum", brand="Centellian24")
    assert typo.brand_entry is not None and right.brand_entry is not None
    service = BrandService(db_session)
    await service.merge(typo.brand_entry.id, right.brand_entry.id)
    await service.update(right.brand_entry.id, name="Centellian 24 Lab")

    tags = await load_line_tags(db_session, [typo.id, right.id])

    for product in (typo, right):
        tag = tags[product.id]
        assert tag.brand == "Centellian 24 Lab"
        line = Line(
            product_id=product.id,
            variant_id=None,
            category_ids=tag.category_ids,
            brand=tag.brand,
            price_cents=100,
            quantity=1,
            brand_keys=tag.brand_keys,
        )
        # Named before the merge, before the rename, and after both.
        for named in ("Centelian24", "Centellian24", "centellian 24 lab"):
            assert line_matches(line, Target(brands=[named]))
        assert not line_matches(line, Target(brands=["COSRX"]))


async def test_a_brand_is_not_merged_into_itself(db_session: AsyncSession) -> None:
    product = await make_product(db_session, brand="Lulu")
    assert product.brand_entry is not None

    with pytest.raises(BrandMergeSelfError):
        await BrandService(db_session).merge(product.brand_entry.id, product.brand_entry.id)


async def test_the_directory_counts_live_products(db_session: AsyncSession) -> None:
    await make_product(db_session, brand="Lulu")
    await make_product(db_session, brand="Lulu")
    await make_product(db_session, brand="Gone", deleted_at=datetime.now(UTC))

    directory = await BrandService(db_session).directory()

    assert [(row.brand.name, row.product_count) for row in directory] == [
        ("Gone", 0),
        ("Lulu", 2),
    ]


# --- the import ------------------------------------------------------------------------


async def test_the_import_matches_a_russian_spelling(db_session: AsyncSession) -> None:
    lab = await make_product(db_session, slug="other", brand="B:Lab")
    assert lab.brand_entry is not None
    await BrandService(db_session).update(lab.brand_entry.id, alt_names=["Б Лаб"])

    await _import(
        db_session,
        "name,slug,price,brand\n"
        "Toner,toner,100,б лаб\nCream,cream,100,COSRX\nMask,mask,100,cosrx\n",
    )

    products = {
        product.slug: product
        for product in (await db_session.execute(select(Product))).scalars().all()
    }
    assert products["toner"].brand == "B:Lab"
    assert products["toner"].brand_id == lab.brand_entry.id
    # An unknown brand is created once, and the next row of the file finds it.
    assert products["cream"].brand == products["mask"].brand == "COSRX"
    assert products["cream"].brand_id == products["mask"].brand_id
    assert sorted(await _brands(db_session)) == ["B:Lab", "COSRX"]


async def test_a_refused_row_leaves_no_brand_behind(db_session: AsyncSession) -> None:
    await make_product(db_session, slug="kept", brand="COSRX")

    summary, _, _ = await CatalogImportService(db_session).import_file(
        "catalog.csv",
        (
            "name,slug,price,brand,volume,category\n"
            "Cream,cream,100,COSRX,30,\n"
            # Refused in the upsert loop, after the brand was resolved: a repeated variant.
            "Cream,cream,100,Ghost One,30,\n"
            # Refused while the row is read: the category is too long.
            f"Mask,mask,100,Ghost Two,30,{'x' * 300}\n"
            # Accepted: its new brand stays.
            "Serum,serum,100,Anua,50,\n"
            # Both accepted, and the second row's brand wins: the first one's is nobody's.
            "Toner,toner,100,Ghost Three,30,\n"
            "Toner,toner,100,Round Lab,50,\n"
        ).encode(),
    )
    await db_session.flush()

    assert sorted(error.row for error in summary.errors) == [3, 4]
    assert sorted(await _brands(db_session)) == ["Anua", "COSRX", "Round Lab"]


async def test_the_import_sets_and_clears_alt_names(db_session: AsyncSession) -> None:
    product = await make_product(db_session, slug="toner", alt_names=["старое"])
    other = await make_product(db_session, slug="cream", alt_names=["крем"])

    await _import(
        db_session,
        'name,slug,price,altNames\nToner,toner,100,"тонер 9:1;  тонер  би лаб ,"\nCream,cream,1,\n',
    )

    assert product.alt_names == ["тонер 9:1", "тонер би лаб"]
    assert other.alt_names == []


async def test_the_import_reports_too_many_alt_names(db_session: AsyncSession) -> None:
    product = await make_product(db_session, slug="toner", alt_names=["тонер"])

    summary, _, _ = await CatalogImportService(db_session).import_file(
        "catalog.csv", b'name,slug,price,altNames\nToner,toner,100,"a, b, c, d"\n'
    )

    assert [(error.row, error.message) for error in summary.errors] == [
        (2, "«как ещё называют»: не больше 3 вариантов")
    ]
    assert product.alt_names == ["тонер"]


async def test_the_export_round_trip_keeps_brand_and_alt_names(db_session: AsyncSession) -> None:
    product = await make_product(
        db_session, slug="toner", brand="B:Lab", alt_names=["тонер 9:1", "тонер би лаб"]
    )

    content, _ = await CatalogExportService(db_session).export_products()
    summary, _, _ = await CatalogImportService(db_session).import_file("catalog.xlsx", content)

    assert (summary.updated, summary.errors) == (1, [])
    assert product.alt_names == ["тонер 9:1", "тонер би лаб"]
    assert product.brand == "B:Lab"
    assert sorted(await _brands(db_session)) == ["B:Lab"]


# --- the catalogue filter --------------------------------------------------------------


async def test_the_filter_takes_a_name_a_slug_or_a_legacy_string(
    db_session: AsyncSession,
) -> None:
    await make_product(db_session, name="Toner", brand="B:Lab")
    # Saved by the previous release: the string alone, no brand id.
    await make_product(db_session, name="Cream", brand="B:Lab", legacy_brand=True)
    await make_product(db_session, name="Other", brand="Lulu")
    service = ProductService(db_session)

    for value in ("B:Lab", "b lab", "b-lab"):
        found, _ = await service.list_public(None, None, 1, 20, brand=value)
        names = {product.name for product in found}
        assert "Toner" in names and "Other" not in names, value

    found, _ = await service.list_public(None, None, 1, 20, brand="B:Lab")
    assert {product.name for product in found} == {"Toner", "Cream"}


async def test_brand_names_come_from_the_directory_and_legacy_rows(
    db_session: AsyncSession,
) -> None:
    await make_product(db_session, brand="Lulu")
    await make_product(db_session, brand="Bloom", legacy_brand=True)

    assert await ProductService(db_session).list_brands() == ["Bloom", "Lulu"]


# --- the public brand pages (SEO_PLAN.md, 3.2) -------------------------------------------


async def test_the_hub_lists_only_brands_with_live_products(db_session: AsyncSession) -> None:
    await make_product(db_session, slug="a", brand="Lulu")
    await make_product(db_session, slug="b", brand="Lulu")
    await make_product(db_session, slug="c", brand="anua")
    await make_product(db_session, slug="d", brand="Gone", deleted_at=datetime.now(UTC))
    await make_product(db_session, slug="e", brand="Lulu", deleted_at=datetime.now(UTC))

    hub = await BrandService(db_session).public_directory()

    # Alphabetical ignoring case; a withdrawn product counts for nothing.
    assert [(entry.brand.name, entry.product_count) for entry in hub] == [
        ("anua", 1),
        ("Lulu", 2),
    ]


async def test_a_brand_page_is_found_by_slug_and_by_a_former_one(
    db_session: AsyncSession,
) -> None:
    product = await make_product(db_session, slug="toner", brand="BLab")
    await make_product(db_session, slug="gone", brand="BLab", deleted_at=datetime.now(UTC))
    assert product.brand_entry is not None
    service = BrandService(db_session)
    await service.update(product.brand_entry.id, slug="b-lab")

    entry = await service.by_slug("b-lab")
    assert entry is not None
    assert (entry.brand.name, entry.product_count) == ("BLab", 1)

    # "blab" was its slug before the edit: no longer a page, a redirect.
    assert await service.by_slug("blab") is None
    moved = await service.moved_to("blab")
    assert moved is not None and moved.slug == "b-lab"
    assert await service.moved_to("never") is None


async def test_the_brand_page_lists_products_by_the_brand_slug(db_session: AsyncSession) -> None:
    await make_product(db_session, slug="toner", brand="B:Lab")
    await make_product(db_session, slug="cream", brand="B:Lab")
    await make_product(db_session, slug="serum", brand="Anua")

    products, total = await ProductService(db_session).list_public(None, None, 1, 20, brand="b-lab")

    assert total == 2
    assert sorted(product.slug for product in products) == ["cream", "toner"]


async def test_the_description_is_set_tidied_and_cleared(db_session: AsyncSession) -> None:
    product = await make_product(db_session, brand="Anua")
    assert product.brand_entry is not None
    service = BrandService(db_session)

    brand = await service.update(product.brand_entry.id, description=" Абзац.\r\n\r\n\r\nЕщё. ")
    assert brand.description == "Абзац.\n\nЕщё."

    # Omitted leaves it alone; empty clears it.
    brand = await service.update(product.brand_entry.id, alt_names=["Ануа"])
    assert brand.description == "Абзац.\n\nЕщё."
    brand = await service.update(product.brand_entry.id, description="")
    assert brand.description is None


async def test_a_merge_keeps_the_target_text_or_takes_the_source_one(
    db_session: AsyncSession,
) -> None:
    typo = await make_product(db_session, slug="cream", brand="Centelian24")
    right = await make_product(db_session, slug="serum", brand="Centellian24")
    other = await make_product(db_session, slug="toner", brand="Anua")
    assert typo.brand_entry is not None and right.brand_entry is not None
    assert other.brand_entry is not None
    service = BrandService(db_session)
    await service.update(typo.brand_entry.id, description="Текст опечатки.")

    # The target had no text: the source's survives the merge.
    target = await service.merge(typo.brand_entry.id, right.brand_entry.id)
    assert target.description == "Текст опечатки."

    await service.update(other.brand_entry.id, description="Текст Anua.")
    target = await service.merge(right.brand_entry.id, other.brand_entry.id)
    assert target.description == "Текст Anua."
