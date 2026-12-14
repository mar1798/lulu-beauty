"""order_items.product_face_value_cents

Revision ID: c4a9e1d27b58
Revises: b8c2e4f6a130
Create Date: 2026-12-10 14:00:00.000000

Expanding: one nullable column. The previous release never writes it, so its rows carry NULL,
which is what goods lines hold anyway.
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "c4a9e1d27b58"
down_revision: Union[str, Sequence[str], None] = "b8c2e4f6a130"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    op.add_column("order_items", sa.Column("product_face_value_cents", sa.Integer(), nullable=True))


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_column("order_items", "product_face_value_cents")
