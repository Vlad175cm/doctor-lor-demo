"""Движок доступных слотов.

Чистые функции без обращения к БД: вызывающий код сам решает, какие
шаблоны, исключения и записи передать. Все возвращаемые значения —
aware-datetime в часовом поясе из ``settings.timezone`` (по умолчанию
``Europe/Moscow``).

Правила демо (см. docs/plans/2026-12-13-doctor-lor-demo.md, Task 3):
- сетка 10 минут, длительность берётся из услуги;
- обед 13:00–13:15 всегда вычитается, даже если исключение меняет часы дня;
- запись не создаётся в прошлом, ближе 2 часов и дальше 30 дней;
- пересечения с активными записями запрещены, отменённые не учитываются.

SQLite не хранит offset и возвращает naive-datetime. Такие значения
считаются UTC: запись в БД всегда выполняется в UTC, поэтому это
единственная корректная интерпретация.
"""

from __future__ import annotations

from datetime import date, datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

from .config import settings
from .models import Appointment, AppointmentStatus, ScheduleException, ScheduleTemplate, Service

UTC = timezone.utc


def local_timezone() -> ZoneInfo:
    """Часовой пояс клиники из ``settings.timezone`` (по умолчанию Москва).

    Читаем настройку при каждом вызове, а не один раз при импорте: тесты
    и админка могут менять пояс без перезапуска процесса.
    """
    return ZoneInfo(settings.timezone)

SLOT_STEP = timedelta(minutes=10)
BOOKING_CUTOFF = timedelta(hours=2)
BOOKING_HORIZON = timedelta(days=30)

# Обед применяется всегда, даже если в шаблоне дня он не задан.
DEFAULT_LUNCH_START = time(13, 0)
DEFAULT_LUNCH_END = time(13, 15)


def to_utc(value: datetime) -> datetime:
    """Приводит datetime к aware UTC; naive считается UTC (SQLite)."""
    if value.tzinfo is None:
        return value.replace(tzinfo=UTC)
    return value.astimezone(UTC)


def to_moscow(value: datetime) -> datetime:
    """Приводит datetime к поясу клиники; naive считается UTC.

    Имя оставлено ради обратной совместимости: фактический пояс берётся
    из ``settings.timezone``, по умолчанию Europe/Moscow.
    """
    return to_utc(value).astimezone(local_timezone())


def is_within_booking_window(value: datetime, now: datetime) -> bool:
    """Попадает ли старт в окно записи: не раньше 2 часов и не дальше 30 дней.

    Сравниваются абсолютные моменты, поэтому пояс ``value`` и ``now``
    может быть любым aware-поясом.
    """
    start = to_utc(value)
    current = to_utc(now)
    return current + BOOKING_CUTOFF <= start <= current + BOOKING_HORIZON


def _is_cancelled(appointment: Appointment) -> bool:
    status = getattr(appointment, "status", None)
    if status == AppointmentStatus.CANCELLED:
        return True
    return getattr(status, "value", status) == AppointmentStatus.CANCELLED.value


def _day_hours(
    day: date,
    template: ScheduleTemplate | None,
    exception: ScheduleException | None,
) -> tuple[time, time] | None:
    """Возвращает часы работы дня или None, если день закрыт."""
    if exception is not None and exception.is_closed:
        return None

    open_time: time | None = None
    close_time: time | None = None

    if template is not None:
        open_time = template.start_time
        close_time = template.end_time

    # Исключение переопределяет день; незаполненная граница остаётся
    # из недельного шаблона (удобно для «сокращённого дня»).
    if exception is not None:
        if exception.start_time is not None:
            open_time = exception.start_time
        if exception.end_time is not None:
            close_time = exception.end_time

    if open_time is None or close_time is None or close_time <= open_time:
        return None
    return open_time, close_time


def _lunch(template: ScheduleTemplate | None) -> tuple[time, time]:
    lunch_start = DEFAULT_LUNCH_START
    lunch_end = DEFAULT_LUNCH_END
    if template is not None:
        if template.lunch_start is not None:
            lunch_start = template.lunch_start
        if template.lunch_end is not None:
            lunch_end = template.lunch_end
    if lunch_end <= lunch_start:
        return DEFAULT_LUNCH_START, DEFAULT_LUNCH_END
    return lunch_start, lunch_end


def generate_slots(
    date: date,
    service: Service,
    template: list[ScheduleTemplate],
    exceptions: list[ScheduleException],
    appointments: list[Appointment],
    now: datetime,
) -> list[datetime]:
    """Возвращает начала доступных слотов в часовом поясе клиники.

    :param date: локальная дата в часовом поясе клиники.
    :param service: услуга, из которой берётся ``duration_min``.
    :param template: недельные шаблоны (можно все строки таблицы).
    :param exceptions: исключения расписания (можно все строки таблицы).
    :param appointments: активные записи врача (можно за любой период).
    :param now: текущий момент; naive трактуется как UTC.
    """
    day_template = next(
        (
            item
            for item in template
            # None у транзиентного объекта означает дефолт модели (True).
            if item.is_active is not False and item.weekday == date.weekday()
        ),
        None,
    )

    day_exceptions = [item for item in exceptions if item.date == date]
    if any(item.is_closed for item in day_exceptions):
        return []
    day_exception = next(
        (item for item in day_exceptions if not item.is_closed), None
    )

    hours = _day_hours(date, day_template, day_exception)
    if hours is None:
        return []

    duration_minutes = service.duration_min if service.duration_min is not None else 30
    duration = timedelta(minutes=duration_minutes)
    if duration <= timedelta(0):
        return []

    open_time, close_time = hours
    lunch_start_time, lunch_end_time = _lunch(day_template)

    tz = local_timezone()
    now_local = to_moscow(now)
    earliest = now_local + BOOKING_CUTOFF
    latest = now_local + BOOKING_HORIZON

    day_open = datetime.combine(date, open_time, tzinfo=tz)
    day_close = datetime.combine(date, close_time, tzinfo=tz)
    lunch_start = datetime.combine(date, lunch_start_time, tzinfo=tz)
    lunch_end = datetime.combine(date, lunch_end_time, tzinfo=tz)

    if day_close <= earliest or day_open > latest:
        return []

    booked = [
        (to_moscow(item.start_at), to_moscow(item.end_at))
        for item in appointments
        if not _is_cancelled(item)
    ]

    slots: list[datetime] = []
    slot_start = day_open
    while slot_start + duration <= day_close:
        slot_end = slot_start + duration
        if (
            slot_start >= earliest
            and slot_start <= latest
            and not (slot_start < lunch_end and slot_end > lunch_start)
            and not any(
                slot_start < booked_end and slot_end > booked_start
                for booked_start, booked_end in booked
            )
        ):
            slots.append(slot_start)
        slot_start += SLOT_STEP

    return slots
