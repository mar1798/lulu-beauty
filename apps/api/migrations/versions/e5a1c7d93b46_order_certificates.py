"""order_certificates

Revision ID: e5a1c7d93b46
Revises: 63e98f9277df
Create Date: 2026-12-12 10:00:00.000000

Expanding: one new table with its own enum; no existing table changes and the previous
release never touches it. `order_id` is SET NULL (deferred, like gift_certificates.source_order_id) so a
spent row survives deleting its order as history and still counts against the balance;
`certificate_id` is NO ACTION because certificates are never deleted. The partial unique index allows one live
(non-RELEASED) row per order.
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = "e5a1c7d93b46"
down_revision: Union[str, Sequence[str], None] = "63e98f9277df"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    op.create_table(
        "order_certificates",
        sa.Column("order_id", sa.UUID(), nullable=True),
        sa.Column("certificate_id", sa.UUID(), nullable=False),
        sa.Column("amount_cents", sa.Integer(), nullable=False),
        sa.Column(
            "status",
            sa.Enum("RESERVED", "USED", "RELEASED", name="order_certificate_status"),
            server_default="RESERVED",
            nullable=False,
        ),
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
        sa.CheckConstraint("amount_cents > 0", name="ck_order_certificates_amount"),
        sa.ForeignKeyConstraint(["certificate_id"], ["gift_certificates.id"], ondelete="NO ACTION"),
        sa.ForeignKeyConstraint(
            ["order_id"],
            ["orders.id"],
            ondelete="SET NULL",
            deferrable=True,
            initially="DEFERRED",
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        op.f("ix_order_certificates_certificate_id"),
        "order_certificates",
        ["certificate_id"],
        unique=False,
    )
    op.create_index(
        "uq_order_certificates_live_order",
        "order_certificates",
        ["order_id"],
        unique=True,
        postgresql_where=sa.text("status <> 'RELEASED'"),
    )


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_index(
        "uq_order_certificates_live_order",
        table_name="order_certificates",
        postgresql_where=sa.text("status <> 'RELEASED'"),
    )
    op.drop_index(op.f("ix_order_certificates_certificate_id"), table_name="order_certificates")
    op.drop_table("order_certificates")
    op.execute("DROP TYPE order_certificate_status")
