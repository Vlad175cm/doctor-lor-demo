"""Тесты публичного API записи (Task 4)."""

from __future__ import annotations

import calendar
import hashlib
import inspect
from datetime import date, datetime, time, timedelta
from decimal import Decimal
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo

import pytest
from sqlalchemy import func, select

from app import notifications as notifications_module
from app.config import settings
from app.models import (
    Appointment,
    AppointmentStatus,
    ConsentLog,
    ConsentType,
    NotificationChannel,
    NotificationKind,
    NotificationLog,
    NotificationStatus,
    ScheduleException,
    Service,
)
from app.routers.public import _one_month_before
from app.slots import to_utc

MSK = ZoneInfo("Europe/Moscow")
INTERNAL_TOKEN = "test-internal-token"


@pytest.fixture()
def internal(monkeypatch) -> dict[str, str]:
    """Детерминированный токен и выключенная Telegram-отправка."""
    monkeypatch.setattr(settings, "api_internal_token", INTERNAL_TOKEN)
    monkeypatch.setattr(settings, "telegram_enabled", False)
    monkeypatch.setattr(settings, "telegram_bot_token", "")
    return {"X-Internal-Token": INTERNAL_TOKEN}


def next_workday() -> date:
    """Ближайший будний день минимум через сутки (вне cutoff)."""
    day = datetime.now(MSK).date() + timedelta(days=1)
    while day.weekday() > 4:
        day += timedelta(days=1)
    return day


DAY = next_workday()


def _future_workday() -> date:
    """Рабочий день через несколько суток: напоминания за 24ч/1ч в будущем."""
    day = datetime.now(MSK).date() + timedelta(days=4)
    while day.weekday() > 4:
        day += timedelta(days=1)
    return day


FUTURE_DAY = _future_workday()


def months_before(day: date, months: int) -> date:
    """Дата на N календарных месяцев раньше с прижатием дня к длине месяца."""
    month_index = day.year * 12 + day.month - 1 - months
    year, month = divmod(month_index, 12)
    month += 1
    last_day = calendar.monthrange(year, month)[1]
    return date(year, month, min(day.day, last_day))


def service_id(db_session, slug: str) -> int:
    return db_session.scalar(select(Service.id).where(Service.slug == slug))


def get_slots(client, headers, service_id_value: int, day: date = DAY):
    return client.get(
        "/public/slots",
        params={"date": day.isoformat(), "service_id": service_id_value},
        headers=headers,
    )


def first_slot(client, headers, service_id_value: int, day: date = DAY) -> str:
    response = get_slots(client, headers, service_id_value, day)
    assert response.status_code == 200, response.text
    slots = response.json()["slots"]
    assert slots, "seed schedule must have free slots"
    return slots[0]


def payload(service_id_value: int, start_at: str, **overrides) -> dict:
    data = {
        "service_id": service_id_value,
        "patient_name": "Тестовый Пациент",
        "patient_phone": "+79001234567",
        "patient_email": "patient@example.com",
        "patient_type": "adult",
        "is_first_visit": True,
        "start_at": start_at,
        "consents": {"pd": True, "reminders": True},
    }
    data.update(overrides)
    return data


def book(client, headers, body: dict):
    return client.post("/public/appointments", json=body, headers=headers)


def count(session, model) -> int:
    return session.scalar(select(func.count()).select_from(model))


def test_public_routes_require_internal_token(client, seeded, db_session, internal):
    adult = service_id(db_session, "consultation-adult-primary")
    start_at = first_slot(client, internal, adult)

    assert get_slots(client, {}, adult).status_code == 401
    assert get_slots(client, {"X-Internal-Token": "wrong"}, adult).status_code == 401
    assert book(client, {}, payload(adult, start_at)).status_code == 401
    assert client.get(
        f"/public/appointments/{uuid4()}", headers={}
    ).status_code == 401
    assert client.post(
        f"/public/appointments/{uuid4()}/cancel", headers={}
    ).status_code == 401


def test_slots_are_moscow_aware_and_exclude_lunch(
    client, seeded, db_session, internal
):
    adult = service_id(db_session, "consultation-adult-primary")
    response = get_slots(client, internal, adult)

    assert response.status_code == 200
    slots = [datetime.fromisoformat(value) for value in response.json()["slots"]]
    assert slots
    assert all(slot.utcoffset() == timedelta(hours=3) for slot in slots)
    assert all(slot.date() == DAY for slot in slots)

    starts = {slot.strftime("%H:%M") for slot in slots}
    assert "12:30" in starts
    assert "12:40" not in starts  # 12:40–13:10 пересекает обед
    assert "13:00" not in starts
    assert "13:10" not in starts
    assert "13:20" in starts


def test_slots_response_includes_all_slots_and_day_closed(
    client, seeded, db_session, internal
):
    adult = service_id(db_session, "consultation-adult-primary")
    response = get_slots(client, internal, adult)

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["day_closed"] is False
    assert body["all_slots"]
    for option in body["all_slots"]:
        assert set(option) == {"start_at", "available", "reason"}
        assert option["available"] is (option["reason"] is None)
        assert datetime.fromisoformat(option["start_at"]).utcoffset() == (
            timedelta(hours=3)
        )
    assert body["slots"] == [
        item["start_at"] for item in body["all_slots"] if item["available"]
    ]


def test_slots_mark_booked_options(client, seeded, db_session, internal):
    adult = service_id(db_session, "consultation-adult-primary")
    start_at = first_slot(client, internal, adult)
    booked = book(client, internal, payload(adult, start_at))
    assert booked.status_code == 201, booked.text

    response = get_slots(client, internal, adult)
    assert response.status_code == 200, response.text
    body = response.json()
    start = datetime.fromisoformat(start_at)
    by_start = {
        datetime.fromisoformat(item["start_at"]): item
        for item in body["all_slots"]
    }
    for offset in (0, 10, 20):
        option = by_start[start + timedelta(minutes=offset)]
        assert option["available"] is False
        assert option["reason"] == "booked"

    assert by_start[start + timedelta(minutes=30)]["available"] is True
    assert start_at not in body["slots"]


def test_slots_exception_blocks_interval(client, seeded, db_session, internal):
    adult = service_id(db_session, "consultation-adult-primary")
    db_session.add(
        ScheduleException(
            date=DAY,
            start_time=time(12, 0),
            end_time=time(15, 0),
            is_closed=False,
        )
    )
    db_session.commit()

    response = get_slots(client, internal, adult)
    assert response.status_code == 200, response.text
    body = response.json()
    by_time = {
        datetime.fromisoformat(item["start_at"]).strftime("%H:%M"): item
        for item in body["all_slots"]
    }

    assert by_time["10:00"]["available"] is True
    assert by_time["11:30"]["available"] is True
    for hhmm in ("11:40", "12:00", "13:00", "14:30", "14:50"):
        assert by_time[hhmm]["available"] is False
        assert by_time[hhmm]["reason"] == "exception"
    assert by_time["15:00"]["available"] is True
    assert by_time["15:00"]["reason"] is None


def test_slots_closed_exception_returns_day_closed(
    client, seeded, db_session, internal
):
    adult = service_id(db_session, "consultation-adult-primary")
    db_session.add(
        ScheduleException(date=DAY, is_closed=True, reason="Отпуск")
    )
    db_session.commit()

    response = get_slots(client, internal, adult)
    assert response.status_code == 200, response.text
    assert response.json() == {
        "slots": [],
        "all_slots": [],
        "day_closed": True,
    }


def test_non_bookable_service_is_rejected(
    client, seeded, db_session, internal
):
    adult = service_id(db_session, "consultation-adult-primary")
    start_at = first_slot(client, internal, adult)
    procedure = service_id(db_session, "tympanometry")

    assert get_slots(client, internal, procedure).status_code == 422
    assert book(client, internal, payload(procedure, start_at)).status_code == 422
    assert count(db_session, Appointment) == 0


def test_unknown_service_returns_404(client, seeded, db_session, internal):
    adult = service_id(db_session, "consultation-adult-primary")
    start_at = first_slot(client, internal, adult)

    assert get_slots(client, internal, 999_999).status_code == 404
    assert book(client, internal, payload(999_999, start_at)).status_code == 404


@pytest.mark.parametrize(
    ("slug", "patient_type", "is_first", "expected_price", "duration"),
    [
        ("consultation-adult-primary", "adult", True, "1500.00", 30),
        ("consultation-child-primary", "child", True, "1200.00", 30),
        ("consultation-repeat", "adult", False, "1000.00", 20),
    ],
)
def test_price_and_duration_follow_selected_service(
    client,
    seeded,
    db_session,
    internal,
    slug,
    patient_type,
    is_first,
    expected_price,
    duration,
):
    selected = service_id(db_session, slug)
    start_at = first_slot(client, internal, selected)
    extra = {}
    if patient_type == "child":
        extra = {
            "patient_birth_date": (DAY - timedelta(days=5 * 365)).isoformat(),
            "guardian_name": "Тестовый Представитель",
        }

    response = book(
        client,
        internal,
        payload(
            selected,
            start_at,
            patient_type=patient_type,
            is_first_visit=is_first,
            **extra,
        ),
    )

    assert response.status_code == 201, response.text
    body = response.json()
    assert body["price"] == float(expected_price)
    assert Decimal(str(body["price"])) == Decimal(expected_price)
    assert body["duration_min"] == duration
    start = datetime.fromisoformat(body["start_at"])
    end = datetime.fromisoformat(body["end_at"])
    assert start.utcoffset() == timedelta(hours=3)
    assert end - start == timedelta(minutes=duration)
    assert body["service_id"] == selected


@pytest.mark.parametrize(
    ("slug", "patient_type", "is_first", "extra"),
    [
        (
            "consultation-adult-primary",
            "child",
            True,
            {
                "patient_birth_date": (DAY - timedelta(days=5 * 365)).isoformat(),
                "guardian_name": "Тестовый Представитель",
            },
        ),
        ("consultation-child-primary", "adult", True, {}),
        ("consultation-adult-primary", "adult", False, {}),
        (
            "consultation-child-primary",
            "child",
            False,
            {
                "patient_birth_date": (DAY - timedelta(days=5 * 365)).isoformat(),
                "guardian_name": "Тестовый Представитель",
            },
        ),
        ("consultation-repeat", "adult", True, {}),
    ],
)
def test_service_matrix_mismatch_returns_422(
    client,
    seeded,
    db_session,
    internal,
    slug,
    patient_type,
    is_first,
    extra,
):
    selected = service_id(db_session, slug)
    start_at = first_slot(client, internal, selected)

    response = book(
        client,
        internal,
        payload(
            selected,
            start_at,
            patient_type=patient_type,
            is_first_visit=is_first,
            **extra,
        ),
    )

    assert response.status_code == 422, response.text
    assert count(db_session, Appointment) == 0


def test_repeat_service_allows_child(client, seeded, db_session, internal):
    repeat = service_id(db_session, "consultation-repeat")
    start_at = first_slot(client, internal, repeat)

    response = book(
        client,
        internal,
        payload(
            repeat,
            start_at,
            patient_type="child",
            is_first_visit=False,
            patient_birth_date=(DAY - timedelta(days=5 * 365)).isoformat(),
            guardian_name="Тестовый Представитель",
        ),
    )

    assert response.status_code == 201, response.text


def test_booking_requires_pd_consent(client, seeded, db_session, internal):
    adult = service_id(db_session, "consultation-adult-primary")
    start_at = first_slot(client, internal, adult)

    response = book(
        client,
        internal,
        payload(adult, start_at, consents={"pd": False, "reminders": True}),
    )

    assert response.status_code == 422
    assert count(db_session, Appointment) == 0
    assert count(db_session, ConsentLog) == 0
    assert count(db_session, NotificationLog) == 0


@pytest.mark.parametrize(
    "phone",
    [
        "89001234567",
        "+7 900 123-45-67",
        "+7900123456",  # 9 цифр
        "+89001234567",
    ],
)
def test_booking_rejects_wrong_phone(client, seeded, db_session, internal, phone):
    adult = service_id(db_session, "consultation-adult-primary")
    start_at = first_slot(client, internal, adult)

    response = book(client, internal, payload(adult, start_at, patient_phone=phone))

    assert response.status_code == 422
    assert count(db_session, Appointment) == 0


@pytest.mark.parametrize(
    ("day", "expected"),
    [
        (date(2026, 3, 31), date(2026, 2, 28)),
        (date(2024, 3, 31), date(2024, 2, 29)),
        (date(2026, 1, 31), date(2025, 12, 31)),
        (date(2026, 1, 1), date(2025, 12, 1)),
    ],
)
def test_one_month_before_clamps_day_to_month_length(day, expected):
    assert _one_month_before(day) == expected


def test_booking_rejects_child_under_one_month(
    client, seeded, db_session, internal
):
    child = service_id(db_session, "consultation-child-primary")
    start_at = first_slot(client, internal, child)
    too_young = (DAY - timedelta(days=14)).isoformat()

    response = book(
        client,
        internal,
        payload(
            child,
            start_at,
            patient_type="child",
            patient_birth_date=too_young,
            guardian_name="Тестовый Представитель",
        ),
    )

    assert response.status_code == 422
    assert count(db_session, Appointment) == 0


def test_booking_accepts_two_month_old_child(
    client, seeded, db_session, internal
):
    child = service_id(db_session, "consultation-child-primary")
    start_at = first_slot(client, internal, child)

    response = book(
        client,
        internal,
        payload(
            child,
            start_at,
            patient_type="child",
            patient_birth_date=months_before(DAY, 2).isoformat(),
            guardian_name="Тестовый Представитель",
        ),
    )

    assert response.status_code == 201, response.text


def test_booking_child_requires_birth_date(client, seeded, db_session, internal):
    child = service_id(db_session, "consultation-child-primary")
    start_at = first_slot(client, internal, child)

    response = book(
        client,
        internal,
        payload(
            child,
            start_at,
            patient_type="child",
            guardian_name="Тестовый Представитель",
        ),
    )

    assert response.status_code == 422


def test_booking_child_requires_guardian_name(
    client, seeded, db_session, internal
):
    child = service_id(db_session, "consultation-child-primary")
    start_at = first_slot(client, internal, child)
    birth_date = (DAY - timedelta(days=5 * 365)).isoformat()

    response = book(
        client,
        internal,
        payload(
            child,
            start_at,
            patient_type="child",
            patient_birth_date=birth_date,
            guardian_name=None,
        ),
    )

    assert response.status_code == 422
    assert count(db_session, Appointment) == 0


def test_booking_child_exactly_one_month_old_is_allowed(
    client, seeded, db_session, internal
):
    child = service_id(db_session, "consultation-child-primary")
    start_at = first_slot(client, internal, child)

    response = book(
        client,
        internal,
        payload(
            child,
            start_at,
            patient_type="child",
            patient_birth_date=months_before(DAY, 1).isoformat(),
            guardian_name="Тестовый Представитель",
        ),
    )

    assert response.status_code == 201, response.text


def test_booking_rejects_naive_start_at(client, seeded, db_session, internal):
    adult = service_id(db_session, "consultation-adult-primary")

    response = book(
        client,
        internal,
        payload(adult, f"{DAY.isoformat()}T10:00:00"),
    )

    assert response.status_code == 422


@pytest.mark.parametrize(
    "start_at",
    [
        "0001-01-01T00:00:00+03:00",
        "9999-12-31T23:00:00-05:00",
        # Внутри разрешённых 1900–2100, но конверсия уходит на граничные
        # сутки: такие значения должны давать 422 по окну, а не overflow.
        "1900-01-01T00:00:00+03:00",
        "2100-12-31T23:00:00-05:00",
    ],
)
def test_booking_rejects_extreme_start_dates(
    client, seeded, db_session, internal, start_at
):
    """date.min/date.max и граничные годы отклоняются 422, а не overflow 500."""
    adult = service_id(db_session, "consultation-adult-primary")

    response = book(client, internal, payload(adult, start_at))

    assert response.status_code == 422, response.text
    assert count(db_session, Appointment) == 0


@pytest.mark.parametrize("day", ["0001-01-01", "9999-12-31"])
def test_slots_reject_out_of_range_date(
    client, seeded, db_session, internal, day
):
    """date-параметр слота вне 1900–2100 не должен ронять конвертацию пояса."""
    adult = service_id(db_session, "consultation-adult-primary")

    response = client.get(
        "/public/slots",
        params={"date": day, "service_id": adult},
        headers=internal,
    )

    assert response.status_code == 422, response.text


@pytest.mark.parametrize("day", ["1900-01-01", "2100-12-31"])
def test_slots_accept_start_year_boundaries(
    client, seeded, db_session, internal, day
):
    """Границы 1900–2100 включительно: далёкие даты дают пустой список, не 500."""
    adult = service_id(db_session, "consultation-adult-primary")

    response = client.get(
        "/public/slots",
        params={"date": day, "service_id": adult},
        headers=internal,
    )

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["slots"] == []
    assert body["day_closed"] is False
    assert body["all_slots"]
    assert all(option["available"] is False for option in body["all_slots"])


def test_booking_rejects_lunch_past_and_horizon(
    client, seeded, db_session, internal
):
    adult = service_id(db_session, "consultation-adult-primary")
    lunch = f"{DAY.isoformat()}T13:00:00+03:00"
    past = (
        datetime.now(MSK) - timedelta(days=2)
    ).replace(hour=10, minute=0, second=0, microsecond=0).isoformat()
    horizon = (
        datetime.combine(DAY + timedelta(days=31), datetime.min.time())
        .replace(hour=10, tzinfo=MSK)
        .isoformat()
    )

    assert book(client, internal, payload(adult, lunch)).status_code == 422
    assert book(client, internal, payload(adult, past)).status_code == 422
    assert book(client, internal, payload(adult, horizon)).status_code == 422
    assert count(db_session, Appointment) == 0


def test_booking_rejects_double_booking(client, seeded, db_session, internal):
    adult = service_id(db_session, "consultation-adult-primary")
    start_at = first_slot(client, internal, adult)

    first = book(client, internal, payload(adult, start_at))
    second = book(client, internal, payload(adult, start_at))

    assert first.status_code == 201, first.text
    assert second.status_code == 409
    assert count(db_session, Appointment) == 1


def test_booking_rejects_overlapping_different_start(
    client, seeded, db_session, internal
):
    adult = service_id(db_session, "consultation-adult-primary")
    response = get_slots(client, internal, adult)
    first_start, second_start = response.json()["slots"][:2]

    first = book(client, internal, payload(adult, first_start))
    second = book(client, internal, payload(adult, second_start))

    assert first.status_code == 201, first.text
    assert second.status_code == 409
    assert count(db_session, Appointment) == 1


def test_booking_creates_consents_and_admin_notification(
    client, seeded, db_session, internal, monkeypatch
):
    monkeypatch.setattr(settings, "telegram_admin_chat_id", -5309809779)
    adult = service_id(db_session, "consultation-adult-primary")
    start_at = first_slot(client, internal, adult)

    response = book(client, internal, payload(adult, start_at))

    assert response.status_code == 201, response.text
    appointment = db_session.scalar(
        select(Appointment).where(
            Appointment.public_id == UUID(response.json()["public_id"])
        )
    )

    consents = db_session.scalars(
        select(ConsentLog).where(ConsentLog.appointment_id == appointment.id)
    ).all()
    assert {item.consent_type for item in consents} == {
        ConsentType.PD,
        ConsentType.REMINDERS,
        ConsentType.TELEGRAM,
    }
    assert all(item.document_version == "demo-2026-12-13" for item in consents)
    assert all(item.ip_hash for item in consents)
    assert all(item.user_agent for item in consents)
    by_type = {item.consent_type: item for item in consents}
    assert by_type[ConsentType.PD].granted is True
    assert by_type[ConsentType.REMINDERS].granted is True
    assert by_type[ConsentType.TELEGRAM].granted is False

    logs = db_session.scalars(
        select(NotificationLog).where(
            NotificationLog.appointment_id == appointment.id
        )
    ).all()
    assert len(logs) == 1
    log = logs[0]
    assert log.kind == NotificationKind.ADMIN_NEW_BOOKING
    assert log.channel == NotificationChannel.TELEGRAM
    assert log.status == NotificationStatus.PLANNED
    assert log.scheduled_at is not None
    assert log.attempts == 0
    assert log.recipient_chat_id == -5309809779
    assert log.payload_preview.startswith("Новая запись:")
    assert "Тестовый Пациент" not in log.payload_preview
    assert "+79001234567" not in log.payload_preview


def test_booking_with_telegram_consent_plans_patient_messages(
    client, seeded, db_session, internal
):
    adult = service_id(db_session, "consultation-adult-primary")
    start_at = first_slot(client, internal, adult, FUTURE_DAY)

    response = book(
        client,
        internal,
        payload(
            adult,
            start_at,
            consents={"pd": True, "reminders": False, "telegram": True},
        ),
    )

    assert response.status_code == 201, response.text
    appointment = db_session.scalar(
        select(Appointment).where(
            Appointment.public_id == UUID(response.json()["public_id"])
        )
    )
    consents = db_session.scalars(
        select(ConsentLog).where(ConsentLog.appointment_id == appointment.id)
    ).all()
    by_type = {item.consent_type: item for item in consents}
    assert by_type[ConsentType.REMINDERS].granted is False
    assert by_type[ConsentType.TELEGRAM].granted is True

    logs = list(
        db_session.scalars(
            select(NotificationLog).where(
                NotificationLog.appointment_id == appointment.id
            )
        )
    )
    assert {item.kind for item in logs} == {
        NotificationKind.ADMIN_NEW_BOOKING,
        NotificationKind.CONFIRMATION,
        NotificationKind.REMINDER_24H,
        NotificationKind.REMINDER_1H,
    }
    assert len(logs) == 4
    assert all(item.channel == NotificationChannel.TELEGRAM for item in logs)
    assert all(item.status == NotificationStatus.PLANNED for item in logs)
    assert all(item.attempts == 0 for item in logs)
    assert all(item.scheduled_at is not None for item in logs)

    by_kind = {item.kind: item for item in logs}
    start_utc = to_utc(appointment.start_at)
    assert to_utc(by_kind[NotificationKind.REMINDER_24H].scheduled_at) == (
        start_utc - timedelta(hours=24)
    )
    assert to_utc(by_kind[NotificationKind.REMINDER_1H].scheduled_at) == (
        start_utc - timedelta(hours=1)
    )
    assert by_kind[NotificationKind.CONFIRMATION].payload_preview.startswith(
        "Подтверждение:"
    )
    assert by_kind[NotificationKind.REMINDER_24H].payload_preview.startswith(
        "Напоминание за 24 часа:"
    )
    assert by_kind[NotificationKind.REMINDER_1H].payload_preview.startswith(
        "Напоминание за 1 час:"
    )
    assert by_kind[NotificationKind.ADMIN_NEW_BOOKING].payload_preview.startswith(
        "Новая запись:"
    )
    for item in logs:
        assert item.payload_preview
        assert "Тестовый Пациент" not in item.payload_preview
        assert "+79001234567" not in item.payload_preview


def test_booking_without_reminder_consent(
    client, seeded, db_session, internal
):
    """Отказ от согласий доказуем: строки granted=False, пациенту не шлём."""
    adult = service_id(db_session, "consultation-adult-primary")
    start_at = first_slot(client, internal, adult)

    response = book(
        client,
        internal,
        payload(adult, start_at, consents={"pd": True, "reminders": False}),
    )

    assert response.status_code == 201, response.text
    appointment = db_session.scalar(
        select(Appointment).where(
            Appointment.public_id == UUID(response.json()["public_id"])
        )
    )

    consents = db_session.scalars(
        select(ConsentLog).where(ConsentLog.appointment_id == appointment.id)
    ).all()
    by_type = {item.consent_type: item for item in consents}
    assert by_type[ConsentType.PD].granted is True
    assert by_type[ConsentType.REMINDERS].granted is False
    assert by_type[ConsentType.TELEGRAM].granted is False

    logs = db_session.scalars(
        select(NotificationLog).where(
            NotificationLog.appointment_id == appointment.id
        )
    ).all()
    assert {item.kind for item in logs} == {NotificationKind.ADMIN_NEW_BOOKING}
    assert len(logs) == 1


def test_consent_records_forwarded_client_metadata(
    client, seeded, db_session, internal
):
    """IP/UA берём из доверенных заголовков Next.js, а не адреса прокси."""
    adult = service_id(db_session, "consultation-adult-primary")
    start_at = first_slot(client, internal, adult)
    headers = {
        **internal,
        "X-Client-IP": "203.0.113.7",
        "X-Client-User-Agent": "TrustedProxy/1.0",
    }

    response = book(client, headers, payload(adult, start_at))

    assert response.status_code == 201, response.text
    appointment = db_session.scalar(
        select(Appointment).where(
            Appointment.public_id == UUID(response.json()["public_id"])
        )
    )
    consents = db_session.scalars(
        select(ConsentLog).where(ConsentLog.appointment_id == appointment.id)
    ).all()

    expected_hash = hashlib.sha256(
        f"consent:{settings.jwt_secret}:203.0.113.7".encode()
    ).hexdigest()
    assert len(consents) == 3
    assert all(item.ip_hash == expected_hash for item in consents)
    assert all(item.user_agent == "TrustedProxy/1.0" for item in consents)


def test_notifications_module_has_no_network_transport():
    """Демо не отправляет SMS/email/MAX: в модуле нет сетевых клиентов."""
    source = inspect.getsource(notifications_module)
    for forbidden in (
        "import requests",
        "import httpx",
        "import aiohttp",
        "import smtplib",
        "create_connection",
        "urlopen",
    ):
        assert forbidden not in source


def test_cancel_frees_slot_for_rebooking(client, seeded, db_session, internal):
    adult = service_id(db_session, "consultation-adult-primary")
    start_at = first_slot(client, internal, adult)

    first = book(client, internal, payload(adult, start_at))
    public_id = first.json()["public_id"]

    cancelled = client.post(
        f"/public/appointments/{public_id}/cancel", headers=internal
    )
    assert cancelled.status_code == 200
    assert cancelled.json()["status"] == "cancelled"

    details = client.get(f"/public/appointments/{public_id}", headers=internal)
    assert details.status_code == 200
    assert details.json()["status"] == "cancelled"

    rebooked = book(client, internal, payload(adult, start_at))
    assert rebooked.status_code == 201, rebooked.text
    assert rebooked.json()["public_id"] != public_id

    active = db_session.scalar(
        select(func.count())
        .select_from(Appointment)
        .where(Appointment.status != AppointmentStatus.CANCELLED)
    )
    assert active == 1
    assert count(db_session, Appointment) == 2


def test_cancel_is_idempotent(client, seeded, db_session, internal):
    adult = service_id(db_session, "consultation-adult-primary")
    start_at = first_slot(client, internal, adult)
    public_id = book(client, internal, payload(adult, start_at)).json()["public_id"]

    first = client.post(
        f"/public/appointments/{public_id}/cancel", headers=internal
    )
    second = client.post(
        f"/public/appointments/{public_id}/cancel", headers=internal
    )

    assert first.status_code == 200
    assert second.status_code == 200
    assert second.json()["status"] == "cancelled"


def test_cancel_marks_planned_reminders_skipped(
    client, seeded, db_session, internal
):
    adult = service_id(db_session, "consultation-adult-primary")
    start_at = first_slot(client, internal, adult, FUTURE_DAY)
    public_id = book(
        client,
        internal,
        payload(
            adult,
            start_at,
            consents={"pd": True, "reminders": False, "telegram": True},
        ),
    ).json()["public_id"]

    response = client.post(
        f"/public/appointments/{public_id}/cancel", headers=internal
    )
    assert response.status_code == 200

    appointment = db_session.scalar(
        select(Appointment).where(Appointment.public_id == UUID(public_id))
    )
    logs = db_session.scalars(
        select(NotificationLog).where(
            NotificationLog.appointment_id == appointment.id
        )
    ).all()
    by_kind = {item.kind: item for item in logs}
    assert by_kind[NotificationKind.CONFIRMATION].status == (
        NotificationStatus.PLANNED
    )
    assert by_kind[NotificationKind.ADMIN_NEW_BOOKING].status == (
        NotificationStatus.PLANNED
    )
    assert by_kind[NotificationKind.REMINDER_24H].status == (
        NotificationStatus.SKIPPED
    )
    assert by_kind[NotificationKind.REMINDER_1H].status == (
        NotificationStatus.SKIPPED
    )


def test_completed_appointment_cannot_be_cancelled(
    client, seeded, db_session, internal
):
    adult = service_id(db_session, "consultation-adult-primary")
    start_at = first_slot(client, internal, adult)
    public_id = book(client, internal, payload(adult, start_at)).json()["public_id"]

    appointment = db_session.scalar(
        select(Appointment).where(Appointment.public_id == UUID(public_id))
    )
    appointment.status = AppointmentStatus.COMPLETED
    db_session.commit()

    response = client.post(
        f"/public/appointments/{public_id}/cancel", headers=internal
    )

    assert response.status_code == 409


def test_cancel_unknown_returns_404(client, seeded, internal):
    response = client.post(
        f"/public/appointments/{uuid4()}/cancel", headers=internal
    )

    assert response.status_code == 404


def test_get_appointment_returns_confirmation_details(
    client, seeded, db_session, internal
):
    adult = service_id(db_session, "consultation-adult-primary")
    start_at = first_slot(client, internal, adult)
    created = book(client, internal, payload(adult, start_at))
    public_id = created.json()["public_id"]

    response = client.get(f"/public/appointments/{public_id}", headers=internal)

    assert response.status_code == 200
    body = response.json()
    assert body["public_id"] == public_id
    assert body["status"] == "confirmed"
    assert body["service_name"].startswith("Первичная консультация")
    assert body["price"] == 1500.0
    assert body["doctor_name"] == "Лызлов Василий Михайлович"
    assert datetime.fromisoformat(body["start_at"]).utcoffset() == timedelta(
        hours=3
    )


def test_appointment_keeps_price_and_duration_snapshot(
    client, seeded, db_session, internal
):
    """Прайс меняется в админке, но подтверждение записи не переписывается."""
    adult = service_id(db_session, "consultation-adult-primary")
    start_at = first_slot(client, internal, adult)
    created = book(client, internal, payload(adult, start_at))
    assert created.status_code == 201, created.text
    public_id = created.json()["public_id"]

    service = db_session.scalar(select(Service).where(Service.id == adult))
    service.price = Decimal("9999.00")
    service.duration_min = 90
    db_session.commit()

    response = client.get(f"/public/appointments/{public_id}", headers=internal)

    assert response.status_code == 200
    body = response.json()
    assert Decimal(str(body["price"])) == Decimal("1500.00")
    assert body["duration_min"] == 30
    start = datetime.fromisoformat(body["start_at"])
    end = datetime.fromisoformat(body["end_at"])
    assert end - start == timedelta(minutes=30)


def test_get_unknown_appointment_returns_404(client, seeded, internal):
    response = client.get(f"/public/appointments/{uuid4()}", headers=internal)

    assert response.status_code == 404


def test_telegram_disabled_dispatch_keeps_planned_and_sends_nothing(
    client, seeded, db_session, internal, monkeypatch
):
    monkeypatch.setattr(settings, "telegram_enabled", False)
    monkeypatch.setattr(settings, "telegram_bot_token", "configured-token")
    calls = []

    def fake_send(chat_id, text):
        calls.append((chat_id, text))
        raise AssertionError("send_fn must not be called when disabled")

    adult = service_id(db_session, "consultation-adult-primary")
    start_at = first_slot(client, internal, adult, FUTURE_DAY)

    response = book(
        client,
        internal,
        payload(
            adult,
            start_at,
            consents={"pd": True, "reminders": False, "telegram": True},
        ),
    )

    assert response.status_code == 201, response.text
    summary = notifications_module.dispatch_due_notifications(
        db_session, send_fn=fake_send
    )
    assert (
        summary.sent,
        summary.skipped,
        summary.failed,
        summary.retried,
    ) == (0, 0, 0, 0)
    assert calls == []

    logs = db_session.scalars(select(NotificationLog)).all()
    assert len(logs) == 4
    assert all(item.status == NotificationStatus.PLANNED for item in logs)
    assert all(item.attempts == 0 for item in logs)
