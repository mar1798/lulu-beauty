"""The brand directory: one `Brand` per brand, and every way a string is matched to it.

The rule of identity is `brand_key`: two spellings that differ only by case, spaces or
punctuation are one brand ("RoundLab", "Round Lab", "ROUND-LAB"). Anything else is the
owner's call — "Centelian24" and "Centellian24" are two keys, and the owner merges them in
the admin panel (`BrandService.merge`) rather than the code guessing that one letter is a
typo. A string is recognised by the brand's name, by its `aliases` (former names) and by its
`alt_names` (the Russian spellings), in that order; no key belongs to two brands
(`BrandNameTakenError`), so the order only matters for reading speed, never for the answer.

`Product.brand` is a copy of the brand's name kept for the previous release, which reads
nothing else (`docs/backend.md`, "Brand directory"). Every write that changes a product's
brand or a brand's name goes through here and keeps the copy true.
"""

import uuid
from collections.abc import Iterable, Sequence
from dataclasses import dataclass

from sqlalchemy import func, inspect, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.catalog.models import GOODS_ONLY, Brand, Product
from app.catalog.slugs import slugify
from app.common.limits import MAX_ALT_NAME_LENGTH, MAX_BRAND_DESCRIPTION_LENGTH

# What a brand without a single latin letter or digit gets as a slug ("Б" alone would
# transliterate, but a name of punctuation would not). Numbered on collision like any other.
_FALLBACK_SLUG = "brand"


class BrandNotFoundError(Exception):
    pass


class BrandNameTakenError(Exception):
    """A name, alias or Russian spelling that already means another brand.

    Refused rather than allowed twice: the import and the `?brand=` filter match a string
    to *one* brand, and a spelling claimed by two would send products to whichever of
    them happened to be read first.
    """


class BrandSlugTakenError(Exception):
    """The slug is another brand's — its current one or one it had before."""


class BrandMergeSelfError(Exception):
    pass


def brand_key(value: str) -> str:
    """The comparable form of a brand's name: lower case, letters and digits only.

    "B:Lab", "B Lab" and "blab" are one key; so are "Dr.Althea" and "Dr Althea". Unicode-
    aware (`str.isalnum`), so a Russian spelling has a key too ("Б Лаб" → "блаб"). A string
    with no letter or digit at all keys as itself, lower-cased and trimmed, so it still
    compares equal to its own repetition rather than to every other such string.
    """
    key = "".join(char for char in value.lower() if char.isalnum())
    return key or value.strip().lower()


def normalize_name(value: str | None) -> str | None:
    """A name as it is stored — trimmed, inner whitespace collapsed, None if blank."""
    collapsed = " ".join((value or "").split())
    return collapsed or None


def normalize_names(values: Iterable[str], *, exclude: Iterable[str] = ()) -> list[str]:
    """A list of names as it is stored: tidied, blanks dropped, one entry per key.

    The first spelling of a key wins, so the owner's order is kept. Keys in `exclude` are
    dropped — a brand's own name is no alternative to itself.
    """
    seen = {brand_key(value) for value in exclude}
    names: list[str] = []
    for value in values:
        name = normalize_name(value)
        if name is None:
            continue
        key = brand_key(name)
        if key in seen:
            continue
        seen.add(key)
        names.append(name)
    return names


def require_names(values: Sequence[str], limit: int, *, what: str) -> list[str]:
    """`normalize_names`, refused past `limit` entries or `MAX_ALT_NAME_LENGTH` characters.

    Shared by the request schemas; `what` only names the field in the error.
    """
    names = normalize_names(values)
    if len(names) > limit:
        raise ValueError(f"{what}: at most {limit}")
    if any(len(name) > MAX_ALT_NAME_LENGTH for name in names):
        raise ValueError(f"{what}: each at most {MAX_ALT_NAME_LENGTH} characters")
    return names


def normalize_description(value: str) -> str | None:
    """A brand's or a category's text as stored: plain paragraphs, None when there is none.

    Line endings become `\n`, trailing spaces go, and runs of blank lines shrink to one —
    the page splits paragraphs on a blank line, so three empty lines are one break, not
    three. Nothing else is touched: the text is the owner's.
    """
    lines = [line.rstrip() for line in value.replace("\r\n", "\n").replace("\r", "\n").split("\n")]
    paragraphs: list[str] = []
    current: list[str] = []
    for line in lines:
        if line.strip() == "":
            if current:
                paragraphs.append("\n".join(current))
                current = []
            continue
        current.append(line)
    if current:
        paragraphs.append("\n".join(current))
    text = "\n\n".join(paragraphs).strip()
    return text or None


def require_description(value: str, limit: int = MAX_BRAND_DESCRIPTION_LENGTH) -> str | None:
    """`normalize_description`, refused past `limit` characters.

    Category texts go through the same tidying (`CategoryService`), with their own limit.
    """
    text = normalize_description(value)
    if text is not None and len(text) > limit:
        raise ValueError(f"description: at most {limit} characters")
    return text


def brand_keys(brand: Brand) -> set[str]:
    """Every key that means this brand: its name, its aliases, its Russian spellings."""
    return {
        brand.name_key,
        *(brand_key(alias) for alias in brand.aliases or []),
        *(brand_key(alt) for alt in brand.alt_names or []),
    }


def match_brand(brands: Sequence[Brand], text: str) -> Brand | None:
    """The brand this string means, by name first, then alias, then Russian spelling."""
    key = brand_key(text)
    for brand in brands:
        if brand.name_key == key:
            return brand
    for brand in brands:
        if any(brand_key(alias) == key for alias in brand.aliases or []):
            return brand
    for brand in brands:
        if any(brand_key(alt) == key for alt in brand.alt_names or []):
            return brand
    return None


def unique_slug(name: str, taken: set[str]) -> str:
    """A free slug for a new brand: its transliterated name, numbered on collision."""
    base = slugify(name)[:240].strip("-") or _FALLBACK_SLUG
    slug = base
    number = 2
    while slug in taken:
        slug = f"{base}-{number}"
        number += 1
    return slug


def taken_slugs(brands: Iterable[Brand]) -> set[str]:
    """Slugs a new brand may not take: every current one and every former one."""
    return {slug for brand in brands for slug in (brand.slug, *(brand.former_slugs or []))}


@dataclass(frozen=True)
class PublicBrand:
    """A brand as its public page and the brand hub see it."""

    brand: Brand
    # Live (not withdrawn) products — what the page lists.
    product_count: int


@dataclass(frozen=True)
class BrandStats:
    """A brand as the admin directory lists it."""

    brand: Brand
    # Live products only: what the brand's page would list, and what tells an empty
    # brand (left behind by a refused import row) from a real one.
    product_count: int


class BrandIndex:
    """The directory in memory, plus the brands an import invents as it is read.

    The import resolves a brand per row off the event loop (`_validate_rows`), where no
    query can run, so the whole directory is loaded first — it is tens of rows. Unlike
    `CategoryIndex`, it does not add the brands it creates to the session: a new brand
    reaches the session only with a product that is given it (the relationship cascades),
    so a row refused before it is applied leaves no brand behind. `discard_unused` takes
    care of the rest — a row refused after its product was given the brand.
    """

    def __init__(self, session: AsyncSession, brands: Sequence[Brand]) -> None:
        self._session = session
        self._brands = list(brands)
        self._slugs = taken_slugs(brands)
        self._created: list[Brand] = []

    def resolve(self, name: str) -> Brand:
        """The brand a `brand` cell names, created when the directory has none."""
        found = match_brand(self._brands, name)
        if found is not None:
            return found
        brand = Brand(
            name=name,
            name_key=brand_key(name),
            slug=unique_slug(name, self._slugs),
            alt_names=[],
            aliases=[],
            former_slugs=[],
        )
        self._slugs.add(brand.slug)
        self._brands.append(brand)
        self._created.append(brand)
        return brand

    async def discard_unused(self, products: Iterable[Product]) -> None:
        """Drop the brands this import created that none of `products` ends up with.

        `products` is every product the import holds. Only an already loaded relationship
        is read (no query per product): a product this import gave a brand has it loaded.
        """
        used = {
            id(entry)
            for product in products
            if (entry := inspect(product).dict.get("brand_entry")) is not None
        }
        for brand in self._created:
            if id(brand) in used:
                continue
            state = inspect(brand)
            if state.pending:
                self._session.expunge(brand)
            elif state.persistent:
                await self._session.delete(brand)
        self._created = [brand for brand in self._created if id(brand) in used]


class BrandService:
    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def all(self) -> list[Brand]:
        result = await self._session.execute(select(Brand).order_by(Brand.name, Brand.id))
        return list(result.scalars().all())

    async def get(self, brand_id: uuid.UUID) -> Brand:
        brand = await self._session.get(Brand, brand_id)
        if brand is None:
            raise BrandNotFoundError
        return brand

    async def find_or_create(self, name: str) -> Brand:
        """The brand this name means, or a new one under exactly this spelling.

        What the product form calls: "round lab" typed in the form is the "Round Lab"
        already there, and so is "Б Лаб" once the owner has given B:Lab that spelling. An
        unknown name is a new brand, not a refusal — the form says so under the field.
        """
        name = normalize_name(name) or name.strip()
        brands = await self.all()
        found = match_brand(brands, name)
        if found is not None:
            return found
        brand = Brand(
            name=name,
            name_key=brand_key(name),
            slug=unique_slug(name, taken_slugs(brands)),
            alt_names=[],
            aliases=[],
            former_slugs=[],
        )
        self._session.add(brand)
        await self._session.flush()
        return brand

    async def ids_for_filter(self, text: str) -> list[uuid.UUID]:
        """Brands a `?brand=` value names: by slug, name, alias or Russian spelling.

        A list, though it is one brand or none: the caller ORs it with the plain string
        comparison it always made, which is what still finds a product the previous
        release saved without a brand id.
        """
        brands = await self.all()
        slug = text.strip().lower()
        by_slug = [brand for brand in brands if brand.slug == slug]
        if by_slug:
            return [by_slug[0].id]
        found = match_brand(brands, text)
        return [] if found is None else [found.id]

    async def names(self, include_deleted: bool = False) -> list[str]:
        """Names of the brands that have products — live ones unless `include_deleted`.

        With `include_deleted` the whole directory: the admin product form offers every
        brand, including one whose products are all withdrawn. A product the previous
        release saved without a brand id adds its string, collapsed by case as before.
        """
        if include_deleted:
            listed = [brand.name for brand in await self.all()]
        else:
            result = await self._session.execute(
                select(Brand.name)
                .where(
                    select(Product.id)
                    .where(Product.brand_id == Brand.id, Product.deleted_at.is_(None), GOODS_ONLY)
                    .exists()
                )
                .order_by(Brand.name)
            )
            listed = list(result.scalars().all())

        legacy_query = select(Product.brand).where(
            Product.brand_id.is_(None), Product.brand.is_not(None), Product.brand != ""
        )
        if not include_deleted:
            legacy_query = legacy_query.where(Product.deleted_at.is_(None), GOODS_ONLY)
        legacy = (await self._session.execute(legacy_query.distinct())).scalars().all()

        names: list[str] = []
        seen: set[str] = set()
        for name in sorted([*listed, *(value for value in legacy if value is not None)]):
            if name.lower() in seen:
                continue
            seen.add(name.lower())
            names.append(name)
        return names

    async def directory(self) -> list[BrandStats]:
        """Every brand with the number of live products it has, by name."""
        count = (
            select(func.count(Product.id))
            .where(Product.brand_id == Brand.id, Product.deleted_at.is_(None), GOODS_ONLY)
            .scalar_subquery()
        )
        result = await self._session.execute(
            select(Brand, count).order_by(func.lower(Brand.name), Brand.id)
        )
        return [BrandStats(brand=brand, product_count=total) for brand, total in result.tuples()]

    async def stats(self, brand: Brand) -> BrandStats:
        total = await self._session.scalar(
            select(func.count(Product.id)).where(
                Product.brand_id == brand.id, Product.deleted_at.is_(None), GOODS_ONLY
            )
        )
        return BrandStats(brand=brand, product_count=total or 0)

    async def public_directory(self) -> list[PublicBrand]:
        """Brands with at least one live product, alphabetically, ignoring case.

        What `/brands` lists: a brand whose products are all withdrawn (or one an import
        left empty) has nothing to show, so its page would be a dead end.
        """
        count = func.count(Product.id)
        result = await self._session.execute(
            select(Brand, count)
            .join(Product, Product.brand_id == Brand.id)
            .where(Product.deleted_at.is_(None), GOODS_ONLY)
            .group_by(Brand.id)
            .order_by(func.lower(Brand.name), Brand.id)
        )
        return [PublicBrand(brand=brand, product_count=total) for brand, total in result.tuples()]

    async def by_slug(self, slug: str) -> PublicBrand | None:
        """The brand at this address with its live product count; None if no brand has it."""
        brand = await self._session.scalar(select(Brand).where(Brand.slug == slug))
        if brand is None:
            return None
        stats = await self.stats(brand)
        return PublicBrand(brand=brand, product_count=stats.product_count)

    async def moved_to(self, slug: str) -> Brand | None:
        """The brand that used to live at this slug (`former_slugs`), if any.

        No two brands share a former slug — `taken_slugs` refuses it on every write — so
        this is one brand or none, and always its current address.
        """
        result = await self._session.execute(
            select(Brand).where(Brand.former_slugs.contains([slug])).order_by(Brand.id).limit(1)
        )
        return result.scalar_one_or_none()

    async def update(
        self,
        brand_id: uuid.UUID,
        *,
        name: str | None = None,
        slug: str | None = None,
        alt_names: Sequence[str] | None = None,
        aliases: Sequence[str] | None = None,
        description: str | None = None,
    ) -> Brand:
        """Edit a brand; None leaves a field alone, and an empty `description` clears it.

        A rename keeps the old name as an alias, so a price list still spelling it the old
        way lands on this brand instead of creating the old one again; it rewrites
        `Product.brand` of every product the brand has. A new slug keeps the old one in
        `former_slugs`. Nothing is written when a name or a slug is refused.
        """
        brand = await self.get(brand_id)
        others = [other for other in await self.all() if other.id != brand.id]

        new_name = brand.name if name is None else (normalize_name(name) or brand.name)
        new_aliases = list(brand.aliases or []) if aliases is None else list(aliases)
        if brand_key(new_name) != brand.name_key:
            new_aliases.append(brand.name)
        new_alt_names = list(brand.alt_names or []) if alt_names is None else list(alt_names)
        new_aliases = normalize_names(new_aliases, exclude=[new_name])
        new_alt_names = normalize_names(new_alt_names, exclude=[new_name])

        claimed = {key for other in others for key in brand_keys(other)}
        wanted = {brand_key(new_name), *(brand_key(value) for value in new_aliases)}
        wanted |= {brand_key(value) for value in new_alt_names}
        if wanted & claimed:
            raise BrandNameTakenError

        if slug is not None and slug != brand.slug:
            if slug in taken_slugs(others):
                raise BrandSlugTakenError
            former = [value for value in brand.former_slugs or [] if value != slug]
            brand.former_slugs = [*former, brand.slug]
            brand.slug = slug

        if description is not None:
            brand.description = normalize_description(description)

        renamed = new_name != brand.name
        brand.name = new_name
        brand.name_key = brand_key(new_name)
        brand.aliases = new_aliases
        brand.alt_names = new_alt_names
        await self._session.flush()
        if renamed:
            await self._sync_product_names(brand)
        return brand

    async def merge(self, source_id: uuid.UUID, target_id: uuid.UUID) -> Brand:
        """Fold `source` into `target`: its products, its names and its addresses.

        The source's name and aliases become the target's aliases (the import and old
        `?brand=` links keep finding it), its Russian spellings join the target's, and its
        slugs join the target's former ones. Then the source row goes. The target's own
        name wins over every spelling of the source, and its text over the source's — the
        source's text is kept only when the target has none.
        """
        if source_id == target_id:
            raise BrandMergeSelfError
        source = await self.get(source_id)
        target = await self.get(target_id)

        aliases = normalize_names(
            [*(target.aliases or []), source.name, *(source.aliases or [])],
            exclude=[target.name],
        )
        alt_names = normalize_names(
            [*(target.alt_names or []), *(source.alt_names or [])],
            exclude=[target.name, *aliases],
        )
        former_slugs = [
            value
            for value in dict.fromkeys(
                [*(target.former_slugs or []), source.slug, *(source.former_slugs or [])]
            )
            if value != target.slug
        ]

        description = target.description or source.description

        await self._session.execute(
            update(Product)
            .where(Product.brand_id == source.id)
            .values(brand_id=target.id, brand=target.name)
            .execution_options(synchronize_session="fetch")
        )
        # Its products have just left it, so the `SET NULL` on their key touches nothing.
        await self._session.delete(source)

        target.aliases = aliases
        target.alt_names = alt_names
        target.former_slugs = former_slugs
        target.description = description
        await self._session.flush()
        return target

    async def _sync_product_names(self, brand: Brand) -> None:
        """`Product.brand` follows the brand's name, for the release that reads only it."""
        await self._session.execute(
            update(Product)
            .where(Product.brand_id == brand.id)
            .values(brand=brand.name)
            .execution_options(synchronize_session="fetch")
        )
