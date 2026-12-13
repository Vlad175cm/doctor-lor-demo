"""Pydantic-схемы публичного API записи."""

from __future__ import annotations

import re
from datetime import date, datetime
from decimal import Decimal
from uuid import UUID

from pydantic import BaseModel, Field, field_validator

from .models import AppointmentStatus, PatientType

_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
_PHONE_RE = re.compile(r"^\+7\d{10}$")


class Consents(BaseModel):
    """Согласия формы записи. ПД обязательны, напоминания — нет."""

    pd: bool
    reminders: bool = False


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

    @field_validator("start_at")
    @classmethod
    def validate_start_at(cls, value: datetime) -> datetime:
        if value.tzinfo is None or value.utcoffset() is None:
            raise ValueError("start_at must include a timezone offset")
        return value


class SlotList(BaseModel):
    slots: list[datetime]


class AppointmentResponse(BaseModel):
    public_id: UUID
    status: AppointmentStatus
    service_id: int
    service_name: str
    price: Decimal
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
