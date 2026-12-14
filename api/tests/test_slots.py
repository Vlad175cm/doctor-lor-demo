"""Тесты движка слотов (Task 3)."""

from datetime import date, datetime, time, timedelta
from decimal import Decimal
from zoneinfo import ZoneInfo

from app.config import settings
from app.models import (
    Appointment,
    AppointmentStatus,
    PatientType,
    ScheduleException,
    ScheduleTemplate,
    Service,
)
from app.slots import generate_slots

MSK = ZoneInfo("Europe/Moscow")

# 14.12.2026 — понедельник, 15.12.2026 — вторник, 19.12 — суббота,
# 20.12 — воскресенье.
MONDAY = date(2026, 12, 14)
TUESDAY = date(2026, 12, 15)
SATURDAY = date(2026, 12, 19)
SUNDAY = date(2026, 12, 20)
NOW = datetime(2026, 12, 14, 8, 0, tzinfo=MSK)


def msk(day: date, hour: int, minute: int = 0) -> datetime:
    return datetime(day.year, day.month, day.day, hour, minute, tzinfo=MSK)


def make_service(duration_min: int = 30) -> Service:
    return Service(
        category_id=1,
        slug="test-service",
        code="TEST.001",
        name="Тестовая консультация",
        price=Decimal("1500.00"),
        duration_min=duration_min,
        is_bookable_online=True,
    )


def make_template(
    weekday: int,
    start: time = time(10, 0),
    end: time = time(19, 0),
) -> ScheduleTemplate:
    return ScheduleTemplate(
        weekday=weekday,
        start_time=start,
        end_time=end,
        lunch_start=time(13, 0),
        lunch_end=time(13, 15),
        is_active=True,
    )


def make_appointment(
    start: datetime,
    end: datetime,
    status: AppointmentStatus = AppointmentStatus.CONFIRMED,
) -> Appointment:
    return Appointment(
        doctor_id=1,
        service_id=1,
        patient_name="Тестовый Пациент",
        patient_phone="+79000000000",
        patient_type=PatientType.ADULT,
        start_at=start,
        end_at=end,
        status=status,
    )


def slots_for(
    day: date,
    *,
    service: Service | None = None,
    template: list[ScheduleTemplate] | None = None,
    exceptions: list[ScheduleException] | None = None,
    appointments: list[Appointment] | None = None,
    now: datetime = NOW,
) -> list[datetime]:
    return generate_slots(
        date=day,
        service=service or make_service(),
        template=template if template is not None else [make_template(day.weekday())],
        exceptions=exceptions or [],
        appointments=appointments or [],
        now=now,
    )


def test_lunch_is_blocked() -> None:
    slots = slots_for(TUESDAY)

    assert msk(TUESDAY, 12, 30) in slots
    assert msk(TUESDAY, 12, 40) not in slots  # 12:40–13:10 пересекает обед
    assert msk(TUESDAY, 13, 0) not in slots
    assert msk(TUESDAY, 13, 10) not in slots
    assert msk(TUESDAY, 13, 20) in slots


def test_sunday_is_closed_without_template() -> None:
    # Воскресенья нет в недельном шаблоне.
    assert slots_for(SUNDAY, template=[make_template(0)]) == []


def test_exception_closes_day() -> None:
    exception = ScheduleException(date=TUESDAY, is_closed=True, reason="Отпуск")

    assert slots_for(TUESDAY, exceptions=[exception]) == []


def test_exception_closed_wins_over_custom_hours() -> None:
    exception = ScheduleException(
        date=TUESDAY,
        start_time=time(12, 0),
        end_time=time(15, 0),
        is_closed=True,
    )

    assert slots_for(TUESDAY, exceptions=[exception]) == []


def test_exception_overrides_day_hours_and_keeps_lunch() -> None:
    exception = ScheduleException(
        date=TUESDAY, start_time=time(12, 0), end_time=time(15, 0)
    )
    slots = slots_for(TUESDAY, exceptions=[exception])

    assert msk(TUESDAY, 10, 0) not in slots
    assert msk(TUESDAY, 12, 0) in slots
    assert msk(TUESDAY, 12, 30) in slots  # заканчивается ровно в 13:00
    assert msk(TUESDAY, 12, 40) not in slots
    assert msk(TUESDAY, 13, 0) not in slots
    assert msk(TUESDAY, 13, 20) in slots
    assert msk(TUESDAY, 14, 30) in slots  # заканчивается ровно в 15:00
    assert msk(TUESDAY, 14, 40) not in slots


def test_exception_without_times_keeps_template_hours() -> None:
    exception = ScheduleException(date=TUESDAY)
    slots = slots_for(TUESDAY, exceptions=[exception])

    assert msk(TUESDAY, 10, 0) in slots
    assert msk(TUESDAY, 18, 30) in slots


def test_cutoff_is_two_hours() -> None:
    now = msk(TUESDAY, 9, 30)
    slots = slots_for(TUESDAY, now=now)

    assert msk(TUESDAY, 11, 20) not in slots
    assert msk(TUESDAY, 11, 30) in slots


def test_past_day_has_no_slots() -> None:
    now = msk(TUESDAY, 12, 0)

    assert slots_for(MONDAY, now=now) == []


def test_horizon_is_thirty_days() -> None:
    now = datetime(2026, 12, 1, 10, 0, tzinfo=MSK)
    within_horizon = date(2026, 12, 31)  # ровно +30 дней
    beyond_horizon = date(2027, 1, 1)

    assert msk(within_horizon, 10, 0) in slots_for(within_horizon, now=now)
    assert slots_for(beyond_horizon, now=now) == []


def test_repeat_twenty_minutes_fits_before_lunch_and_close() -> None:
    slots = slots_for(TUESDAY, service=make_service(20))

    assert msk(TUESDAY, 12, 40) in slots  # 12:40–13:00
    assert msk(TUESDAY, 12, 50) not in slots
    assert msk(TUESDAY, 13, 0) not in slots
    assert msk(TUESDAY, 13, 20) in slots
    assert msk(TUESDAY, 18, 40) in slots  # 18:40–19:00
    assert msk(TUESDAY, 18, 50) not in slots


def test_saturday_closes_at_sixteen() -> None:
    now = datetime(2026, 12, 18, 8, 0, tzinfo=MSK)
    slots = slots_for(
        SATURDAY,
        template=[make_template(5, end=time(16, 0))],
        now=now,
    )

    assert msk(SATURDAY, 15, 30) in slots
    assert msk(SATURDAY, 15, 40) not in slots
    assert msk(SATURDAY, 16, 0) not in slots


def test_existing_appointment_blocks_overlap_but_not_touching_slot() -> None:
    appointment = make_appointment(msk(TUESDAY, 10, 0), msk(TUESDAY, 10, 30))
    slots = slots_for(TUESDAY, appointments=[appointment])

    assert msk(TUESDAY, 10, 0) not in slots
    assert msk(TUESDAY, 10, 10) not in slots
    assert msk(TUESDAY, 10, 20) not in slots
    assert msk(TUESDAY, 10, 30) in slots


def test_appointment_can_start_exactly_when_previous_ends() -> None:
    appointment = make_appointment(msk(TUESDAY, 10, 30), msk(TUESDAY, 11, 0))
    slots = slots_for(TUESDAY, appointments=[appointment])

    assert msk(TUESDAY, 10, 0) in slots
    assert msk(TUESDAY, 10, 30) not in slots


def test_cancelled_appointment_does_not_block_slot() -> None:
    appointment = make_appointment(
        msk(TUESDAY, 10, 0),
        msk(TUESDAY, 10, 30),
        status=AppointmentStatus.CANCELLED,
    )
    slots = slots_for(TUESDAY, appointments=[appointment])

    assert msk(TUESDAY, 10, 0) in slots


def test_naive_sqlite_datetimes_are_treated_as_utc() -> None:
    # SQLite вернёт naive-datetime; 07:00 UTC — это 10:00 в Москве.
    appointment = make_appointment(
        datetime(2026, 12, 15, 7, 0),
        datetime(2026, 12, 15, 7, 30),
    )
    slots = slots_for(TUESDAY, appointments=[appointment])

    assert msk(TUESDAY, 10, 0) not in slots
    assert msk(TUESDAY, 10, 30) in slots


def test_naive_now_is_treated_as_utc() -> None:
    # 05:00 UTC = 08:00 MSK: отсечка 10:00, поэтому слот 10:00 доступен.
    now = datetime(2026, 12, 15, 5, 0)
    slots = slots_for(TUESDAY, now=now)

    assert msk(TUESDAY, 9, 50) not in slots
    assert msk(TUESDAY, 10, 0) in slots


def test_timezone_comes_from_settings(monkeypatch) -> None:
    """Часовой пояс слотов — settings.timezone, а не жёсткий Europe/Moscow."""
    monkeypatch.setattr(settings, "timezone", "Asia/Yekaterinburg")
    slots = slots_for(TUESDAY)

    assert slots
    assert all(slot.utcoffset() == timedelta(hours=5) for slot in slots)


def test_returned_slots_are_moscow_aware_and_sorted() -> None:
    slots = slots_for(TUESDAY)

    assert slots == sorted(slots)
    for slot in slots:
        assert slot.tzinfo is not None
        assert slot.utcoffset() == timedelta(hours=3)
        assert slot.date() == TUESDAY
        assert slot.minute % 10 == 0


def test_inactive_template_is_ignored() -> None:
    template = make_template(TUESDAY)
    template.is_active = False

    assert slots_for(TUESDAY, template=[template]) == []


def test_duration_longer_than_day_has_no_slots() -> None:
    assert slots_for(TUESDAY, service=make_service(600)) == []
