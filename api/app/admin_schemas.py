"""Pydantic-схемы админ-API (Task 5–6).

Публичные схемы живут в ``schemas.py``; здесь — только админские
запросы и ответы, чтобы не смешивать контракты и не ломать публичную
форму записи.
"""

from __future__ import annotations

import re
from datetime import date, datetime, time
from decimal import Decimal
from typing import Any
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from .booking_limits import validate_start_at_bounds
from .models import (
    AdminRole,
    AppointmentStatus,
    NotificationChannel,
    NotificationKind,
    NotificationStatus,
    PatientType,
)

_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
_PHONE_RE = re.compile(r"^\+7[0-9]{10}$")
_SLUG_RE = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
_USERNAME_RE = re.compile(r"^[A-Za-z0-9._-]+$")

# PostgreSQL NUMERIC(10,2): больше этого значения не влезает в колонку.
_MAX_PRICE = Decimal("99999999.99")


# --- Аутентификация -------------------------------------------------------


class LoginRequest(BaseModel):
    username: str = Field(min_length=1, max_length=64)
    password: str = Field(min_length=1, max_length=200)

    @field_validator("username")
    @classmethod
    def strip_username(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("username must not be empty")
        return value


class AdminUserOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    username: str
    role: AdminRole
    is_active: bool


class LoginResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: AdminUserOut


# --- Dashboard ------------------------------------------------------------


class DashboardResponse(BaseModel):
    today: int
    week: int
    upcoming: int
    cancelled: int
    by_status: dict[str, int]


# --- Записи ---------------------------------------------------------------


class AdminAppointmentCreate(BaseModel):
    """Ручная запись: те же данные пациента, что и в публичной форме.

    Согласий здесь нет — их фиксирует администратор вне API; поэтому
    ``ConsentLog`` не создаётся, а напоминания не планируются.
    """

    service_id: int = Field(gt=0)
    patient_name: str = Field(min_length=1, max_length=200)
    patient_phone: str
    patient_email: str | None = Field(default=None, max_length=254)
    patient_type: PatientType
    patient_birth_date: date | None = None
    guardian_name: str | None = Field(default=None, max_length=200)
    is_first_visit: bool
    start_at: datetime

    @field_validator("patient_name")
    @classmethod
    def validate_patient_name(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("patient_name must not be empty")
        return value

    @field_validator("patient_phone")
    @classmethod
    def validate_phone(cls, value: str) -> str:
        value = value.strip()
        if not _PHONE_RE.fullmatch(value):
            raise ValueError("patient_phone must be +7 followed by 10 digits")
        return value

    @field_validator("patient_email")
    @classmethod
    def validate_email(cls, value: str | None) -> str | None:
        if value is None:
            return None
        value = value.strip()
        if not value:
            return None
        if not _EMAIL_RE.fullmatch(value):
            raise ValueError("patient_email is invalid")
        return value

    @field_validator("guardian_name")
    @classmethod
    def validate_guardian_name(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return value.strip() or None

    @field_validator("start_at")
    @classmethod
    def validate_start_at(cls, value: datetime) -> datetime:
        return validate_start_at_bounds(value)


class AdminAppointmentPatch(BaseModel):
    status: AppointmentStatus | None = None
    start_at: datetime | None = None

    @field_validator("start_at")
    @classmethod
    def validate_start_at(cls, value: datetime | None) -> datetime | None:
        if value is None:
            return None
        return validate_start_at_bounds(value)

    @model_validator(mode="after")
    def require_change(self) -> AdminAppointmentPatch:
        if self.status is None and self.start_at is None:
            raise ValueError("At least one of status or start_at is required")
        return self


class AdminAppointmentOut(BaseModel):
    id: int
    public_id: UUID
    service_id: int
    service_name: str
    patient_name: str
    patient_phone: str
    patient_email: str | None
    patient_type: PatientType
    patient_birth_date: date | None
    guardian_name: str | None
    is_first_visit: bool
    status: AppointmentStatus
    source: str
    start_at: datetime
    end_at: datetime
    price: float
    duration_min: int
    created_at: datetime
    updated_at: datetime


# --- Расписание -----------------------------------------------------------


class ScheduleTemplateOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    weekday: int
    start_time: time
    end_time: time
    lunch_start: time | None
    lunch_end: time | None
    is_active: bool


class ScheduleTemplateItem(BaseModel):
    weekday: int = Field(ge=0, le=6)
    start_time: time
    end_time: time
    lunch_start: time | None = None
    lunch_end: time | None = None
    is_active: bool = True

    @model_validator(mode="after")
    def validate_hours(self) -> ScheduleTemplateItem:
        if self.end_time <= self.start_time:
            raise ValueError("end_time must be later than start_time")
        if (self.lunch_start is None) != (self.lunch_end is None):
            raise ValueError("lunch_start and lunch_end must be set together")
        if self.lunch_start is not None and self.lunch_end is not None:
            if not (
                self.start_time
                <= self.lunch_start
                < self.lunch_end
                <= self.end_time
            ):
                raise ValueError("lunch must be inside working hours")
        return self


class ScheduleExceptionCreate(BaseModel):
    date: date
    start_time: time | None = None
    end_time: time | None = None
    is_closed: bool = False
    reason: str | None = Field(default=None, max_length=300)

    @field_validator("reason")
    @classmethod
    def strip_reason(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return value.strip() or None

    @model_validator(mode="after")
    def validate_times(self) -> ScheduleExceptionCreate:
        if self.is_closed:
            # Закрытый день закрывает день целиком: интервал не нужен и
            # не сохраняется, даже если клиент прислал старые поля.
            self.start_time = None
            self.end_time = None
            return self
        if (self.start_time is None) != (self.end_time is None):
            raise ValueError("start_time and end_time must be set together")
        if (
            self.start_time is not None
            and self.end_time is not None
            and self.end_time <= self.start_time
        ):
            raise ValueError("end_time must be later than start_time")
        return self


class ScheduleExceptionOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    date: date
    start_time: time | None
    end_time: time | None
    is_closed: bool
    reason: str | None


# --- Услуги ---------------------------------------------------------------


class ServiceOut(BaseModel):
    id: int
    category_id: int
    category_name: str
    slug: str
    code: str
    name: str
    price: float
    duration_min: int
    is_bookable_online: bool
    is_active: bool
    seed_managed: bool
    sort_order: int


class ServiceCreate(BaseModel):
    category_id: int = Field(gt=0)
    slug: str = Field(min_length=1, max_length=80)
    code: str = Field(min_length=1, max_length=32)
    name: str = Field(min_length=1, max_length=300)
    price: Decimal = Field(gt=0, le=_MAX_PRICE)
    duration_min: int = Field(ge=10, le=120)
    is_bookable_online: bool = False
    is_active: bool = True
    sort_order: int = 0

    @field_validator("slug")
    @classmethod
    def validate_slug(cls, value: str) -> str:
        value = value.strip()
        if not _SLUG_RE.fullmatch(value):
            raise ValueError("slug must contain latin letters, digits and dashes")
        return value

    @field_validator("code", "name")
    @classmethod
    def strip_text(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("value must not be empty")
        return value


class ServiceUpdate(BaseModel):
    category_id: int | None = Field(default=None, gt=0)
    code: str | None = Field(default=None, min_length=1, max_length=32)
    name: str | None = Field(default=None, min_length=1, max_length=300)
    price: Decimal | None = Field(default=None, gt=0, le=_MAX_PRICE)
    duration_min: int | None = Field(default=None, ge=10, le=120)
    is_bookable_online: bool | None = None
    is_active: bool | None = None
    sort_order: int | None = None

    @field_validator("code", "name")
    @classmethod
    def strip_text(cls, value: str | None) -> str | None:
        if value is None:
            return None
        value = value.strip()
        if not value:
            raise ValueError("value must not be empty")
        return value

    @model_validator(mode="after")
    def validate_changes(self) -> ServiceUpdate:
        if not self.model_fields_set:
            raise ValueError("At least one field is required")
        for field in self.model_fields_set:
            if getattr(self, field) is None:
                raise ValueError(f"{field} must not be null")
        return self


# --- Контент --------------------------------------------------------------


class ContentOut(BaseModel):
    key: str
    value: dict[str, Any]
    updated_at: datetime


class ContentUpdate(BaseModel):
    value: dict[str, Any]


# --- Журнал уведомлений ---------------------------------------------------


class NotificationOut(BaseModel):
    id: int
    appointment_public_id: UUID
    appointment_date: date
    channel: NotificationChannel
    kind: NotificationKind
    status: NotificationStatus
    scheduled_at: datetime | None
    payload_preview: str | None
    created_at: datetime
    sent_at: datetime | None = None
    failed_at: datetime | None = None
    attempts: int = 0
    provider_message_id: str | None = None
    error: str | None = None


# --- Аудит ----------------------------------------------------------------


class AuditOut(BaseModel):
    id: int
    admin_id: int | None
    admin_username: str | None
    action: str
    entity: str
    entity_id: str | None
    payload: dict[str, Any] | None
    created_at: datetime


# --- Пользователи ---------------------------------------------------------


class AdminUserCreate(BaseModel):
    username: str = Field(min_length=1, max_length=64)
    password: str = Field(min_length=8, max_length=200)
    role: AdminRole = AdminRole.ADMIN

    @field_validator("username")
    @classmethod
    def validate_username(cls, value: str) -> str:
        value = value.strip()
        if not _USERNAME_RE.fullmatch(value):
            raise ValueError(
                "username must contain latin letters, digits, dot, dash or underscore"
            )
        return value


class AdminUserUpdate(BaseModel):
    username: str | None = Field(default=None, min_length=1, max_length=64)
    password: str | None = Field(default=None, min_length=8, max_length=200)
    role: AdminRole | None = None
    is_active: bool | None = None

    @field_validator("username")
    @classmethod
    def validate_username(cls, value: str | None) -> str | None:
        if value is None:
            return None
        value = value.strip()
        if not _USERNAME_RE.fullmatch(value):
            raise ValueError(
                "username must contain latin letters, digits, dot, dash or underscore"
            )
        return value

    @model_validator(mode="after")
    def validate_changes(self) -> AdminUserUpdate:
        if not self.model_fields_set:
            raise ValueError("At least one field is required")
        for field in self.model_fields_set:
            if getattr(self, field) is None:
                raise ValueError(f"{field} must not be null")
        return self
