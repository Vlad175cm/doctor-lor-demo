"""Общие границы дат записи для публичного и админского API.

Крайние значения ломают конвертацию часового пояса и арифметику дат:
``0001-01-01T00:00:00+03:00`` уходит за ``date.min`` при переводе в UTC,
а ``9999-12-31`` + 1 день переполняет ``date.max``. Поэтому обе формы
записи (публичная и ручная админская) и список слотов принимают только
1900–2100 годы. Внутри этих границ любой aware-datetime безопасно
переводится в UTC и обратно в пояс клиники с запасом в сутки.
"""

from __future__ import annotations

from datetime import date, datetime

MIN_START_YEAR = 1900
MAX_START_YEAR = 2100

MIN_START_DATE = date(MIN_START_YEAR, 1, 1)
MAX_START_DATE = date(MAX_START_YEAR, 12, 31)

START_AT_YEARS_MESSAGE = (
    f"start_at year must be between {MIN_START_YEAR} and {MAX_START_YEAR}"
)


def validate_start_at_bounds(value: datetime) -> datetime:
    """Требует aware-datetime с годом в безопасных границах."""
    if value.tzinfo is None or value.utcoffset() is None:
        raise ValueError("start_at must include a timezone offset")
    if not MIN_START_YEAR <= value.year <= MAX_START_YEAR:
        raise ValueError(START_AT_YEARS_MESSAGE)
    return value
