"""The slugs a product used to have, and what each of them answers (`SEO_PLAN.md`, 8.3)."""

from datetime import UTC, datetime

import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.catalog.import_service import CatalogImportService
from app.catalog.models import Product, ProductSlugHistory
from app.catalog.service import ProductService, SlugInHistoryError
from tests.integration.factories import make_product


async def _history(session: AsyncSession) -> dict[str, str]:
    """Every history row as old slug → the current slug of the product it points at."""
    result = await session.execute(
        select(ProductSlugHistory.slug, Product.slug).join(
            Product, Product.id == ProductSlugHistory.product_id
        )
    )
    return dict(result.tuples().all())


async def test_admin_rename_records_the_old_slug(db_session: AsyncSession) -> None:
    product = await make_product(db_session, slug="medicubee-toner")
    service = ProductService(db_session)

    await service.update(product.id, {"slug": "medicube-toner"})

    assert await _history(db_session) == {"medicubee-toner": "medicube-toner"}
    moved = await service.moved_to("medicubee-toner")
    assert moved is not None
    assert moved.id == product.id
    assert moved.slug == "medicube-toner"


async def test_an_edit_that_keeps_the_slug_records_nothing(db_session: AsyncSession) -> None:
    product = await make_product(db_session, slug="toner")

    await ProductService(db_session).update(product.id, {"slug": "toner", "name": "Новое имя"})

    assert await _history(db_session) == {}


async def test_a_chain_of_renames_resolves_to_the_current_slug(db_session: AsyncSession) -> None:
    """A → B → C: both A and B answer with C, in one hop each."""
    product = await make_product(db_session, slug="slug-a")
    service = ProductService(db_session)

    await service.update(product.id, {"slug": "slug-b"})
    await service.update(product.id, {"slug": "slug-c"})

    assert await _history(db_session) == {"slug-a": "slug-c", "slug-b": "slug-c"}
    for old in ("slug-a", "slug-b"):
        moved = await service.moved_to(old)
        assert moved is not None
        assert moved.slug == "slug-c"
    assert await service.moved_to("slug-c") is None


async def test_taking_back_an_old_slug_drops_its_history_row(db_session: AsyncSession) -> None:
    """A live slug must never redirect: the row for it goes, the one being left is kept."""
    product = await make_product(db_session, slug="slug-a")
    service = ProductService(db_session)

    await service.update(product.id, {"slug": "slug-b"})
    await service.update(product.id, {"slug": "slug-a"})

    assert await _history(db_session) == {"slug-b": "slug-a"}
    assert await service.moved_to("slug-a") is None


async def test_another_product_cannot_take_a_former_slug(db_session: AsyncSession) -> None:
    renamed = await make_product(db_session, slug="old-name")
    other = await make_product(db_session, slug="other")
    service = ProductService(db_session)
    await service.update(renamed.id, {"slug": "new-name"})

    with pytest.raises(SlugInHistoryError):
        await service.update(other.id, {"slug": "old-name"})
    with pytest.raises(SlugInHistoryError):
        await service.create("Твин", "old-name", None, "Brand", 1000, None, True)

    assert await _history(db_session) == {"old-name": "new-name"}


async def test_a_withdrawn_product_is_still_found_behind_its_old_slug(
    db_session: AsyncSession,
) -> None:
    """The router answers `product_gone` for it, as it does behind the current slug."""
    product = await make_product(db_session, slug="old-name")
    service = ProductService(db_session)
    await service.update(product.id, {"slug": "new-name"})
    await service.soft_delete(product.id)
    await db_session.flush()

    moved = await service.moved_to("old-name")
    assert moved is not None
    assert moved.deleted_at is not None


async def test_deleting_the_product_takes_its_history_with_it(db_session: AsyncSession) -> None:
    product = await make_product(db_session, slug="old-name")
    await ProductService(db_session).update(product.id, {"slug": "new-name"})
    await db_session.flush()

    await db_session.delete(product)
    await db_session.flush()

    assert (await db_session.execute(select(ProductSlugHistory))).first() is None


async def test_import_refuses_to_create_a_product_on_a_former_slug(
    db_session: AsyncSession,
) -> None:
    """A price list from before the rename must not put a twin on the old address.

    The row is reported, the rest of the file goes through, and the renamed product keeps
    its redirect.
    """
    product = await make_product(db_session, slug="centelian24-cream", price_cents=1000)
    await ProductService(db_session).update(product.id, {"slug": "centellian24-cream"})
    await db_session.flush()

    content = (
        "name,slug,price,brand\n"
        "Старый адрес,centelian24-cream,150.00,Centellian24\n"
        "Новый адрес,centellian24-cream,120.00,Centellian24\n"
    ).encode()
    summary, _, _ = await CatalogImportService(db_session).import_file("catalog.csv", content)

    assert (summary.created, summary.updated) == (0, 1)
    assert len(summary.errors) == 1
    assert summary.errors[0].row == 2
    assert "centellian24-cream" in summary.errors[0].message
    assert "—" not in summary.errors[0].message
    slugs = (await db_session.execute(select(Product.slug))).scalars().all()
    assert slugs == ["centellian24-cream"]
    assert await _history(db_session) == {"centelian24-cream": "centellian24-cream"}


async def test_import_updates_by_current_slug_without_touching_history(
    db_session: AsyncSession,
) -> None:
    """The import never renames: matching by slug means the slug stays what it was."""
    product = await make_product(db_session, slug="krem", deleted_at=datetime.now(UTC))

    content = "name,slug,price,brand\nКрем,krem,99.00,COSRX\n".encode()
    summary, _, _ = await CatalogImportService(db_session).import_file("catalog.csv", content)

    assert (summary.created, summary.updated, summary.errors) == (0, 1, [])
    await db_session.refresh(product)
    assert product.slug == "krem"
    assert await _history(db_session) == {}
