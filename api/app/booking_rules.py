"""Правила соответствия услуги пациенту и типу приёма.

Матрица общая для публичной формы и ручной записи администратора:
ребёнка нельзя записать на взрослую первичную консультацию, а первый
визит — на повторную. Процедуры вне матрицы (например, промывание носа)
администратор может записывать без ограничений.
"""

from __future__ import annotations

from fastapi import HTTPException

from .models import PatientType, Service

# slug -> (ожидаемый тип пациента или None, ожидаемый is_first_visit)
SERVICE_MATRIX: dict[str, tuple[PatientType | None, bool]] = {
    "consultation-adult-primary": (PatientType.ADULT, True),
    "consultation-child-primary": (PatientType.CHILD, True),
    "consultation-repeat": (None, False),
}


def validate_service_matrix(
    service: Service,
    *,
    patient_type: PatientType,
    is_first_visit: bool,
) -> None:
    """Проверяет, что услуга соответствует пациенту и типу приёма."""
    rule = SERVICE_MATRIX.get(service.slug)
    if rule is None:
        return
    expected_type, expected_first = rule
    if expected_type is not None and patient_type != expected_type:
        raise HTTPException(
            status_code=422,
            detail="Selected service does not match patient type",
        )
    if is_first_visit != expected_first:
        raise HTTPException(
            status_code=422,
            detail="Selected service does not match visit type",
        )
