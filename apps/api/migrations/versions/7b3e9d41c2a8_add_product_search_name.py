"""add product search name

Revision ID: 7b3e9d41c2a8
Revises: 2216686c74a3
Create Date: 2026-12-08 15:00:00.000000

`products.search_name`: the owner's short name for the product page's `<title>`, so that
the price fits in it (`SEO_PLAN.md`, 8.1). Expanding: one nullable column and nothing
else. The previous release neither reads nor writes it, and NULL is exactly what every
product had before — the title falls back to brand and name.
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = '7b3e9d41c2a8'
down_revision: Union[str, Sequence[str], None] = '2216686c74a3'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    op.add_column('products', sa.Column('search_name', sa.String(length=255), nullable=True))


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_column('products', 'search_name')
