"""The certificate expiry reminder: about 14 days ahead (midday), once, per buyer."""

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta
from unittest.mock import AsyncMock

import pytest
from sqlalchemy import update
from sqlalchemy.ext.asyncio import AsyncSession

from app import scheduler
from app.auth.models import User
from app.certificates.models import GiftCertificate, GiftCertificateStatus
from app.certificates.service import (
    EXPIRY_REMINDER_LEAD,
    EXPIRY_REMINDER_MIN_AGE,
    CertificatesService,
)
from app.telegram.service import Delivery
from tests.integration.factories import make_user

FACE = 300_000


@pytest.fixture
def own_sessions(db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch) -> AsyncSession:
    @asynccontextmanager
    async def factory() -> AsyncIterator[AsyncSession]:
        yield db_session

    for target in ("app.telegram.notify", "app.scheduler"):
        monkeypatch.setattr(f"{target}.async_session", factory)
    return db_session


@pytest.fixture
def sent(monkeypatch: pytest.MonkeyPatch) -> AsyncMock:
    send = AsyncMock(return_value=Delivery.SENT)
    monkeypatch.setattr(
        "app.telegram.notify.notifications_service.send_certificates_expiring", send
    )
    return send


_counter = 0


async def _certificate(
    session: AsyncSession,
    buyer: User | None,
    *,
    expires_in: timedelta = timedelta(days=10),
    status: GiftCertificateStatus = GiftCertificateStatus.ACTIVE,
    age: timedelta = timedelta(days=2),
) -> GiftCertificate:
    global _counter
    _counter += 1
    now = datetime.now(UTC)
    certificate = GiftCertificate(
        code=f"GIFT-TEST-{_counter:04d}",
        buyer_id=buyer.id if buyer else None,
        face_value_cents=FACE,
        valid_from=now - timedelta(days=60),
        valid_until=now + expires_in,
        status=status,
        unit_index=0,
        created_at=now - age,
    )
    session.add(certificate)
    await session.flush()
    return certificate


async def test_only_an_active_unreminded_code_inside_the_window_with_a_buyer_is_due(
    db_session: AsyncSession,
) -> None:
    buyer = await make_user(db_session)
    due = await _certificate(db_session, buyer)
    await _certificate(db_session, buyer, expires_in=timedelta(days=20))  # too far
    await _certificate(db_session, buyer, expires_in=timedelta(days=-1))  # expired
    await _certificate(db_session, buyer, status=GiftCertificateStatus.REVOKED)
    await _certificate(db_session, None)  # nobody to tell
    reminded = await _certificate(db_session, buyer)
    reminded.reminded_at = datetime.now(UTC)
    await db_session.flush()

    found = await CertificatesService(db_session).expiring(datetime.now(UTC))

    assert [c.id for c in found] == [due.id]


async def test_the_sweep_sends_one_message_per_buyer_stamps_and_never_repeats(
    own_sessions: AsyncSession, sent: AsyncMock
) -> None:
    first = await make_user(own_sessions, phone="+996700000001", telegram_chat_id=1)
    second = await make_user(own_sessions, phone="+996700000002", telegram_chat_id=2)
    a = await _certificate(own_sessions, first, expires_in=timedelta(days=5))
    b = await _certificate(own_sessions, first, expires_in=timedelta(days=3))
    c = await _certificate(own_sessions, second)
    await own_sessions.commit()

    await scheduler._run_certificate_sweep()

    assert sent.await_count == 2
    by_buyer = {call.args[0].id: call.args[1] for call in sent.await_args_list}
    # Soonest first, each with its balance (the face value until redemption exists).
    assert [(x.id, bal) for x, bal in by_buyer[first.id]] == [(b.id, FACE), (a.id, FACE)]
    assert [(x.id, bal) for x, bal in by_buyer[second.id]] == [(c.id, FACE)]
    for certificate in (a, b, c):
        await own_sessions.refresh(certificate)
        assert certificate.reminded_at is not None

    sent.reset_mock()
    await scheduler._run_certificate_sweep()
    sent.assert_not_awaited()


async def test_a_failed_send_is_retried_and_a_blocked_or_unbound_buyer_is_settled(
    own_sessions: AsyncSession, sent: AsyncMock
) -> None:
    flaky = await make_user(own_sessions, phone="+996700000001", telegram_chat_id=1)
    blocked = await make_user(own_sessions, phone="+996700000002", telegram_chat_id=2)
    unbound = await make_user(own_sessions, phone="+996700000003", telegram_chat_id=None)
    f = await _certificate(own_sessions, flaky)
    b = await _certificate(own_sessions, blocked)
    u = await _certificate(own_sessions, unbound)
    sent.side_effect = lambda user, _certs: (
        Delivery.FAILED if user.id == flaky.id else Delivery.BLOCKED
    )
    await own_sessions.commit()

    await scheduler._run_certificate_sweep()

    for certificate in (f, b, u):
        await own_sessions.refresh(certificate)
    assert f.reminded_at is None
    assert b.reminded_at is not None
    assert u.reminded_at is not None
    assert sent.await_count == 2  # the unbound buyer is not even tried


async def test_the_stamp_is_committed_and_the_send_happens_before_it(
    own_sessions: AsyncSession, sent: AsyncMock
) -> None:
    buyer = await make_user(own_sessions, telegram_chat_id=1)
    certificate = await _certificate(own_sessions, buyer)
    await own_sessions.commit()
    seen: list[datetime | None] = []

    async def record(_user: User, _certs: object) -> Delivery:
        seen.append(certificate.reminded_at)
        return Delivery.SENT

    sent.side_effect = record

    await scheduler._run_certificate_sweep()

    assert seen == [None]  # not stamped yet when the message goes out
    await own_sessions.refresh(certificate)
    assert certificate.reminded_at is not None


async def test_a_code_younger_than_the_minimum_age_waits_for_the_next_day(
    db_session: AsyncSession,
) -> None:
    buyer = await make_user(db_session)
    fresh = await _certificate(db_session, buyer, age=timedelta(0))
    service = CertificatesService(db_session)
    now = datetime.now(UTC)

    assert await service.expiring(now) == []
    found = await service.expiring(now + EXPIRY_REMINDER_MIN_AGE + timedelta(seconds=1))

    assert [c.id for c in found] == [fresh.id]


async def test_the_window_includes_the_lead_and_excludes_the_moment_itself(
    db_session: AsyncSession,
) -> None:
    buyer = await make_user(db_session)
    now = datetime.now(UTC)
    edge = await _certificate(db_session, buyer, expires_in=EXPIRY_REMINDER_LEAD)
    edge.valid_until = now + EXPIRY_REMINDER_LEAD
    ended = await _certificate(db_session, buyer)
    ended.valid_until = now
    await db_session.flush()

    found = await CertificatesService(db_session).expiring(now)

    assert [c.id for c in found] == [edge.id]


async def test_a_code_with_nothing_left_is_stamped_without_a_message(
    own_sessions: AsyncSession, sent: AsyncMock, monkeypatch: pytest.MonkeyPatch
) -> None:
    buyer = await make_user(own_sessions, telegram_chat_id=1)
    certificate = await _certificate(own_sessions, buyer)
    await own_sessions.commit()

    async def empty(
        _self: CertificatesService, _certificate: GiftCertificate, *, reserved: bool = True
    ) -> int:
        return 0

    monkeypatch.setattr(CertificatesService, "balance", empty)

    await scheduler._run_certificate_sweep()

    sent.assert_not_awaited()
    await own_sessions.refresh(certificate)
    assert certificate.reminded_at is not None


async def test_one_buyers_failure_does_not_cost_the_next_buyer_their_reminder(
    own_sessions: AsyncSession, sent: AsyncMock, monkeypatch: pytest.MonkeyPatch
) -> None:
    first = await make_user(own_sessions, phone="+996700000001", telegram_chat_id=1)
    second = await make_user(own_sessions, phone="+996700000002", telegram_chat_id=2)
    a = await _certificate(own_sessions, first, expires_in=timedelta(days=3))
    b = await _certificate(own_sessions, second, expires_in=timedelta(days=5))
    await own_sessions.commit()
    real = scheduler.notify_certificates_expiring

    async def flaky(
        session: AsyncSession, buyer_id: object, certs: list[tuple[GiftCertificate, int]]
    ) -> bool:
        if buyer_id == first.id:
            raise RuntimeError("database went away")
        return await real(session, buyer_id, certs)  # type: ignore[arg-type]

    monkeypatch.setattr(scheduler, "notify_certificates_expiring", flaky)

    await scheduler._run_certificate_sweep()

    assert [call.args[0].id for call in sent.await_args_list] == [second.id]
    await own_sessions.refresh(a)
    await own_sessions.refresh(b)
    assert a.reminded_at is None
    assert b.reminded_at is not None


async def test_a_failed_issuing_step_does_not_stop_the_reminders(
    own_sessions: AsyncSession, sent: AsyncMock, monkeypatch: pytest.MonkeyPatch
) -> None:
    buyer = await make_user(own_sessions, telegram_chat_id=1)
    certificate = await _certificate(own_sessions, buyer)
    await own_sessions.commit()

    async def boom(_session: AsyncSession) -> list[GiftCertificate]:
        raise RuntimeError("issuing failed")

    monkeypatch.setattr(scheduler, "issue_missing_certificates", boom)

    await scheduler._run_certificate_sweep()

    assert sent.await_count == 1
    await own_sessions.refresh(certificate)
    assert certificate.reminded_at is not None


async def test_an_extend_committed_during_the_send_is_not_overwritten_by_the_stamp(
    own_sessions: AsyncSession, sent: AsyncMock
) -> None:
    buyer = await make_user(own_sessions, telegram_chat_id=1)
    certificate = await _certificate(own_sessions, buyer)
    await own_sessions.commit()
    new_until = datetime.now(UTC) + timedelta(days=60)

    async def extend_meanwhile(_user: User, _certs: object) -> Delivery:
        # What another session's extend leaves behind: a new date and a cleared reminder.
        await own_sessions.execute(
            update(GiftCertificate)
            .where(GiftCertificate.id == certificate.id)
            .values(valid_until=new_until, reminded_at=None)
            .execution_options(synchronize_session=False)
        )
        return Delivery.SENT

    sent.side_effect = extend_meanwhile

    await scheduler._run_certificate_sweep()

    await own_sessions.refresh(certificate)
    assert certificate.reminded_at is None
    assert certificate.valid_until == new_until
