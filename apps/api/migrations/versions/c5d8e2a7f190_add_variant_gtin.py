"""add product_variants.gtin

Revision ID: c5d8e2a7f190
Revises: e3b5c8a1d407
Create Date: 2026-12-08 20:00:00.000000

The barcode of a variant (`SEO_PLAN.md`, 8.4): each volume and shade has its own, and
the product page writes it into the structured data for Lens and merchant listings.

Expanding. A nullable column nobody has to fill — the previous release never names it,
and the rows it inserts simply have no barcode — plus a plain (non-unique) partial index
for the "is this barcode taken" lookup. Uniqueness is the service's rule, not the
index's: see `ProductVariant.gtin`.
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'c5d8e2a7f190'
down_revision: Union[str, Sequence[str], None] = 'e3b5c8a1d407'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('product_variants', sa.Column('gtin', sa.String(length=14), nullable=True))
    op.create_index(
        'ix_product_variants_live_gtin_key',
        'product_variants',
        [sa.text("lpad(gtin, 14, '0')")],
        unique=False,
        postgresql_where=sa.text('deleted_at IS NULL AND gtin IS NOT NULL'),
    )


def downgrade() -> None:
    op.drop_index(
        'ix_product_variants_live_gtin_key',
        table_name='product_variants',
        postgresql_where=sa.text('deleted_at IS NULL AND gtin IS NOT NULL'),
    )
    op.drop_column('product_variants', 'gtin')
