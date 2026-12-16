"""Планирование и идемпотентная отправка Telegram-уведомлений."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from decimal import Decimal
from types import SimpleNamespace

import pytest
import sqlalchemy as sa
from sqlalchemy import select

from app import notifications
from app.config import settings
from app.models import (
    Appointment,
    AppointmentStatus,
    Doctor,
    NotificationChannel,
    NotificationKind,
    NotificationLog,
    NotificationStatus,
    PatientType,
    Service,
    TelegramBinding,
)
from app.notifications import (
    CLINIC_ADDRESS,
    CLINIC_PHONE,
    DispatchSummary,
    dispatch_due_notifications,
    plan_appointment_notifications,
)
from app.slots import to_moscow, to_utc
from app.telegram import SentMessage, TelegramAPIError

PHONE = "+79001234567"
PATIENT_NAME = "Иван Иванов"
SERVICE_SLUG = "consultation-adult-primary"
START_UTC = datetime(2026, 12, 21, 7, 0, tzinfo=timezone.utc)
DISPATCH_NOW = datetime(2026, 12, 20, 9, 0, tzinfo=timezone.utc)
ADMIN_CHAT_ID = -5309809779
PATIENT_CHAT_ID = 777


@pytest.fixture()
def telegram_on(monkeypatch):
    monkeypatch.setattr(settings, "telegram_enabled", True)
    monkeypatch.setattr(settings, "telegram_bot_token", "secret-bot-token")
    monkeypatch.setattr(settings, "telegram_admin_chat_id", ADMIN_CHAT_ID)


class _Recorder:
    def __init__(self):
        self.calls: list[tuple[int, str]] = []

    def __call__(self, chat_id: int, text: str) -> SentMessage:
        self.calls.append((chat_id, text))
        return SentMessage(message_id=100 + len(self.calls))


def _service(db_session) -> Service:
    return db_session.scalar(
        select(Service).where(Service.slug == SERVICE_SLUG)
    )


def _make_appointment(
    db_session,
    *,
    start_at: datetime = START_UTC,
    status: AppointmentStatus = AppointmentStatus.CONFIRMED,
    phone: str = PHONE,
    patient_name: str = PATIENT_NAME,
    source: str = "online",
) -> Appointment:
    doctor = db_session.scalar(select(Doctor).order_by(Doctor.id))
    service = _service(db_session)
    appointment = Appointment(
        doctor_id=doctor.id,
        service_id=service.id,
        patient_name=patient_name,
        patient_phone=phone,
        patient_email=None,
        patient_type=PatientType.ADULT,
        patient_birth_date=None,
        guardian_name=None,
        is_first_visit=True,
        start_at=start_at,
        end_at=start_at + timedelta(minutes=service.duration_min),
        price_at_booking=service.price,
        duration_min_at_booking=service.duration_min,
        status=status,
        source=source,
    )
    db_session.add(appointment)
    db_session.commit()
    return appointment


def _add_log(
    db_session,
    appointment: Appointment,
    kind: NotificationKind,
    *,
    status: NotificationStatus = NotificationStatus.PLANNED,
    scheduled_at: datetime | None = None,
    recipient_chat_id: int | None = None,
    attempts: int = 0,
    error: str | None = None,
) -> NotificationLog:
    log = NotificationLog(
        appointment_id=appointment.id,
        channel=NotificationChannel.TELEGRAM,
        kind=kind,
        status=status,
        scheduled_at=scheduled_at or DISPATCH_NOW - timedelta(minutes=1),
        payload_preview="preview",
        recipient_chat_id=recipient_chat_id,
        attempts=attempts,
        error=error,
    )
    db_session.add(log)
    db_session.commit()
    return log


def _make_binding(
    db_session,
    *,
    phone: str = PHONE,
    chat_id: int | None = PATIENT_CHAT_ID,
    is_active: bool = True,
    token_hash: str | None = None,
    token_expires_at: datetime | None = None,
) -> TelegramBinding:
    binding = TelegramBinding(
        phone=phone,
        chat_id=chat_id,
        is_active=is_active,
        token_hash=token_hash,
        token_expires_at=token_expires_at,
        consent_granted_at=datetime.now(timezone.utc),
        consent_document_version="demo-2026-12-13",
        consent_ip_hash="ip-hash",
        consent_user_agent="ua",
    )
    db_session.add(binding)
    db_session.commit()
    return binding


def test_plan_without_telegram_consent_creates_only_admin_log(monkeypatch):
    monkeypatch.setattr(settings, "telegram_admin_chat_id", ADMIN_CHAT_ID)
    start_utc = (
        datetime.now(timezone.utc) + timedelta(days=5)
    ).replace(minute=0, second=0, microsecond=0)
    local = to_moscow(start_utc)
    when = local.strftime("%d.%m.%Y %H:%M")
    appointment = SimpleNamespace(
        id=7,
        start_at=start_utc,
        source="admin",
        patient_name="Секретный Пациент",
        patient_phone="+79007654321",
        price_at_booking=Decimal("1500.00"),
    )

    logs = plan_appointment_notifications(
        appointment, "Первичная консультация", telegram_consent=False
    )

    assert len(logs) == 1
    log = logs[0]
    assert log.appointment_id == 7
    assert log.channel == NotificationChannel.TELEGRAM
    assert log.kind == NotificationKind.ADMIN_NEW_BOOKING
    assert log.status == NotificationStatus.PLANNED
    assert log.recipient_chat_id == ADMIN_CHAT_ID
    assert log.attempts == 0
    assert log.scheduled_at is not None
    assert log.payload_preview == (
        f"Новая запись: Первичная консультация, {when}, вручную"
    )
    assert "Секретный Пациент" not in log.payload_preview
    assert "+79007654321" not in log.payload_preview


def test_plan_with_telegram_consent_creates_confirmation_and_reminders(
    monkeypatch,
):
    monkeypatch.setattr(settings, "telegram_admin_chat_id", ADMIN_CHAT_ID)
    start_utc = (
        datetime.now(timezone.utc) + timedelta(days=5)
    ).replace(minute=0, second=0, microsecond=0)
    local = to_moscow(start_utc)
    when = local.strftime("%d.%m.%Y %H:%M")
    appointment = SimpleNamespace(
        id=8,
        start_at=start_utc,
        source="online",
        patient_name="Секретный Пациент",
        patient_phone="+79007654321",
        price_at_booking=Decimal("1500.00"),
    )

    logs = plan_appointment_notifications(
        appointment, "Первичная консультация", telegram_consent=True
    )

    assert [log.kind for log in logs] == [
        NotificationKind.ADMIN_NEW_BOOKING,
        NotificationKind.CONFIRMATION,
        NotificationKind.REMINDER_24H,
        NotificationKind.REMINDER_1H,
    ]
    assert all(log.status == NotificationStatus.PLANNED for log in logs)
    assert all(log.channel == NotificationChannel.TELEGRAM for log in logs)
    assert all(log.attempts == 0 for log in logs)
    by_kind = {log.kind: log for log in logs}
    assert by_kind[NotificationKind.ADMIN_NEW_BOOKING].payload_preview == (
        f"Новая запись: Первичная консультация, {when}, онлайн"
    )
    assert by_kind[NotificationKind.CONFIRMATION].payload_preview == (
        f"Подтверждение: Первичная консультация, {when}"
    )
    assert by_kind[NotificationKind.REMINDER_24H].payload_preview == (
        f"Напоминание за 24 часа: Первичная консультация, {when}"
    )
    assert by_kind[NotificationKind.REMINDER_1H].payload_preview == (
        f"Напоминание за 1 час: Первичная консультация, {when}"
    )
    assert to_utc(by_kind[NotificationKind.REMINDER_24H].scheduled_at) == (
        start_utc - timedelta(hours=24)
    )
    assert to_utc(by_kind[NotificationKind.REMINDER_1H].scheduled_at) == (
        start_utc - timedelta(hours=1)
    )
    assert by_kind[NotificationKind.CONFIRMATION].recipient_chat_id is None
    for log in logs:
        assert "Секретный Пациент" not in log.payload_preview
        assert "+79007654321" not in log.payload_preview


def test_plan_skips_past_reminders_but_keeps_confirmation():
    start_utc = datetime.now(timezone.utc) + timedelta(minutes=30)
    appointment = SimpleNamespace(
        id=9,
        start_at=start_utc,
        source="online",
        patient_name="Пациент",
        patient_phone=PHONE,
        price_at_booking=Decimal("1500.00"),
    )

    logs = plan_appointment_notifications(
        appointment, "Услуга", telegram_consent=True
    )

    by_kind = {log.kind: log for log in logs}
    assert by_kind[NotificationKind.ADMIN_NEW_BOOKING].status == (
        NotificationStatus.PLANNED
    )
    assert by_kind[NotificationKind.CONFIRMATION].status == (
        NotificationStatus.PLANNED
    )
    assert by_kind[NotificationKind.REMINDER_24H].status == (
        NotificationStatus.SKIPPED
    )
    assert by_kind[NotificationKind.REMINDER_1H].status == (
        NotificationStatus.SKIPPED
    )


def test_dispatch_disabled_or_empty_token_returns_zeros(
    db_session, seeded, monkeypatch
):
    appointment = _make_appointment(db_session)
    log = _add_log(
        db_session,
        appointment,
        NotificationKind.ADMIN_NEW_BOOKING,
        recipient_chat_id=ADMIN_CHAT_ID,
    )

    monkeypatch.setattr(settings, "telegram_enabled", False)
    monkeypatch.setattr(settings, "telegram_bot_token", "secret-bot-token")
    summary = dispatch_due_notifications(
        db_session,
        now=DISPATCH_NOW,
        send_fn=lambda chat_id, text: (_ for _ in ()).throw(
            AssertionError("must not send")
        ),
    )
    assert summary == DispatchSummary(sent=0, skipped=0, failed=0, retried=0)

    monkeypatch.setattr(settings, "telegram_enabled", True)
    monkeypatch.setattr(settings, "telegram_bot_token", "   ")
    summary = dispatch_due_notifications(
        db_session,
        now=DISPATCH_NOW,
        send_fn=lambda chat_id, text: (_ for _ in ()).throw(
            AssertionError("must not send")
        ),
    )
    assert summary == DispatchSummary(sent=0, skipped=0, failed=0, retried=0)
    db_session.expire_all()
    refreshed = db_session.get(NotificationLog, log.id)
    assert refreshed.status == NotificationStatus.PLANNED
    assert refreshed.attempts == 0


def test_dispatch_sends_texts_marks_sent_and_is_idempotent(
    db_session, seeded, telegram_on
):
    appointment = _make_appointment(db_session)
    service = _service(db_session)
    when_date = to_moscow(START_UTC).strftime("%d.%m.%Y")
    when_time = to_moscow(START_UTC).strftime("%H:%M")

    admin_log = _add_log(
        db_session, appointment, NotificationKind.ADMIN_NEW_BOOKING
    )
    confirmation_log = _add_log(
        db_session, appointment, NotificationKind.CONFIRMATION
    )
    reminder_log = _add_log(
        db_session, appointment, NotificationKind.REMINDER_24H
    )
    _make_binding(db_session, chat_id=PATIENT_CHAT_ID)

    recorder = _Recorder()
    summary = dispatch_due_notifications(
        db_session, now=DISPATCH_NOW, send_fn=recorder
    )

    assert summary == DispatchSummary(sent=3, skipped=0, failed=0, retried=0)
    assert len(recorder.calls) == 3
    assert recorder.calls[0][0] == ADMIN_CHAT_ID
    assert (
        ADMIN_CHAT_ID,
        f"Новая запись (онлайн): {PATIENT_NAME}, тел. {PHONE}. "
        f"{service.name}, {when_date} в {when_time}, 1500 ₽.",
    ) in recorder.calls
    assert (
        PATIENT_CHAT_ID,
        f"Здравствуйте, {PATIENT_NAME}! Вы записаны на {service.name} "
        f"{when_date} в {when_time}. Стоимость: 1500 ₽. "
        f"Адрес: {CLINIC_ADDRESS}. Тел.: {CLINIC_PHONE}.",
    ) in recorder.calls
    assert (
        PATIENT_CHAT_ID,
        f"Здравствуйте, {PATIENT_NAME}! Напоминаем о приёме "
        f"{when_date} в {when_time} ({service.name}). "
        f"Адрес: {CLINIC_ADDRESS}. Тел.: {CLINIC_PHONE}.",
    ) in recorder.calls

    db_session.expire_all()
    logs = [
        db_session.get(NotificationLog, log.id)
        for log in (admin_log, confirmation_log, reminder_log)
    ]
    for log in logs:
        assert log.status == NotificationStatus.SENT
        assert log.attempts == 1
        assert to_utc(log.sent_at) == DISPATCH_NOW
        assert log.failed_at is None
        assert log.locked_at is None
        assert log.error is None
        assert log.provider_message_id in {"101", "102", "103"}
    assert logs[0].recipient_chat_id == ADMIN_CHAT_ID
    assert logs[1].recipient_chat_id == PATIENT_CHAT_ID
    assert logs[2].recipient_chat_id == PATIENT_CHAT_ID

    second_recorder = _Recorder()
    second = dispatch_due_notifications(
        db_session, now=DISPATCH_NOW, send_fn=second_recorder
    )
    assert second == DispatchSummary(sent=0, skipped=0, failed=0, retried=0)
    assert second_recorder.calls == []


def test_dispatch_skips_cancelled_missing_chat_and_inactive_binding(
    db_session, seeded, telegram_on, monkeypatch
):
    monkeypatch.setattr(settings, "telegram_admin_chat_id", None)
    calls = []

    def send(chat_id, text):
        calls.append((chat_id, text))
        return SentMessage(message_id=1)

    cancelled = _make_appointment(
        db_session, status=AppointmentStatus.CANCELLED
    )
    cancelled_admin = _add_log(
        db_session,
        cancelled,
        NotificationKind.ADMIN_NEW_BOOKING,
        recipient_chat_id=ADMIN_CHAT_ID,
    )
    cancelled_patient = _add_log(
        db_session, cancelled, NotificationKind.CONFIRMATION
    )

    confirmed = _make_appointment(db_session)
    _make_binding(db_session, chat_id=555, is_active=False)
    no_binding = _add_log(
        db_session, confirmed, NotificationKind.CONFIRMATION
    )
    no_admin_chat = _add_log(
        db_session, confirmed, NotificationKind.ADMIN_NEW_BOOKING
    )

    summary = dispatch_due_notifications(
        db_session, now=DISPATCH_NOW, send_fn=send
    )

    assert summary == DispatchSummary(sent=0, skipped=4, failed=0, retried=0)
    assert calls == []
    db_session.expire_all()
    for log_id in (
        cancelled_admin.id,
        cancelled_patient.id,
        no_binding.id,
        no_admin_chat.id,
    ):
        log = db_session.get(NotificationLog, log_id)
        assert log.status == NotificationStatus.SKIPPED
        assert log.attempts == 1
        assert log.locked_at is None


def test_dispatch_retry_after_then_fail_after_three_attempts(
    db_session, seeded, telegram_on, monkeypatch
):
    appointment = _make_appointment(db_session)
    log = _add_log(
        db_session,
        appointment,
        NotificationKind.ADMIN_NEW_BOOKING,
        recipient_chat_id=ADMIN_CHAT_ID,
    )
    secret_token = settings.telegram_bot_token
    errors = [
        TelegramAPIError(
            f"rate limited {secret_token} {PHONE} https://api.telegram.org/bot{secret_token}",
            retry_after=90,
        ),
        TelegramAPIError("still limited"),
        TelegramAPIError("x" * 1000),
    ]
    sent_calls = []

    def send(chat_id, text):
        sent_calls.append((chat_id, text))
        raise errors.pop(0)

    first = dispatch_due_notifications(
        db_session, now=DISPATCH_NOW, send_fn=send
    )
    assert first == DispatchSummary(sent=0, skipped=0, failed=0, retried=1)
    db_session.expire_all()
    log = db_session.get(NotificationLog, log.id)
    assert log.status == NotificationStatus.PLANNED
    assert log.attempts == 1
    assert to_utc(log.scheduled_at) == DISPATCH_NOW + timedelta(seconds=90)
    assert log.locked_at is None
    assert secret_token not in (log.error or "")
    assert PHONE not in (log.error or "")
    assert "api.telegram.org" not in (log.error or "")
    assert len(log.error or "") <= 500

    # Раньше срока повтора ничего не отправляется.
    early = dispatch_due_notifications(
        db_session, now=DISPATCH_NOW + timedelta(seconds=30), send_fn=send
    )
    assert early == DispatchSummary()
    assert len(sent_calls) == 1

    second_now = DISPATCH_NOW + timedelta(seconds=90)
    second = dispatch_due_notifications(
        db_session, now=second_now, send_fn=send
    )
    assert second == DispatchSummary(sent=0, skipped=0, failed=0, retried=1)
    db_session.expire_all()
    log = db_session.get(NotificationLog, log.id)
    assert log.status == NotificationStatus.PLANNED
    assert log.attempts == 2
    assert to_utc(log.scheduled_at) == second_now + timedelta(seconds=60)

    third_now = second_now + timedelta(seconds=60)
    third = dispatch_due_notifications(
        db_session, now=third_now, send_fn=send
    )
    assert third == DispatchSummary(sent=0, skipped=0, failed=1, retried=0)
    db_session.expire_all()
    log = db_session.get(NotificationLog, log.id)
    assert log.status == NotificationStatus.FAILED
    assert log.attempts == 3
    assert to_utc(log.failed_at) == third_now
    assert log.locked_at is None
    assert len(log.error or "") == 500

    # failed и attempts=3 больше не выбираются.
    later = dispatch_due_notifications(
        db_session, now=third_now + timedelta(days=1), send_fn=send
    )
    assert later == DispatchSummary()
    assert len(sent_calls) == 3


def test_dispatch_unexpected_exception_is_safe_and_retried(
    db_session, seeded, telegram_on
):
    appointment = _make_appointment(db_session)
    log = _add_log(
        db_session,
        appointment,
        NotificationKind.ADMIN_NEW_BOOKING,
        recipient_chat_id=ADMIN_CHAT_ID,
    )
    token = settings.telegram_bot_token

    def broken_send(chat_id, text):
        raise RuntimeError(f"boom {token} {PHONE} {PATIENT_NAME}")

    summary = dispatch_due_notifications(
        db_session, now=DISPATCH_NOW, send_fn=broken_send
    )

    assert summary == DispatchSummary(sent=0, skipped=0, failed=0, retried=1)
    db_session.expire_all()
    log = db_session.get(NotificationLog, log.id)
    assert log.status == NotificationStatus.PLANNED
    assert log.attempts == 1
    assert to_utc(log.scheduled_at) == DISPATCH_NOW + timedelta(seconds=60)
    assert log.locked_at is None
    assert "RuntimeError" in (log.error or "")
    assert token not in (log.error or "")
    assert PHONE not in (log.error or "")
    assert PATIENT_NAME not in (log.error or "")


def test_dispatch_reclaims_stale_sending_only(
    db_session, seeded, telegram_on
):
    appointment = _make_appointment(db_session)
    stale = _add_log(
        db_session,
        appointment,
        NotificationKind.ADMIN_NEW_BOOKING,
        status=NotificationStatus.SENDING,
        recipient_chat_id=ADMIN_CHAT_ID,
        attempts=1,
    )
    stale.locked_at = DISPATCH_NOW - timedelta(minutes=11)
    fresh = _add_log(
        db_session,
        appointment,
        NotificationKind.CONFIRMATION,
        status=NotificationStatus.SENDING,
        attempts=1,
    )
    fresh.locked_at = DISPATCH_NOW - timedelta(minutes=5)
    exhausted = _add_log(
        db_session,
        appointment,
        NotificationKind.REMINDER_24H,
        status=NotificationStatus.PLANNED,
        attempts=3,
    )
    db_session.commit()
    _make_binding(db_session)

    recorder = _Recorder()
    summary = dispatch_due_notifications(
        db_session, now=DISPATCH_NOW, send_fn=recorder
    )

    assert summary == DispatchSummary(sent=1, skipped=0, failed=0, retried=0)
    assert len(recorder.calls) == 1
    db_session.expire_all()
    stale = db_session.get(NotificationLog, stale.id)
    fresh = db_session.get(NotificationLog, fresh.id)
    exhausted = db_session.get(NotificationLog, exhausted.id)
    assert stale.status == NotificationStatus.SENT
    assert stale.attempts == 2
    assert fresh.status == NotificationStatus.SENDING
    assert fresh.attempts == 1
    assert exhausted.status == NotificationStatus.PLANNED
    assert exhausted.attempts == 3
