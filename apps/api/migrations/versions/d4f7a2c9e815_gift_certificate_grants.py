"""gift_certificate_grants

Revision ID: d4f7a2c9e815
Revises: b8e1d4a7c302
Create Date: 2026-12-30 12:00:00.000000

Expanding: four nullable columns on `gift_certificates` for certificates an admin grants by
hand, a unique constraint on the new `request_id` and a foreign key on the new
`granted_by_id`. The previous release knows none of them and leaves them NULL.
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = "d4f7a2c9e815"
down_revision: Union[str, Sequence[str], None] = "b8e1d4a7c302"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    op.add_column("gift_certificates", sa.Column("request_id", sa.UUID(), nullable=True))
    op.add_column("gift_certificates", sa.Column("granted_by_id", sa.UUID(), nullable=True))
    op.add_column(
        "gift_certificates", sa.Column("grant_note", sa.String(length=300), nullable=True)
    )
    op.add_column(
        "gift_certificates", sa.Column("gift_message", sa.String(length=300), nullable=True)
    )
    op.create_unique_constraint(
        "uq_gift_certificates_request_id", "gift_certificates", ["request_id"]
    )
    op.create_foreign_key(
        "gift_certificates_granted_by_id_fkey",
        "gift_certificates",
        "users",
        ["granted_by_id"],
        ["id"],
        ondelete="SET NULL",
        deferrable=True,
        initially="DEFERRED",
    )


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_constraint(
        "gift_certificates_granted_by_id_fkey", "gift_certificates", type_="foreignkey"
    )
    op.drop_constraint("uq_gift_certificates_request_id", "gift_certificates", type_="unique")
    op.drop_column("gift_certificates", "gift_message")
    op.drop_column("gift_certificates", "grant_note")
    op.drop_column("gift_certificates", "granted_by_id")
    op.drop_column("gift_certificates", "request_id")
