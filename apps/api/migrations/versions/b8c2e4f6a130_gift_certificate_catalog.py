"""gift certificate catalogue: products.kind, product_variants.face_value_cents

Revision ID: b8c2e4f6a130
Revises: d3f7a91c5e20
Create Date: 2026-12-10 12:00:00.000000

Rollback-safe, but the `Migration guard` reports the recreated `uq_product_variants_live_key`
(`create_index (unique)`), so the release carrying it needs a `[contracting]` marker in the
merge commit. The index only gains a column: the previous release never writes
`face_value_cents`, so its rows carry NULL there and NULLS NOT DISTINCT keeps the key exactly
what it was for them. Only a certificate's second face value, which the previous release
cannot create, is newly allowed.

`products.kind` defaults to `PRODUCT` in the database, so the previous release's inserts keep
working. A rolled-back release has no `kind` filter, though, and would show certificate designs
as ordinary goods.
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

# revision identifiers, used by Alembic.
revision: str = "b8c2e4f6a130"
down_revision: Union[str, Sequence[str], None] = "d3f7a91c5e20"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

product_kind = postgresql.ENUM("PRODUCT", "GIFT_CERTIFICATE", name="product_kind")


def upgrade() -> None:
    """Upgrade schema.

    The type is created on its own: `add_column` does not create an enum type. The server
    default makes every existing product a `PRODUCT` and keeps the previous release's
    inserts working after a rollback. The live key gains `face_value_cents`; it is NULL on
    every existing row, and NULLS NOT DISTINCT keeps NULL equal to NULL, so the key means
    exactly what it meant before for them.
    """
    product_kind.create(op.get_bind())
    op.add_column(
        "products",
        sa.Column(
            "kind",
            postgresql.ENUM(name="product_kind", create_type=False),
            server_default="PRODUCT",
            nullable=False,
        ),
    )
    op.add_column("product_variants", sa.Column("face_value_cents", sa.Integer(), nullable=True))
    op.drop_index(
        "uq_product_variants_live_key",
        table_name="product_variants",
        postgresql_where=sa.text("deleted_at IS NULL"),
    )
    op.create_index(
        "uq_product_variants_live_key",
        "product_variants",
        ["product_id", "volume_ml", sa.text("lower(shade)"), "face_value_cents"],
        unique=True,
        postgresql_nulls_not_distinct=True,
        postgresql_where=sa.text("deleted_at IS NULL"),
    )


def downgrade() -> None:
    """Downgrade schema.

    Certificate products and their variants, if any, are soft-deleted first, before the old
    index is recreated: without `face_value_cents` in the key two live face values would
    collide on it. The rows stay (orders may reference them) but drop out of the live index
    and of every listing.
    """
    op.execute(
        "UPDATE product_variants SET deleted_at = now() WHERE deleted_at IS NULL AND product_id IN "
        "(SELECT id FROM products WHERE kind = 'GIFT_CERTIFICATE')"
    )
    op.execute(
        "UPDATE products SET deleted_at = now() WHERE kind = 'GIFT_CERTIFICATE' AND deleted_at IS NULL"
    )
    op.drop_index(
        "uq_product_variants_live_key",
        table_name="product_variants",
        postgresql_where=sa.text("deleted_at IS NULL"),
    )
    op.create_index(
        "uq_product_variants_live_key",
        "product_variants",
        ["product_id", "volume_ml", sa.text("lower(shade)")],
        unique=True,
        postgresql_nulls_not_distinct=True,
        postgresql_where=sa.text("deleted_at IS NULL"),
    )
    op.drop_column("product_variants", "face_value_cents")
    op.drop_column("products", "kind")
    product_kind.drop(op.get_bind())
