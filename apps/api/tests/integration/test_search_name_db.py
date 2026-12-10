"""`Product.search_name` — the owner's short name for the page's `<title>` (SEO_PLAN.md, 8.1).

Through every path that writes it: the admin form (create and PATCH), the import, and the
export's round trip back through the import.
"""

from sqlalchemy.ext.asyncio import AsyncSession

from app.catalog.import_service import CatalogImportService
from app.catalog.serializers import product_response
from app.catalog.service import ProductService
from app.export.products import CatalogExportService
from tests.integration.factories import make_product


async def test_create_stores_it_and_the_response_carries_it(db_session: AsyncSession) -> None:
    product = await ProductService(db_session).create(
        "B:Lab 9:1 Perfect Balance Rice Adlay Ferment Milky Essence Toner",
        "b-lab-toner",
        None,
        "B:Lab",
        224000,
        None,
        True,
        search_name="Тонер B:Lab 9:1 Perfect Balance",
    )

    assert product.search_name == "Тонер B:Lab 9:1 Perfect Balance"
    assert product_response(product).search_name == "Тонер B:Lab 9:1 Perfect Balance"


async def test_a_product_without_one_answers_null(db_session: AsyncSession) -> None:
    created = await make_product(db_session, slug="plain")
    product = await ProductService(db_session).get_by_id(created.id)

    assert product_response(product).search_name is None


async def test_patch_sets_and_clears_it(db_session: AsyncSession) -> None:
    product = await make_product(db_session, slug="toner", brand="B:Lab")
    service = ProductService(db_session)

    await service.update(product.id, {"search_name": "Тонер B:Lab"})
    assert product.search_name == "Тонер B:Lab"

    # A PATCH that does not mention it leaves it alone.
    await service.update(product.id, {"name": "Другое имя"})
    assert product.search_name == "Тонер B:Lab"

    await service.update(product.id, {"search_name": None})
    assert product.search_name is None


async def test_import_sets_it_and_an_empty_cell_clears_it(db_session: AsyncSession) -> None:
    product = await make_product(db_session, slug="toner", search_name="Старое")
    other = await make_product(db_session, slug="cream", search_name="Крем Lulu")
    service = CatalogImportService(db_session)

    content = (
        "name,slug,price,searchName\nToner,toner,100,  Тонер   B:Lab  \nCream,cream,200,\n"
    ).encode()
    summary, _, _ = await service.import_file("catalog.csv", content)

    assert summary.errors == []
    assert product.search_name == "Тонер B:Lab"
    assert other.search_name is None


async def test_a_file_without_the_column_leaves_it_alone(db_session: AsyncSession) -> None:
    product = await make_product(db_session, slug="toner", search_name="Тонер B:Lab")

    summary, _, _ = await CatalogImportService(db_session).import_file(
        "catalog.csv", b"name,slug,price\nToner,toner,150\n"
    )

    assert summary.errors == []
    assert product.search_name == "Тонер B:Lab"


async def test_import_reports_a_name_past_the_title_budget(db_session: AsyncSession) -> None:
    product = await make_product(db_session, slug="toner", search_name="Тонер B:Lab")

    content = f"name,slug,price,search_name\nToner,toner,150,{'x' * 61}\n".encode()
    summary, _, _ = await CatalogImportService(db_session).import_file("catalog.csv", content)

    assert [(error.row, error.message) for error in summary.errors] == [
        (2, "название для поиска длиннее 60 символов")
    ]
    assert product.search_name == "Тонер B:Lab"


async def test_the_export_round_trip_keeps_it(db_session: AsyncSession) -> None:
    product = await make_product(
        db_session, slug="toner", brand="B:Lab", search_name="Тонер B:Lab 9:1"
    )

    content, _ = await CatalogExportService(db_session).export_products()
    summary, _, _ = await CatalogImportService(db_session).import_file("catalog.xlsx", content)

    assert (summary.updated, summary.errors) == (1, [])
    assert product.search_name == "Тонер B:Lab 9:1"
