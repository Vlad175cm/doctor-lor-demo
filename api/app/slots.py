"""Движок доступных слотов.

Чистые функции без обращения к БД: вызывающий код сам решает, какие
шаблоны, исключения и записи передать. Все возвращаемые значения —
aware-datetime в часовом поясе из ``settings.timezone`` (по умолчанию
``Europe/Moscow``).

Правила демо:
- сетка 10 минут, длительность берётся из услуги;
- часы дня берутся из недельного шаблона; обед — из шаблона, если заданы
  оба его поля, иначе обеда нет;
- закрытое исключение закрывает весь день; не-закрытое исключение с
  заданным интервалом блокирует пересекающиеся слоты, не меняя часы дня;
- запись не создаётся в прошлом, ближе 2 часов и дальше 30 дней;
- пересечения с активными записями запрещены, отменённые не учитываются.
- причины недоступности по приоритету: past, cutoff, horizon, booked,
  exception, lunch.

SQLite не хранит offset и возвращает naive-datetime. Такие значения
считаются UTC: запись в БД всегда выполняется в UTC, поэтому это
единственная корректная интерпретация.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

from .config import settings
from .models import Appointment, AppointmentStatus, ScheduleException, ScheduleTemplate, Service

UTC = timezone.utc


@dataclass(frozen=True)
class SlotOption:
    """Вариант старта слота с доступностью и причиной недоступности."""

    start_at: datetime
    available: bool
    reason: str | None = None


@dataclass(frozen=True)
class SlotGrid:
    """Сетка стартов дня: закрыт ли день и все варианты с причинами."""

    day_closed: bool
    options: list[SlotOption]


def local_timezone() -> ZoneInfo:
    """Часовой пояс клиники из ``settings.timezone`` (по умолчанию Москва).

    Читаем настройку при каждом вызове, а не один раз при импорте: тесты
    и админка могут менять пояс без перезапуска процесса.
    """
    return ZoneInfo(settings.timezone)

SLOT_STEP = timedelta(minutes=10)
BOOKING_CUTOFF = timedelta(hours=2)
BOOKING_HORIZON = timedelta(days=30)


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
    template: ScheduleTemplate | None,
    exception: ScheduleException | None,
) -> tuple[time, time] | None:
    """Возвращает часы работы дня или None, если день закрыт.

    Не-закрытые исключения часы дня не переопределяют: они задают
    блокируемый интервал внутри обычного шаблона.
    """
    if exception is not None and exception.is_closed:
        return None
    if template is None:
        return None

    open_time = template.start_time
    close_time = template.end_time
    if open_time is None or close_time is None or close_time <= open_time:
        return None
    return open_time, close_time


def _lunch(template: ScheduleTemplate | None) -> tuple[time, time] | None:
    """Обед из шаблона; если поля не заданы (или некорректны) — обеда нет."""
    if template is None:
        return None
    if template.lunch_start is None or template.lunch_end is None:
        return None
    if template.lunch_end <= template.lunch_start:
        return None
    return template.lunch_start, template.lunch_end


def _blocked_intervals(
    day: date,
    exceptions: list[ScheduleException],
    tz: ZoneInfo,
) -> list[tuple[datetime, datetime]]:
    """Интервалы не-закрытых исключений с обоими временами и end > start."""
    intervals: list[tuple[datetime, datetime]] = []
    for exception in exceptions:
        if exception.is_closed:
            continue
        if exception.start_time is None or exception.end_time is None:
            continue
        if exception.end_time <= exception.start_time:
            continue
        intervals.append(
            (
                datetime.combine(day, exception.start_time, tzinfo=tz),
                datetime.combine(day, exception.end_time, tzinfo=tz),
            )
        )
    return intervals


def generate_slot_grid(
    date: date,
    service: Service,
    template: list[ScheduleTemplate],
    exceptions: list[ScheduleException],
    appointments: list[Appointment],
    now: datetime,
) -> SlotGrid:
    """Возвращает сетку стартов дня с доступностью и причинами.

    Сетка идёт от открытия дня с шагом 10 минут, пока слот с длительностью
    услуги помещается до закрытия. Причины недоступности проверяются в
    порядке приоритета: past, cutoff, horizon, booked, exception, lunch.
    Если день закрыт (нет шаблона или есть закрытое исключение), возвращает
    ``day_closed=True`` и пустой список вариантов.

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
    closed_exception = next(
        (item for item in day_exceptions if item.is_closed), None
    )
    hours = _day_hours(day_template, closed_exception)
    if hours is None:
        return SlotGrid(day_closed=True, options=[])

    duration_minutes = service.duration_min if service.duration_min is not None else 30
    duration = timedelta(minutes=duration_minutes)
    if duration <= timedelta(0):
        return SlotGrid(day_closed=False, options=[])

    open_time, close_time = hours

    tz = local_timezone()
    now_local = to_moscow(now)
    earliest = now_local + BOOKING_CUTOFF
    latest = now_local + BOOKING_HORIZON

    day_open = datetime.combine(date, open_time, tzinfo=tz)
    day_close = datetime.combine(date, close_time, tzinfo=tz)

    lunch = _lunch(day_template)
    if lunch is not None:
        lunch_start = datetime.combine(date, lunch[0], tzinfo=tz)
        lunch_end = datetime.combine(date, lunch[1], tzinfo=tz)
    else:
        lunch_start = lunch_end = None

    blocked = _blocked_intervals(date, day_exceptions, tz)
    booked = [
        (to_moscow(item.start_at), to_moscow(item.end_at))
        for item in appointments
        if not _is_cancelled(item)
    ]

    options: list[SlotOption] = []
    slot_start = day_open
    while slot_start + duration <= day_close:
        slot_end = slot_start + duration
        if slot_start < now_local:
            reason: str | None = "past"
        elif slot_start < earliest:
            reason = "cutoff"
        elif slot_start > latest:
            reason = "horizon"
        elif any(
            slot_start < booked_end and slot_end > booked_start
            for booked_start, booked_end in booked
        ):
            reason = "booked"
        elif any(
            slot_start < blocked_end and slot_end > blocked_start
            for blocked_start, blocked_end in blocked
        ):
            reason = "exception"
        elif (
            lunch_start is not None
            and lunch_end is not None
            and slot_start < lunch_end
            and slot_end > lunch_start
        ):
            reason = "lunch"
        else:
            reason = None
        options.append(
            SlotOption(
                start_at=slot_start,
                available=reason is None,
                reason=reason,
            )
        )
        slot_start += SLOT_STEP

    return SlotGrid(day_closed=False, options=options)


def generate_slots(
    date: date,
    service: Service,
    template: list[ScheduleTemplate],
    exceptions: list[ScheduleException],
    appointments: list[Appointment],
    now: datetime,
) -> list[datetime]:
    """Возвращает начала доступных слотов (совместимая обёртка над сеткой).

    :param date: локальная дата в часовом поясе клиники.
    :param service: услуга, из которой берётся ``duration_min``.
    :param template: недельные шаблоны (можно все строки таблицы).
    :param exceptions: исключения расписания (можно все строки таблицы).
    :param appointments: активные записи врача (можно за любой период).
    :param now: текущий момент; naive трактуется как UTC.
    """
    grid = generate_slot_grid(
        date=date,
        service=service,
        template=template,
        exceptions=exceptions,
        appointments=appointments,
        now=now,
    )
    return [option.start_at for option in grid.options if option.available]
