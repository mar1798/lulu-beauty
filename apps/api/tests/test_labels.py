from app.catalog.labels import product_label


def test_product_label_without_a_variant_is_the_name() -> None:
    assert product_label("Крем", None) == "Крем"


def test_product_label_names_volume_and_shade() -> None:
    assert product_label("Тон", 30, "21 Light") == "Тон, 30 мл, 21 Light"


def test_product_label_names_a_certificate_by_its_face_value() -> None:
    assert product_label("Сертификат", None, None, 300_000) == "Сертификат, 3\u00a0000 сом"
    assert product_label("Сертификат", None, None, 150_050) == "Сертификат, 1\u00a0500,50 сом"
