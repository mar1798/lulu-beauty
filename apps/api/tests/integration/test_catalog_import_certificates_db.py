"""The price-list import never touches a gift-certificate design."""

from datetime import UTC, datetime

import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.catalog.import_service import CatalogImportService
from app.catalog.models import Product, ProductKind, ProductSlugHistory
from tests.integration.factories import make_product

pytestmark = pytest.mark.usefixtures("certificates_on_sale")


async def _design(session: AsyncSession, slug: str, *, archived: bool = False) -> Product:
    design = await make_product(
        session,
        name="Сертификат",
        slug=slug,
        price_cents=500000,
        deleted_at=datetime.now(UTC) if archived else None,
    )
    design.kind = ProductKind.GIFT_CERTIFICATE
    await session.flush()
    return design


async def _import(session: AsyncSession, content: str) -> tuple[int, int, list[tuple[int, str]]]:
    summary, _, _ = await CatalogImportService(session).import_file("catalog.csv", content.encode())
    return summary.created, summary.updated, [(e.row, e.message) for e in summary.errors]


async def test_a_row_on_a_live_design_slug_is_an_error_and_changes_nothing(
    db_session: AsyncSession,
) -> None:
    design = await _design(db_session, "gift-card")
    await make_product(db_session, slug="toner")
    before = (design.name, design.price_cents, design.deleted_at, len(design.variants))

    created, updated, errors = await _import(
        db_session,
        "name,slug,price,brand\nПодмена,gift-card,10.00,COSRX\nТонер,toner,20.00,COSRX\n",
    )

    assert (created, updated) == (0, 1)
    assert [row for row, _ in errors] == [2]
    assert "gift-card" in errors[0][1]
    assert "подарочным сертификатом" in errors[0][1]
    assert "—" not in errors[0][1]
    await db_session.refresh(design, ["variants"])
    assert (design.name, design.price_cents, design.deleted_at, len(design.variants)) == before
    assert design.kind == ProductKind.GIFT_CERTIFICATE


async def test_an_archived_design_is_not_revived(db_session: AsyncSession) -> None:
    design = await _design(db_session, "old-card", archived=True)

    created, updated, errors = await _import(db_session, "name,slug,price\nКарта,old-card,10.00\n")

    assert (created, updated) == (0, 0)
    assert [row for row, _ in errors] == [2]
    await db_session.refresh(design)
    assert design.deleted_at is not None
    assert design.name == "Сертификат"
    slugs = (await db_session.execute(select(Product.slug))).scalars().all()
    assert slugs == ["old-card"]


async def test_a_former_slug_of_a_design_is_taken_too(db_session: AsyncSession) -> None:
    design = await _design(db_session, "card-v1")
    design.slug = "card-v2"
    db_session.add(ProductSlugHistory(product_id=design.id, slug="card-v1"))
    await db_session.flush()
    assert (await db_session.execute(select(ProductSlugHistory.slug))).scalars().all() == [
        "card-v1"
    ]

    created, updated, errors = await _import(
        db_session, "name,slug,price\nКарта,card-v1,10.00\nКарта,card-v2,10.00\n"
    )

    assert (created, updated) == (0, 0)
    assert [row for row, _ in errors] == [2, 3]
    assert all("подарочным сертификатом" in message for _, message in errors)


async def test_goods_around_a_design_import_as_before(db_session: AsyncSession) -> None:
    await _design(db_session, "gift-card")

    created, updated, errors = await _import(
        db_session, "name,slug,price,brand\nТонер,toner,20.00,COSRX\n"
    )

    assert (created, updated, errors) == (1, 0, [])
    design = (
        await db_session.execute(select(Product).where(Product.slug == "gift-card"))
    ).scalar_one()
    assert design.deleted_at is None


async def test_a_goods_product_whose_slug_is_in_a_design_history_is_updated(
    db_session: AsyncSession,
) -> None:
    design = await _design(db_session, "card-v2")
    goods = await make_product(db_session, slug="toner")
    db_session.add(ProductSlugHistory(product_id=design.id, slug="toner"))
    await db_session.flush()

    created, updated, errors = await _import(
        db_session, "name,slug,price,brand\nТонер,toner,20.00,COSRX\n"
    )

    assert (created, updated, errors) == (0, 1, [])
    await db_session.refresh(goods)
    assert goods.deleted_at is None
