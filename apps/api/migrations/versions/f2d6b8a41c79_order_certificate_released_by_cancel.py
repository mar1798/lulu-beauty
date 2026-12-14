"""order_certificates.released_by_cancel

Revision ID: f2d6b8a41c79
Revises: e5a1c7d93b46
Create Date: 2026-12-12 12:00:00.000000

Expanding: one NOT NULL column with a constant default on a table the previous release never
touches. Marks the row a cancellation released, so a restore knows which one to take again.
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = "f2d6b8a41c79"
down_revision: Union[str, Sequence[str], None] = "e5a1c7d93b46"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    op.add_column(
        "order_certificates",
        sa.Column(
            "released_by_cancel", sa.Boolean(), server_default=sa.text("false"), nullable=False
        ),
    )


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_column("order_certificates", "released_by_cancel")
