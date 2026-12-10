"""add brand directory

Revision ID: e3b5c8a1d407
Revises: 7b3e9d41c2a8
Create Date: 2026-12-08 18:00:00.000000

The brand directory (`SEO_PLAN.md`, 8.2; the brand pages of 3.2 are built on it later):
a `brands` table, `products.brand_id` pointing at it, and `products.alt_names` for the
Russian names a product is searched by.

Expanding. A new table, a nullable foreign key nobody has to fill, and an array column
the database fills itself (`server_default '{}'`). `products.brand` stays and stays
written — the previous release reads only it, and after a rollback it keeps inserting
products with the string alone, which the new code accepts (`brand_id` NULL).

The data step creates one brand per distinct brand string, **grouping only the strings
that differ by case, spaces or punctuation** ("RoundLab", "Round Lab", "ROUNDLAB"). It
does not guess beyond that: "Centelian24" and "Centellian24" stay two brands, and the
owner merges them in the admin panel. A group takes the spelling most of its products
use (alphabetically first on a tie), and every product of the group is rewritten to it,
so `products.brand` equals the brand's name from the first moment.
"""
import re
import uuid
from collections import defaultdict
from collections.abc import Iterable
from dataclasses import dataclass
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql


# revision identifiers, used by Alembic.
revision: str = 'e3b5c8a1d407'
down_revision: Union[str, Sequence[str], None] = '7b3e9d41c2a8'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


# Frozen copies of `app.catalog.brands.brand_key` and `app.catalog.slugs.slugify`, not
# imports: a migration has to go on doing what it did when it ran, whatever the
# application's rules become later.
_TRANSLITERATION = {
    "а": "a", "б": "b", "в": "v", "г": "g", "д": "d", "е": "e", "ё": "e", "ж": "zh",
    "з": "z", "и": "i", "й": "y", "к": "k", "л": "l", "м": "m", "н": "n", "о": "o",
    "п": "p", "р": "r", "с": "s", "т": "t", "у": "u", "ф": "f", "х": "h", "ц": "ts",
    "ч": "ch", "ш": "sh", "щ": "sch", "ъ": "", "ы": "y", "ь": "", "э": "e", "ю": "yu",
    "я": "ya",
}  # fmt: skip


def brand_key(value: str) -> str:
    key = "".join(char for char in value.lower() if char.isalnum())
    return key or value.strip().lower()


def slugify(value: str) -> str:
    transliterated = "".join(_TRANSLITERATION.get(char, char) for char in value.lower())
    return re.sub(r"[^a-z0-9]+", "-", transliterated).strip("-")[:240].strip("-")


@dataclass(frozen=True)
class PlannedBrand:
    name: str
    name_key: str
    slug: str
    # Every stored spelling of the brand, exactly as the products hold it.
    spellings: tuple[str, ...]


def plan_brands(counts: Iterable[tuple[str, int]]) -> list[PlannedBrand]:
    """The brands to create from `(stored brand string, number of products)` pairs.

    Pure, so that the grouping rule is tested without a database. Blank strings are
    left out — such a product has no brand, and gets no brand id.
    """
    groups: dict[str, dict[str, int]] = defaultdict(dict)
    for spelling, count in counts:
        name = " ".join(spelling.split())
        if not name:
            continue
        groups[brand_key(name)][spelling] = count

    planned: list[PlannedBrand] = []
    taken: set[str] = set()
    named = sorted(
        (
            (
                # The most used spelling, tidied; ties go to the alphabetically first.
                " ".join(min(spellings, key=lambda value: (-spellings[value], value)).split()),
                key,
                spellings,
            )
            for key, spellings in groups.items()
        ),
        key=lambda item: (item[0].lower(), item[0]),
    )
    for name, key, spellings in named:
        base = slugify(name) or "brand"
        slug = base
        number = 2
        while slug in taken:
            slug = f"{base}-{number}"
            number += 1
        taken.add(slug)
        planned.append(
            PlannedBrand(name=name, name_key=key, slug=slug, spellings=tuple(sorted(spellings)))
        )
    return planned


def backfill(connection: sa.Connection) -> None:
    """Create the brands and point every product at its own. Run inside `upgrade()`."""
    counts = connection.execute(
        sa.text(
            "SELECT brand, count(*) FROM products"
            " WHERE brand IS NOT NULL AND btrim(brand) <> '' GROUP BY brand"
        )
    ).tuples()
    insert = sa.text(
        "INSERT INTO brands (id, name, name_key, slug) VALUES (:id, :name, :name_key, :slug)"
    )
    point = sa.text(
        "UPDATE products SET brand_id = :id, brand = :name WHERE brand = ANY(:spellings)"
    ).bindparams(sa.bindparam("spellings", type_=postgresql.ARRAY(sa.String())))
    for brand in plan_brands(counts):
        brand_id = uuid.uuid4()
        connection.execute(
            insert,
            {"id": brand_id, "name": brand.name, "name_key": brand.name_key, "slug": brand.slug},
        )
        connection.execute(
            point, {"id": brand_id, "name": brand.name, "spellings": list(brand.spellings)}
        )


def upgrade() -> None:
    """Upgrade schema."""
    op.create_table(
        'brands',
        sa.Column('id', sa.Uuid(), nullable=False),
        sa.Column('name', sa.String(length=255), nullable=False),
        sa.Column('name_key', sa.String(length=255), nullable=False),
        sa.Column('slug', sa.String(length=255), nullable=False),
        sa.Column(
            'alt_names',
            postgresql.ARRAY(sa.String(length=255)),
            server_default=sa.text("'{}'"),
            nullable=False,
        ),
        sa.Column(
            'aliases',
            postgresql.ARRAY(sa.String(length=255)),
            server_default=sa.text("'{}'"),
            nullable=False,
        ),
        sa.Column(
            'former_slugs',
            postgresql.ARRAY(sa.String(length=255)),
            server_default=sa.text("'{}'"),
            nullable=False,
        ),
        sa.Column(
            'created_at',
            sa.DateTime(timezone=True),
            server_default=sa.text('now()'),
            nullable=False,
        ),
        sa.Column(
            'updated_at',
            sa.DateTime(timezone=True),
            server_default=sa.text('now()'),
            nullable=False,
        ),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('name_key'),
        sa.UniqueConstraint('slug'),
    )
    op.add_column(
        'products',
        sa.Column(
            'brand_id',
            sa.Uuid(),
            sa.ForeignKey('brands.id', ondelete='SET NULL'),
            nullable=True,
        ),
    )
    op.create_index(op.f('ix_products_brand_id'), 'products', ['brand_id'])
    op.add_column(
        'products',
        sa.Column(
            'alt_names',
            postgresql.ARRAY(sa.String(length=255)),
            server_default=sa.text("'{}'"),
            nullable=False,
        ),
    )

    backfill(op.get_bind())


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_column('products', 'alt_names')
    op.drop_index(op.f('ix_products_brand_id'), table_name='products')
    op.drop_column('products', 'brand_id')
    op.drop_table('brands')
