"""Certificate validity: three calendar months, the day clamped to the target month, valid
through the end of that day in the shop's timezone (Asia/Bishkek, UTC+6)."""

from datetime import UTC, datetime

import pytest

from app.certificates.service import add_months, certificate_valid_until

# 23:59:59.999999 in Bishkek is 17:59:59.999999 the same day in UTC.
END = {"hour": 17, "minute": 59, "second": 59, "microsecond": 999999, "tzinfo": UTC}


@pytest.mark.parametrize(
    ("start", "expected"),
    [
        (datetime(2026, 12, 11, 9, 30, tzinfo=UTC), datetime(2027, 3, 11, **END)),
        (datetime(2026, 11, 30, 12, 0, tzinfo=UTC), datetime(2027, 2, 28, **END)),
        (datetime(2027, 11, 30, 8, 0, tzinfo=UTC), datetime(2028, 2, 29, **END)),
        (datetime(2026, 5, 31, tzinfo=UTC), datetime(2026, 8, 31, **END)),
        (datetime(2026, 10, 31, tzinfo=UTC), datetime(2027, 1, 31, **END)),
        # 20:00 UTC is already Dec 12 in Bishkek: the shop's day decides, not UTC's.
        (datetime(2026, 12, 11, 20, 0, tzinfo=UTC), datetime(2027, 3, 12, **END)),
    ],
)
def test_valid_until_is_the_end_of_the_day_three_months_on(
    start: datetime, expected: datetime
) -> None:
    assert certificate_valid_until(start) == expected


def test_add_months_crosses_years() -> None:
    assert add_months(datetime(2026, 12, 1, tzinfo=UTC), 14) == datetime(2028, 2, 1, tzinfo=UTC)
