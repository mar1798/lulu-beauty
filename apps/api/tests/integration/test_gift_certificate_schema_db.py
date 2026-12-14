"""Сертификат в каталоге: вид товара и номинал варианта в ключе уникальности."""

from datetime import UTC, datetime

import pytest
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.catalog.models import ProductKind, ProductVariant
from tests.integration.factories import make_product

pytestmark = pytest.mark.usefixtures("certificates_on_sale")


async def test_a_product_is_a_regular_product_by_default(db_session: AsyncSession) -> None:
    product = await make_product(db_session, slug="serum")

    assert product.kind is ProductKind.PRODUCT


async def test_a_certificate_holds_several_face_values(db_session: AsyncSession) -> None:
    """Ни объёма, ни оттенка у номинала нет: различает варианты только сам номинал."""
    product = await make_product(db_session, slug="gift", price_cents=100000)
    product.kind = ProductKind.GIFT_CERTIFICATE
    for face_value in (300000, 500000):
        db_session.add(
            ProductVariant(
                product_id=product.id,
                volume_ml=None,
                price_cents=face_value,
                face_value_cents=face_value,
            )
        )
    await db_session.flush()


async def test_a_live_face_value_cannot_repeat(db_session: AsyncSession) -> None:
    product = await make_product(db_session, slug="gift", price_cents=100000)
    product.kind = ProductKind.GIFT_CERTIFICATE
    db_session.add(
        ProductVariant(product_id=product.id, price_cents=300000, face_value_cents=300000)
    )
    await db_session.flush()
    db_session.add(
        ProductVariant(product_id=product.id, price_cents=300000, face_value_cents=300000)
    )

    with pytest.raises(IntegrityError):
        await db_session.flush()


async def test_a_withdrawn_face_value_does_not_block_adding_it_again(
    db_session: AsyncSession,
) -> None:
    """The index is partial on `deleted_at IS NULL`: a withdrawn value frees its slot."""
    product = await make_product(db_session, slug="gift", price_cents=100000)
    product.kind = ProductKind.GIFT_CERTIFICATE
    first = ProductVariant(product_id=product.id, price_cents=300000, face_value_cents=300000)
    db_session.add(first)
    await db_session.flush()
    first.deleted_at = datetime.now(UTC)
    await db_session.flush()

    db_session.add(
        ProductVariant(product_id=product.id, price_cents=300000, face_value_cents=300000)
    )
    await db_session.flush()


async def test_the_same_face_value_on_two_designs_is_fine(db_session: AsyncSession) -> None:
    for slug in ("gift-a", "gift-b"):
        product = await make_product(db_session, slug=slug, price_cents=100000)
        product.kind = ProductKind.GIFT_CERTIFICATE
        db_session.add(
            ProductVariant(product_id=product.id, price_cents=300000, face_value_cents=300000)
        )
    await db_session.flush()


async def test_the_database_defaults_kind_to_product(db_session: AsyncSession) -> None:
    """A row inserted without `kind`, as the previous release does, is a regular product."""
    await db_session.execute(
        text(
            "INSERT INTO products (id, name, slug, price_cents, in_stock) "
            "VALUES (gen_random_uuid(), 'Serum', 'raw-serum', 1000, true)"
        )
    )

    kind = await db_session.scalar(text("SELECT kind FROM products WHERE slug = 'raw-serum'"))

    assert kind == "PRODUCT"
