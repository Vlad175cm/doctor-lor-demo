"""Process-local блокировки бронирования.

Ключ дня ``(doctor_id, date)`` сериализует все старты дня, включая
пересекающиеся (10:00 и 10:10): слот-движок проверяет пересечения по
времени, а не только точное совпадение. Отдельный лок точного слота не
нужен: день уже сериализует и повторы с одинаковым ``start_utc``.

В демо API работает в одном процессе, поэтому ``threading.Lock``
достаточно. В production несколько инстансов Render не видят эти локи:
нужен advisory lock PostgreSQL (``pg_advisory_xact_lock``) или
SERIALIZABLE-транзакция. Partial unique index на (doctor_id, start_at)
остаётся последней линией защиты.

Вызывающий код обязан внутри лока начать свежую транзакцию
(``session.rollback()``), иначе SQLite может показать старый snapshot и
скрыть чужой commit. Revalidation и вставка выполняются уже в одной
новой транзакции.

Словарь день-локов живёт всё время процесса; записей в нём не больше,
чем дней с записями. Параметр ``start_utc`` оставлен ради стабильного
API, в ключе он не участвует.
"""

from __future__ import annotations

import threading
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import date, datetime

_locks_guard = threading.Lock()
_day_locks: dict[tuple[int, date], threading.Lock] = {}


@contextmanager
def booking_lock(
    doctor_id: int, day: date, start_utc: datetime
) -> Iterator[None]:
    """Держит день: пересекающиеся и точные старты не проскочат."""
    with _locks_guard:
        day_lock = _day_locks.setdefault((doctor_id, day), threading.Lock())
    with day_lock:
        yield
