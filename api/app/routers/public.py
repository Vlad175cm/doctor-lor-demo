"""Публичный API записи.

Все маршруты закрыты ``X-Internal-Token``: браузер общается только с
Next.js, а Next.js проксирует запросы server-side.

Отмена в демо авторизуется самим ``public_id`` (UUID v4, 122 бита
энтропии): отдельный подписанный токен не нужен, а секрет ссылки
не хранится в БД. Для production стоит добавить подписанный токен
с ограниченным сроком жизни.

Время в БД хранится в UTC. SQLite возвращает naive-datetime, поэтому
все чтения проходят через ``to_utc``/``to_moscow`` — naive считается UTC.
"""

from __future__ import annotations

import hashlib
import threading
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import date as date_type, datetime, time, timedelta, timezone
from typing import Annotated
from uuid import UUID

import sqlalchemy as sa
from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from .. import notifications, schemas
from ..config import settings
from ..db import get_db
from ..deps import require_internal
from ..models import (
    Appointment,
    AppointmentStatus,
    ConsentLog,
    ConsentType,
    Doctor,
    PatientType,
    ScheduleException,
    ScheduleTemplate,
    Service,
)
from ..slots import MOSCOW_TZ, generate_slots, to_moscow, to_utc

router = APIRouter(
    prefix="/public",
    tags=["public"],
    dependencies=[Depends(require_internal)],
)

DOCUMENT_VERSION = "demo-2026-12-13"

# Process-local блокировки. Ключ дня сериализует пересекающиеся старты
# (10:00 и 10:10), ключ слота — точные повторы. В production несколько
# инстансов Render не видят эти локи: нужен advisory lock PostgreSQL
# (pg_advisory_xact_lock) или SERIALIZABLE-транзакция. Partial unique
# index на (doctor_id, start_at) остаётся последней линией защиты.
_locks_guard = threading.Lock()
_day_locks: dict[tuple[int, date_type], threading.Lock] = {}
_slot_locks: dict[tuple[int, date_type, datetime], threading.Lock] = {}


@contextmanager
def _booking_lock(
    doctor_id: int, day: date_type, start_utc: datetime
) -> Iterator[None]:
    with _locks_guard:
        day_lock = _day_locks.setdefault((doctor_id, day), threading.Lock())
        slot_lock = _slot_locks.setdefault(
            (doctor_id, day, start_utc), threading.Lock()
        )
    with day_lock:
        with slot_lock:
            yield


def _get_doctor(db: Session) -> Doctor:
    doctor = db.scalars(
        sa.select(Doctor).where(Doctor.is_active.is_(True)).order_by(Doctor.id)
    ).first()
    if doctor is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Doctor is not configured",
        )
    return doctor


def _get_bookable_service(db: Session, service_id: int) -> Service:
    service = db.get(Service, service_id)
    if service is None or not service.is_active:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Service not found"
        )
    if not service.is_bookable_online:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Service is not bookable online",
        )
    return service


def _day_bounds_utc(day: date_type) -> tuple[datetime, datetime]:
    start_local = datetime.combine(day, time.min, tzinfo=MOSCOW_TZ)
    return to_utc(start_local), to_utc(start_local + timedelta(days=1))


def _day_appointments(
    db: Session, doctor_id: int, day: date_type
) -> list[Appointment]:
    day_start, day_end = _day_bounds_utc(day)
    return list(
        db.scalars(
            sa.select(Appointment).where(
                Appointment.doctor_id == doctor_id,
                Appointment.status != AppointmentStatus.CANCELLED,
                Appointment.start_at < day_end,
                Appointment.end_at > day_start,
            )
        )
    )


def _available_slots(
    db: Session, doctor: Doctor, service: Service, day: date_type, now: datetime
) -> list[datetime]:
    templates = list(
        db.scalars(
            sa.select(ScheduleTemplate).where(ScheduleTemplate.is_active.is_(True))
        )
    )
    exceptions = list(
        db.scalars(sa.select(ScheduleException).where(ScheduleException.date == day))
    )
    appointments = _day_appointments(db, doctor.id, day)
    return generate_slots(
        date=day,
        service=service,
        template=templates,
        exceptions=exceptions,
        appointments=appointments,
        now=now,
    )


def _has_overlap(
    db: Session, doctor_id: int, start_utc: datetime, end_utc: datetime
) -> bool:
    found = db.scalar(
        sa.select(Appointment.id)
        .where(
            Appointment.doctor_id == doctor_id,
            Appointment.status != AppointmentStatus.CANCELLED,
            Appointment.start_at < end_utc,
            Appointment.end_at > start_utc,
        )
        .limit(1)
    )
    return found is not None


def _one_year_before(day: date_type) -> date_type:
    try:
        return day.replace(year=day.year - 1)
    except ValueError:  # 29 февраля
        return day.replace(year=day.year - 1, day=28)


def _validate_patient(payload: schemas.AppointmentCreate, day: date_type) -> None:
    if payload.patient_type == PatientType.CHILD:
        if payload.patient_birth_date is None:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="patient_birth_date is required for a child",
            )
        if payload.patient_birth_date > _one_year_before(day):
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Child must be at least 1 year old at the appointment date",
            )


def _request_metadata(request: Request) -> tuple[str | None, str | None]:
    client_host = request.client.host if request.client else None
    ip_hash = None
    if client_host:
        salt = settings.jwt_secret
        ip_hash = hashlib.sha256(f"consent:{salt}:{client_host}".encode()).hexdigest()
    user_agent = request.headers.get("user-agent")
    return ip_hash, user_agent[:500] if user_agent else None


def _record_consents(
    db: Session, appointment: Appointment, request: Request
) -> None:
    """Пишет согласия формы.

    ConsentLog в демо не хранит boolean: строка означает отправленное
    согласие. Обе строки создаются, потому что форма всегда отправляет
    оба ответа (pd обязателен, напоминания — выбор пациента).
    """
    ip_hash, user_agent = _request_metadata(request)
    db.add_all(
        [
            ConsentLog(
                appointment_id=appointment.id,
                consent_type=ConsentType.PD,
                document_version=DOCUMENT_VERSION,
                ip_hash=ip_hash,
                user_agent=user_agent,
            ),
            ConsentLog(
                appointment_id=appointment.id,
                consent_type=ConsentType.REMINDERS,
                document_version=DOCUMENT_VERSION,
                ip_hash=ip_hash,
                user_agent=user_agent,
            ),
        ]
    )


def _to_response(
    appointment: Appointment, service: Service, doctor: Doctor
) -> schemas.AppointmentResponse:
    return schemas.AppointmentResponse(
        public_id=appointment.public_id,
        status=appointment.status,
        service_id=appointment.service_id,
        service_name=service.name,
        price=service.price,
        duration_min=service.duration_min,
        doctor_name=doctor.full_name,
        patient_name=appointment.patient_name,
        patient_phone=appointment.patient_phone,
        patient_email=appointment.patient_email,
        patient_type=appointment.patient_type,
        patient_birth_date=appointment.patient_birth_date,
        guardian_name=appointment.guardian_name,
        is_first_visit=appointment.is_first_visit,
        start_at=to_moscow(appointment.start_at),
        end_at=to_moscow(appointment.end_at),
        created_at=to_moscow(appointment.created_at),
    )


@router.get("/slots", response_model=schemas.SlotList)
def list_slots(
    date: date_type,
    service_id: Annotated[int, Query(gt=0)],
    db: Session = Depends(get_db),
) -> schemas.SlotList:
    """Свободные слоты дня в Europe/Moscow.

    Длительность услуги влияет на сетку: 20-минутный повторный приём
    может начаться там, где 30-минутный уже пересекает обед или закрытие.
    """
    service = _get_bookable_service(db, service_id)
    doctor = _get_doctor(db)
    now = datetime.now(timezone.utc)
    return schemas.SlotList(
        slots=_available_slots(db, doctor, service, date, now)
    )


@router.post(
    "/appointments",
    response_model=schemas.AppointmentResponse,
    status_code=status.HTTP_201_CREATED,
)
def create_appointment(
    payload: schemas.AppointmentCreate,
    request: Request,
    db: Session = Depends(get_db),
) -> schemas.AppointmentResponse:
    """Создаёт запись после проверки согласия, пациента и слота."""
    if not payload.consents.pd:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Personal data consent is required",
        )

    service = _get_bookable_service(db, payload.service_id)
    doctor = _get_doctor(db)

    start_local = to_moscow(payload.start_at)
    start_utc = to_utc(payload.start_at)
    end_utc = start_utc + timedelta(minutes=service.duration_min)
    day = start_local.date()

    _validate_patient(payload, day)

    now = datetime.now(timezone.utc)
    slots = _available_slots(db, doctor, service, day, now)
    if start_local not in slots:
        if _has_overlap(db, doctor.id, start_utc, end_utc):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Slot is already booked",
            )
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Slot is not available",
        )

    with _booking_lock(doctor.id, day, start_utc):
        # Перечитываем состояние под локом: между первичной проверкой и
        # записью слот мог занять другой запрос.
        db.expire_all()
        now = datetime.now(timezone.utc)
        slots = _available_slots(db, doctor, service, day, now)
        if start_local not in slots:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Slot is no longer available",
            )

        appointment = Appointment(
            doctor_id=doctor.id,
            service_id=service.id,
            patient_name=payload.patient_name,
            patient_phone=payload.patient_phone,
            patient_email=payload.patient_email,
            patient_type=payload.patient_type,
            patient_birth_date=payload.patient_birth_date,
            guardian_name=payload.guardian_name,
            is_first_visit=payload.is_first_visit,
            start_at=start_utc,
            end_at=end_utc,
            status=AppointmentStatus.CONFIRMED,
            source="online",
        )
        db.add(appointment)
        try:
            db.flush()
            _record_consents(db, appointment, request)
            db.add_all(
                notifications.plan_appointment_notifications(
                    appointment, service.name
                )
            )
            db.commit()
        except IntegrityError:
            db.rollback()
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Slot is already booked",
            ) from None
        except Exception:
            db.rollback()
            raise

    return _to_response(appointment, service, doctor)


@router.get(
    "/appointments/{public_id}", response_model=schemas.AppointmentResponse
)
def get_appointment(
    public_id: UUID, db: Session = Depends(get_db)
) -> schemas.AppointmentResponse:
    """Детали записи для страницы подтверждения."""
    appointment = db.scalar(
        sa.select(Appointment).where(Appointment.public_id == public_id)
    )
    if appointment is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Appointment not found"
        )
    service = db.get(Service, appointment.service_id)
    doctor = db.get(Doctor, appointment.doctor_id)
    if service is None or doctor is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Appointment not found"
        )
    return _to_response(appointment, service, doctor)


@router.post(
    "/appointments/{public_id}/cancel", response_model=schemas.CancelResponse
)
def cancel_appointment(
    public_id: UUID, db: Session = Depends(get_db)
) -> schemas.CancelResponse:
    """Отменяет запись. Повторная отмена идемпотентна.

    Авторизация — знание public_id; см. docstring модуля.
    """
    appointment = db.scalar(
        sa.select(Appointment).where(Appointment.public_id == public_id)
    )
    if appointment is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Appointment not found"
        )
    if appointment.status == AppointmentStatus.CANCELLED:
        return schemas.CancelResponse(
            public_id=appointment.public_id, status=appointment.status
        )
    if appointment.status in (
        AppointmentStatus.COMPLETED,
        AppointmentStatus.NO_SHOW,
    ):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Completed or missed appointment cannot be cancelled",
        )
    appointment.status = AppointmentStatus.CANCELLED
    db.commit()
    return schemas.CancelResponse(
        public_id=appointment.public_id, status=appointment.status
    )
