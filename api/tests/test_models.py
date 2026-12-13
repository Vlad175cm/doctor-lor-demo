from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError

from app.models import (
    Appointment,
    AppointmentStatus,
    Doctor,
    PatientType,
    Service,
    ServiceCategory,
)


def _doctor_and_service(session) -> tuple[Doctor, Service]:
    doctor = Doctor(full_name="Тест Врач", slug="test-doctor", position="ЛОР")
    category = ServiceCategory(name="Консультации", slug="test-category")
    session.add_all([doctor, category])
    session.flush()
    service = Service(
        category_id=category.id,
        slug="test-service",
        code="TEST.001",
        name="Тестовая услуга",
        price=1000,
    )
    session.add(service)
    session.flush()
    return doctor, service


def _appointment(doctor: Doctor, service: Service) -> Appointment:
    start_at = datetime(2026, 12, 14, 10, 0, tzinfo=timezone.utc)
    return Appointment(
        doctor_id=doctor.id,
        service_id=service.id,
        patient_name="Пациент",
        patient_phone="+79000000000",
        patient_type=PatientType.ADULT,
        start_at=start_at,
        end_at=start_at + timedelta(minutes=30),
    )


def test_service_is_not_seed_managed_by_default(db_session):
    _, service = _doctor_and_service(db_session)

    assert service.seed_managed is False


def test_cancelled_appointment_frees_slot_for_rebooking(db_session):
    doctor, service = _doctor_and_service(db_session)

    first = _appointment(doctor, service)
    db_session.add(first)
    db_session.commit()

    second = _appointment(doctor, service)
    db_session.add(second)
    with pytest.raises(IntegrityError):
        db_session.commit()
    db_session.rollback()

    first.status = AppointmentStatus.CANCELLED
    db_session.commit()

    third = _appointment(doctor, service)
    db_session.add(third)
    db_session.commit()

    active = db_session.scalar(
        select(func.count())
        .select_from(Appointment)
        .where(Appointment.status != AppointmentStatus.CANCELLED)
    )
    assert active == 1
