"""Pydantic-схемы публичного API записи."""

from __future__ import annotations

import re
from datetime import date, datetime
from typing import Any
from uuid import UUID

from pydantic import BaseModel, Field, field_validator

from .booking_limits import validate_start_at_bounds
from .models import AppointmentStatus, PatientType

_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
_PHONE_RE = re.compile(r"^\+7[0-9]{10}$")


class Consents(BaseModel):
    """Согласия формы записи. ПД обязательны, напоминания — нет."""

    pd: bool
    reminders: bool = False
    telegram: bool = False


class AppointmentCreate(BaseModel):
    service_id: int = Field(gt=0)
    patient_name: str = Field(min_length=1, max_length=200)
    patient_phone: str
    patient_email: str | None = Field(default=None, max_length=254)
    patient_type: PatientType
    patient_birth_date: date | None = None
    guardian_name: str | None = Field(default=None, max_length=200)
    is_first_visit: bool
    start_at: datetime
    consents: Consents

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
        value = value.strip()
        return value or None

    @field_validator("start_at")
    @classmethod
    def validate_start_at(cls, value: datetime) -> datetime:
        return validate_start_at_bounds(value)


class SlotAvailability(BaseModel):
    """Слот полной сетки дня: старт, доступность и причина недоступности."""

    start_at: datetime
    available: bool
    reason: str | None = None


class SlotList(BaseModel):
    slots: list[datetime]
    all_slots: list[SlotAvailability] = Field(default_factory=list)
    day_closed: bool = False


class PublicServiceCategory(BaseModel):
    """Категория услуги в публичном каталоге."""

    slug: str
    name: str


class PublicService(BaseModel):
    """Активная услуга для формы записи: стабильные id и slug."""

    id: int
    slug: str
    code: str
    name: str
    # Как и в AppointmentResponse, цена — число для удобства UI.
    price: float
    duration_min: int
    is_bookable_online: bool
    category: PublicServiceCategory
    sort_order: int


class AppointmentResponse(BaseModel):
    public_id: UUID
    status: AppointmentStatus
    service_id: int
    service_name: str
    # В JSON отдаём число, чтобы UI мог сразу форматировать цену.
    # Берём снимок из Appointment, а не текущий прайс Service: изменение
    # цены после записи не должно переписывать подтверждение.
    price: float
    duration_min: int
    doctor_name: str
    patient_name: str
    patient_phone: str
    patient_email: str | None
    patient_type: PatientType
    patient_birth_date: date | None
    guardian_name: str | None
    is_first_visit: bool
    start_at: datetime
    end_at: datetime
    created_at: datetime


class CancelResponse(BaseModel):
    public_id: UUID
    status: AppointmentStatus


class ContentResponse(BaseModel):
    """Блок контента сайта: ключ, JSON-значение и время обновления."""

    key: str
    value: dict[str, Any]
    # Время в поясе клиники, как и остальные даты публичного API.
    updated_at: datetime


class TelegramLinkRequest(BaseModel):
    """Запрос одноразового deep-link для привязки Telegram к телефону."""

    phone: str
    consent: bool

    @field_validator("phone")
    @classmethod
    def validate_phone(cls, value: str) -> str:
        value = value.strip()
        if not _PHONE_RE.fullmatch(value):
            raise ValueError("phone must be +7 followed by 10 digits")
        return value


class TelegramLinkResponse(BaseModel):
    deep_link: str
    expires_at: datetime
