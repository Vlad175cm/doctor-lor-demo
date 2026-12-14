"""Mock-журнал уведомлений.

Демо никогда не отправляет SMS, email или сообщения MAX: сетевого
транспорта здесь нет. При ``NOTIFICATIONS_ENABLED=false`` создаются
строки ``mock_planned``; если флаг включён, строки всё равно не уходят,
а получают статус ``skipped`` — реальная интеграция появится отдельно.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

from .config import settings
from .models import (
    Appointment,
    NotificationChannel,
    NotificationKind,
    NotificationLog,
    NotificationStatus,
)
from .slots import to_moscow, to_utc

_KIND_TEXT = {
    NotificationKind.CONFIRMATION: "Подтверждение записи",
    NotificationKind.REMINDER_24H: "Напоминание за 24 часа",
    NotificationKind.REMINDER_1H: "Напоминание за 1 час",
}


def plan_appointment_notifications(
    appointment: Appointment, service_name: str, *, reminders: bool
) -> list[NotificationLog]:
    """Готовит mock-строки журнала для новой записи.

    Подтверждение создаётся всегда; напоминания — только при явном
    согласии пациента (``reminders=True``). Функция ничего не коммитит
    и не делает сетевых вызовов. Вызывающий код добавляет результат в
    сессию в той же транзакции, что и запись.
    """
    now = datetime.now(timezone.utc)
    start_utc = to_utc(appointment.start_at)
    start_local = to_moscow(start_utc)
    when = start_local.strftime("%d.%m.%Y %H:%M")

    if settings.notifications_enabled:
        # Транспорта нет даже при включённом флаге: честно помечаем skipped.
        status_value = NotificationStatus.SKIPPED
    else:
        status_value = NotificationStatus.MOCK_PLANNED

    schedule: tuple[tuple[NotificationKind, datetime], ...] = (
        (NotificationKind.CONFIRMATION, now),
    )
    if reminders:
        schedule += (
            (NotificationKind.REMINDER_24H, start_utc - timedelta(hours=24)),
            (NotificationKind.REMINDER_1H, start_utc - timedelta(hours=1)),
        )

    notifications: list[NotificationLog] = []
    for kind, scheduled_at in schedule:
        preview = f"{_KIND_TEXT[kind]}: {service_name}, {when} (демо)"
        notifications.append(
            NotificationLog(
                appointment_id=appointment.id,
                channel=NotificationChannel.SMS,
                kind=kind,
                status=status_value,
                scheduled_at=scheduled_at,
                payload_preview=preview[:500],
            )
        )
    return notifications
