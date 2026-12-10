"""add categories.description

Revision ID: d3f7a91c5e20
Revises: a9d4f6b2c318
Create Date: 2026-12-09 18:00:00.000000

The owner's text for a category page (`SEO_PLAN.md`, 3.3): what the category is and how
to choose in it, plain text.

Expanding. A nullable column nobody has to fill — the previous release never names it,
and the categories it creates (the admin form, the xlsx import) simply have no text yet.
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'd3f7a91c5e20'
down_revision: Union[str, Sequence[str], None] = 'a9d4f6b2c318'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('categories', sa.Column('description', sa.Text(), nullable=True))


def downgrade() -> None:
    op.drop_column('categories', 'description')
