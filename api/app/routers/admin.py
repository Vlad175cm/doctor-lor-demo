"""Админ-API: записи, расписание, услуги, контент, журналы, пользователи.

Все маршруты требуют ``X-Internal-Token`` (``require_internal``) и JWT
администратора (``require_admin``); управление пользователями и журнал
аудита — только owner (``require_owner``). Каждое изменение пишется в
``audit_logs``; в payload не попадают полные ФИО и телефоны — только маски.

Ручная запись администратора не создаёт ``ConsentLog``: согласие
берётся вне API. Поэтому напоминания не планируются, а в журнале
появляется только уведомление рабочей группы ``admin_new_booking``.
Время хранится в UTC, наружу отдаётся в поясе клиники
(``settings.timezone``).
"""

from __future__ import annotations

import calendar
from datetime import date as date_type, datetime, time, timedelta, timezone
from types import SimpleNamespace

import sqlalchemy as sa
from fastapi import APIRouter, Depends, HTTPException, Path, Query, Response, status
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from .. import admin_schemas, notifications
from ..booking_lock import booking_lock
from ..booking_rules import validate_service_matrix
from ..db import get_db
from ..deps import require_admin, require_internal, require_owner
from ..models import (
    AdminRole,
    AdminUser,
    Appointment,
    AppointmentStatus,
    AuditLog,
    Doctor,
    NotificationKind,
    NotificationLog,
    NotificationStatus,
    PatientType,
    ScheduleException,
    ScheduleTemplate,
    Service,
    ServiceCategory,
    SiteContent,
)
from ..security import hash_password
from ..slots import (
    generate_slots,
    is_within_booking_window,
    local_timezone,
    to_moscow,
    to_utc,
)

router = APIRouter(
    prefix="/admin",
    tags=["admin"],
    dependencies=[Depends(require_internal), Depends(require_admin)],
)

APPOINTMENT_NOT_FOUND = "Appointment not found"
SERVICE_NOT_FOUND = "Service not found"
USER_NOT_FOUND = "User not found"
SELF_DEACTIVATION_ERROR = "Cannot deactivate yourself"
SELF_DELETE_ERROR = "Cannot delete yourself"
LAST_OWNER_UPDATE_ERROR = "Cannot demote or deactivate the last active owner"
LAST_OWNER_DELETE_ERROR = "Cannot delete the last active owner"


# --- Общие помощники ------------------------------------------------------


def _local_day_start(day: date_type) -> datetime:
    start_local = datetime.combine(day, time.min, tzinfo=local_timezone())
    return to_utc(start_local)


def _active_doctor(db: Session) -> Doctor:
    doctor = db.scalars(
        sa.select(Doctor).where(Doctor.is_active.is_(True)).order_by(Doctor.id)
    ).first()
    if doctor is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Doctor is not configured",
        )
    return doctor


def _active_service(db: Session, service_id: int) -> Service:
    service = db.get(Service, service_id)
    if service is None or not service.is_active:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail=SERVICE_NOT_FOUND
        )
    return service


def _day_appointments(
    db: Session, doctor_id: int, day: date_type, *, exclude_id: int | None = None
) -> list[Appointment]:
    day_start = _local_day_start(day)
    day_end = _local_day_start(day + timedelta(days=1))
    query = sa.select(Appointment).where(
        Appointment.doctor_id == doctor_id,
        Appointment.status != AppointmentStatus.CANCELLED,
        Appointment.start_at < day_end,
        Appointment.end_at > day_start,
    )
    if exclude_id is not None:
        query = query.where(Appointment.id != exclude_id)
    return list(db.scalars(query))


def _available_slots(
    db: Session,
    doctor_id: int,
    duration_min: int,
    day: date_type,
    now: datetime,
    *,
    exclude_id: int | None = None,
) -> list[datetime]:
    templates = list(
        db.scalars(
            sa.select(ScheduleTemplate).where(ScheduleTemplate.is_active.is_(True))
        )
    )
    exceptions = list(
        db.scalars(sa.select(ScheduleException).where(ScheduleException.date == day))
    )
    appointments = _day_appointments(db, doctor_id, day, exclude_id=exclude_id)
    # generate_slots использует только duration_min; полноценный ORM-объект
    # услуги не нужен, а перенос должен сохранять длительность на момент записи.
    service_view = SimpleNamespace(duration_min=duration_min)
    return generate_slots(
        date=day,
        service=service_view,  # type: ignore[arg-type]
        template=templates,
        exceptions=exceptions,
        appointments=appointments,
        now=now,
    )


def _has_overlap(
    db: Session,
    doctor_id: int,
    start_utc: datetime,
    end_utc: datetime,
    *,
    exclude_id: int | None = None,
) -> bool:
    query = sa.select(Appointment.id).where(
        Appointment.doctor_id == doctor_id,
        Appointment.status != AppointmentStatus.CANCELLED,
        Appointment.start_at < end_utc,
        Appointment.end_at > start_utc,
    )
    if exclude_id is not None:
        query = query.where(Appointment.id != exclude_id)
    return db.scalar(query.limit(1)) is not None


def _one_month_before(day: date_type) -> date_type:
    year, month = day.year, day.month - 1
    if month == 0:
        year, month = year - 1, 12
    last_day = calendar.monthrange(year, month)[1]
    return date_type(year, month, min(day.day, last_day))


def _validate_patient(payload: admin_schemas.AdminAppointmentCreate, day: date_type) -> None:
    if payload.patient_type == PatientType.CHILD:
        if payload.patient_birth_date is None:
            raise HTTPException(
                status_code=422,
                detail="patient_birth_date is required for a child",
            )
        if payload.patient_birth_date > _one_month_before(day):
            raise HTTPException(
                status_code=422,
                detail="Child must be at least 1 month old at the appointment date",
            )
        if not payload.guardian_name:
            raise HTTPException(
                status_code=422,
                detail="guardian_name is required for a child",
            )


def _mask_name(name: str) -> str:
    stripped = name.strip()
    return f"{stripped[:1]}***" if stripped else "***"


def _mask_phone(phone: str) -> str:
    return f"{phone[:2]}***{phone[-2:]}" if len(phone) > 4 else "***"


def _audit(
    db: Session,
    admin: AdminUser,
    action: str,
    entity: str,
    entity_id: int | str | None = None,
    payload: dict | None = None,
) -> None:
    db.add(
        AuditLog(
            admin_id=admin.id,
            action=action,
            entity=entity,
            entity_id=None if entity_id is None else str(entity_id),
            payload=payload,
        )
    )


def _skip_planned_reminders(db: Session, appointment_id: int) -> None:
    db.execute(
        sa.update(NotificationLog)
        .where(
            NotificationLog.appointment_id == appointment_id,
            NotificationLog.kind.in_(
                [NotificationKind.REMINDER_24H, NotificationKind.REMINDER_1H]
            ),
            NotificationLog.status == NotificationStatus.PLANNED,
        )
        .values(status=NotificationStatus.SKIPPED)
    )


def _reschedule_planned_reminders(
    db: Session, appointment_id: int, start_utc: datetime
) -> None:
    """Перенос записи сдвигает запланированные напоминания.

    Подтверждение не трогаем: оно запланировано на момент создания
    записи; ``skipped``/``sent``/``failed`` напоминания не воскрешаем.
    """
    for kind, offset in (
        (NotificationKind.REMINDER_24H, timedelta(hours=24)),
        (NotificationKind.REMINDER_1H, timedelta(hours=1)),
    ):
        db.execute(
            sa.update(NotificationLog)
            .where(
                NotificationLog.appointment_id == appointment_id,
                NotificationLog.kind == kind,
                NotificationLog.status == NotificationStatus.PLANNED,
            )
            .values(scheduled_at=start_utc - offset)
        )


def _appointment_out(
    appointment: Appointment, service_name: str
) -> admin_schemas.AdminAppointmentOut:
    return admin_schemas.AdminAppointmentOut(
        id=appointment.id,
        public_id=appointment.public_id,
        service_id=appointment.service_id,
        service_name=service_name,
        patient_name=appointment.patient_name,
        patient_phone=appointment.patient_phone,
        patient_email=appointment.patient_email,
        patient_type=appointment.patient_type,
        patient_birth_date=appointment.patient_birth_date,
        guardian_name=appointment.guardian_name,
        is_first_visit=appointment.is_first_visit,
        status=appointment.status,
        source=appointment.source,
        start_at=to_moscow(appointment.start_at),
        end_at=to_moscow(appointment.end_at),
        price=float(appointment.price_at_booking),
        duration_min=appointment.duration_min_at_booking,
        created_at=to_moscow(appointment.created_at),
        updated_at=to_moscow(appointment.updated_at),
    )


def _service_out(service: Service, category_name: str) -> admin_schemas.ServiceOut:
    return admin_schemas.ServiceOut(
        id=service.id,
        category_id=service.category_id,
        category_name=category_name,
        slug=service.slug,
        code=service.code,
        name=service.name,
        price=float(service.price),
        duration_min=service.duration_min,
        is_bookable_online=service.is_bookable_online,
        is_active=service.is_active,
        seed_managed=service.seed_managed,
        sort_order=service.sort_order,
    )


# --- Dashboard ------------------------------------------------------------


@router.get("/dashboard", response_model=admin_schemas.DashboardResponse)
def dashboard(db: Session = Depends(get_db)) -> admin_schemas.DashboardResponse:
    """Сводка: сегодня, ближайшая неделя, будущие и отмены недели."""
    today = datetime.now(local_timezone()).date()
    today_start = _local_day_start(today)
    tomorrow_start = _local_day_start(today + timedelta(days=1))
    week_end = _local_day_start(today + timedelta(days=7))
    now = datetime.now(timezone.utc)

    def count(*conditions) -> int:
        return (
            db.scalar(
                sa.select(sa.func.count())
                .select_from(Appointment)
                .where(*conditions)
            )
            or 0
        )

    active = Appointment.status != AppointmentStatus.CANCELLED
    today_count = count(
        active,
        Appointment.start_at >= today_start,
        Appointment.start_at < tomorrow_start,
    )
    week_count = count(
        active,
        Appointment.start_at >= today_start,
        Appointment.start_at < week_end,
    )
    upcoming = count(
        Appointment.status == AppointmentStatus.CONFIRMED,
        Appointment.start_at >= now,
    )
    cancelled = count(
        Appointment.status == AppointmentStatus.CANCELLED,
        Appointment.start_at >= today_start,
        Appointment.start_at < week_end,
    )

    by_status = {item.value: 0 for item in AppointmentStatus}
    for status_value, total in db.execute(
        sa.select(Appointment.status, sa.func.count()).group_by(Appointment.status)
    ):
        key = getattr(status_value, "value", status_value)
        by_status[str(key)] = total

    return admin_schemas.DashboardResponse(
        today=today_count,
        week=week_count,
        upcoming=upcoming,
        cancelled=cancelled,
        by_status=by_status,
    )


# --- Записи ---------------------------------------------------------------


@router.get(
    "/appointments", response_model=list[admin_schemas.AdminAppointmentOut]
)
def list_appointments(
    date_from: date_type | None = None,
    date_to: date_type | None = None,
    status_filter: AppointmentStatus | None = Query(default=None, alias="status"),
    db: Session = Depends(get_db),
) -> list[admin_schemas.AdminAppointmentOut]:
    """Список записей за период (включительно) в поясе клиники."""
    if date_from is not None and date_to is not None and date_from > date_to:
        raise HTTPException(
            status_code=422, detail="date_from must not be after date_to"
        )

    query = (
        sa.select(Appointment, Service.name)
        .join(Service, Service.id == Appointment.service_id)
        .order_by(Appointment.start_at, Appointment.id)
    )
    # Крайние даты не конвертируем: date.max + 1 день и date.min в
    # часовом поясе клиники дают overflow. За их пределами записей нет,
    # поэтому граница просто не ставится.
    if date_from is not None and date_from > date_type.min:
        query = query.where(Appointment.start_at >= _local_day_start(date_from))
    if date_to is not None and date_to < date_type.max:
        query = query.where(
            Appointment.start_at < _local_day_start(date_to + timedelta(days=1))
        )
    if status_filter is not None:
        query = query.where(Appointment.status == status_filter)

    rows = db.execute(query).all()
    return [
        _appointment_out(appointment, service_name)
        for appointment, service_name in rows
    ]


@router.post(
    "/appointments",
    response_model=admin_schemas.AdminAppointmentOut,
    status_code=status.HTTP_201_CREATED,
)
def create_appointment(
    payload: admin_schemas.AdminAppointmentCreate,
    db: Session = Depends(get_db),
    admin: AdminUser = Depends(require_admin),
) -> admin_schemas.AdminAppointmentOut:
    """Ручная запись: любая активная услуга, слот проверяется движком."""
    service = _active_service(db, payload.service_id)
    doctor = _active_doctor(db)

    start_local = to_moscow(payload.start_at)
    start_utc = to_utc(payload.start_at)
    duration = service.duration_min
    end_utc = start_utc + timedelta(minutes=duration)
    day = start_local.date()

    _validate_patient(payload, day)
    # Та же матрица, что у публичной формы: админ не может записать
    # ребёнка на взрослую первичную или первый визит на повторную.
    validate_service_matrix(
        service,
        patient_type=payload.patient_type,
        is_first_visit=payload.is_first_visit,
    )

    with booking_lock(doctor.id, day, start_utc):
        # Свежая транзакция: SELECT до лока мог открыть snapshot и
        # скрыть чужой commit. Revalidation и вставка — в одной транзакции.
        db.rollback()
        # Услугу могли изменить, пока ждали лок: длительность берём заново.
        duration = service.duration_min
        end_utc = start_utc + timedelta(minutes=duration)
        now = datetime.now(timezone.utc)
        slots = _available_slots(db, doctor.id, duration, day, now)
        if start_local not in slots:
            if _has_overlap(db, doctor.id, start_utc, end_utc):
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="Slot is already booked",
                )
            raise HTTPException(status_code=422, detail="Slot is not available")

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
            price_at_booking=service.price,
            duration_min_at_booking=duration,
            status=AppointmentStatus.CONFIRMED,
            source="admin",
        )
        db.add(appointment)

        try:
            db.flush()
            # Согласий вне API нет: планируем только уведомление группы.
            db.add_all(
                notifications.plan_appointment_notifications(
                    appointment, service.name, telegram_consent=False
                )
            )
            _audit(
                db,
                admin,
                "appointment.create",
                "appointment",
                appointment.id,
                {
                    "service_id": service.id,
                    "start_at": to_moscow(start_utc).isoformat(),
                    "status": AppointmentStatus.CONFIRMED.value,
                    "source": "admin",
                    "patient_name": _mask_name(payload.patient_name),
                    "patient_phone": _mask_phone(payload.patient_phone),
                },
            )
            db.commit()
        except IntegrityError:
            db.rollback()
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Appointment could not be saved",
            ) from None
        except Exception:
            db.rollback()
            raise

    return _appointment_out(appointment, service.name)


@router.patch(
    "/appointments/{appointment_id}",
    response_model=admin_schemas.AdminAppointmentOut,
)
def update_appointment(
    appointment_id: int,
    payload: admin_schemas.AdminAppointmentPatch,
    db: Session = Depends(get_db),
    admin: AdminUser = Depends(require_admin),
) -> admin_schemas.AdminAppointmentOut:
    """Статус или перенос. Перенос заново проверяет слот и не трогает снимок цены."""
    appointment = db.get(Appointment, appointment_id)
    if appointment is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail=APPOINTMENT_NOT_FOUND
        )
    doctor = db.get(Doctor, appointment.doctor_id)
    if doctor is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Doctor is not configured",
        )

    # Лок держим по целевой дате/старту переноса или по текущему слоту
    # (возврат из отмены в любой активный статус).
    if payload.start_at is not None:
        lock_day = to_moscow(payload.start_at).date()
        lock_start = to_utc(payload.start_at)
    else:
        lock_day = to_moscow(appointment.start_at).date()
        lock_start = to_utc(appointment.start_at)

    with booking_lock(doctor.id, lock_day, lock_start):
        # Свежая транзакция: revalidation не должна видеть старый snapshot.
        db.rollback()
        appointment = db.get(Appointment, appointment_id)
        if appointment is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=APPOINTMENT_NOT_FOUND,
            )
        service = db.get(Service, appointment.service_id)
        if service is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND, detail=SERVICE_NOT_FOUND
            )
        doctor = db.get(Doctor, appointment.doctor_id)
        if doctor is None:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Doctor is not configured",
            )

        previous_status = appointment.status
        target_start: datetime | None = None
        target_end: datetime | None = None

        if payload.start_at is not None:
            if previous_status == AppointmentStatus.CANCELLED:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="Cancelled appointment cannot be moved",
                )
            duration = appointment.duration_min_at_booking
            start_local = to_moscow(payload.start_at)
            start_utc = to_utc(payload.start_at)
            end_utc = start_utc + timedelta(minutes=duration)
            day = start_local.date()
            now = datetime.now(timezone.utc)
            slots = _available_slots(
                db, doctor.id, duration, day, now, exclude_id=appointment.id
            )
            if start_local not in slots:
                if _has_overlap(
                    db, doctor.id, start_utc, end_utc, exclude_id=appointment.id
                ):
                    raise HTTPException(
                        status_code=status.HTTP_409_CONFLICT,
                        detail="Slot is already booked",
                    )
                raise HTTPException(
                    status_code=422, detail="Slot is not available"
                )
            target_start = start_utc
            target_end = end_utc

        # Любой переход из CANCELLED в не-отменённый статус (включая
        # completed/no_show) снова занимает слот и должен пройти проверку.
        if (
            previous_status == AppointmentStatus.CANCELLED
            and payload.status is not None
            and payload.status != AppointmentStatus.CANCELLED
        ):
            start_utc = to_utc(appointment.start_at)
            end_utc = to_utc(appointment.end_at)
            now = datetime.now(timezone.utc)
            if is_within_booking_window(start_utc, now):
                start_local = to_moscow(appointment.start_at)
                slots = _available_slots(
                    db,
                    doctor.id,
                    appointment.duration_min_at_booking,
                    start_local.date(),
                    now,
                    exclude_id=appointment.id,
                )
                if start_local not in slots:
                    if _has_overlap(
                        db,
                        doctor.id,
                        start_utc,
                        end_utc,
                        exclude_id=appointment.id,
                    ):
                        raise HTTPException(
                            status_code=status.HTTP_409_CONFLICT,
                            detail="Slot is already booked",
                        )
                    raise HTTPException(
                        status_code=422, detail="Slot is not available"
                    )
            elif _has_overlap(
                db,
                doctor.id,
                start_utc,
                end_utc,
                exclude_id=appointment.id,
            ):
                # Отмену возвращают и вне окна записи (раньше 2 часов или
                # позже 30 дней): сетка слотов там пуста, но возврат не
                # должен занять чужое время.
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="Slot is already booked",
                )

        changes: dict = {}
        if target_start is not None and target_end is not None:
            appointment.start_at = target_start
            appointment.end_at = target_end
            changes["start_at"] = to_moscow(target_start).isoformat()
            _reschedule_planned_reminders(db, appointment.id, target_start)

        cancelled_now = False
        if payload.status is not None:
            appointment.status = payload.status
            changes["status"] = payload.status.value
            if payload.status == AppointmentStatus.CANCELLED:
                cancelled_now = True
            if payload.status in (
                AppointmentStatus.CANCELLED,
                AppointmentStatus.COMPLETED,
                AppointmentStatus.NO_SHOW,
            ):
                _skip_planned_reminders(db, appointment.id)

        _audit(
            db,
            admin,
            "appointment.cancel" if cancelled_now else "appointment.update",
            "appointment",
            appointment.id,
            changes,
        )

        try:
            db.commit()
        except IntegrityError:
            db.rollback()
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Appointment could not be saved",
            ) from None

    return _appointment_out(appointment, service.name)


# --- Расписание -----------------------------------------------------------


@router.get(
    "/schedule/template", response_model=list[admin_schemas.ScheduleTemplateOut]
)
def get_schedule_template(
    db: Session = Depends(get_db),
) -> list[ScheduleTemplate]:
    return list(
        db.scalars(sa.select(ScheduleTemplate).order_by(ScheduleTemplate.weekday))
    )


@router.put(
    "/schedule/template", response_model=list[admin_schemas.ScheduleTemplateOut]
)
def replace_schedule_template(
    rows: list[admin_schemas.ScheduleTemplateItem],
    db: Session = Depends(get_db),
    admin: AdminUser = Depends(require_admin),
) -> list[ScheduleTemplate]:
    """Полная замена шаблона: строки передаются целиком."""
    if not rows:
        raise HTTPException(status_code=422, detail="At least one day is required")
    if len(rows) > 7:
        raise HTTPException(status_code=422, detail="At most 7 days are allowed")
    weekdays = [row.weekday for row in rows]
    if len(set(weekdays)) != len(weekdays):
        raise HTTPException(
            status_code=422, detail="Weekdays must be unique"
        )

    db.execute(sa.delete(ScheduleTemplate))
    created: list[ScheduleTemplate] = []
    for row in rows:
        template = ScheduleTemplate(**row.model_dump())
        db.add(template)
        created.append(template)
    db.flush()

    _audit(
        db,
        admin,
        "schedule_template.replace",
        "schedule_template",
        None,
        {"days": [row.model_dump(mode="json") for row in rows]},
    )
    db.commit()

    return sorted(created, key=lambda item: item.weekday)


@router.get(
    "/schedule/exceptions",
    response_model=list[admin_schemas.ScheduleExceptionOut],
)
def list_schedule_exceptions(
    date_from: date_type | None = None,
    date_to: date_type | None = None,
    db: Session = Depends(get_db),
) -> list[ScheduleException]:
    if date_from is not None and date_to is not None and date_from > date_to:
        raise HTTPException(
            status_code=422, detail="date_from must not be after date_to"
        )
    query = sa.select(ScheduleException).order_by(
        ScheduleException.date, ScheduleException.id
    )
    if date_from is not None:
        query = query.where(ScheduleException.date >= date_from)
    if date_to is not None:
        query = query.where(ScheduleException.date <= date_to)
    return list(db.scalars(query))


@router.post(
    "/schedule/exceptions",
    response_model=admin_schemas.ScheduleExceptionOut,
    status_code=status.HTTP_201_CREATED,
)
def create_schedule_exception(
    payload: admin_schemas.ScheduleExceptionCreate,
    db: Session = Depends(get_db),
    admin: AdminUser = Depends(require_admin),
) -> ScheduleException:
    existing = db.scalar(
        sa.select(ScheduleException.id).where(
            ScheduleException.date == payload.date
        )
    )
    if existing is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Schedule exception for this date already exists",
        )

    exception = ScheduleException(**payload.model_dump())
    db.add(exception)
    try:
        db.flush()
        _audit(
            db,
            admin,
            "schedule_exception.create",
            "schedule_exception",
            exception.id,
            {
                "date": exception.date.isoformat(),
                "is_closed": exception.is_closed,
                "start_time": (
                    exception.start_time.isoformat()
                    if exception.start_time
                    else None
                ),
                "end_time": (
                    exception.end_time.isoformat() if exception.end_time else None
                ),
            },
        )
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Schedule exception for this date already exists",
        ) from None

    return exception


@router.delete(
    "/schedule/exceptions/{exception_id}",
    status_code=status.HTTP_204_NO_CONTENT,
)
def delete_schedule_exception(
    exception_id: int,
    db: Session = Depends(get_db),
    admin: AdminUser = Depends(require_admin),
) -> Response:
    exception = db.get(ScheduleException, exception_id)
    if exception is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Schedule exception not found",
        )

    _audit(
        db,
        admin,
        "schedule_exception.delete",
        "schedule_exception",
        exception.id,
        {"date": exception.date.isoformat()},
    )
    db.delete(exception)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# --- Услуги ---------------------------------------------------------------


@router.get("/services", response_model=list[admin_schemas.ServiceOut])
def list_services(
    db: Session = Depends(get_db),
) -> list[admin_schemas.ServiceOut]:
    rows = db.execute(
        sa.select(Service, ServiceCategory.name)
        .join(ServiceCategory, ServiceCategory.id == Service.category_id)
        .order_by(
            ServiceCategory.sort_order, Service.sort_order, Service.id
        )
    ).all()
    return [_service_out(service, category) for service, category in rows]


@router.post(
    "/services",
    response_model=admin_schemas.ServiceOut,
    status_code=status.HTTP_201_CREATED,
)
def create_service(
    payload: admin_schemas.ServiceCreate,
    db: Session = Depends(get_db),
    admin: AdminUser = Depends(require_admin),
) -> admin_schemas.ServiceOut:
    category = db.get(ServiceCategory, payload.category_id)
    if category is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Service category not found",
        )
    duplicate = db.scalar(
        sa.select(Service.id).where(Service.slug == payload.slug)
    )
    if duplicate is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Service with this slug already exists",
        )

    service = Service(seed_managed=False, **payload.model_dump())
    db.add(service)
    try:
        db.flush()
        _audit(
            db,
            admin,
            "service.create",
            "service",
            service.id,
            payload.model_dump(mode="json"),
        )
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Service with this slug already exists",
        ) from None

    return _service_out(service, category.name)


@router.patch(
    "/services/{service_id}", response_model=admin_schemas.ServiceOut
)
def update_service(
    service_id: int,
    payload: admin_schemas.ServiceUpdate,
    db: Session = Depends(get_db),
    admin: AdminUser = Depends(require_admin),
) -> admin_schemas.ServiceOut:
    service = db.get(Service, service_id)
    if service is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail=SERVICE_NOT_FOUND
        )

    data = payload.model_dump(exclude_unset=True)
    if "category_id" in data:
        category = db.get(ServiceCategory, data["category_id"])
        if category is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Service category not found",
            )

    for field, value in data.items():
        setattr(service, field, value)

    _audit(
        db,
        admin,
        "service.update",
        "service",
        service.id,
        payload.model_dump(mode="json", exclude_unset=True),
    )
    db.commit()

    category = db.get(ServiceCategory, service.category_id)
    return _service_out(
        service, category.name if category is not None else ""
    )


@router.delete(
    "/services/{service_id}", status_code=status.HTTP_204_NO_CONTENT
)
def delete_service(
    service_id: int,
    db: Session = Depends(get_db),
    admin: AdminUser = Depends(require_admin),
) -> Response:
    service = db.get(Service, service_id)
    if service is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail=SERVICE_NOT_FOUND
        )
    if service.seed_managed:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Seed-managed service cannot be deleted; deactivate it instead",
        )
    used = db.scalar(
        sa.select(sa.func.count())
        .select_from(Appointment)
        .where(Appointment.service_id == service.id)
    )
    if used:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Service has appointments; deactivate it instead",
        )

    _audit(
        db,
        admin,
        "service.delete",
        "service",
        service.id,
        {"slug": service.slug, "name": service.name},
    )
    db.delete(service)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# --- Контент --------------------------------------------------------------


@router.get("/content/{key}", response_model=admin_schemas.ContentOut)
def get_content(
    key: str = Path(..., min_length=1, max_length=100),
    db: Session = Depends(get_db),
) -> admin_schemas.ContentOut:
    content = db.get(SiteContent, key)
    if content is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Content not found"
        )
    return admin_schemas.ContentOut(
        key=content.key,
        value=content.value,
        updated_at=to_moscow(content.updated_at),
    )


@router.put("/content/{key}", response_model=admin_schemas.ContentOut)
def put_content(
    payload: admin_schemas.ContentUpdate,
    key: str = Path(..., min_length=1, max_length=100),
    db: Session = Depends(get_db),
    admin: AdminUser = Depends(require_admin),
) -> admin_schemas.ContentOut:
    content = db.get(SiteContent, key)
    if content is None:
        content = SiteContent(key=key, value=payload.value)
        db.add(content)
    else:
        content.value = payload.value
    db.flush()

    _audit(
        db,
        admin,
        "content.update",
        "site_content",
        key,
        {"key": key, "fields": sorted(payload.value)},
    )
    db.commit()

    return admin_schemas.ContentOut(
        key=content.key,
        value=content.value,
        updated_at=to_moscow(content.updated_at),
    )


# --- Журнал уведомлений ---------------------------------------------------


@router.get(
    "/notifications", response_model=list[admin_schemas.NotificationOut]
)
def list_notifications(
    limit: int = Query(default=100, ge=1, le=200),
    db: Session = Depends(get_db),
) -> list[admin_schemas.NotificationOut]:
    """Журнал уведомлений без ПДн и chat_id: только public_id и дата записи."""
    rows = db.execute(
        sa.select(NotificationLog, Appointment.public_id, Appointment.start_at)
        .join(Appointment, Appointment.id == NotificationLog.appointment_id)
        .order_by(NotificationLog.id.desc())
        .limit(limit)
    ).all()

    return [
        admin_schemas.NotificationOut(
            id=log.id,
            appointment_public_id=public_id,
            appointment_date=to_moscow(start_at).date(),
            channel=log.channel,
            kind=log.kind,
            status=log.status,
            scheduled_at=(
                to_moscow(log.scheduled_at) if log.scheduled_at else None
            ),
            payload_preview=log.payload_preview,
            created_at=to_moscow(log.created_at),
            sent_at=to_moscow(log.sent_at) if log.sent_at else None,
            failed_at=to_moscow(log.failed_at) if log.failed_at else None,
            attempts=log.attempts or 0,
            provider_message_id=log.provider_message_id,
            error=log.error,
        )
        for log, public_id, start_at in rows
    ]


# --- Аудит ----------------------------------------------------------------


@router.get(
    "/audit",
    response_model=list[admin_schemas.AuditOut],
    dependencies=[Depends(require_owner)],
)
def list_audit(
    limit: int = Query(default=100, ge=1, le=100),
    db: Session = Depends(get_db),
) -> list[admin_schemas.AuditOut]:
    """Последние 100 действий; журнал видит только owner."""
    rows = db.execute(
        sa.select(AuditLog, AdminUser.username)
        .outerjoin(AdminUser, AdminUser.id == AuditLog.admin_id)
        .order_by(AuditLog.id.desc())
        .limit(limit)
    ).all()

    return [
        admin_schemas.AuditOut(
            id=entry.id,
            admin_id=entry.admin_id,
            admin_username=username,
            action=entry.action,
            entity=entry.entity,
            entity_id=entry.entity_id,
            payload=entry.payload,
            created_at=to_moscow(entry.created_at),
        )
        for entry, username in rows
    ]


# --- Пользователи (owner only) --------------------------------------------


def _other_active_owners(db: Session, exclude_id: int) -> int:
    return (
        db.scalar(
            sa.select(sa.func.count())
            .select_from(AdminUser)
            .where(
                AdminUser.role == AdminRole.OWNER,
                AdminUser.is_active.is_(True),
                AdminUser.id != exclude_id,
            )
        )
        or 0
    )


@router.get(
    "/users",
    response_model=list[admin_schemas.AdminUserOut],
    dependencies=[Depends(require_owner)],
)
def list_users(db: Session = Depends(get_db)) -> list[AdminUser]:
    return list(db.scalars(sa.select(AdminUser).order_by(AdminUser.id)))


@router.post(
    "/users",
    response_model=admin_schemas.AdminUserOut,
    status_code=status.HTTP_201_CREATED,
)
def create_user(
    payload: admin_schemas.AdminUserCreate,
    db: Session = Depends(get_db),
    owner: AdminUser = Depends(require_owner),
) -> AdminUser:
    duplicate = db.scalar(
        sa.select(AdminUser.id).where(AdminUser.username == payload.username)
    )
    if duplicate is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Username is already taken",
        )

    user = AdminUser(
        username=payload.username,
        password_hash=hash_password(payload.password),
        role=payload.role,
        is_active=True,
    )
    db.add(user)
    try:
        db.flush()
        _audit(
            db,
            owner,
            "user.create",
            "admin_user",
            user.id,
            {"username": user.username, "role": user.role.value},
        )
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Username is already taken",
        ) from None

    return user


@router.patch(
    "/users/{user_id}",
    response_model=admin_schemas.AdminUserOut,
)
def update_user(
    user_id: int,
    payload: admin_schemas.AdminUserUpdate,
    db: Session = Depends(get_db),
    owner: AdminUser = Depends(require_owner),
) -> AdminUser:
    user = db.get(AdminUser, user_id)
    if user is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail=USER_NOT_FOUND
        )

    data = payload.model_dump(exclude_unset=True)

    if user.id == owner.id and data.get("is_active") is False:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=SELF_DEACTIVATION_ERROR,
        )

    new_role = data.get("role", user.role)
    new_is_active = data.get("is_active", user.is_active)
    was_active_owner = user.role == AdminRole.OWNER and user.is_active
    remains_active_owner = new_role == AdminRole.OWNER and new_is_active
    if (
        was_active_owner
        and not remains_active_owner
        and _other_active_owners(db, user.id) == 0
    ):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=LAST_OWNER_UPDATE_ERROR,
        )

    if "username" in data:
        duplicate = db.scalar(
            sa.select(AdminUser.id).where(
                AdminUser.username == data["username"],
                AdminUser.id != user.id,
            )
        )
        if duplicate is not None:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Username is already taken",
            )
        user.username = data["username"]

    if "password" in data:
        user.password_hash = hash_password(data["password"])
    if "role" in data:
        user.role = data["role"]
    if "is_active" in data:
        user.is_active = data["is_active"]

    try:
        db.flush()
        _audit(
            db,
            owner,
            "user.update",
            "admin_user",
            user.id,
            {
                "username": user.username,
                "role": user.role.value,
                "is_active": user.is_active,
            },
        )
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Username is already taken",
        ) from None

    return user


@router.delete(
    "/users/{user_id}",
    status_code=status.HTTP_204_NO_CONTENT,
)
def delete_user(
    user_id: int,
    db: Session = Depends(get_db),
    owner: AdminUser = Depends(require_owner),
) -> Response:
    user = db.get(AdminUser, user_id)
    if user is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail=USER_NOT_FOUND
        )
    if user.id == owner.id:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=SELF_DELETE_ERROR,
        )
    if (
        user.role == AdminRole.OWNER
        and user.is_active
        and _other_active_owners(db, user.id) == 0
    ):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=LAST_OWNER_DELETE_ERROR,
        )

    _audit(
        db,
        owner,
        "user.delete",
        "admin_user",
        user.id,
        {
            "username": user.username,
            "role": user.role.value,
            "is_active": user.is_active,
        },
    )
    db.delete(user)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
