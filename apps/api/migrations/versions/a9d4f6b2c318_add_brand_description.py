"""add brands.description

Revision ID: a9d4f6b2c318
Revises: c5d8e2a7f190
Create Date: 2026-12-08 22:00:00.000000

The owner's text for a brand page (`SEO_PLAN.md`, 3.2): a few sentences of facts about
the brand, plain text. A brand page is indexable only once it has one.

Expanding. A nullable column nobody has to fill — the previous release never names it,
and the brands it creates (the import, the product form) simply have no text yet.
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'a9d4f6b2c318'
down_revision: Union[str, Sequence[str], None] = 'c5d8e2a7f190'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('brands', sa.Column('description', sa.Text(), nullable=True))


def downgrade() -> None:
    op.drop_column('brands', 'description')
