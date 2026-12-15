"""orders_carts_without_cycle

Revision ID: b8e1d4a7c302
Revises: a3f7c1d9e582
Create Date: 2026-12-14 18:00:00.000000

Expanding: drops two NOT NULL constraints and adds one partial unique index. A gift
certificate can be requested while no cycle is open, so `carts.cycle_id` and
`orders.cycle_id` may be NULL. The existing UNIQUE (user_id, cycle_id) does not catch NULLs,
so a user's cycle-less cart is kept unique by a partial index instead.

Rollback-safe, but the `Migration guard` reports the unique index and wants a
`[contracting]` marker in the release merge commit (as for b8c2e4f6a130 and c5e81f3a9d42).
The index covers only rows with `cycle_id IS NULL`, and the previous release never writes
a NULL `cycle_id` (its columns were NOT NULL), so the index rejects none of its rows.
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = "b8e1d4a7c302"
down_revision: Union[str, Sequence[str], None] = "a3f7c1d9e582"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    op.alter_column("carts", "cycle_id", existing_type=sa.UUID(), nullable=True)
    op.alter_column("orders", "cycle_id", existing_type=sa.UUID(), nullable=True)
    op.create_index(
        "uq_carts_user_without_cycle",
        "carts",
        ["user_id"],
        unique=True,
        postgresql_where=sa.text("cycle_id IS NULL"),
    )


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_index(
        "uq_carts_user_without_cycle",
        table_name="carts",
        postgresql_where=sa.text("cycle_id IS NULL"),
    )
    op.alter_column("orders", "cycle_id", existing_type=sa.UUID(), nullable=False)
    op.alter_column("carts", "cycle_id", existing_type=sa.UUID(), nullable=False)
