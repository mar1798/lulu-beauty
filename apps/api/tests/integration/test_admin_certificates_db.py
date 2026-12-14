"""The owner's certificate register over HTTP: list, filters, revoke, extend."""

import uuid
from collections.abc import AsyncIterator
from datetime import UTC, datetime, timedelta
from zoneinfo import ZoneInfo

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.models import Role, User
from app.auth.token_service import create_access_token
from app.cart.service import CartService
from app.catalog.results import FaceValueSpec
from app.catalog.service import ProductService
from app.certificates.models import GiftCertificate, GiftCertificateStatus
from app.certificates.service import CertificatesService
from app.config import settings
from app.db import get_session
from app.main import app
from app.orders.models import Order, OrderStatus
from app.orders.service import OrdersService
from tests.integration.factories import make_cycle, make_user

pytestmark = pytest.mark.usefixtures("certificates_on_sale")

NOW = datetime.now(UTC)
FACE = 500_000


@pytest.fixture
async def client(db_session: AsyncSession) -> AsyncIterator[AsyncClient]:
    async def _session() -> AsyncIterator[AsyncSession]:
        yield db_session

    app.dependency_overrides[get_session] = _session
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as http:
            yield http
    finally:
        app.dependency_overrides.clear()


def _auth(user: User) -> dict[str, str]:
    return {"Authorization": f"Bearer {create_access_token(user.id, user.role)}"}


async def _admin(session: AsyncSession) -> dict[str, str]:
    return _auth(await make_user(session, role=Role.ADMIN, name="Owner"))


async def _bought(
    session: AsyncSession,
    buyer: User,
    *,
    until: datetime | None = None,
    units: int = 1,
    slug: str = "gift",
) -> list[GiftCertificate]:
    design = await ProductService(session).create_certificate(
        name=f"Сертификат {slug}", slug=slug, face_values=[FaceValueSpec(face_value_cents=FACE)]
    )
    await CartService(session).add_item(buyer.id, design.live_variants[0].id, units)
    order: Order = await OrdersService(session).checkout(buyer.id, note=None)
    service = CertificatesService(session)
    issued = []
    for unit in range(units):
        certificate = await service.issue(
            order,
            order.items[0],
            unit,
            valid_from=NOW - timedelta(days=1),
            valid_until=until or NOW + timedelta(days=90),
        )
        assert certificate is not None
        issued.append(certificate)
    return issued


async def test_register_is_admin_only(client: AsyncClient, db_session: AsyncSession) -> None:
    customer = await make_user(db_session)
    cert_id = uuid.uuid4()
    for method, path, body in [
        ("GET", "/admin/certificates", None),
        ("POST", f"/admin/certificates/{cert_id}/revoke", {}),
        ("POST", f"/admin/certificates/{cert_id}/extend", {"validUntil": "2099-01-01"}),
    ]:
        anonymous = await client.request(method, path, json=body)
        assert anonymous.status_code == 401
        forbidden = await client.request(method, path, json=body, headers=_auth(customer))
        assert forbidden.status_code == 403


async def test_lists_newest_first_with_buyer_and_fields(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await make_cycle(db_session)
    headers = await _admin(db_session)
    buyer = await make_user(db_session, name="Анна", phone="+996700111222")
    older = (await _bought(db_session, buyer, slug="a"))[0]
    newer = (await _bought(db_session, buyer, slug="b"))[0]
    newer.created_at = older.created_at + timedelta(minutes=1)
    await db_session.flush()

    body = (await client.get("/admin/certificates", headers=headers)).json()

    assert [i["code"] for i in body["items"]] == [newer.code, older.code]
    assert body["total"] == 2 and body["page"] == 1 and body["pageSize"] == 20
    item = body["items"][0]
    assert item["buyer"] == {"id": str(buyer.id), "name": "Анна", "phone": "+996700111222"}
    assert item["designName"] == "Сертификат b"
    assert item["sourceOrderId"] == str(newer.source_order_id)
    assert (item["faceValueCents"], item["balanceCents"], item["state"]) == (FACE, FACE, "ACTIVE")


async def test_pagination(client: AsyncClient, db_session: AsyncSession) -> None:
    await make_cycle(db_session)
    headers = await _admin(db_session)
    buyer = await make_user(db_session)
    await _bought(db_session, buyer, units=5)

    first = (await client.get("/admin/certificates?page=1&pageSize=2", headers=headers)).json()
    last = (await client.get("/admin/certificates?page=3&pageSize=2", headers=headers)).json()

    assert (first["total"], len(first["items"]), len(last["items"])) == (5, 2, 1)
    assert not {i["id"] for i in first["items"]} & {i["id"] for i in last["items"]}


async def test_state_filters_and_summary_count_only_live_ones(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await make_cycle(db_session)
    headers = await _admin(db_session)
    buyer = await make_user(db_session)
    live, to_revoke = await _bought(db_session, buyer, units=2, slug="live")
    (expired,) = await _bought(db_session, buyer, until=NOW - timedelta(hours=1), slug="old")
    await CertificatesService(db_session).revoke(to_revoke)

    async def codes(query: str) -> set[str]:
        body = (await client.get(f"/admin/certificates?{query}", headers=headers)).json()
        return {i["code"] for i in body["items"]}

    assert await codes("state=ACTIVE") == {live.code}
    assert await codes("state=EXPIRED") == {expired.code}
    assert await codes("state=REVOKED") == {to_revoke.code}
    assert await codes("state=SPENT") == set()
    assert len(await codes("")) == 3

    summary = (await client.get("/admin/certificates?state=REVOKED", headers=headers)).json()[
        "summary"
    ]
    assert summary == {"activeCount": 1, "outstandingCents": FACE}


async def test_buyer_and_code_filters(client: AsyncClient, db_session: AsyncSession) -> None:
    await make_cycle(db_session)
    headers = await _admin(db_session)
    anna = await make_user(db_session, name="Анна Иванова", phone="+996700000001")
    boris = await make_user(db_session, name="Борис", phone="+996700000002")
    (a,) = await _bought(db_session, anna, slug="a")
    (b,) = await _bought(db_session, boris, slug="b")

    async def codes(query: str) -> set[str]:
        body = (await client.get(f"/admin/certificates?{query}", headers=headers)).json()
        return {i["code"] for i in body["items"]}

    assert await codes(f"buyerId={anna.id}") == {a.code}
    assert await codes("buyer=иванова") == {a.code}
    assert await codes("buyer=0000000") == {a.code, b.code}
    assert await codes("buyer=%25") == set()
    # Whole code in any typing, or a part of one.
    assert await codes(f"code={a.code.lower().replace('-', ' ')}") == {a.code}
    assert await codes(f"code={b.code[5:9]}") >= {b.code}
    assert await codes(f"code={b.code[5:14].replace('-', '')}") == {b.code}
    assert await codes("code=GIFT-ZZZZ-ZZZZ") == set()


async def test_revoke_locks_is_idempotent_and_keeps_revoked_at(
    client: AsyncClient, db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    await make_cycle(db_session)
    headers = await _admin(db_session)
    buyer = await make_user(db_session)
    (certificate,) = await _bought(db_session, buyer)
    locked: list[bool] = []
    original = CertificatesService.get

    async def spy(
        self: CertificatesService, certificate_id: uuid.UUID, *, for_update: bool = False
    ) -> GiftCertificate | None:
        locked.append(for_update)
        return await original(self, certificate_id, for_update=for_update)

    monkeypatch.setattr(CertificatesService, "get", spy)

    first = await client.post(f"/admin/certificates/{certificate.id}/revoke", headers=headers)
    stamp = certificate.revoked_at
    second = await client.post(f"/admin/certificates/{certificate.id}/revoke", headers=headers)

    assert first.status_code == second.status_code == 200
    assert first.json()["status"] == "REVOKED" and first.json()["state"] == "REVOKED"
    assert first.json()["buyer"]["id"] == str(buyer.id)
    assert certificate.revoked_at == stamp and stamp is not None
    assert locked == [True, True]


async def test_revoke_unknown_is_404(client: AsyncClient, db_session: AsyncSession) -> None:
    headers = await _admin(db_session)
    response = await client.post(f"/admin/certificates/{uuid.uuid4()}/revoke", headers=headers)
    assert response.status_code == 404
    assert response.json()["detail"] == "certificate_not_found"


async def test_revoke_of_a_used_one_needs_the_remainder_flag(
    client: AsyncClient, db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    await make_cycle(db_session)
    headers = await _admin(db_session)
    buyer = await make_user(db_session)
    (certificate,) = await _bought(db_session, buyer)

    async def used(self: CertificatesService, certificate: GiftCertificate) -> bool:
        return True

    monkeypatch.setattr(CertificatesService, "_is_used", used)
    url = f"/admin/certificates/{certificate.id}/revoke"

    refused = await client.post(url, headers=headers)
    refused_false = await client.post(url, json={"remainder": False}, headers=headers)
    assert refused.status_code == refused_false.status_code == 409
    assert refused.json()["detail"] == "certificate_partially_used"
    assert certificate.status is GiftCertificateStatus.ACTIVE

    forced = await client.post(url, json={"remainder": True}, headers=headers)
    assert forced.status_code == 200
    assert certificate.status is GiftCertificateStatus.REVOKED


async def test_extend_sets_end_of_shop_day_and_clears_the_reminder(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await make_cycle(db_session)
    headers = await _admin(db_session)
    buyer = await make_user(db_session)
    (certificate,) = await _bought(db_session, buyer, until=NOW - timedelta(hours=1))
    certificate.reminded_at = NOW - timedelta(days=20)
    target = (NOW + timedelta(days=60)).astimezone(ZoneInfo(settings.cycle_timezone)).date()

    response = await client.post(
        f"/admin/certificates/{certificate.id}/extend",
        json={"validUntil": target.isoformat()},
        headers=headers,
    )

    assert response.status_code == 200
    assert response.json()["state"] == "ACTIVE"
    local = certificate.valid_until.astimezone(ZoneInfo(settings.cycle_timezone))
    assert local.date() == target
    assert (local.hour, local.minute, local.second, local.microsecond) == (23, 59, 59, 999999)
    assert certificate.reminded_at is None


async def test_extend_refuses_revoked_past_and_far_dates(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await make_cycle(db_session)
    headers = await _admin(db_session)
    buyer = await make_user(db_session)
    live, dead = await _bought(db_session, buyer, units=2)
    await CertificatesService(db_session).revoke(dead)
    before = live.valid_until

    revoked = await client.post(
        f"/admin/certificates/{dead.id}/extend", json={"validUntil": "2099-01-01"}, headers=headers
    )
    assert (revoked.status_code, revoked.json()["detail"]) == (409, "certificate_revoked")

    yesterday = (NOW - timedelta(days=2)).date().isoformat()
    for day in (yesterday, "2099-01-01"):
        bad = await client.post(
            f"/admin/certificates/{live.id}/extend", json={"validUntil": day}, headers=headers
        )
        assert (bad.status_code, bad.json()["detail"]) == (422, "certificate_valid_until_invalid")
    assert live.valid_until == before

    today = datetime.now(ZoneInfo(settings.cycle_timezone)).date().isoformat()
    ok = await client.post(
        f"/admin/certificates/{live.id}/extend", json={"validUntil": today}, headers=headers
    )
    assert ok.status_code == 200


async def test_units_of_one_purchase_come_out_in_unit_order(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await make_cycle(db_session)
    headers = await _admin(db_session)
    buyer = await make_user(db_session)
    issued = await _bought(db_session, buyer, units=3)

    body = (await client.get("/admin/certificates", headers=headers)).json()

    assert [i["code"] for i in body["items"]] == [c.code for c in issued]
    assert [c.unit_index for c in issued] == [0, 1, 2]


async def test_partial_code_search_folds_cyrillic_lookalikes(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await make_cycle(db_session)
    headers = await _admin(db_session)
    buyer = await make_user(db_session)
    (certificate,) = await _bought(db_session, buyer)
    certificate.code = "GIFT-CAXA-2345"
    await db_session.flush()

    # Cyrillic С, А, Х and a lower-case Latin tail: "сахa".
    response = await client.get("/admin/certificates", params={"code": "сахa"}, headers=headers)

    assert [i["code"] for i in response.json()["items"]] == ["GIFT-CAXA-2345"]


async def test_the_buyer_filter_matches_an_underscore_literally(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await make_cycle(db_session)
    headers = await _admin(db_session)
    literal = await make_user(db_session, name="Ан_на", phone="+996700000011")
    other = await make_user(db_session, name="Анкна", phone="+996700000012")
    (a,) = await _bought(db_session, literal, slug="a")
    await _bought(db_session, other, slug="b")

    body = (
        await client.get("/admin/certificates", params={"buyer": "н_н"}, headers=headers)
    ).json()

    assert [i["code"] for i in body["items"]] == [a.code]


async def test_a_register_revoke_on_a_paid_order_is_not_undone_by_the_sweep_or_on_paid(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await make_cycle(db_session)
    headers = await _admin(db_session)
    buyer = await make_user(db_session)
    (certificate,) = await _bought(db_session, buyer)
    order = await db_session.get(Order, certificate.source_order_id)
    assert order is not None
    order.paid_at = NOW - timedelta(days=1)
    order.status = OrderStatus.CONFIRMED
    await db_session.flush()

    response = await client.post(f"/admin/certificates/{certificate.id}/revoke", headers=headers)
    assert response.status_code == 200
    service = CertificatesService(db_session)

    assert await service.issue_missing() == []
    assert await service.on_paid(order) == []
    assert await service.list_for_order(order.id) == [certificate]
    assert certificate.status is GiftCertificateStatus.REVOKED


async def test_an_extended_code_is_due_for_a_reminder_again(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await make_cycle(db_session)
    headers = await _admin(db_session)
    buyer = await make_user(db_session)
    (certificate,) = await _bought(db_session, buyer)
    certificate.reminded_at = NOW - timedelta(days=30)
    certificate.created_at = NOW - timedelta(days=5)
    await db_session.flush()
    service = CertificatesService(db_session)
    assert await service.expiring(NOW) == []

    target = (NOW + timedelta(days=10)).astimezone(ZoneInfo(settings.cycle_timezone)).date()
    response = await client.post(
        f"/admin/certificates/{certificate.id}/extend",
        json={"validUntil": target.isoformat()},
        headers=headers,
    )

    assert response.status_code == 200
    assert certificate.reminded_at is None
    assert [c.id for c in await service.expiring(NOW)] == [certificate.id]


async def test_the_validity_can_be_shortened_to_today(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await make_cycle(db_session)
    headers = await _admin(db_session)
    buyer = await make_user(db_session)
    (certificate,) = await _bought(db_session, buyer)
    zone = ZoneInfo(settings.cycle_timezone)
    today = datetime.now(zone).date()

    response = await client.post(
        f"/admin/certificates/{certificate.id}/extend",
        json={"validUntil": today.isoformat()},
        headers=headers,
    )

    assert response.status_code == 200
    assert certificate.valid_until.astimezone(zone).date() == today
    assert certificate.valid_until < NOW + timedelta(days=2)


async def test_extending_a_revoked_and_expired_code_is_a_conflict(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await make_cycle(db_session)
    headers = await _admin(db_session)
    buyer = await make_user(db_session)
    (certificate,) = await _bought(db_session, buyer, until=NOW - timedelta(hours=12))
    await CertificatesService(db_session).revoke(certificate)

    response = await client.post(
        f"/admin/certificates/{certificate.id}/extend",
        json={"validUntil": (NOW + timedelta(days=30)).date().isoformat()},
        headers=headers,
    )

    assert (response.status_code, response.json()["detail"]) == (409, "certificate_revoked")
