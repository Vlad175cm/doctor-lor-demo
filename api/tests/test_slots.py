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
from app.slots import SlotGrid, generate_slot_grid, generate_slots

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


def grid_for(
    day: date,
    *,
    service: Service | None = None,
    template: list[ScheduleTemplate] | None = None,
    exceptions: list[ScheduleException] | None = None,
    appointments: list[Appointment] | None = None,
    now: datetime = NOW,
) -> SlotGrid:
    return generate_slot_grid(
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


def test_lunch_reason_marks_all_overlapping_slots() -> None:
    grid = grid_for(TUESDAY)
    by_start = {option.start_at: option for option in grid.options}

    assert grid.day_closed is False
    for hour, minute in ((12, 40), (13, 0), (13, 10)):
        option = by_start[msk(TUESDAY, hour, minute)]
        assert option.available is False
        assert option.reason == "lunch"

    assert by_start[msk(TUESDAY, 12, 30)].available is True
    assert by_start[msk(TUESDAY, 12, 30)].reason is None
    assert by_start[msk(TUESDAY, 13, 20)].available is True


def test_template_without_lunch_has_no_lunch_block() -> None:
    template = ScheduleTemplate(
        weekday=TUESDAY.weekday(),
        start_time=time(10, 0),
        end_time=time(19, 0),
        lunch_start=None,
        lunch_end=None,
        is_active=True,
    )
    grid = grid_for(TUESDAY, template=[template])
    by_start = {option.start_at: option for option in grid.options}

    assert by_start[msk(TUESDAY, 13, 0)].available is True
    assert by_start[msk(TUESDAY, 13, 0)].reason is None
    assert by_start[msk(TUESDAY, 12, 40)].available is True
    assert by_start[msk(TUESDAY, 13, 10)].available is True


def test_template_with_partial_lunch_has_no_lunch_block() -> None:
    for lunch_start, lunch_end in (
        (time(13, 0), None),
        (None, time(13, 15)),
    ):
        template = ScheduleTemplate(
            weekday=TUESDAY.weekday(),
            start_time=time(10, 0),
            end_time=time(19, 0),
            lunch_start=lunch_start,
            lunch_end=lunch_end,
            is_active=True,
        )
        grid = grid_for(TUESDAY, template=[template])
        by_start = {option.start_at: option for option in grid.options}

        assert by_start[msk(TUESDAY, 13, 0)].available is True


def test_sunday_is_closed_without_template() -> None:
    # Воскресенья нет в недельном шаблоне.
    assert slots_for(SUNDAY, template=[make_template(0)]) == []
    grid = grid_for(SUNDAY, template=[make_template(0)])
    assert grid.day_closed is True
    assert grid.options == []


def test_exception_closes_day() -> None:
    exception = ScheduleException(date=TUESDAY, is_closed=True, reason="Отпуск")

    assert slots_for(TUESDAY, exceptions=[exception]) == []
    grid = grid_for(TUESDAY, exceptions=[exception])
    assert grid.day_closed is True
    assert grid.options == []


def test_exception_closed_wins_over_custom_hours() -> None:
    exception = ScheduleException(
        date=TUESDAY,
        start_time=time(12, 0),
        end_time=time(15, 0),
        is_closed=True,
    )

    assert slots_for(TUESDAY, exceptions=[exception]) == []
    grid = grid_for(TUESDAY, exceptions=[exception])
    assert grid.day_closed is True
    assert grid.options == []


def test_exception_blocks_interval_without_overriding_day_hours() -> None:
    exception = ScheduleException(
        date=TUESDAY, start_time=time(12, 0), end_time=time(15, 0)
    )
    grid = grid_for(TUESDAY, exceptions=[exception])
    by_start = {option.start_at: option for option in grid.options}

    assert grid.day_closed is False
    assert by_start[msk(TUESDAY, 10, 0)].available is True
    assert by_start[msk(TUESDAY, 11, 30)].available is True

    for index in range(20):  # 11:40–14:50 пересекают блок 12:00–15:00
        option = by_start[msk(TUESDAY, 11, 40) + timedelta(minutes=10 * index)]
        assert option.available is False
        assert option.reason == "exception"

    assert by_start[msk(TUESDAY, 15, 0)].available is True
    assert by_start[msk(TUESDAY, 15, 0)].reason is None
    assert by_start[msk(TUESDAY, 18, 30)].available is True


def test_exception_without_times_keeps_template_hours() -> None:
    exception = ScheduleException(date=TUESDAY)
    slots = slots_for(TUESDAY, exceptions=[exception])

    assert msk(TUESDAY, 10, 0) in slots
    assert msk(TUESDAY, 18, 30) in slots


def test_exception_with_incomplete_or_invalid_times_is_noop() -> None:
    for start_time, end_time in (
        (time(12, 0), None),
        (None, time(15, 0)),
        (time(15, 0), time(12, 0)),
    ):
        exception = ScheduleException(
            date=TUESDAY, start_time=start_time, end_time=end_time
        )
        grid = grid_for(TUESDAY, exceptions=[exception])
        by_start = {option.start_at: option for option in grid.options}

        assert grid.day_closed is False
        assert by_start[msk(TUESDAY, 12, 0)].available is True


def test_cutoff_is_two_hours() -> None:
    now = msk(TUESDAY, 9, 30)
    slots = slots_for(TUESDAY, now=now)

    assert msk(TUESDAY, 11, 20) not in slots
    assert msk(TUESDAY, 11, 30) in slots


def test_cutoff_reasons_at_13_00_boundary() -> None:
    now = msk(TUESDAY, 13, 0)
    grid = grid_for(TUESDAY, now=now)
    by_start = {option.start_at: option for option in grid.options}

    assert by_start[msk(TUESDAY, 12, 50)].reason == "past"
    cutoff_slot = msk(TUESDAY, 13, 0)
    while cutoff_slot < msk(TUESDAY, 15, 0):
        option = by_start[cutoff_slot]
        assert option.available is False
        assert option.reason == "cutoff"
        cutoff_slot += timedelta(minutes=10)

    assert by_start[msk(TUESDAY, 14, 50)].available is False
    assert by_start[msk(TUESDAY, 14, 50)].reason == "cutoff"
    assert by_start[msk(TUESDAY, 15, 0)].available is True
    assert by_start[msk(TUESDAY, 15, 0)].reason is None

    available = slots_for(TUESDAY, now=now)
    assert msk(TUESDAY, 14, 50) not in available
    assert msk(TUESDAY, 15, 0) in available


def test_past_day_has_no_slots() -> None:
    now = msk(TUESDAY, 12, 0)

    assert slots_for(MONDAY, now=now) == []


def test_past_reason_marks_earlier_slots() -> None:
    now = msk(TUESDAY, 12, 0)
    grid = grid_for(TUESDAY, now=now)
    by_start = {option.start_at: option for option in grid.options}

    for hour in (10, 11):
        option = by_start[msk(TUESDAY, hour, 0)]
        assert option.available is False
        assert option.reason == "past"
    assert by_start[msk(TUESDAY, 11, 50)].reason == "past"
    assert by_start[msk(TUESDAY, 12, 0)].reason == "cutoff"


def test_horizon_is_thirty_days() -> None:
    now = datetime(2026, 12, 1, 10, 0, tzinfo=MSK)
    within_horizon = date(2026, 12, 31)  # ровно +30 дней
    beyond_horizon = date(2027, 1, 1)

    assert msk(within_horizon, 10, 0) in slots_for(within_horizon, now=now)
    assert slots_for(beyond_horizon, now=now) == []


def test_horizon_reason_marks_slots_beyond_30_days() -> None:
    now = datetime(2026, 12, 1, 10, 0, tzinfo=MSK)
    within_horizon = date(2026, 12, 31)  # ровно +30 дней
    beyond_horizon = date(2027, 1, 1)

    within_grid = grid_for(within_horizon, now=now)
    within_by_start = {option.start_at: option for option in within_grid.options}
    assert within_by_start[msk(within_horizon, 10, 0)].available is True
    assert within_by_start[msk(within_horizon, 10, 10)].reason == "horizon"

    beyond_grid = grid_for(beyond_horizon, now=now)
    assert beyond_grid.day_closed is False
    assert beyond_grid.options
    assert all(option.available is False for option in beyond_grid.options)
    assert all(option.reason == "horizon" for option in beyond_grid.options)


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


def test_booked_reason_marks_overlapping_slots() -> None:
    appointment = make_appointment(msk(TUESDAY, 12, 0), msk(TUESDAY, 12, 30))
    grid = grid_for(TUESDAY, appointments=[appointment])
    by_start = {option.start_at: option for option in grid.options}

    for hour, minute in (
        (11, 40),
        (11, 50),
        (12, 0),
        (12, 10),
        (12, 20),
    ):
        option = by_start[msk(TUESDAY, hour, minute)]
        assert option.available is False
        assert option.reason == "booked"

    assert by_start[msk(TUESDAY, 11, 30)].available is True
    assert by_start[msk(TUESDAY, 11, 30)].reason is None
    assert by_start[msk(TUESDAY, 12, 30)].available is True
    assert by_start[msk(TUESDAY, 12, 30)].reason is None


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
    grid = grid_for(TUESDAY, template=[template])
    assert grid.day_closed is True
    assert grid.options == []


def test_duration_longer_than_day_has_no_slots() -> None:
    assert slots_for(TUESDAY, service=make_service(600)) == []


def test_generate_slots_returns_only_available_options() -> None:
    service = make_service()
    template = [make_template(TUESDAY.weekday())]
    exceptions = [
        ScheduleException(
            date=TUESDAY, start_time=time(12, 0), end_time=time(15, 0)
        )
    ]
    appointments = [
        make_appointment(msk(TUESDAY, 10, 0), msk(TUESDAY, 10, 30))
    ]
    now = msk(TUESDAY, 11, 0)

    grid = generate_slot_grid(
        date=TUESDAY,
        service=service,
        template=template,
        exceptions=exceptions,
        appointments=appointments,
        now=now,
    )
    slots = generate_slots(
        date=TUESDAY,
        service=service,
        template=template,
        exceptions=exceptions,
        appointments=appointments,
        now=now,
    )

    assert grid.day_closed is False
    assert slots == [
        option.start_at for option in grid.options if option.available
    ]
    assert len(slots) < len(grid.options)
