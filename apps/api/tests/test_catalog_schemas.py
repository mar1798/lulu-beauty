import pytest
from pydantic import ValidationError

from app.catalog.schemas import (
    CategoryCreateRequest,
    ProductCreateRequest,
    ProductUpdateRequest,
)
from app.common.limits import MAX_SEARCH_NAME_LENGTH
from app.common.schemas import PageResponse


def test_category_create_accepts_valid_slug() -> None:
    request = CategoryCreateRequest(name="Skincare", slug="skincare-basics", sort_order=1)
    assert request.slug == "skincare-basics"


@pytest.mark.parametrize("slug", ["Skincare", "skin_care", "-skincare", "skincare-", "skin care"])
def test_category_create_rejects_invalid_slug(slug: str) -> None:
    with pytest.raises(ValidationError):
        CategoryCreateRequest(name="Skincare", slug=slug, sort_order=0)


def test_product_create_rejects_negative_price() -> None:
    with pytest.raises(ValidationError):
        ProductCreateRequest(name="Lipstick", slug="lipstick", brand="Round Lab", price_cents=-100)


def test_product_create_accepts_zero_price() -> None:
    request = ProductCreateRequest(name="Sample", slug="sample", brand="Round Lab", price_cents=0)
    assert request.price_cents == 0


def test_product_create_requires_a_brand() -> None:
    with pytest.raises(ValidationError):
        ProductCreateRequest.model_validate(
            {"name": "Lipstick", "slug": "lipstick", "priceCents": 1500}
        )


@pytest.mark.parametrize("brand", ["", "   ", None])
def test_product_create_rejects_a_blank_brand(brand: str | None) -> None:
    with pytest.raises(ValidationError):
        ProductCreateRequest.model_validate(
            {"name": "Lipstick", "slug": "lipstick", "priceCents": 1500, "brand": brand}
        )


def test_product_create_trims_the_brand() -> None:
    request = ProductCreateRequest(
        name="Lipstick", slug="lipstick", brand="  Round Lab  ", price_cents=1500
    )
    assert request.brand == "Round Lab"


def test_product_update_leaves_an_omitted_brand_alone() -> None:
    """PATCH without a brand touches the other fields only — it isn't a way to clear it."""
    request = ProductUpdateRequest.model_validate({"name": "Lipstick"})
    assert "brand" not in request.model_dump(exclude_unset=True)


@pytest.mark.parametrize("brand", ["", "   ", None])
def test_product_update_rejects_clearing_the_brand(brand: str | None) -> None:
    with pytest.raises(ValidationError):
        ProductUpdateRequest.model_validate({"brand": brand})


def test_camel_case_alias_accepted_on_input() -> None:
    request = ProductCreateRequest.model_validate(
        {
            "name": "Lipstick",
            "slug": "lipstick",
            "brand": "Round Lab",
            "priceCents": 1500,
            "inStock": False,
        }
    )
    assert request.price_cents == 1500
    assert request.in_stock is False


def test_page_response_serializes_camel_case() -> None:
    page = PageResponse[str](items=["a", "b"], total=2, page=1, page_size=20)
    dumped = page.model_dump(by_alias=True)
    assert dumped == {"items": ["a", "b"], "total": 2, "page": 1, "pageSize": 20}


def test_description_html_is_limited_by_its_text_not_its_markup() -> None:
    # 2000 characters of text in a pile of tags is still a description that fits.
    text = "а" * 2000
    formatted = "".join(f"<p><strong>{text[i : i + 100]}</strong></p>" for i in range(0, 2000, 100))

    request = ProductUpdateRequest(description_html=formatted)

    assert request.description_html == formatted


def test_description_html_refuses_text_past_the_limit() -> None:
    with pytest.raises(ValidationError):
        ProductUpdateRequest(description_html=f"<p>{'а' * 2001}</p>")


def test_description_html_refuses_a_raw_payload_past_its_ceiling() -> None:
    with pytest.raises(ValidationError):
        ProductCreateRequest(
            name="Toner",
            slug="toner",
            brand="Round Lab",
            price_cents=100,
            description_html="<p></p>" * 3000,
        )


def test_search_name_is_optional_on_create() -> None:
    request = ProductCreateRequest(name="Toner", slug="toner", brand="B:Lab", price_cents=100)
    assert request.search_name is None


def test_search_name_arrives_camel_cased_and_is_tidied() -> None:
    request = ProductCreateRequest.model_validate(
        {
            "name": "Toner",
            "slug": "toner",
            "brand": "B:Lab",
            "priceCents": 100,
            "searchName": "  Тонер   B:Lab 9:1  ",
        }
    )
    assert request.search_name == "Тонер B:Lab 9:1"


@pytest.mark.parametrize("blank", ["", "   "])
def test_a_blank_search_name_is_no_search_name(blank: str) -> None:
    request = ProductUpdateRequest.model_validate({"searchName": blank})
    assert request.search_name is None
    # Sent, so the PATCH clears the column rather than leaving it alone.
    assert "search_name" in request.model_dump(exclude_unset=True)


def test_search_name_null_clears_it_on_update() -> None:
    request = ProductUpdateRequest.model_validate({"searchName": None})
    assert request.model_dump(exclude_unset=True) == {"search_name": None}


def test_search_name_past_the_title_budget_is_refused() -> None:
    with pytest.raises(ValidationError):
        ProductUpdateRequest.model_validate({"searchName": "x" * (MAX_SEARCH_NAME_LENGTH + 1)})
    request = ProductUpdateRequest.model_validate({"searchName": "x" * MAX_SEARCH_NAME_LENGTH})
    assert request.search_name == "x" * MAX_SEARCH_NAME_LENGTH
