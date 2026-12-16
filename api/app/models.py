from __future__ import annotations

import enum
import uuid
from datetime import date, datetime, time, timezone
from decimal import Decimal

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql
from sqlalchemy.orm import Mapped, mapped_column

from .db import Base

# На PostgreSQL используем JSONB, на SQLite остаётся обычный JSON.
JSON_VARIANT = sa.JSON().with_variant(postgresql.JSONB(), "postgresql")


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _enum(enum_cls: type[enum.Enum], name: str) -> sa.Enum:
    """Переносимый enum: VARCHAR + CHECK, без нативных типов PostgreSQL."""
    return sa.Enum(
        enum_cls,
        name=name,
        native_enum=False,
        length=32,
        create_constraint=True,
        values_callable=lambda members: [member.value for member in members],
    )


class AdminRole(str, enum.Enum):
    OWNER = "owner"
    ADMIN = "admin"


class PatientType(str, enum.Enum):
    ADULT = "adult"
    CHILD = "child"


class AppointmentStatus(str, enum.Enum):
    CONFIRMED = "confirmed"
    CANCELLED = "cancelled"
    COMPLETED = "completed"
    NO_SHOW = "no_show"


class ConsentType(str, enum.Enum):
    PD = "pd"
    REMINDERS = "reminders"
    TELEGRAM = "telegram"


class NotificationChannel(str, enum.Enum):
    SMS = "sms"
    EMAIL = "email"
    MAX = "max"
    TELEGRAM = "telegram"


class NotificationKind(str, enum.Enum):
    CONFIRMATION = "confirmation"
    REMINDER_24H = "reminder_24h"
    REMINDER_1H = "reminder_1h"
    ADMIN_NEW_BOOKING = "admin_new_booking"


class NotificationStatus(str, enum.Enum):
    MOCK_PLANNED = "mock_planned"
    MOCK_SENT = "mock_sent"
    SKIPPED = "skipped"
    PLANNED = "planned"
    SENDING = "sending"
    SENT = "sent"
    FAILED = "failed"


class LoginKind(str, enum.Enum):
    GATE = "gate"
    ADMIN = "admin"


class AdminUser(Base):
    __tablename__ = "admin_users"

    id: Mapped[int] = mapped_column(primary_key=True)
    username: Mapped[str] = mapped_column(sa.String(64), nullable=False, unique=True)
    password_hash: Mapped[str] = mapped_column(sa.String(255), nullable=False)
    # Seed явно назначает OWNER; по умолчанию новые админы получают ADMIN.
    role: Mapped[AdminRole] = mapped_column(
        _enum(AdminRole, "admin_role"), nullable=False, default=AdminRole.ADMIN
    )
    is_active: Mapped[bool] = mapped_column(sa.Boolean, nullable=False, default=True)
    created_at: Mapped[datetime] = mapped_column(
        sa.DateTime(timezone=True), nullable=False, default=utcnow
    )


class Doctor(Base):
    __tablename__ = "doctors"

    id: Mapped[int] = mapped_column(primary_key=True)
    full_name: Mapped[str] = mapped_column(sa.String(200), nullable=False)
    slug: Mapped[str] = mapped_column(sa.String(80), nullable=False, unique=True)
    position: Mapped[str] = mapped_column(sa.String(200), nullable=False)
    bio: Mapped[str | None] = mapped_column(sa.Text)
    education: Mapped[str | None] = mapped_column(sa.Text)
    experience: Mapped[str | None] = mapped_column(sa.String(200))
    photo_url: Mapped[str | None] = mapped_column(sa.String(500))
    is_active: Mapped[bool] = mapped_column(sa.Boolean, nullable=False, default=True)


class ServiceCategory(Base):
    __tablename__ = "service_categories"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(sa.String(120), nullable=False)
    slug: Mapped[str] = mapped_column(sa.String(80), nullable=False, unique=True)
    sort_order: Mapped[int] = mapped_column(sa.Integer, nullable=False, default=0)


class Service(Base):
    __tablename__ = "services"

    id: Mapped[int] = mapped_column(primary_key=True)
    category_id: Mapped[int] = mapped_column(
        sa.ForeignKey("service_categories.id"), nullable=False
    )
    # Стабильный ключ для идемпотентного seed: slug не меняется,
    # поэтому переименование name не создаёт дубликат услуги.
    slug: Mapped[str] = mapped_column(sa.String(80), nullable=False, unique=True)
    code: Mapped[str] = mapped_column(sa.String(32), nullable=False)
    name: Mapped[str] = mapped_column(sa.String(300), nullable=False)
    price: Mapped[Decimal] = mapped_column(sa.Numeric(10, 2), nullable=False)
    duration_min: Mapped[int] = mapped_column(sa.Integer, nullable=False, default=30)
    is_bookable_online: Mapped[bool] = mapped_column(
        sa.Boolean, nullable=False, default=False
    )
    is_active: Mapped[bool] = mapped_column(sa.Boolean, nullable=False, default=True)
    # True только у услуг, созданных seed. Seed никогда не деактивирует
    # услуги, добавленные вручную через админку.
    seed_managed: Mapped[bool] = mapped_column(
        sa.Boolean, nullable=False, default=False
    )
    sort_order: Mapped[int] = mapped_column(sa.Integer, nullable=False, default=0)


class ScheduleTemplate(Base):
    __tablename__ = "schedule_templates"
    __table_args__ = (
        sa.CheckConstraint("weekday >= 0 AND weekday <= 6", name="weekday_range"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    weekday: Mapped[int] = mapped_column(sa.Integer, nullable=False, unique=True)
    start_time: Mapped[time] = mapped_column(sa.Time, nullable=False)
    end_time: Mapped[time] = mapped_column(sa.Time, nullable=False)
    lunch_start: Mapped[time | None] = mapped_column(sa.Time)
    lunch_end: Mapped[time | None] = mapped_column(sa.Time)
    is_active: Mapped[bool] = mapped_column(sa.Boolean, nullable=False, default=True)


class ScheduleException(Base):
    __tablename__ = "schedule_exceptions"
    # Одна дата — одно исключение: иначе slot engine молча применяет
    # только первую строку и правки в админке «не работают».
    __table_args__ = (
        sa.UniqueConstraint("date", name="uq_schedule_exceptions_date"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    date: Mapped[date] = mapped_column(sa.Date, nullable=False, index=True)
    start_time: Mapped[time | None] = mapped_column(sa.Time)
    end_time: Mapped[time | None] = mapped_column(sa.Time)
    is_closed: Mapped[bool] = mapped_column(sa.Boolean, nullable=False, default=False)
    reason: Mapped[str | None] = mapped_column(sa.String(300))


class Appointment(Base):
    __tablename__ = "appointments"
    # Отменённая запись не держит слот: после cancel время можно занять снова.
    # Пересекающиеся старты (10:00 и 10:10) — ответственность slot engine и
    # сериализованного бронирования в Task 4; здесь гарантируем только
    # отсутствие двух активных записей на один и тот же start_at.
    __table_args__ = (
        sa.Index(
            "uq_appointments_doctor_start_active",
            "doctor_id",
            "start_at",
            unique=True,
            sqlite_where=sa.text("status <> 'cancelled'"),
            postgresql_where=sa.text("status <> 'cancelled'"),
        ),
        sa.Index("ix_appointments_start_at", "start_at"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    public_id: Mapped[uuid.UUID] = mapped_column(
        sa.Uuid(as_uuid=True), nullable=False, unique=True, default=uuid.uuid4
    )
    doctor_id: Mapped[int] = mapped_column(
        sa.ForeignKey("doctors.id"), nullable=False
    )
    service_id: Mapped[int] = mapped_column(
        sa.ForeignKey("services.id"), nullable=False
    )
    patient_name: Mapped[str] = mapped_column(sa.String(200), nullable=False)
    patient_phone: Mapped[str] = mapped_column(sa.String(20), nullable=False)
    patient_email: Mapped[str | None] = mapped_column(sa.String(254))
    patient_type: Mapped[PatientType] = mapped_column(
        _enum(PatientType, "patient_type"), nullable=False
    )
    patient_birth_date: Mapped[date | None] = mapped_column(sa.Date)
    guardian_name: Mapped[str | None] = mapped_column(sa.String(200))
    is_first_visit: Mapped[bool] = mapped_column(
        sa.Boolean, nullable=False, default=True
    )
    start_at: Mapped[datetime] = mapped_column(
        sa.DateTime(timezone=True), nullable=False
    )
    end_at: Mapped[datetime] = mapped_column(
        sa.DateTime(timezone=True), nullable=False
    )
    # Снимок условий на момент записи: изменение прайса в админке не
    # переписывает уже созданную запись и подтверждение пациенту.
    price_at_booking: Mapped[Decimal] = mapped_column(
        sa.Numeric(10, 2), nullable=False
    )
    duration_min_at_booking: Mapped[int] = mapped_column(
        sa.Integer, nullable=False
    )
    status: Mapped[AppointmentStatus] = mapped_column(
        _enum(AppointmentStatus, "appointment_status"),
        nullable=False,
        default=AppointmentStatus.CONFIRMED,
    )
    source: Mapped[str] = mapped_column(sa.String(20), nullable=False, default="online")
    created_at: Mapped[datetime] = mapped_column(
        sa.DateTime(timezone=True), nullable=False, default=utcnow
    )
    updated_at: Mapped[datetime] = mapped_column(
        sa.DateTime(timezone=True), nullable=False, default=utcnow, onupdate=utcnow
    )


class ConsentLog(Base):
    __tablename__ = "consent_logs"

    id: Mapped[int] = mapped_column(primary_key=True)
    appointment_id: Mapped[int] = mapped_column(
        sa.ForeignKey("appointments.id"), nullable=False, index=True
    )
    consent_type: Mapped[ConsentType] = mapped_column(
        _enum(ConsentType, "consent_type"), nullable=False
    )
    # Решение пациента фиксируется и при отказе: строка с granted=False
    # доказывает, что напоминания не были согласованы.
    granted: Mapped[bool] = mapped_column(
        sa.Boolean, nullable=False, default=True
    )
    document_version: Mapped[str] = mapped_column(sa.String(50), nullable=False)
    accepted_at: Mapped[datetime] = mapped_column(
        sa.DateTime(timezone=True), nullable=False, default=utcnow
    )
    ip_hash: Mapped[str | None] = mapped_column(sa.String(64))
    user_agent: Mapped[str | None] = mapped_column(sa.String(500))


class NotificationLog(Base):
    __tablename__ = "notification_logs"
    __table_args__ = (
        sa.Index(
            "ix_notification_logs_status_scheduled_at",
            "status",
            "scheduled_at",
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    appointment_id: Mapped[int] = mapped_column(
        sa.ForeignKey("appointments.id"), nullable=False, index=True
    )
    channel: Mapped[NotificationChannel] = mapped_column(
        _enum(NotificationChannel, "notification_channel"), nullable=False
    )
    kind: Mapped[NotificationKind] = mapped_column(
        _enum(NotificationKind, "notification_kind"), nullable=False
    )
    status: Mapped[NotificationStatus] = mapped_column(
        _enum(NotificationStatus, "notification_status"),
        nullable=False,
        default=NotificationStatus.PLANNED,
    )
    scheduled_at: Mapped[datetime | None] = mapped_column(sa.DateTime(timezone=True))
    payload_preview: Mapped[str | None] = mapped_column(sa.String(500))
    recipient_chat_id: Mapped[int | None] = mapped_column(sa.BigInteger)
    sent_at: Mapped[datetime | None] = mapped_column(sa.DateTime(timezone=True))
    failed_at: Mapped[datetime | None] = mapped_column(sa.DateTime(timezone=True))
    locked_at: Mapped[datetime | None] = mapped_column(sa.DateTime(timezone=True))
    attempts: Mapped[int] = mapped_column(sa.Integer, nullable=False, default=0)
    provider_message_id: Mapped[str | None] = mapped_column(sa.String(64))
    error: Mapped[str | None] = mapped_column(sa.String(500))
    created_at: Mapped[datetime] = mapped_column(
        sa.DateTime(timezone=True), nullable=False, default=utcnow
    )


class TelegramBinding(Base):
    __tablename__ = "telegram_bindings"

    id: Mapped[int] = mapped_column(primary_key=True)
    phone: Mapped[str] = mapped_column(sa.String(20), nullable=False, unique=True)
    chat_id: Mapped[int | None] = mapped_column(sa.BigInteger, index=True)
    is_active: Mapped[bool] = mapped_column(sa.Boolean, nullable=False, default=False)
    token_hash: Mapped[str | None] = mapped_column(sa.String(64), unique=True)
    token_expires_at: Mapped[datetime | None] = mapped_column(
        sa.DateTime(timezone=True)
    )
    consent_granted_at: Mapped[datetime] = mapped_column(
        sa.DateTime(timezone=True), nullable=False, default=utcnow
    )
    consent_document_version: Mapped[str] = mapped_column(
        sa.String(50), nullable=False
    )
    consent_ip_hash: Mapped[str | None] = mapped_column(sa.String(64))
    consent_user_agent: Mapped[str | None] = mapped_column(sa.String(500))
    created_at: Mapped[datetime] = mapped_column(
        sa.DateTime(timezone=True), nullable=False, default=utcnow
    )
    updated_at: Mapped[datetime] = mapped_column(
        sa.DateTime(timezone=True), nullable=False, default=utcnow, onupdate=utcnow
    )


class SiteContent(Base):
    __tablename__ = "site_contents"

    key: Mapped[str] = mapped_column(sa.String(100), primary_key=True)
    value: Mapped[dict] = mapped_column(JSON_VARIANT, nullable=False, default=dict)
    updated_at: Mapped[datetime] = mapped_column(
        sa.DateTime(timezone=True), nullable=False, default=utcnow, onupdate=utcnow
    )


class AuditLog(Base):
    __tablename__ = "audit_logs"

    id: Mapped[int] = mapped_column(primary_key=True)
    admin_id: Mapped[int | None] = mapped_column(sa.ForeignKey("admin_users.id"))
    action: Mapped[str] = mapped_column(sa.String(80), nullable=False)
    entity: Mapped[str] = mapped_column(sa.String(80), nullable=False)
    entity_id: Mapped[str | None] = mapped_column(sa.String(80))
    payload: Mapped[dict | None] = mapped_column(JSON_VARIANT)
    created_at: Mapped[datetime] = mapped_column(
        sa.DateTime(timezone=True), nullable=False, default=utcnow
    )


class LoginAttempt(Base):
    __tablename__ = "login_attempts"
    __table_args__ = (
        sa.Index(
            "ix_login_attempts_ip_kind_created", "ip_hash", "kind", "created_at"
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    ip_hash: Mapped[str] = mapped_column(sa.String(64), nullable=False)
    kind: Mapped[LoginKind] = mapped_column(
        _enum(LoginKind, "login_kind"), nullable=False
    )
    success: Mapped[bool] = mapped_column(sa.Boolean, nullable=False, default=False)
    created_at: Mapped[datetime] = mapped_column(
        sa.DateTime(timezone=True), nullable=False, default=utcnow
    )
