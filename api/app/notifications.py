"""Планирование и отправка Telegram-уведомлений.

При создании записи в журнал ``notification_logs`` попадают строки
``planned`` (или ``skipped`` для уже прошедших напоминаний). Реальную
отправку выполняет идемпотентный ``dispatch_due_notifications``: каждая
строка атомарно захватывается условным UPDATE, поэтому повторный запуск
cron/рестарт не создаёт дублей.

Отправка выключена, пока ``TELEGRAM_ENABLED=false`` или не задан токен:
строки остаются ``planned`` и ничего не уходит. Ошибки Telegram не
ломают запись и не содержат токен/телефон/ФИО.
"""

from __future__ import annotations

import re
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from decimal import Decimal, InvalidOperation
from typing import Any

import sqlalchemy as sa
from sqlalchemy.orm import Session

from .config import settings
from .models import (
    Appointment,
    AppointmentStatus,
    NotificationChannel,
    NotificationKind,
    NotificationLog,
    NotificationStatus,
    Service,
    TelegramBinding,
)
from .slots import to_moscow, to_utc
from .telegram import SentMessage, TelegramAPIError, send_message

CLINIC_ADDRESS = "Ростовская, 6"
CLINIC_PHONE = "+7 (48535) 6-01-06"

_MAX_ATTEMPTS = 3
_STALE_LOCK = timedelta(minutes=10)
_DEFAULT_RETRY_SECONDS = 60

_KIND_PREVIEW = {
    NotificationKind.CONFIRMATION: "Подтверждение",
    NotificationKind.REMINDER_24H: "Напоминание за 24 часа",
    NotificationKind.REMINDER_1H: "Напоминание за 1 час",
}
_SOURCE_LABELS = {
    "online": "онлайн",
    "admin": "вручную",
}


@dataclass
class DispatchSummary:
    """Сводка одного запуска отправки уведомлений."""

    sent: int = 0
    skipped: int = 0
    failed: int = 0
    retried: int = 0


def _format_when(value: datetime) -> tuple[str, str]:
    local = to_moscow(value)
    return local.strftime("%d.%m.%Y"), local.strftime("%H:%M")


def _format_price(value: Any) -> str:
    try:
        amount = Decimal(str(value))
    except (InvalidOperation, ValueError):
        amount = Decimal("0")
    if amount == amount.to_integral_value():
        return str(int(amount))
    text = format(amount.normalize(), "f")
    return text.rstrip("0").rstrip(".") if "." in text else text


def _source_label(source: str | None) -> str:
    key = (source or "").strip()
    return _SOURCE_LABELS.get(key, key or "онлайн")


def _preview_text(
    kind: NotificationKind,
    service_name: str,
    start_at: datetime,
    source: str | None,
) -> str:
    date_text, time_text = _format_when(start_at)
    if kind == NotificationKind.ADMIN_NEW_BOOKING:
        preview = (
            f"Новая запись: {service_name}, {date_text} {time_text}, "
            f"{_source_label(source)}"
        )
    else:
        label = _KIND_PREVIEW.get(kind, "Уведомление")
        preview = f"{label}: {service_name}, {date_text} {time_text}"
    return preview[:500]


def _message_text(
    kind: NotificationKind, appointment: Appointment, service_name: str
) -> str:
    date_text, time_text = _format_when(appointment.start_at)
    price = _format_price(appointment.price_at_booking)

    if kind == NotificationKind.ADMIN_NEW_BOOKING:
        return (
            f"Новая запись ({_source_label(appointment.source)}): "
            f"{appointment.patient_name}, тел. {appointment.patient_phone}. "
            f"{service_name}, {date_text} в {time_text}, {price} ₽."
        )
    if kind == NotificationKind.CONFIRMATION:
        return (
            f"Здравствуйте, {appointment.patient_name}! "
            f"Вы записаны на {service_name} {date_text} в {time_text}. "
            f"Стоимость: {price} ₽. Адрес: {CLINIC_ADDRESS}. "
            f"Тел.: {CLINIC_PHONE}."
        )
    if kind in (NotificationKind.REMINDER_24H, NotificationKind.REMINDER_1H):
        return (
            f"Здравствуйте, {appointment.patient_name}! "
            f"Напоминаем о приёме {date_text} в {time_text} "
            f"({service_name}). Адрес: {CLINIC_ADDRESS}. "
            f"Тел.: {CLINIC_PHONE}."
        )
    raise ValueError(f"Unsupported notification kind: {kind}")


def plan_appointment_notifications(
    appointment: Appointment,
    service_name: str,
    *,
    telegram_consent: bool,
) -> list[NotificationLog]:
    """Готовит строки журнала для новой записи.

    Уведомление в рабочую группу (``admin_new_booking``) создаётся всегда.
    Подтверждение и напоминания пациенту — только при явном согласии
    ``telegram_consent=True``. Напоминание с ``scheduled_at`` в прошлом
    сразу помечается ``skipped``. Функция ничего не коммитит и не делает
    сетевых вызовов.
    """
    now = datetime.now(timezone.utc)
    start_utc = to_utc(appointment.start_at)

    logs: list[NotificationLog] = [
        NotificationLog(
            appointment_id=appointment.id,
            channel=NotificationChannel.TELEGRAM,
            kind=NotificationKind.ADMIN_NEW_BOOKING,
            status=NotificationStatus.PLANNED,
            scheduled_at=now,
            payload_preview=_preview_text(
                NotificationKind.ADMIN_NEW_BOOKING,
                service_name,
                start_utc,
                appointment.source,
            ),
            recipient_chat_id=settings.telegram_admin_chat_id,
            attempts=0,
        )
    ]

    if not telegram_consent:
        return logs

    logs.append(
        NotificationLog(
            appointment_id=appointment.id,
            channel=NotificationChannel.TELEGRAM,
            kind=NotificationKind.CONFIRMATION,
            status=NotificationStatus.PLANNED,
            scheduled_at=now,
            payload_preview=_preview_text(
                NotificationKind.CONFIRMATION, service_name, start_utc, None
            ),
            recipient_chat_id=None,
            attempts=0,
        )
    )
    for kind, offset in (
        (NotificationKind.REMINDER_24H, timedelta(hours=24)),
        (NotificationKind.REMINDER_1H, timedelta(hours=1)),
    ):
        scheduled_at = start_utc - offset
        logs.append(
            NotificationLog(
                appointment_id=appointment.id,
                channel=NotificationChannel.TELEGRAM,
                kind=kind,
                status=(
                    NotificationStatus.PLANNED
                    if scheduled_at > now
                    else NotificationStatus.SKIPPED
                ),
                scheduled_at=scheduled_at,
                payload_preview=_preview_text(
                    kind, service_name, start_utc, None
                ),
                recipient_chat_id=None,
                attempts=0,
            )
        )
    return logs


def _safe_error_text(
    exc: BaseException,
    *,
    token: str,
    phone: str | None = None,
    patient_name: str | None = None,
) -> str:
    if isinstance(exc, TelegramAPIError):
        text = str(exc) or "Telegram API error"
    else:
        # Произвольные исключения могут содержать секреты в str(); берём
        # только тип, а наружу отдаём безопасную строку.
        text = f"Unexpected send error ({type(exc).__name__})"
    if token:
        text = text.replace(token, "[redacted]")
    if phone:
        text = text.replace(phone, "[phone]")
    if patient_name:
        text = text.replace(patient_name, "[patient]")
    text = re.sub(r"https?://\S+", "[url]", text)
    text = " ".join(text.split())
    return (text or "Telegram send failed")[:500]


def _claim_due_logs(
    db: Session, *, now: datetime, limit: int
) -> list[NotificationLog]:
    stale_before = now - _STALE_LOCK
    return list(
        db.scalars(
            sa.select(NotificationLog)
            .where(
                NotificationLog.channel == NotificationChannel.TELEGRAM,
                NotificationLog.attempts < _MAX_ATTEMPTS,
                sa.or_(
                    sa.and_(
                        NotificationLog.status == NotificationStatus.PLANNED,
                        NotificationLog.scheduled_at.is_not(None),
                        NotificationLog.scheduled_at <= now,
                    ),
                    sa.and_(
                        NotificationLog.status == NotificationStatus.SENDING,
                        NotificationLog.locked_at.is_not(None),
                        NotificationLog.locked_at <= stale_before,
                    ),
                ),
            )
            .order_by(NotificationLog.scheduled_at, NotificationLog.id)
            .limit(limit)
        )
    )


def _resolve_chat_id(
    db: Session, log: NotificationLog, appointment: Appointment
) -> int | None:
    if log.kind == NotificationKind.ADMIN_NEW_BOOKING:
        return log.recipient_chat_id or settings.telegram_admin_chat_id

    if log.recipient_chat_id is not None:
        return log.recipient_chat_id
    binding = db.scalar(
        sa.select(TelegramBinding)
        .where(
            TelegramBinding.phone == appointment.patient_phone,
            TelegramBinding.is_active.is_(True),
            TelegramBinding.chat_id.is_not(None),
        )
        .order_by(TelegramBinding.id)
        .limit(1)
    )
    return binding.chat_id if binding is not None else None


def dispatch_due_notifications(
    db: Session,
    *,
    now: datetime | None = None,
    send_fn: Callable[[int, str], SentMessage] | None = None,
    limit: int = 50,
) -> DispatchSummary:
    """Отправляет созревшие Telegram-уведомления идемпотентно.

    Каждая строка захватывается условным UPDATE (``status``/``attempts``)
    и коммитится до сетевого вызова. Ошибка отправки возвращает строку в
    ``planned`` с задержкой ``retry_after`` или 60 секунд; после трёх
    попыток — ``failed``. Повторный запуск не отправляет уже ``sent``.
    """
    summary = DispatchSummary()
    if not settings.telegram_enabled or not (
        settings.telegram_bot_token or ""
    ).strip():
        return summary

    now_utc = to_utc(now) if now is not None else datetime.now(timezone.utc)
    candidates = _claim_due_logs(db, now=now_utc, limit=max(0, limit))
    if not candidates:
        return summary
    work = [
        (candidate.id, candidate.status, candidate.attempts or 0)
        for candidate in candidates
    ]

    for log_id, old_status, old_attempts in work:
        claimed = db.execute(
            sa.update(NotificationLog)
            .where(
                NotificationLog.id == log_id,
                NotificationLog.status == old_status,
                NotificationLog.attempts == old_attempts,
            )
            .values(
                status=NotificationStatus.SENDING,
                locked_at=now_utc,
                attempts=old_attempts + 1,
            )
            .execution_options(synchronize_session=False)
        )
        db.commit()
        if claimed.rowcount != 1:
            continue
        attempts = old_attempts + 1

        db.expire_all()
        log = db.get(NotificationLog, log_id)
        if log is None:
            continue
        appointment = db.get(Appointment, log.appointment_id)

        if (
            appointment is None
            or appointment.status != AppointmentStatus.CONFIRMED
        ):
            log.status = NotificationStatus.SKIPPED
            log.locked_at = None
            db.commit()
            summary.skipped += 1
            continue

        service = db.get(Service, appointment.service_id)
        if service is None:
            log.status = NotificationStatus.SKIPPED
            log.locked_at = None
            db.commit()
            summary.skipped += 1
            continue

        chat_id = _resolve_chat_id(db, log, appointment)
        if chat_id is None:
            log.status = NotificationStatus.SKIPPED
            log.locked_at = None
            db.commit()
            summary.skipped += 1
            continue

        try:
            text = _message_text(log.kind, appointment, service.name)
        except ValueError:
            log.status = NotificationStatus.SKIPPED
            log.locked_at = None
            db.commit()
            summary.skipped += 1
            continue

        try:
            if send_fn is not None:
                sent = send_fn(int(chat_id), text)
            else:
                sent = send_message(
                    int(chat_id),
                    text,
                    token=settings.telegram_bot_token,
                )
            message_id = int(getattr(sent, "message_id", None))
        except Exception as exc:
            safe_error = _safe_error_text(
                exc,
                token=settings.telegram_bot_token,
                phone=appointment.patient_phone,
                patient_name=appointment.patient_name,
            )
            if attempts >= _MAX_ATTEMPTS:
                log.status = NotificationStatus.FAILED
                log.failed_at = now_utc
                log.locked_at = None
                log.error = safe_error
                db.commit()
                summary.failed += 1
            else:
                retry_after = (
                    exc.retry_after
                    if isinstance(exc, TelegramAPIError)
                    else None
                )
                if (
                    isinstance(retry_after, bool)
                    or not isinstance(retry_after, int)
                    or retry_after <= 0
                ):
                    retry_after = _DEFAULT_RETRY_SECONDS
                log.status = NotificationStatus.PLANNED
                log.scheduled_at = now_utc + timedelta(seconds=retry_after)
                log.locked_at = None
                log.error = safe_error
                db.commit()
                summary.retried += 1
            continue

        log.status = NotificationStatus.SENT
        log.sent_at = now_utc
        log.failed_at = None
        log.locked_at = None
        log.error = None
        log.provider_message_id = str(message_id)[:64]
        log.recipient_chat_id = int(chat_id)
        db.commit()
        summary.sent += 1

    return summary
