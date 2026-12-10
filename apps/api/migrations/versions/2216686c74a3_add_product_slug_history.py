"""add product slug history

Revision ID: 2216686c74a3
Revises: c5e81f3a9d42
Create Date: 2026-12-08 12:00:00.000000

`product_slug_history`: the slugs a product used to have, so that an old product URL
redirects to the current one (`SEO_PLAN.md`, 8.3). Expanding: a new table and nothing
else. The previous release never reads or writes it — a rename made after a rollback
simply leaves no row, which is how every rename before this migration went too.
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = '2216686c74a3'
down_revision: Union[str, Sequence[str], None] = 'c5e81f3a9d42'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    op.create_table(
        'product_slug_history',
        sa.Column('slug', sa.String(length=255), nullable=False),
        sa.Column('product_id', sa.Uuid(), nullable=False),
        sa.Column(
            'created_at',
            sa.DateTime(timezone=True),
            server_default=sa.text('now()'),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(['product_id'], ['products.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('slug'),
    )
    op.create_index(
        op.f('ix_product_slug_history_product_id'), 'product_slug_history', ['product_id']
    )


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_index(op.f('ix_product_slug_history_product_id'), table_name='product_slug_history')
    op.drop_table('product_slug_history')
