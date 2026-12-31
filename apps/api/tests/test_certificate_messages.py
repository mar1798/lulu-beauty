"""The buyer's message with the gift certificate codes."""

import uuid
from datetime import UTC, datetime

from app.certificates.models import GiftCertificate
from app.telegram import messages

ORDER_ID = uuid.UUID("abcdef12-0000-0000-0000-000000000000")


def _certificate(
    code: str = "GIFT-ABCD-2345",
    face: int = 300_000,
    until: datetime = datetime(2027, 2, 28, 22, 0, tzinfo=UTC),
) -> GiftCertificate:
    return GiftCertificate(code=code, face_value_cents=face, valid_until=until)


def test_one_certificate_names_the_code_the_face_value_and_the_date() -> None:
    (text,) = messages.certificates_issued(ORDER_ID, [_certificate()])

    assert text.split("\n") == [
        "🎁 Ваш сертификат по заявке #abcdef12",
        "",
        "Код: <code>GIFT-ABCD-2345</code>",
        "Номинал: 3\u00a0000 сом",
        # 22:00 UTC is already the next day in Bishkek.
        "Действует до 01.03.2027",
        "",
        "Перешлите код тому, кому хотите подарить сертификат.",
        "Его вводят в поле промокода при оформлении заявки.",
    ]


def test_several_units_are_listed_in_one_message() -> None:
    (text,) = messages.certificates_issued(
        ORDER_ID, [_certificate("GIFT-AAAA-1111"), _certificate("GIFT-BBBB-2222", face=500_050)]
    )

    assert text.startswith("🎁 Ваши сертификаты по заявке #abcdef12")
    assert text.count("Код: ") == 2
    assert "<code>GIFT-AAAA-1111</code>" in text and "<code>GIFT-BBBB-2222</code>" in text
    assert "Номинал: 5\u00a0000,50 сом" in text
    assert "Перешлите каждый код" in text


def test_the_text_is_html_safe_and_has_no_long_dash() -> None:
    (text,) = messages.certificates_issued(None, [_certificate("<b>&")])

    assert "<code>&lt;b&gt;&amp;</code>" in text
    assert text.startswith("🎁 Ваш сертификат\n")
    assert "—" not in text


def test_a_big_order_is_split_into_messages_within_the_limit() -> None:
    certificates = [_certificate(f"GIFT-{i:04d}-ABCD") for i in range(150)]

    chunks = messages.certificates_issued(ORDER_ID, certificates)

    assert len(chunks) > 1
    assert all(len(chunk) <= 4096 for chunk in chunks)
    joined = "\n".join(chunks)
    for certificate in certificates:
        assert joined.count(f"<code>{certificate.code}</code>") == 1
    # Order preserved across the chunks.
    positions = [joined.index(f"<code>{c.code}</code>") for c in certificates]
    assert positions == sorted(positions)
    assert chunks[0].startswith("🎁 Ваши сертификаты по заявке #abcdef12")
    assert all(chunk.startswith("🎁 Сертификаты (продолжение)") for chunk in chunks[1:])
    # The how-to lines close the last message only.
    assert "Перешлите каждый код" in chunks[-1]
    assert all("Перешлите" not in chunk for chunk in chunks[:-1])


def test_a_gift_names_the_message_the_code_the_face_value_and_the_date() -> None:
    certificate = _certificate()
    certificate.gift_message = "С днём рождения!"

    assert messages.certificate_granted(certificate).split("\n") == [
        "🎁 Вам подарили сертификат Sululu",
        "«С днём рождения!»",
        "Код: <code>GIFT-ABCD-2345</code>",
        "Номинал: 3\xa0000 сом",
        # 22:00 UTC is already the next day in Bishkek.
        "Действует до 1 марта 2027",
        "Введите код в поле промокода при оформлении заявки.",
    ]


def test_a_gift_message_is_escaped_and_optional() -> None:
    certificate = _certificate()
    assert "«" not in messages.certificate_granted(certificate)

    certificate.gift_message = "<b>Ура</b> & <a href='x'>"
    text = messages.certificate_granted(certificate)

    assert "«&lt;b&gt;Ура&lt;/b&gt; &amp; &lt;a href=&#x27;x&#x27;&gt;»" in text
    assert "—" not in text


def test_the_expiry_reminder_names_the_code_the_balance_and_the_date() -> None:
    (text,) = messages.certificates_expiring([(_certificate(face=500_000), 120_000)])

    assert text.split("\n") == [
        "⏳ Скоро истекает сертификат",
        "",
        "Код: <code>GIFT-ABCD-2345</code>",
        "Остаток: 1 200 сом",
        "Действует до 01.03.2027",
        "",
        "Успейте использовать - после этой даты код не примут.",
        "Если код уже подарен - напомните получателю.",
    ]
    assert "—" not in text


def test_the_expiry_reminder_of_a_gift_does_not_speak_of_another_recipient() -> None:
    gift = _certificate("GIFT-AAAA-1111")
    gift.request_id = uuid.uuid4()

    (alone,) = messages.certificates_expiring([(gift, 300_000)])
    (mixed,) = messages.certificates_expiring([(gift, 300_000), (_certificate(), 300_000)])

    assert alone.endswith("Успейте использовать - после этой даты код не примут.")
    assert mixed.endswith("Если код уже подарен - напомните получателю.")


def test_the_expiry_reminder_lists_several_codes_and_escapes_them() -> None:
    (text,) = messages.certificates_expiring(
        [(_certificate("GIFT-AAAA-1111"), 300_000), (_certificate("<b>&"), 100_000)]
    )

    assert text.startswith("⏳ Скоро истекают сертификаты\n")
    assert text.count("Код: ") == 2
    assert "<code>&lt;b&gt;&amp;</code>" in text
    assert text.count("Успейте использовать") == 1


def test_a_big_expiry_reminder_is_split_within_the_limit() -> None:
    certificates = [(_certificate(f"GIFT-{i:04d}-ABCD"), 100_000) for i in range(150)]

    chunks = messages.certificates_expiring(certificates)

    assert len(chunks) > 1 and all(len(chunk) <= 4096 for chunk in chunks)
    assert all(chunk.startswith("⏳ Сертификаты (продолжение)") for chunk in chunks[1:])
    assert "Успейте использовать" in chunks[-1]
    assert all("Успейте использовать" not in chunk for chunk in chunks[:-1])
    assert "\n".join(chunks).count("Код: ") == 150
