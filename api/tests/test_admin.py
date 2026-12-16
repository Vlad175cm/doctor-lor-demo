"""Тесты админ-API: записи, расписание, услуги, контент, журналы (Task 6)."""

from __future__ import annotations

import calendar
import json
import threading
from datetime import date, datetime, time, timedelta, timezone
from uuid import UUID
from zoneinfo import ZoneInfo

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, func, select
from sqlalchemy.orm import sessionmaker

from app import security
from app.config import settings
from app.db import Base, get_db
from app.main import app as fastapi_app
from app.models import (
    AdminUser,
    Appointment,
    AppointmentStatus,
    AuditLog,
    ConsentLog,
    NotificationChannel,
    NotificationKind,
    NotificationLog,
    NotificationStatus,
    ScheduleException,
    Service,
    SiteContent,
)
from app.seed import seed
from app.slots import to_utc

MSK = ZoneInfo("Europe/Moscow")
ADMIN_USERNAME = "lyzlov"
ADMIN_PASSWORD = "test-admin-pass"
INTERNAL_TOKEN = "test-internal-token"


def next_workday(start: date | None = None) -> date:
    day = (start or datetime.now(MSK).date()) + timedelta(days=1)
    while day.weekday() > 4:
        day += timedelta(days=1)
    return day


def next_open_day(day: date) -> date:
    following = day + timedelta(days=1)
    while following.weekday() == 6:  # воскресенье закрыто, суббота работает
        following += timedelta(days=1)
    return following


DAY = next_workday()
DAY2 = next_open_day(DAY)


def at(day: date, hhmm: str) -> str:
    hour, minute = map(int, hhmm.split(":"))
    return datetime.combine(day, time(hour, minute), tzinfo=MSK).isoformat()


def months_before(day: date, months: int) -> date:
    month_index = day.year * 12 + day.month - 1 - months
    year, month = divmod(month_index, 12)
    month += 1
    last_day = calendar.monthrange(year, month)[1]
    return date(year, month, min(day.day, last_day))


@pytest.fixture(autouse=True)
def internal(monkeypatch) -> dict[str, str]:
    # Все /admin/* закрыты внутренним токеном; в тестах он есть всегда.
    monkeypatch.setattr(settings, "api_internal_token", INTERNAL_TOKEN)
    monkeypatch.setattr(settings, "telegram_enabled", False)
    monkeypatch.setattr(settings, "telegram_bot_token", "")
    return {"X-Internal-Token": INTERNAL_TOKEN}


def login(
    client,
    username: str = ADMIN_USERNAME,
    password: str = ADMIN_PASSWORD,
    ip: str | None = "203.0.113.10",
):
    headers = {"X-Internal-Token": INTERNAL_TOKEN}
    if ip is not None:
        headers["X-Client-IP"] = ip
    return client.post(
        "/admin/login",
        json={"username": username, "password": password},
        headers=headers,
    )


@pytest.fixture()
def owner_headers(client, seeded, internal) -> dict[str, str]:
    response = login(client)
    assert response.status_code == 200, response.text
    return {
        **internal,
        "Authorization": f"Bearer {response.json()['access_token']}",
    }


@pytest.fixture()
def admin_headers(client, owner_headers, internal) -> dict[str, str]:
    created = client.post(
        "/admin/users",
        json={
            "username": "operator",
            "password": "operator-pass",
            "role": "admin",
        },
        headers=owner_headers,
    )
    assert created.status_code == 201, created.text
    response = login(client, "operator", "operator-pass", ip="203.0.113.11")
    assert response.status_code == 200, response.text
    return {
        **internal,
        "Authorization": f"Bearer {response.json()['access_token']}",
    }


def service_id(db_session, slug: str) -> int:
    return db_session.scalar(select(Service.id).where(Service.slug == slug))


def appointment_payload(service_id_value: int, start_at: str, **overrides) -> dict:
    data = {
        "service_id": service_id_value,
        "patient_name": "Тестовый Пациент",
        "patient_phone": "+79001234567",
        "patient_email": "patient@example.com",
        "patient_type": "adult",
        "is_first_visit": True,
        "start_at": start_at,
    }
    data.update(overrides)
    return data


def create(client, headers, body):
    return client.post("/admin/appointments", json=body, headers=headers)


def find_appointment(db_session, public_id: str) -> Appointment:
    return db_session.scalar(
        select(Appointment).where(Appointment.public_id == UUID(public_id))
    )


def move_in_db(db_session, appointment_id: int, start: datetime) -> None:
    """Переносит запись мимо API: тестам нужны времена вне окна записи."""
    db_session.expire_all()
    appointment = db_session.get(Appointment, appointment_id)
    appointment.start_at = start
    appointment.end_at = start + timedelta(
        minutes=appointment.duration_min_at_booking
    )
    db_session.commit()


def audit_entries(db_session, action: str | None = None) -> list:
    query = select(AuditLog).order_by(AuditLog.id)
    if action is not None:
        query = query.where(AuditLog.action == action)
    return list(db_session.scalars(query))


# --- Доступ ---------------------------------------------------------------


ADMIN_ROUTES = (
    ("GET", "/admin/dashboard"),
    ("GET", "/admin/me"),
    ("GET", "/admin/appointments"),
    ("POST", "/admin/appointments"),
    ("PATCH", "/admin/appointments/1"),
    ("GET", "/admin/schedule/template"),
    ("PUT", "/admin/schedule/template"),
    ("GET", "/admin/schedule/exceptions"),
    ("POST", "/admin/schedule/exceptions"),
    ("DELETE", "/admin/schedule/exceptions/1"),
    ("GET", "/admin/services"),
    ("POST", "/admin/services"),
    ("PATCH", "/admin/services/1"),
    ("DELETE", "/admin/services/1"),
    ("GET", "/admin/content/home.hero"),
    ("PUT", "/admin/content/home.hero"),
    ("GET", "/admin/notifications"),
    ("GET", "/admin/audit"),
    ("GET", "/admin/users"),
    ("POST", "/admin/users"),
    ("PATCH", "/admin/users/1"),
    ("DELETE", "/admin/users/1"),
)


def test_admin_routes_require_internal_token(client, seeded, owner_headers):
    """Валидный JWT без X-Internal-Token не пускает ни один /admin/*."""
    jwt_only = {
        key: value
        for key, value in owner_headers.items()
        if key != "X-Internal-Token"
    }
    assert "Authorization" in jwt_only
    for method, path in ADMIN_ROUTES:
        response = client.request(method, path, headers=jwt_only)
        assert response.status_code == 401, (method, path, response.text)


def test_admin_routes_require_valid_jwt(client, seeded, db_session, internal):
    """С внутренним токеном, но битым/истёкшим JWT — тоже 401."""
    user_id = db_session.scalar(select(AdminUser.id))
    expired = security.create_access_token(
        user_id,
        "owner",
        now=datetime.now(timezone.utc) - timedelta(hours=9),
    )
    for token in ("not-a-jwt", expired):
        headers = {**internal, "Authorization": f"Bearer {token}"}
        for method, path in ADMIN_ROUTES:
            response = client.request(method, path, headers=headers)
            assert response.status_code == 401, (method, path, response.text)


def test_admin_without_any_headers_is_401(client, seeded):
    for method, path in ADMIN_ROUTES:
        assert client.request(method, path).status_code == 401, (method, path)


# --- Dashboard ------------------------------------------------------------


def test_dashboard_counts_and_statuses(client, db_session, owner_headers):
    empty = client.get("/admin/dashboard", headers=owner_headers)
    assert empty.status_code == 200
    assert empty.json() == {
        "today": 0,
        "week": 0,
        "upcoming": 0,
        "cancelled": 0,
        "by_status": {
            "confirmed": 0,
            "cancelled": 0,
            "completed": 0,
            "no_show": 0,
        },
    }

    adult = service_id(db_session, "consultation-adult-primary")
    first = create(
        client, owner_headers, appointment_payload(adult, at(DAY, "10:00"))
    )
    second = create(
        client, owner_headers, appointment_payload(adult, at(DAY, "11:00"))
    )
    assert first.status_code == 201, first.text
    assert second.status_code == 201, second.text
    second_id = find_appointment(db_session, second.json()["public_id"]).id

    cancelled = client.patch(
        f"/admin/appointments/{second_id}",
        json={"status": "cancelled"},
        headers=owner_headers,
    )
    assert cancelled.status_code == 200, cancelled.text

    dashboard = client.get("/admin/dashboard", headers=owner_headers)
    assert dashboard.status_code == 200
    body = dashboard.json()
    assert body["today"] == 0
    assert body["week"] == 1
    assert body["upcoming"] == 1
    assert body["cancelled"] == 1
    assert body["by_status"]["confirmed"] == 1
    assert body["by_status"]["cancelled"] == 1


# --- Записи ---------------------------------------------------------------


def test_admin_appointment_create(client, db_session, owner_headers):
    adult = service_id(db_session, "consultation-adult-primary")

    response = create(
        client, owner_headers, appointment_payload(adult, at(DAY, "10:00"))
    )

    assert response.status_code == 201, response.text
    body = response.json()
    assert body["source"] == "admin"
    assert body["status"] == "confirmed"
    assert body["service_name"].startswith("Первичная консультация")
    assert body["price"] == 1500.0
    assert body["duration_min"] == 30
    assert body["start_at"].startswith(f"{DAY.isoformat()}T10:00:00")
    assert body["end_at"].startswith(f"{DAY.isoformat()}T10:30:00")
    assert body["patient_phone"] == "+79001234567"

    appointment = find_appointment(db_session, body["public_id"])
    assert appointment is not None
    assert appointment.source == "admin"
    assert appointment.price_at_booking == 1500
    assert (
        db_session.scalar(
            select(func.count())
            .select_from(ConsentLog)
            .where(ConsentLog.appointment_id == appointment.id)
        )
        == 0
    )

    logs = list(
        db_session.scalars(
            select(NotificationLog).where(
                NotificationLog.appointment_id == appointment.id
            )
        )
    )
    assert len(logs) == 1
    assert logs[0].kind == NotificationKind.ADMIN_NEW_BOOKING
    assert logs[0].channel == NotificationChannel.TELEGRAM
    assert logs[0].status == NotificationStatus.PLANNED
    assert logs[0].attempts == 0

    audit = audit_entries(db_session, "appointment.create")[-1]
    assert audit.entity == "appointment"
    assert audit.entity_id == str(appointment.id)
    payload_text = json.dumps(audit.payload, ensure_ascii=False)
    assert "Тестовый Пациент" not in payload_text
    assert "+79001234567" not in payload_text
    assert audit.payload["patient_phone"].endswith("67")


def test_admin_appointment_validates_patient_and_slot(
    client, db_session, owner_headers
):
    adult = service_id(db_session, "consultation-adult-primary")
    child = service_id(db_session, "consultation-child-primary")

    bad_phone = create(
        client,
        owner_headers,
        appointment_payload(adult, at(DAY, "10:00"), patient_phone="89001234567"),
    )
    assert bad_phone.status_code == 422

    child_without_birth = create(
        client,
        owner_headers,
        appointment_payload(child, at(DAY, "10:00"), patient_type="child"),
    )
    assert child_without_birth.status_code == 422

    too_young = create(
        client,
        owner_headers,
        appointment_payload(
            child,
            at(DAY, "10:00"),
            patient_type="child",
            patient_birth_date=(DAY - timedelta(days=14)).isoformat(),
            guardian_name="Тестовый Представитель",
        ),
    )
    assert too_young.status_code == 422

    valid_child = create(
        client,
        owner_headers,
        appointment_payload(
            child,
            at(DAY, "10:00"),
            patient_type="child",
            patient_birth_date=months_before(DAY, 2).isoformat(),
            guardian_name="Тестовый Представитель",
        ),
    )
    assert valid_child.status_code == 201, valid_child.text

    duplicate_child = create(
        client,
        owner_headers,
        appointment_payload(
            child,
            at(DAY, "10:00"),
            patient_type="child",
            patient_birth_date=months_before(DAY, 2).isoformat(),
            guardian_name="Тестовый Представитель",
        ),
    )
    assert duplicate_child.status_code == 409

    lunch = create(
        client, owner_headers, appointment_payload(adult, at(DAY, "13:00"))
    )
    assert lunch.status_code == 422

    outside_hours = create(
        client, owner_headers, appointment_payload(adult, at(DAY, "08:00"))
    )
    assert outside_hours.status_code == 422

    sunday = DAY + timedelta(days=(6 - DAY.weekday()))
    closed_day = create(
        client, owner_headers, appointment_payload(adult, at(sunday, "10:00"))
    )
    assert closed_day.status_code == 422

    first = create(
        client, owner_headers, appointment_payload(adult, at(DAY, "11:00"))
    )
    assert first.status_code == 201, first.text
    second = create(
        client, owner_headers, appointment_payload(adult, at(DAY, "11:00"))
    )
    assert second.status_code == 409


def test_admin_validation_error_masks_patient_fields(
    client, db_session, owner_headers
):
    adult = service_id(db_session, "consultation-adult-primary")
    response = create(
        client,
        owner_headers,
        appointment_payload(adult, at(DAY, "10:00"), patient_phone="+7123"),
    )

    assert response.status_code == 422
    assert "+7123" not in response.text
    assert "[redacted]" in response.text


def test_admin_can_book_offline_procedure(client, db_session, owner_headers):
    procedure = service_id(db_session, "nasal-wash")

    response = create(
        client, owner_headers, appointment_payload(procedure, at(DAY, "10:00"))
    )

    assert response.status_code == 201, response.text
    assert response.json()["price"] == 500.0


def test_admin_manual_create_uses_service_matrix(
    client, db_session, owner_headers
):
    """Админ подчиняется той же матрице услуга↔пациент, что и сайт."""
    adult = service_id(db_session, "consultation-adult-primary")
    repeat = service_id(db_session, "consultation-repeat")

    child_on_adult = create(
        client,
        owner_headers,
        appointment_payload(
            adult,
            at(DAY, "10:00"),
            patient_type="child",
            patient_birth_date=months_before(DAY, 24).isoformat(),
            guardian_name="Тестовый Представитель",
        ),
    )
    assert child_on_adult.status_code == 422, child_on_adult.text

    first_on_repeat = create(
        client,
        owner_headers,
        appointment_payload(repeat, at(DAY, "10:00"), is_first_visit=True),
    )
    assert first_on_repeat.status_code == 422, first_on_repeat.text

    # Второй визит на повторную консультацию — корректная комбинация.
    valid_repeat = create(
        client,
        owner_headers,
        appointment_payload(repeat, at(DAY, "10:00"), is_first_visit=False),
    )
    assert valid_repeat.status_code == 201, valid_repeat.text
    assert valid_repeat.json()["price"] == 1000.0
    assert valid_repeat.json()["duration_min"] == 20


def test_admin_overlapping_starts_cannot_both_commit(
    client, db_session, owner_headers
):
    """10:00 и 10:10 пересекаются: вторая ручная запись — 409."""
    adult = service_id(db_session, "consultation-adult-primary")

    first = create(
        client, owner_headers, appointment_payload(adult, at(DAY, "10:00"))
    )
    second = create(
        client, owner_headers, appointment_payload(adult, at(DAY, "10:10"))
    )

    assert first.status_code == 201, first.text
    assert second.status_code == 409, second.text
    assert db_session.scalar(
        select(func.count())
        .select_from(Appointment)
        .where(Appointment.status != AppointmentStatus.CANCELLED)
    ) == 1


def test_concurrent_admin_overlapping_starts_commit_only_one(tmp_path):
    """10:00 и 10:10 стартуют одновременно: коммитится ровно одна запись."""
    engine = create_engine(
        f"sqlite+pysqlite:///{tmp_path / 'concurrent.db'}",
        connect_args={"check_same_thread": False},
    )
    Base.metadata.create_all(engine)
    sessions = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)
    with sessions() as session:
        seed(session, ADMIN_PASSWORD)

    def override_get_db():
        with sessions() as session:
            yield session

    fastapi_app.dependency_overrides[get_db] = override_get_db
    try:
        with TestClient(fastapi_app) as concurrent_client:
            login_response = concurrent_client.post(
                "/admin/login",
                json={"username": ADMIN_USERNAME, "password": ADMIN_PASSWORD},
                headers={
                    "X-Internal-Token": INTERNAL_TOKEN,
                    "X-Client-IP": "203.0.113.50",
                },
            )
            assert login_response.status_code == 200, login_response.text
            headers = {
                "X-Internal-Token": INTERNAL_TOKEN,
                "Authorization": (
                    f"Bearer {login_response.json()['access_token']}"
                ),
            }
            with sessions() as session:
                adult = session.scalar(
                    select(Service.id).where(
                        Service.slug == "consultation-adult-primary"
                    )
                )

            barrier = threading.Barrier(2)
            statuses: list[int] = []

            def book(hhmm: str) -> None:
                barrier.wait()
                response = concurrent_client.post(
                    "/admin/appointments",
                    json=appointment_payload(adult, at(DAY, hhmm)),
                    headers=headers,
                )
                statuses.append(response.status_code)

            threads = [
                threading.Thread(target=book, args=("10:00",), daemon=True),
                threading.Thread(target=book, args=("10:10",), daemon=True),
            ]
            for thread in threads:
                thread.start()
            for thread in threads:
                thread.join(timeout=10)

            assert not any(thread.is_alive() for thread in threads)
            assert sorted(statuses) == [201, 409], statuses

        with sessions() as session:
            assert session.scalar(
                select(func.count())
                .select_from(Appointment)
                .where(Appointment.status != AppointmentStatus.CANCELLED)
            ) == 1
    finally:
        fastapi_app.dependency_overrides.clear()
        engine.dispose()


def test_admin_and_public_overlapping_starts_conflict(
    client, db_session, owner_headers, internal
):
    adult = service_id(db_session, "consultation-adult-primary")
    slots = client.get(
        "/public/slots",
        params={"date": DAY.isoformat(), "service_id": adult},
        headers=internal,
    )
    assert slots.status_code == 200
    start_at = slots.json()["slots"][0]

    booked = client.post(
        "/public/appointments",
        json={
            "service_id": adult,
            "patient_name": "Тестовый Пациент",
            "patient_phone": "+79001234567",
            "patient_type": "adult",
            "is_first_visit": True,
            "start_at": start_at,
            "consents": {"pd": True, "reminders": False},
        },
        headers=internal,
    )
    assert booked.status_code == 201, booked.text

    overlap_start = (
        datetime.fromisoformat(start_at) + timedelta(minutes=10)
    ).isoformat()
    overlapping = create(
        client,
        owner_headers,
        appointment_payload(adult, overlap_start),
    )
    assert overlapping.status_code == 409, overlapping.text


def test_admin_appointment_list_filters(client, db_session, owner_headers):
    adult = service_id(db_session, "consultation-adult-primary")
    first = create(
        client, owner_headers, appointment_payload(adult, at(DAY, "10:00"))
    )
    second = create(
        client, owner_headers, appointment_payload(adult, at(DAY2, "10:00"))
    )
    assert first.status_code == 201, first.text
    assert second.status_code == 201, second.text

    only_day = client.get(
        "/admin/appointments",
        params={"date_from": DAY.isoformat(), "date_to": DAY.isoformat()},
        headers=owner_headers,
    )
    assert only_day.status_code == 200
    assert [item["id"] for item in only_day.json()] == [first.json()["id"]]

    only_day2 = client.get(
        "/admin/appointments",
        params={"date_from": DAY2.isoformat(), "date_to": DAY2.isoformat()},
        headers=owner_headers,
    )
    assert [item["id"] for item in only_day2.json()] == [second.json()["id"]]

    confirmed = client.get(
        "/admin/appointments",
        params={"status": "confirmed"},
        headers=owner_headers,
    )
    assert len(confirmed.json()) == 2

    invalid = client.get(
        "/admin/appointments",
        params={"date_from": DAY2.isoformat(), "date_to": DAY.isoformat()},
        headers=owner_headers,
    )
    assert invalid.status_code == 422


def test_admin_appointment_list_accepts_extreme_date_bounds(
    client, db_session, owner_headers
):
    """date.max±1 и date.min не должны давать overflow в конверсии пояса."""
    adult = service_id(db_session, "consultation-adult-primary")
    created = create(
        client, owner_headers, appointment_payload(adult, at(DAY, "10:00"))
    )
    assert created.status_code == 201, created.text

    upper = client.get(
        "/admin/appointments",
        params={"date_to": "9999-12-31"},
        headers=owner_headers,
    )
    assert upper.status_code == 200, upper.text
    assert [item["id"] for item in upper.json()] == [created.json()["id"]]

    lower = client.get(
        "/admin/appointments",
        params={"date_from": "0001-01-01"},
        headers=owner_headers,
    )
    assert lower.status_code == 200, lower.text
    assert [item["id"] for item in lower.json()] == [created.json()["id"]]


def test_admin_booking_rejects_extreme_start_dates(
    client, db_session, owner_headers
):
    """date.min/date.max в start_at отклоняются 422, а не 500."""
    child = service_id(db_session, "consultation-child-primary")

    too_old = create(
        client,
        owner_headers,
        appointment_payload(
            child,
            "0001-01-01T10:00:00+03:00",
            patient_type="child",
            patient_birth_date=date.min.isoformat(),
            guardian_name="Тестовый Представитель",
        ),
    )
    assert too_old.status_code == 422, too_old.text

    adult = service_id(db_session, "consultation-adult-primary")
    too_far = create(
        client,
        owner_headers,
        appointment_payload(adult, "9999-12-31T10:00:00+03:00"),
    )
    assert too_far.status_code == 422


def test_admin_patch_rejects_extreme_start_dates(
    client, db_session, owner_headers
):
    """PATCH start_at с годом вне 1900–2100 — 422, а не overflow."""
    adult = service_id(db_session, "consultation-adult-primary")
    created = create(
        client, owner_headers, appointment_payload(adult, at(DAY, "10:00"))
    )
    appointment_id = created.json()["id"]

    for start_at in (
        "0001-01-01T00:00:00+03:00",
        "9999-12-31T23:00:00-05:00",
    ):
        response = client.patch(
            f"/admin/appointments/{appointment_id}",
            json={"start_at": start_at},
            headers=owner_headers,
        )
        assert response.status_code == 422, (start_at, response.text)


def test_admin_patch_status_and_move(client, db_session, owner_headers):
    adult = service_id(db_session, "consultation-adult-primary")
    first = create(
        client, owner_headers, appointment_payload(adult, at(DAY, "10:00"))
    )
    second = create(
        client, owner_headers, appointment_payload(adult, at(DAY, "11:00"))
    )
    first_id = first.json()["id"]
    second_id = second.json()["id"]

    completed = client.patch(
        f"/admin/appointments/{first_id}",
        json={"status": "completed"},
        headers=owner_headers,
    )
    assert completed.status_code == 200
    assert completed.json()["status"] == "completed"

    conflict = client.patch(
        f"/admin/appointments/{second_id}",
        json={"start_at": at(DAY, "10:00")},
        headers=owner_headers,
    )
    assert conflict.status_code == 409

    moved = client.patch(
        f"/admin/appointments/{second_id}",
        json={"start_at": at(DAY, "12:00")},
        headers=owner_headers,
    )
    assert moved.status_code == 200, moved.text
    assert moved.json()["start_at"].startswith(f"{DAY.isoformat()}T12:00:00")
    assert moved.json()["end_at"].startswith(f"{DAY.isoformat()}T12:30:00")
    assert moved.json()["price"] == 1500.0

    lunch = client.patch(
        f"/admin/appointments/{second_id}",
        json={"start_at": at(DAY, "13:00")},
        headers=owner_headers,
    )
    assert lunch.status_code == 422

    cancelled = client.patch(
        f"/admin/appointments/{second_id}",
        json={"status": "cancelled"},
        headers=owner_headers,
    )
    assert cancelled.status_code == 200
    assert cancelled.json()["status"] == "cancelled"

    move_cancelled = client.patch(
        f"/admin/appointments/{second_id}",
        json={"start_at": at(DAY, "14:00")},
        headers=owner_headers,
    )
    assert move_cancelled.status_code == 409

    assert client.patch(
        f"/admin/appointments/{second_id}", json={}, headers=owner_headers
    ).status_code == 422
    assert client.patch(
        "/admin/appointments/999999",
        json={"status": "completed"},
        headers=owner_headers,
    ).status_code == 404

    assert audit_entries(db_session, "appointment.cancel")
    assert audit_entries(db_session, "appointment.update")


def test_admin_cannot_reactivate_cancelled_slot_taken(
    client, db_session, owner_headers
):
    """Пересечение 10:00 и 10:10 закрывает любой возврат из cancelled."""
    adult = service_id(db_session, "consultation-adult-primary")
    first = create(
        client, owner_headers, appointment_payload(adult, at(DAY, "10:00"))
    )
    first_id = first.json()["id"]
    assert client.patch(
        f"/admin/appointments/{first_id}",
        json={"status": "cancelled"},
        headers=owner_headers,
    ).status_code == 200

    # 10:10 пересекается с отменённой 10:00–10:30, но слот свободен.
    replacement = create(
        client, owner_headers, appointment_payload(adult, at(DAY, "10:10"))
    )
    assert replacement.status_code == 201, replacement.text

    for status_value in ("confirmed", "completed", "no_show"):
        response = client.patch(
            f"/admin/appointments/{first_id}",
            json={"status": status_value},
            headers=owner_headers,
        )
        assert response.status_code == 409, (status_value, response.text)

    # Отменённая запись осталась отменённой.
    db_session.expire_all()
    appointment = find_appointment(db_session, first.json()["public_id"])
    assert appointment.status.value == "cancelled"


def test_admin_can_reactivate_cancelled_slot_when_free(
    client, db_session, owner_headers
):
    adult = service_id(db_session, "consultation-adult-primary")
    created = create(
        client, owner_headers, appointment_payload(adult, at(DAY, "10:00"))
    )
    appointment_id = created.json()["id"]
    assert client.patch(
        f"/admin/appointments/{appointment_id}",
        json={"status": "cancelled"},
        headers=owner_headers,
    ).status_code == 200

    reactivated = client.patch(
        f"/admin/appointments/{appointment_id}",
        json={"status": "no_show"},
        headers=owner_headers,
    )
    assert reactivated.status_code == 200, reactivated.text
    assert reactivated.json()["status"] == "no_show"


@pytest.mark.parametrize(
    "offset",
    [
        timedelta(hours=1),  # ближе 2 часов до старта
        timedelta(days=-3),  # запись уже прошла
        timedelta(days=45),  # дальше 30-дневного горизонта
    ],
)
def test_admin_can_reactivate_cancelled_outside_booking_window(
    client, db_session, owner_headers, offset
):
    """Возврат отмены вне окна записи проверяет пересечение, а не сетку слотов."""
    adult = service_id(db_session, "consultation-adult-primary")
    created = create(
        client, owner_headers, appointment_payload(adult, at(DAY, "10:00"))
    )
    appointment_id = created.json()["id"]
    assert client.patch(
        f"/admin/appointments/{appointment_id}",
        json={"status": "cancelled"},
        headers=owner_headers,
    ).status_code == 200

    move_in_db(db_session, appointment_id, datetime.now(timezone.utc) + offset)

    reactivated = client.patch(
        f"/admin/appointments/{appointment_id}",
        json={"status": "no_show"},
        headers=owner_headers,
    )
    assert reactivated.status_code == 200, reactivated.text
    assert reactivated.json()["status"] == "no_show"


def test_admin_cannot_reactivate_cancelled_outside_window_with_overlap(
    client, db_session, owner_headers
):
    """Даже вне окна занятый слот нельзя вернуть из отмены."""
    adult = service_id(db_session, "consultation-adult-primary")
    created = create(
        client, owner_headers, appointment_payload(adult, at(DAY, "10:00"))
    )
    appointment_id = created.json()["id"]
    assert client.patch(
        f"/admin/appointments/{appointment_id}",
        json={"status": "cancelled"},
        headers=owner_headers,
    ).status_code == 200

    replacement = create(
        client, owner_headers, appointment_payload(adult, at(DAY, "10:10"))
    )
    assert replacement.status_code == 201, replacement.text

    past_start = datetime.now(timezone.utc) - timedelta(days=3)
    move_in_db(db_session, appointment_id, past_start)
    move_in_db(
        db_session, replacement.json()["id"], past_start + timedelta(minutes=10)
    )

    for status_value in ("confirmed", "completed", "no_show"):
        response = client.patch(
            f"/admin/appointments/{appointment_id}",
            json={"status": status_value},
            headers=owner_headers,
        )
        assert response.status_code == 409, (status_value, response.text)


def test_admin_cancel_marks_reminders_skipped(
    client, db_session, owner_headers, internal
):
    adult = service_id(db_session, "consultation-adult-primary")
    slots = client.get(
        "/public/slots",
        params={"date": DAY2.isoformat(), "service_id": adult},
        headers=internal,
    )
    assert slots.status_code == 200
    start_at = slots.json()["slots"][0]

    booked = client.post(
        "/public/appointments",
        json={
            "service_id": adult,
            "patient_name": "Тестовый Пациент",
            "patient_phone": "+79001234567",
            "patient_type": "adult",
            "is_first_visit": True,
            "start_at": start_at,
            "consents": {
                "pd": True,
                "reminders": True,
                "telegram": True,
            },
        },
        headers=internal,
    )
    assert booked.status_code == 201, booked.text
    appointment = find_appointment(db_session, booked.json()["public_id"])

    logs = list(
        db_session.scalars(
            select(NotificationLog).where(
                NotificationLog.appointment_id == appointment.id
            )
        )
    )
    assert {log.kind for log in logs} == {
        NotificationKind.ADMIN_NEW_BOOKING,
        NotificationKind.CONFIRMATION,
        NotificationKind.REMINDER_24H,
        NotificationKind.REMINDER_1H,
    }

    cancelled = client.patch(
        f"/admin/appointments/{appointment.id}",
        json={"status": "cancelled"},
        headers=owner_headers,
    )
    assert cancelled.status_code == 200, cancelled.text

    db_session.expire_all()
    reminders = list(
        db_session.scalars(
            select(NotificationLog).where(
                NotificationLog.appointment_id == appointment.id,
                NotificationLog.kind.in_(
                    [NotificationKind.REMINDER_24H, NotificationKind.REMINDER_1H]
                ),
            )
        )
    )
    assert all(log.status == NotificationStatus.SKIPPED for log in reminders)
    confirmation = db_session.scalar(
        select(NotificationLog).where(
            NotificationLog.appointment_id == appointment.id,
            NotificationLog.kind == NotificationKind.CONFIRMATION,
        )
    )
    assert confirmation.status == NotificationStatus.PLANNED


def test_admin_move_reschedules_reminders_and_terminal_skips(
    client, db_session, owner_headers, internal
):
    adult = service_id(db_session, "consultation-adult-primary")
    slots = client.get(
        "/public/slots",
        params={"date": DAY2.isoformat(), "service_id": adult},
        headers=internal,
    )
    assert slots.status_code == 200
    start_at = slots.json()["slots"][0]

    booked = client.post(
        "/public/appointments",
        json={
            "service_id": adult,
            "patient_name": "Тестовый Пациент",
            "patient_phone": "+79001234567",
            "patient_type": "adult",
            "is_first_visit": True,
            "start_at": start_at,
            "consents": {
                "pd": True,
                "reminders": True,
                "telegram": True,
            },
        },
        headers=internal,
    )
    assert booked.status_code == 201, booked.text
    appointment = find_appointment(db_session, booked.json()["public_id"])

    confirmation_before = db_session.scalar(
        select(NotificationLog).where(
            NotificationLog.appointment_id == appointment.id,
            NotificationLog.kind == NotificationKind.CONFIRMATION,
        )
    )
    confirmation_scheduled = to_utc(confirmation_before.scheduled_at)

    moved = client.patch(
        f"/admin/appointments/{appointment.id}",
        json={"start_at": at(DAY2, "12:00")},
        headers=owner_headers,
    )
    assert moved.status_code == 200, moved.text

    db_session.expire_all()
    reminders = list(
        db_session.scalars(
            select(NotificationLog).where(
                NotificationLog.appointment_id == appointment.id,
                NotificationLog.kind.in_(
                    [NotificationKind.REMINDER_24H, NotificationKind.REMINDER_1H]
                ),
            )
        )
    )
    target_start = to_utc(
        datetime.combine(DAY2, time(12, 0), tzinfo=MSK)
    )
    by_kind = {log.kind: log for log in reminders}
    assert to_utc(by_kind[NotificationKind.REMINDER_24H].scheduled_at) == (
        target_start - timedelta(hours=24)
    )
    assert to_utc(by_kind[NotificationKind.REMINDER_1H].scheduled_at) == (
        target_start - timedelta(hours=1)
    )

    confirmation_after = db_session.scalar(
        select(NotificationLog).where(
            NotificationLog.appointment_id == appointment.id,
            NotificationLog.kind == NotificationKind.CONFIRMATION,
        )
    )
    assert to_utc(confirmation_after.scheduled_at) == confirmation_scheduled

    completed = client.patch(
        f"/admin/appointments/{appointment.id}",
        json={"status": "completed"},
        headers=owner_headers,
    )
    assert completed.status_code == 200, completed.text

    db_session.expire_all()
    skipped = list(
        db_session.scalars(
            select(NotificationLog).where(
                NotificationLog.appointment_id == appointment.id,
                NotificationLog.kind.in_(
                    [NotificationKind.REMINDER_24H, NotificationKind.REMINDER_1H]
                ),
            )
        )
    )
    assert all(log.status == NotificationStatus.SKIPPED for log in skipped)


def test_admin_no_show_marks_planned_reminders_skipped(
    client, db_session, owner_headers, internal
):
    adult = service_id(db_session, "consultation-adult-primary")
    slots = client.get(
        "/public/slots",
        params={"date": DAY2.isoformat(), "service_id": adult},
        headers=internal,
    )
    start_at = slots.json()["slots"][0]

    booked = client.post(
        "/public/appointments",
        json={
            "service_id": adult,
            "patient_name": "Тестовый Пациент",
            "patient_phone": "+79001234567",
            "patient_type": "adult",
            "is_first_visit": True,
            "start_at": start_at,
            "consents": {
                "pd": True,
                "reminders": True,
                "telegram": True,
            },
        },
        headers=internal,
    )
    assert booked.status_code == 201, booked.text
    appointment = find_appointment(db_session, booked.json()["public_id"])

    response = client.patch(
        f"/admin/appointments/{appointment.id}",
        json={"status": "no_show"},
        headers=owner_headers,
    )
    assert response.status_code == 200, response.text

    db_session.expire_all()
    reminders = list(
        db_session.scalars(
            select(NotificationLog).where(
                NotificationLog.appointment_id == appointment.id,
                NotificationLog.kind.in_(
                    [NotificationKind.REMINDER_24H, NotificationKind.REMINDER_1H]
                ),
            )
        )
    )
    assert all(log.status == NotificationStatus.SKIPPED for log in reminders)
    assert len(reminders) == 2


# --- Расписание -----------------------------------------------------------


def test_schedule_template_get_and_replace(client, db_session, owner_headers):
    current = client.get("/admin/schedule/template", headers=owner_headers)
    assert current.status_code == 200
    rows = current.json()
    assert [row["weekday"] for row in rows] == [0, 1, 2, 3, 4, 5]
    assert all(row["start_time"] == "10:00:00" for row in rows)
    assert rows[0]["end_time"] == "19:00:00"
    assert rows[5]["end_time"] == "16:00:00"

    updated = []
    for row in rows:
        item = {
            "weekday": row["weekday"],
            "start_time": row["start_time"],
            "end_time": row["end_time"],
            "lunch_start": row["lunch_start"],
            "lunch_end": row["lunch_end"],
            "is_active": row["is_active"],
        }
        if item["weekday"] == 5:
            item["end_time"] = "15:00:00"
        updated.append(item)

    response = client.put(
        "/admin/schedule/template", json=updated, headers=owner_headers
    )
    assert response.status_code == 200, response.text
    assert len(response.json()) == 6
    saturday = next(row for row in response.json() if row["weekday"] == 5)
    assert saturday["end_time"] == "15:00:00"

    reread = client.get("/admin/schedule/template", headers=owner_headers)
    assert next(
        row for row in reread.json() if row["weekday"] == 5
    )["end_time"] == "15:00:00"

    duplicate = updated + [
        {**updated[0], "weekday": 5, "end_time": "14:00:00"}
    ]
    assert client.put(
        "/admin/schedule/template", json=duplicate, headers=owner_headers
    ).status_code == 422

    broken = [dict(item) for item in updated]
    broken[0]["end_time"] = "09:00:00"
    assert client.put(
        "/admin/schedule/template", json=broken, headers=owner_headers
    ).status_code == 422

    lunch_outside = [dict(item) for item in updated]
    lunch_outside[0]["lunch_start"] = "08:00:00"
    lunch_outside[0]["lunch_end"] = "08:15:00"
    assert client.put(
        "/admin/schedule/template", json=lunch_outside, headers=owner_headers
    ).status_code == 422

    assert client.put(
        "/admin/schedule/template", json=[], headers=owner_headers
    ).status_code == 422

    assert audit_entries(db_session, "schedule_template.replace")


def test_schedule_exceptions_crud(client, db_session, owner_headers):
    assert client.get(
        "/admin/schedule/exceptions", headers=owner_headers
    ).json() == []

    created = client.post(
        "/admin/schedule/exceptions",
        json={
            "date": DAY.isoformat(),
            "is_closed": True,
            "reason": "Отпуск",
        },
        headers=owner_headers,
    )
    assert created.status_code == 201, created.text
    exception_id = created.json()["id"]

    duplicate = client.post(
        "/admin/schedule/exceptions",
        json={"date": DAY.isoformat(), "is_closed": True},
        headers=owner_headers,
    )
    assert duplicate.status_code == 409

    listed = client.get("/admin/schedule/exceptions", headers=owner_headers)
    assert len(listed.json()) == 1
    assert listed.json()[0]["reason"] == "Отпуск"

    inverted = client.get(
        "/admin/schedule/exceptions",
        params={"date_from": DAY2.isoformat(), "date_to": DAY.isoformat()},
        headers=owner_headers,
    )
    assert inverted.status_code == 422

    short_day = client.post(
        "/admin/schedule/exceptions",
        json={
            "date": DAY2.isoformat(),
            "start_time": "10:00:00",
            "end_time": "12:00:00",
        },
        headers=owner_headers,
    )
    assert short_day.status_code == 201

    invalid = client.post(
        "/admin/schedule/exceptions",
        json={
            "date": (DAY2 + timedelta(days=1)).isoformat(),
            "start_time": "12:00:00",
            "end_time": "10:00:00",
        },
        headers=owner_headers,
    )
    assert invalid.status_code == 422

    partial = client.post(
        "/admin/schedule/exceptions",
        json={
            "date": (DAY2 + timedelta(days=2)).isoformat(),
            "start_time": "12:00:00",
        },
        headers=owner_headers,
    )
    assert partial.status_code == 422

    assert client.delete(
        f"/admin/schedule/exceptions/{exception_id}", headers=owner_headers
    ).status_code == 204
    assert client.delete(
        f"/admin/schedule/exceptions/{exception_id}", headers=owner_headers
    ).status_code == 404

    remaining = client.get("/admin/schedule/exceptions", headers=owner_headers)
    assert [item["date"] for item in remaining.json()] == [DAY2.isoformat()]
    assert db_session.scalar(
        select(func.count()).select_from(ScheduleException)
    ) == 1

    assert audit_entries(db_session, "schedule_exception.create")
    assert audit_entries(db_session, "schedule_exception.delete")


# --- Услуги ---------------------------------------------------------------


def test_services_crud_and_validation(client, db_session, owner_headers):
    listed = client.get("/admin/services", headers=owner_headers)
    assert listed.status_code == 200
    assert len(listed.json()) >= 32
    seed_service = next(
        item
        for item in listed.json()
        if item["slug"] == "consultation-adult-primary"
    )
    assert seed_service["seed_managed"] is True
    assert seed_service["price"] == 1500.0
    assert seed_service["category_name"] == "Консультации"

    base = {
        "category_id": seed_service["category_id"],
        "slug": "custom-consultation",
        "code": "TEST-01",
        "name": "Тестовая услуга",
        "price": 1000,
        "duration_min": 30,
        "is_bookable_online": False,
    }
    assert client.post(
        "/admin/services", json={**base, "price": 0}, headers=owner_headers
    ).status_code == 422
    assert client.post(
        "/admin/services", json={**base, "duration_min": 5}, headers=owner_headers
    ).status_code == 422
    assert client.post(
        "/admin/services",
        json={**base, "duration_min": 121},
        headers=owner_headers,
    ).status_code == 422
    # NUMERIC(10,2): всё, что больше 99999999.99, отклоняем до БД.
    assert client.post(
        "/admin/services",
        json={**base, "slug": "too-expensive", "price": "100000000"},
        headers=owner_headers,
    ).status_code == 422
    assert client.post(
        "/admin/services",
        json={**base, "slug": seed_service["slug"]},
        headers=owner_headers,
    ).status_code == 409

    created = client.post("/admin/services", json=base, headers=owner_headers)
    assert created.status_code == 201, created.text
    custom = created.json()
    assert custom["seed_managed"] is False
    assert custom["is_active"] is True
    assert custom["price"] == 1000.0

    updated = client.patch(
        f"/admin/services/{custom['id']}",
        json={"price": 1200, "duration_min": 20},
        headers=owner_headers,
    )
    assert updated.status_code == 200, updated.text
    assert updated.json()["price"] == 1200.0
    assert updated.json()["duration_min"] == 20

    assert client.patch(
        f"/admin/services/{custom['id']}",
        json={"price": 0},
        headers=owner_headers,
    ).status_code == 422
    assert client.patch(
        f"/admin/services/{custom['id']}",
        json={"price": "100000000"},
        headers=owner_headers,
    ).status_code == 422
    assert client.patch(
        f"/admin/services/{custom['id']}",
        json={"duration_min": 9},
        headers=owner_headers,
    ).status_code == 422
    assert client.patch(
        f"/admin/services/{custom['id']}",
        json={"price": None},
        headers=owner_headers,
    ).status_code == 422

    deactivated = client.patch(
        f"/admin/services/{custom['id']}",
        json={"is_active": False},
        headers=owner_headers,
    )
    assert deactivated.status_code == 200
    assert deactivated.json()["is_active"] is False

    assert client.delete(
        f"/admin/services/{seed_service['id']}", headers=owner_headers
    ).status_code == 409
    assert client.delete(
        f"/admin/services/{custom['id']}", headers=owner_headers
    ).status_code == 204
    assert db_session.get(Service, custom["id"]) is None


def test_admin_can_change_service_price(client, db_session, owner_headers, admin_headers):
    seed_service = db_session.scalar(
        select(Service).where(Service.slug == "consultation-adult-primary")
    )

    # Цену меняет admin; аудит после этого читает owner.
    response = client.patch(
        f"/admin/services/{seed_service.id}",
        json={"price": 1600},
        headers=admin_headers,
    )

    assert response.status_code == 200, response.text
    assert response.json()["price"] == 1600.0
    db_session.expire_all()
    assert db_session.get(Service, seed_service.id).price == 1600

    audit = client.get("/admin/audit", headers=owner_headers)
    assert audit.status_code == 200
    entry = next(
        item
        for item in audit.json()
        if item["action"] == "service.update"
        and item["entity_id"] == str(seed_service.id)
    )
    assert entry["entity"] == "service"
    assert entry["admin_username"] == "operator"
    assert str(entry["payload"]["price"]).startswith("1600")

    # Журнал аудита — owner-only; admin получает 403.
    assert client.get("/admin/audit", headers=admin_headers).status_code == 403


# --- Контент --------------------------------------------------------------


def test_content_get_and_put(client, db_session, owner_headers):
    response = client.get("/admin/content/home.hero", headers=owner_headers)
    assert response.status_code == 200
    body = response.json()
    assert body["key"] == "home.hero"
    assert body["value"]["title"].startswith("ЛОР-кабинет")

    updated = client.put(
        "/admin/content/home.hero",
        json={"value": {"title": "Новый заголовок", "text": "Текст"}},
        headers=owner_headers,
    )
    assert updated.status_code == 200, updated.text
    assert updated.json()["value"] == {
        "title": "Новый заголовок",
        "text": "Текст",
    }

    reread = client.get("/admin/content/home.hero", headers=owner_headers)
    assert reread.json()["value"]["title"] == "Новый заголовок"

    created = client.put(
        "/admin/content/custom.block",
        json={"value": {"enabled": True}},
        headers=owner_headers,
    )
    assert created.status_code == 200
    assert db_session.get(SiteContent, "custom.block").value == {"enabled": True}

    assert client.get(
        "/admin/content/missing.key", headers=owner_headers
    ).status_code == 404
    assert client.put(
        "/admin/content/home.hero", json={"value": []}, headers=owner_headers
    ).status_code == 422

    assert audit_entries(db_session, "content.update")


# --- Уведомления и аудит --------------------------------------------------


def test_notifications_log_has_no_pii(client, db_session, owner_headers):
    adult = service_id(db_session, "consultation-adult-primary")
    created = create(
        client,
        owner_headers,
        appointment_payload(
            adult,
            at(DAY, "10:00"),
            patient_name="Секретный Пациент",
            patient_phone="+79007654321",
        ),
    )
    assert created.status_code == 201, created.text

    response = client.get("/admin/notifications", headers=owner_headers)
    assert response.status_code == 200
    items = response.json()
    assert items
    item = next(
        entry
        for entry in items
        if entry["appointment_public_id"] == created.json()["public_id"]
    )
    assert set(item) == {
        "id",
        "appointment_public_id",
        "appointment_date",
        "channel",
        "kind",
        "status",
        "scheduled_at",
        "payload_preview",
        "created_at",
        "sent_at",
        "failed_at",
        "attempts",
        "provider_message_id",
        "error",
    }
    assert item["appointment_date"] == DAY.isoformat()
    assert item["channel"] == "telegram"
    assert item["kind"] == "admin_new_booking"
    assert item["status"] == "planned"
    assert item["attempts"] == 0
    assert item["sent_at"] is None
    assert item["failed_at"] is None
    assert item["provider_message_id"] is None
    assert item["error"] is None
    assert "chat_id" not in item
    assert "Секретный Пациент" not in (item["payload_preview"] or "")
    assert "+79007654321" not in (item["payload_preview"] or "")

    body_text = json.dumps(items, ensure_ascii=False)
    assert "Секретный Пациент" not in body_text
    assert "+79007654321" not in body_text


def test_audit_limit_and_owner_only_access(client, owner_headers, admin_headers):
    limited = client.get(
        "/admin/audit", params={"limit": 1}, headers=owner_headers
    )
    assert limited.status_code == 200
    assert len(limited.json()) == 1

    assert client.get(
        "/admin/audit", params={"limit": 0}, headers=owner_headers
    ).status_code == 422
    assert client.get(
        "/admin/audit", params={"limit": 101}, headers=owner_headers
    ).status_code == 422
    # Task 10: журнал аудита доступен только owner.
    assert client.get("/admin/audit", headers=admin_headers).status_code == 403


# --- Пользователи ---------------------------------------------------------


def test_users_owner_only_and_password_hashing(
    client, db_session, owner_headers, admin_headers
):
    assert client.get("/admin/users", headers=admin_headers).status_code == 403
    assert client.post(
        "/admin/users",
        json={"username": "hacker", "password": "hacker-pass", "role": "admin"},
        headers=admin_headers,
    ).status_code == 403

    created = client.post(
        "/admin/users",
        json={
            "username": "new.admin",
            "password": "strong-password",
            "role": "admin",
        },
        headers=owner_headers,
    )
    assert created.status_code == 201, created.text
    body = created.json()
    assert set(body) == {"id", "username", "role", "is_active"}
    assert body["role"] == "admin"
    assert body["is_active"] is True

    user = db_session.get(AdminUser, body["id"])
    assert user.password_hash.startswith("$argon2")
    assert user.password_hash != "strong-password"

    duplicate = client.post(
        "/admin/users",
        json={
            "username": "new.admin",
            "password": "strong-password",
            "role": "admin",
        },
        headers=owner_headers,
    )
    assert duplicate.status_code == 409

    short_password = client.post(
        "/admin/users",
        json={"username": "short", "password": "short", "role": "admin"},
        headers=owner_headers,
    )
    assert short_password.status_code == 422

    invalid_role = client.post(
        "/admin/users",
        json={
            "username": "rootish",
            "password": "strong-password",
            "role": "superuser",
        },
        headers=owner_headers,
    )
    assert invalid_role.status_code == 422

    login_response = login(
        client, "new.admin", "strong-password", ip="203.0.113.12"
    )
    assert login_response.status_code == 200
    assert login_response.json()["user"]["role"] == "admin"

    audit = audit_entries(db_session, "user.create")
    assert audit
    audit_text = json.dumps(audit[-1].payload, ensure_ascii=False)
    assert "strong-password" not in audit_text
    assert audit[-1].payload["username"] == "new.admin"


def test_user_update_login_and_audit_without_password(
    client, db_session, owner_headers
):
    created = client.post(
        "/admin/users",
        json={
            "username": "old.name",
            "password": "old-password-1",
            "role": "admin",
        },
        headers=owner_headers,
    )
    assert created.status_code == 201, created.text
    user_id = created.json()["id"]
    assert created.json()["is_active"] is True

    updated = client.patch(
        f"/admin/users/{user_id}",
        json={
            "username": "renamed.admin",
            "password": "brand-new-password",
            "role": "owner",
            "is_active": True,
        },
        headers=owner_headers,
    )
    assert updated.status_code == 200, updated.text
    assert updated.json() == {
        "id": user_id,
        "username": "renamed.admin",
        "role": "owner",
        "is_active": True,
    }
    assert "brand-new-password" not in updated.text
    assert "password_hash" not in updated.text

    db_session.expire_all()
    user = db_session.get(AdminUser, user_id)
    assert user.password_hash.startswith("$argon2")
    assert user.password_hash != "brand-new-password"
    assert security.verify_password("brand-new-password", user.password_hash)

    old_login = login(client, "old.name", "old-password-1", ip="203.0.113.20")
    assert old_login.status_code == 401
    new_login = login(
        client, "renamed.admin", "brand-new-password", ip="203.0.113.21"
    )
    assert new_login.status_code == 200, new_login.text
    assert new_login.json()["user"] == {
        "id": user_id,
        "username": "renamed.admin",
        "role": "owner",
        "is_active": True,
    }

    updates = audit_entries(db_session, "user.update")
    assert len(updates) == 1
    assert updates[0].entity == "admin_user"
    assert updates[0].entity_id == str(user_id)
    assert updates[0].payload == {
        "username": "renamed.admin",
        "role": "owner",
        "is_active": True,
    }
    assert "brand-new-password" not in json.dumps(updates[0].payload)


def test_user_update_validation_and_duplicate_username(
    client, db_session, owner_headers
):
    created = client.post(
        "/admin/users",
        json={
            "username": "second.user",
            "password": "second-password",
            "role": "admin",
        },
        headers=owner_headers,
    )
    assert created.status_code == 201, created.text
    second_id = created.json()["id"]

    duplicate = client.patch(
        f"/admin/users/{second_id}",
        json={"username": ADMIN_USERNAME},
        headers=owner_headers,
    )
    assert duplicate.status_code == 409

    # Same username is not a conflict with self.
    same = client.patch(
        f"/admin/users/{second_id}",
        json={"username": "second.user"},
        headers=owner_headers,
    )
    assert same.status_code == 200, same.text

    assert client.patch(
        "/admin/users/999999",
        json={"is_active": False},
        headers=owner_headers,
    ).status_code == 404

    for payload in (
        {},
        {"username": None},
        {"password": None},
        {"role": None},
        {"is_active": None},
        {"username": "bad user!"},
        {"password": "short"},
        {"username": ""},
    ):
        response = client.patch(
            f"/admin/users/{second_id}", json=payload, headers=owner_headers
        )
        assert response.status_code == 422, (payload, response.text)


def test_user_patch_protects_last_owner_and_self_deactivation(
    client, db_session, owner_headers
):
    owner = db_session.scalar(
        select(AdminUser).where(AdminUser.username == ADMIN_USERNAME)
    )
    owner_id = owner.id

    demote = client.patch(
        f"/admin/users/{owner_id}",
        json={"role": "admin"},
        headers=owner_headers,
    )
    assert demote.status_code == 409

    deactivate = client.patch(
        f"/admin/users/{owner_id}",
        json={"is_active": False},
        headers=owner_headers,
    )
    assert deactivate.status_code == 409

    # Even with another active owner, self-deactivation stays blocked.
    second = client.post(
        "/admin/users",
        json={
            "username": "co.owner",
            "password": "co-owner-pass",
            "role": "owner",
        },
        headers=owner_headers,
    )
    assert second.status_code == 201, second.text
    second_id = second.json()["id"]
    assert client.patch(
        f"/admin/users/{owner_id}",
        json={"is_active": False},
        headers=owner_headers,
    ).status_code == 409

    # The other owner can be demoted while the first owner stays active.
    demoted_second = client.patch(
        f"/admin/users/{second_id}",
        json={"role": "admin"},
        headers=owner_headers,
    )
    assert demoted_second.status_code == 200, demoted_second.text
    assert demoted_second.json()["role"] == "admin"

    # Self password and username changes are allowed.
    self_change = client.patch(
        f"/admin/users/{owner_id}",
        json={"password": "new-owner-password"},
        headers=owner_headers,
    )
    assert self_change.status_code == 200, self_change.text
    relogin = login(
        client, ADMIN_USERNAME, "new-owner-password", ip="203.0.113.22"
    )
    assert relogin.status_code == 200, relogin.text


def test_user_delete_self_other_and_deleted_token(
    client, db_session, owner_headers
):
    owner = db_session.scalar(
        select(AdminUser).where(AdminUser.username == ADMIN_USERNAME)
    )
    created = client.post(
        "/admin/users",
        json={
            "username": "temp.admin",
            "password": "temp-password",
            "role": "admin",
        },
        headers=owner_headers,
    )
    assert created.status_code == 201, created.text
    other_id = created.json()["id"]

    other_login = login(client, "temp.admin", "temp-password", ip="203.0.113.30")
    assert other_login.status_code == 200, other_login.text
    other_headers = {
        **owner_headers,
        "Authorization": f"Bearer {other_login.json()['access_token']}",
    }
    assert client.get("/admin/me", headers=other_headers).status_code == 200

    self_delete = client.delete(
        f"/admin/users/{owner.id}", headers=owner_headers
    )
    assert self_delete.status_code == 409
    assert db_session.get(AdminUser, owner.id) is not None

    assert client.delete(
        "/admin/users/999999", headers=owner_headers
    ).status_code == 404

    deleted = client.delete(
        f"/admin/users/{other_id}", headers=owner_headers
    )
    assert deleted.status_code == 204
    db_session.expire_all()
    assert db_session.get(AdminUser, other_id) is None

    # Token of a deleted user stops working immediately.
    assert client.get("/admin/me", headers=other_headers).status_code == 401
    assert client.get(
        "/admin/dashboard", headers=other_headers
    ).status_code == 401
    assert login(
        client, "temp.admin", "temp-password", ip="203.0.113.31"
    ).status_code == 401

    deletes = audit_entries(db_session, "user.delete")
    assert len(deletes) == 1
    assert deletes[0].entity == "admin_user"
    assert deletes[0].entity_id == str(other_id)
    assert deletes[0].payload == {
        "username": "temp.admin",
        "role": "admin",
        "is_active": True,
    }
    assert "temp-password" not in json.dumps(deletes[0].payload)


def test_user_update_and_delete_are_owner_only(
    client, db_session, owner_headers, admin_headers
):
    owner_id = db_session.scalar(
        select(AdminUser.id).where(AdminUser.username == ADMIN_USERNAME)
    )
    created = client.post(
        "/admin/users",
        json={
            "username": "target.admin",
            "password": "target-password",
            "role": "admin",
        },
        headers=owner_headers,
    )
    assert created.status_code == 201, created.text
    target_id = created.json()["id"]

    assert client.patch(
        f"/admin/users/{target_id}",
        json={"username": "changed"},
        headers=admin_headers,
    ).status_code == 403
    assert client.delete(
        f"/admin/users/{target_id}", headers=admin_headers
    ).status_code == 403
    assert client.patch(
        f"/admin/users/{owner_id}",
        json={"is_active": False},
        headers=admin_headers,
    ).status_code == 403
    assert client.delete(
        f"/admin/users/{owner_id}", headers=admin_headers
    ).status_code == 403

    target = db_session.get(AdminUser, target_id)
    assert target is not None
    assert target.username == "target.admin"
