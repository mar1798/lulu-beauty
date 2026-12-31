"""CertificatesService.grant: a code given by an admin, with no order behind it."""

import asyncio
import uuid
from datetime import UTC, date, datetime, timedelta

import pytest
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.models import Role, User
from app.cart.service import CartService
from app.catalog.models import Product
from app.catalog.results import FaceValueSpec
from app.catalog.service import ProductKindMismatchError, ProductNotFoundError, ProductService
from app.certificates.models import GiftCertificate, GiftCertificateStatus
from app.certificates.service import (
    MAX_EXTENSION,
    CertificateFaceValueNotFoundError,
    CertificateRecipientNotFoundError,
    CertificatesService,
    CertificateValidUntilError,
    end_of_shop_day,
    shop_zone,
)
from app.db import async_session
from app.orders.service import OrdersService
from app.users.service import UsersService
from tests.integration.factories import make_cycle, make_product, make_user, variant_id

FACE = 300_000


def _today() -> date:
    return datetime.now(shop_zone()).date()


LAST_DAY = _today() + timedelta(days=90)


async def _design(session: AsyncSession, *, slug: str = "gift") -> Product:
    return await ProductService(session).create_certificate(
        name="Сертификат", slug=slug, face_values=[FaceValueSpec(face_value_cents=FACE)]
    )


async def _people(session: AsyncSession) -> tuple[User, User]:
    admin = await make_user(session, role=Role.ADMIN)
    user = await make_user(session)
    return admin, user


async def _grant(
    session: AsyncSession,
    admin: User,
    user: User,
    design: Product,
    *,
    request_id: uuid.UUID | None = None,
    variant: uuid.UUID | None = None,
    last_day: date = LAST_DAY,
) -> tuple[GiftCertificate, bool]:
    return await CertificatesService(session).grant(
        request_id=request_id or uuid.uuid4(),
        granted_by_id=admin.id,
        user_id=user.id,
        design_id=design.id,
        variant_id=variant or design.live_variants[0].id,
        last_day=last_day,
        note="За отзыв",
        message="С днём рождения!",
    )


async def _count(session: AsyncSession) -> int:
    return await session.scalar(select(func.count()).select_from(GiftCertificate)) or 0


async def test_grant_issues_a_code_with_no_order(db_session: AsyncSession) -> None:
    admin, user = await _people(db_session)
    design = await _design(db_session)
    request_id = uuid.uuid4()

    certificate, created = await _grant(db_session, admin, user, design, request_id=request_id)
    await db_session.commit()

    assert created
    assert certificate.code.startswith("GIFT-") and len(certificate.code) == 14
    assert certificate.buyer_id == user.id
    assert certificate.granted_by_id == admin.id
    assert certificate.request_id == request_id
    assert certificate.product_id == design.id
    assert certificate.variant_id == design.live_variants[0].id
    assert certificate.face_value_cents == FACE
    assert certificate.source_order_id is None and certificate.source_order_item_id is None
    assert certificate.unit_index == 0
    assert certificate.status is GiftCertificateStatus.ACTIVE
    assert certificate.valid_until == end_of_shop_day(LAST_DAY)
    assert certificate.valid_from <= datetime.now(UTC)
    assert (certificate.grant_note, certificate.gift_message) == ("За отзыв", "С днём рождения!")
    assert await CertificatesService(db_session).list_for_buyer(user.id) == [certificate]


async def test_a_repeat_returns_the_first_code(db_session: AsyncSession) -> None:
    admin, user = await _people(db_session)
    design = await _design(db_session)
    request_id = uuid.uuid4()
    first, _ = await _grant(db_session, admin, user, design, request_id=request_id)

    again, created = await _grant(db_session, admin, user, design, request_id=request_id)

    assert not created
    assert again.id == first.id
    assert await _count(db_session) == 1


async def test_two_grants_are_two_codes_of_unit_zero(db_session: AsyncSession) -> None:
    admin, user = await _people(db_session)
    design = await _design(db_session)

    first, _ = await _grant(db_session, admin, user, design)
    second, created = await _grant(db_session, admin, user, design)
    await db_session.commit()

    assert created and first.code != second.code


async def test_parallel_requests_issue_one_code(db_session: AsyncSession) -> None:
    admin, user = await _people(db_session)
    design = await _design(db_session)
    await db_session.commit()
    request_id = uuid.uuid4()
    first_holds = asyncio.Event()
    second_started = asyncio.Event()

    async def first() -> tuple[uuid.UUID, bool]:
        async with async_session() as session:
            certificate, created = await _grant(session, admin, user, design, request_id=request_id)
            first_holds.set()
            # Uncommitted while the second request passes its own lookup.
            await second_started.wait()
            await asyncio.sleep(0.3)
            await session.commit()
            return certificate.id, created

    async def second() -> tuple[uuid.UUID, bool]:
        await first_holds.wait()
        async with async_session() as session:
            second_started.set()
            certificate, created = await _grant(session, admin, user, design, request_id=request_id)
            await session.commit()
            return certificate.id, created

    (first_id, first_created), (second_id, second_created) = await asyncio.gather(first(), second())

    assert first_id == second_id
    assert (first_created, second_created) == (True, False)
    assert await _count(db_session) == 1


async def test_a_code_collision_is_retried(
    db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    admin, user = await _people(db_session)
    design = await _design(db_session)
    first, _ = await _grant(db_session, admin, user, design)
    strings = iter([first.code, "GIFT-FRSH-2345"])

    async def free_code(self: CertificatesService) -> str:
        return next(strings)

    monkeypatch.setattr(CertificatesService, "_free_code", free_code)

    second, created = await _grant(db_session, admin, user, design)

    assert created and second.code == "GIFT-FRSH-2345"


async def test_an_erased_or_unknown_recipient_is_refused(db_session: AsyncSession) -> None:
    admin, user = await _people(db_session)
    design = await _design(db_session)
    await UsersService(db_session).delete_account(user.id)

    with pytest.raises(CertificateRecipientNotFoundError):
        await _grant(db_session, admin, user, design)
    with pytest.raises(CertificateRecipientNotFoundError):
        await _grant(db_session, admin, User(id=uuid.uuid4()), design)
    assert await _count(db_session) == 0


async def test_an_archived_design_and_goods_are_refused(db_session: AsyncSession) -> None:
    admin, user = await _people(db_session)
    design = await _design(db_session)
    goods = await make_product(db_session)
    with pytest.raises(ProductKindMismatchError):
        await _grant(db_session, admin, user, goods)

    design.deleted_at = datetime.now(UTC)
    await db_session.flush()
    with pytest.raises(ProductNotFoundError):
        await _grant(db_session, admin, user, design)


async def test_only_a_live_face_value_of_the_design_is_granted(db_session: AsyncSession) -> None:
    admin, user = await _people(db_session)
    design = await _design(db_session)
    other = await _design(db_session, slug="other")

    with pytest.raises(CertificateFaceValueNotFoundError):
        await _grant(db_session, admin, user, design, variant=other.live_variants[0].id)

    withdrawn = design.live_variants[0]
    withdrawn.deleted_at = datetime.now(UTC)
    await db_session.flush()
    with pytest.raises(CertificateFaceValueNotFoundError):
        await _grant(db_session, admin, user, design, variant=withdrawn.id)


async def test_a_face_value_out_of_stock_is_granted(db_session: AsyncSession) -> None:
    admin, user = await _people(db_session)
    design = await _design(db_session)
    design.live_variants[0].in_stock = False
    design.in_stock = False
    await db_session.flush()

    _, created = await _grant(db_session, admin, user, design)

    assert created


async def test_the_last_day_bounds(db_session: AsyncSession) -> None:
    admin, user = await _people(db_session)
    design = await _design(db_session)
    farthest = (datetime.now(UTC) + MAX_EXTENSION).astimezone(shop_zone()).date()

    for day in (_today() - timedelta(days=1), farthest + timedelta(days=1)):
        with pytest.raises(CertificateValidUntilError):
            await _grant(db_session, admin, user, design, last_day=day)
    for day in (_today(), farthest - timedelta(days=1)):
        certificate, _ = await _grant(db_session, admin, user, design, last_day=day)
        assert certificate.valid_until == end_of_shop_day(day)


async def test_a_granted_code_pays_an_order_and_can_be_extended_and_revoked(
    db_session: AsyncSession,
) -> None:
    admin, user = await _people(db_session)
    design = await _design(db_session)
    certificate, _ = await _grant(db_session, admin, user, design)
    await make_cycle(db_session)
    goods = await make_product(db_session, price_cents=10_000)
    await CartService(db_session).add_item(user.id, variant_id(goods), 1)

    order = await OrdersService(db_session).checkout(
        user.id, note=None, certificate_code=certificate.code
    )

    service = CertificatesService(db_session)
    assert await service.balance(certificate) == FACE - order.total_cents
    later = LAST_DAY + timedelta(days=10)
    await service.extend(certificate, later)
    assert certificate.valid_until == end_of_shop_day(later)

    other, _ = await _grant(db_session, admin, user, design)
    assert await service.revoke_by_admin(other, remainder=False)


async def test_the_sweep_issues_nothing_for_a_gift(db_session: AsyncSession) -> None:
    admin, user = await _people(db_session)
    design = await _design(db_session)
    await _grant(db_session, admin, user, design)

    assert await CertificatesService(db_session).issue_missing() == []
    assert await _count(db_session) == 1


async def test_erasing_an_account_clears_the_texts_and_keeps_the_code(
    db_session: AsyncSession,
) -> None:
    admin, user = await _people(db_session)
    design = await _design(db_session)
    certificate, _ = await _grant(db_session, admin, user, design)
    neighbour = await make_user(db_session)
    theirs, _ = await _grant(db_session, admin, neighbour, design)

    await UsersService(db_session).delete_account(user.id)
    await db_session.commit()
    await db_session.refresh(certificate)
    await db_session.refresh(theirs)

    assert (certificate.grant_note, certificate.gift_message) == (None, None)
    assert certificate.status is GiftCertificateStatus.ACTIVE
    assert certificate.buyer_id == user.id
    assert theirs.gift_message == "С днём рождения!"


async def test_two_admins_granting_to_each_other_both_commit(db_session: AsyncSession) -> None:
    first = await make_user(db_session, role=Role.ADMIN)
    second = await make_user(db_session, role=Role.ADMIN)
    design = await _design(db_session)
    await db_session.commit()

    async with async_session() as one, async_session() as two:
        # Both hold the recipient's row before either commits.
        await _grant(one, first, second, design)
        await _grant(two, second, first, design)
        await asyncio.gather(one.commit(), two.commit())

    assert await _count(db_session) == 2
