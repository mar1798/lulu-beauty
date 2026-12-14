"""gift_certificate_templates

Revision ID: a3f7c1d9e582
Revises: f2d6b8a41c79
Create Date: 2026-12-12 15:30:00.000000

Expanding: one new table, unique per design, that the previous release never touches. It
holds the PDF template image and the boxes for the code, face value and expiry date.
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql


# revision identifiers, used by Alembic.
revision: str = "a3f7c1d9e582"
down_revision: Union[str, Sequence[str], None] = "f2d6b8a41c79"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    op.create_table(
        "gift_certificate_templates",
        sa.Column("product_id", sa.UUID(), nullable=False),
        sa.Column("image_url", sa.String(length=2048), nullable=False),
        sa.Column("width_px", sa.Integer(), nullable=False),
        sa.Column("height_px", sa.Integer(), nullable=False),
        sa.Column("boxes", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "width_px > 0 AND height_px > 0", name="ck_gift_certificate_templates_size"
        ),
        sa.ForeignKeyConstraint(["product_id"], ["products.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("product_id"),
    )


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_table("gift_certificate_templates")
