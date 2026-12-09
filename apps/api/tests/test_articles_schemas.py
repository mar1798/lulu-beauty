import uuid

import pytest
from pydantic import ValidationError

from app.articles.schemas import ArticleWriteRequest
from app.articles.text import normalize_body, normalize_lead
from app.common.limits import (
    MAX_ARTICLE_BODY_LENGTH,
    MAX_ARTICLE_LEAD_LENGTH,
    MAX_ARTICLE_PRODUCTS,
    MAX_ARTICLE_TITLE_LENGTH,
)


def _request(**fields: object) -> ArticleWriteRequest:
    return ArticleWriteRequest.model_validate({"slug": "spf", "title": "SPF", **fields})


def test_body_keeps_the_markup_and_drops_what_nobody_sees() -> None:
    raw = (
        "\r\n\r\nПервый абзац.  \r\nВторая строка\t\r\n\r\n\r\n\r\n"
        "## Подзаголовок\n- пункт\x07\n\n\n"
    )

    assert normalize_body(raw) == "Первый абзац.\nВторая строка\n\n## Подзаголовок\n- пункт"


def test_body_keeps_leading_spaces_and_an_empty_body_is_empty() -> None:
    assert normalize_body("  отступ") == "  отступ"
    assert normalize_body(" \n\t\n") == ""


def test_lead_is_one_line() -> None:
    assert normalize_lead("  Коротко\nо главном \t ") == "Коротко о главном"


def test_request_tidies_texts_and_deduplicates_links_in_order() -> None:
    first, second = uuid.uuid4(), uuid.uuid4()
    request = _request(
        title="  Как   выбрать SPF ",
        lead="Строка\nвторая",
        body="Абзац\r\n\r\n\r\nЕщё",
        productIds=[str(first), str(second), str(first)],
        categoryIds=[str(second), str(second)],
    )

    assert request.title == "Как выбрать SPF"
    assert request.lead == "Строка вторая"
    assert request.body == "Абзац\n\nЕщё"
    assert request.product_ids == [first, second]
    assert request.category_ids == [second]
    assert request.is_published is False


@pytest.mark.parametrize(
    "fields",
    [
        {"slug": "Не латиница"},
        {"slug": "spf_2026"},
        {"title": "   "},
        {"title": "x" * (MAX_ARTICLE_TITLE_LENGTH + 1)},
        {"lead": "x" * (MAX_ARTICLE_LEAD_LENGTH + 1)},
        {"body": "x" * (MAX_ARTICLE_BODY_LENGTH + 1)},
        {"productIds": [str(uuid.uuid4()) for _ in range(MAX_ARTICLE_PRODUCTS + 1)]},
    ],
)
def test_request_refuses_what_does_not_fit(fields: dict[str, object]) -> None:
    with pytest.raises(ValidationError):
        _request(**fields)


def test_limits_count_the_tidied_text() -> None:
    # Trailing spaces on every line are not the owner's text and do not count.
    padded = "\n".join(["x" * 99 + " " * 50] * 100)

    assert len(_request(body=padded).body) <= MAX_ARTICLE_BODY_LENGTH
