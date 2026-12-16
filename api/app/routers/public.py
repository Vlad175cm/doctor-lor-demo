"""Публичный API записи.

Все маршруты закрыты ``X-Internal-Token``: браузер общается только с
Next.js, а Next.js проксирует запросы server-side.

Отмена в демо авторизуется самим ``public_id`` (UUID v4, 122 бита
энтропии): отдельный подписанный токен не нужен, а секрет ссылки
не хранится в БД. Для production стоит добавить подписанный токен
с ограниченным сроком жизни.

Время в БД хранится в UTC. SQLite возвращает naive-datetime, поэтому
все чтения проходят через ``to_utc``/``to_moscow`` — naive считается UTC.
Локальный пояс берётся из ``settings.timezone``.

IP-адрес для журнала согласий приходит из доверенного заголовка
``X-Client-IP``, который выставляет Next.js (браузер напрямую в API не
ходит). Если заголовка нет, используется адрес TCP-соединения.
"""

from __future__ import annotations

import calendar
import hashlib
import secrets
from datetime import date as date_type, datetime, time, timedelta, timezone
from typing import Annotated
from uuid import UUID

import sqlalchemy as sa
from fastapi import APIRouter, Depends, HTTPException, Path, Query, Request, status
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from .. import notifications, schemas
from ..booking_limits import MAX_START_DATE, MIN_START_DATE
from ..booking_lock import booking_lock
from ..booking_rules import validate_service_matrix
from ..config import settings
from ..db import get_db
from ..deps import require_internal
from ..models import (
    Appointment,
    AppointmentStatus,
    ConsentLog,
    ConsentType,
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
    TelegramBinding,
)
from ..slots import (
    SlotGrid,
    generate_slot_grid,
    generate_slots,
    local_timezone,
    to_moscow,
    to_utc,
)

router = APIRouter(
    prefix="/public",
    tags=["public"],
    dependencies=[Depends(require_internal)],
)

DOCUMENT_VERSION = "demo-2026-12-13"
TELEGRAM_LINK_TTL = timedelta(minutes=30)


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
            status_code=422,
            detail="Service is not bookable online",
        )
    return service


def _day_bounds_utc(day: date_type) -> tuple[datetime, datetime]:
    start_local = datetime.combine(day, time.min, tzinfo=local_timezone())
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


def _schedule_inputs(
    db: Session, doctor: Doctor, day: date_type
) -> tuple[list[ScheduleTemplate], list[ScheduleException], list[Appointment]]:
    templates = list(
        db.scalars(
            sa.select(ScheduleTemplate).where(ScheduleTemplate.is_active.is_(True))
        )
    )
    exceptions = list(
        db.scalars(sa.select(ScheduleException).where(ScheduleException.date == day))
    )
    appointments = _day_appointments(db, doctor.id, day)
    return templates, exceptions, appointments


def _available_slots(
    db: Session, doctor: Doctor, service: Service, day: date_type, now: datetime
) -> list[datetime]:
    templates, exceptions, appointments = _schedule_inputs(db, doctor, day)
    return generate_slots(
        date=day,
        service=service,
        template=templates,
        exceptions=exceptions,
        appointments=appointments,
        now=now,
    )


def _slot_grid(
    db: Session, doctor: Doctor, service: Service, day: date_type, now: datetime
) -> SlotGrid:
    templates, exceptions, appointments = _schedule_inputs(db, doctor, day)
    return generate_slot_grid(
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


def _one_month_before(day: date_type) -> date_type:
    """Та же дата месяцем раньше; день прижимается к длине месяца."""
    year, month = day.year, day.month - 1
    if month == 0:
        year, month = year - 1, 12
    last_day = calendar.monthrange(year, month)[1]
    return date_type(year, month, min(day.day, last_day))


def _validate_patient(payload: schemas.AppointmentCreate, day: date_type) -> None:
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


def _request_metadata(request: Request) -> tuple[str | None, str | None]:
    # Next.js проксирует запрос server-side и передаёт настоящие IP/UA
    # браузера в доверенных заголовках. request.client — адрес прокси.
    client_host = request.headers.get("x-client-ip")
    if not client_host and request.client:
        client_host = request.client.host
    client_host = client_host.strip() if client_host else None

    ip_hash = None
    if client_host:
        salt = settings.jwt_secret
        ip_hash = hashlib.sha256(f"consent:{salt}:{client_host}".encode()).hexdigest()

    user_agent = request.headers.get("x-client-user-agent") or request.headers.get(
        "user-agent"
    )
    return ip_hash, user_agent[:500] if user_agent else None


def _record_consents(
    db: Session,
    appointment: Appointment,
    request: Request,
    *,
    reminders: bool,
    telegram: bool,
) -> None:
    """Пишет решения формы вместе с их значением.

    ПД обязательны (granted=True), напоминания и Telegram — выбор пациента.
    Строка с granted=False хранится, чтобы отказ был доказуемым.
    """
    ip_hash, user_agent = _request_metadata(request)
    db.add_all(
        [
            ConsentLog(
                appointment_id=appointment.id,
                consent_type=ConsentType.PD,
                granted=True,
                document_version=DOCUMENT_VERSION,
                ip_hash=ip_hash,
                user_agent=user_agent,
            ),
            ConsentLog(
                appointment_id=appointment.id,
                consent_type=ConsentType.REMINDERS,
                granted=reminders,
                document_version=DOCUMENT_VERSION,
                ip_hash=ip_hash,
                user_agent=user_agent,
            ),
            ConsentLog(
                appointment_id=appointment.id,
                consent_type=ConsentType.TELEGRAM,
                granted=telegram,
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
        price=appointment.price_at_booking,
        duration_min=appointment.duration_min_at_booking,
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


@router.get("/services", response_model=list[schemas.PublicService])
def list_services(db: Session = Depends(get_db)) -> list[schemas.PublicService]:
    """Активные услуги для формы записи.

    UI держится за стабильные id и slug: name, code и price могут
    меняться, ключ — нет. Категория приходит join-ом, порядок —
    category.sort_order, затем service.sort_order.
    """
    rows = db.execute(
        sa.select(Service, ServiceCategory)
        .join(ServiceCategory, ServiceCategory.id == Service.category_id)
        .where(Service.is_active.is_(True))
        .order_by(ServiceCategory.sort_order, Service.sort_order, Service.id)
    ).all()
    return [
        schemas.PublicService(
            id=service.id,
            slug=service.slug,
            code=service.code,
            name=service.name,
            price=float(service.price),
            duration_min=service.duration_min,
            is_bookable_online=service.is_bookable_online,
            category=schemas.PublicServiceCategory(
                slug=category.slug, name=category.name
            ),
            sort_order=service.sort_order,
        )
        for service, category in rows
    ]


@router.get("/content/{key}", response_model=schemas.ContentResponse)
def get_content(
    key: Annotated[
        str,
        Path(
            min_length=1,
            max_length=100,
            pattern=r"^[A-Za-z0-9._-]+$",
        ),
    ],
    db: Session = Depends(get_db),
) -> schemas.ContentResponse:
    """Блок контента страницы по стабильному ключу (например, ``home.hero``).

    ``updated_at`` отдаётся в поясе клиники: SQLite возвращает naive-UTC,
    ``to_moscow`` превращает его в aware-datetime с offset для UI.
    """
    content = db.get(SiteContent, key)
    if content is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Content not found"
        )
    return schemas.ContentResponse(
        key=content.key,
        value=content.value,
        updated_at=to_moscow(content.updated_at),
    )


@router.get("/slots", response_model=schemas.SlotList)
def list_slots(
    date: Annotated[date_type, Query(ge=MIN_START_DATE, le=MAX_START_DATE)],
    service_id: Annotated[int, Query(gt=0)],
    db: Session = Depends(get_db),
) -> schemas.SlotList:
    """Слоты дня в часовом поясе клиники (``settings.timezone``).

    ``slots`` — только свободные старты для совместимости; ``all_slots`` —
    вся сетка дня с доступностью и причиной, ``day_closed`` — закрыт ли день
    целиком. Длительность услуги влияет на сетку: 20-минутный повторный
    приём может начаться там, где 30-минутный уже пересекает обед или
    закрытие. Границы 1900–2100 не дают переполнить конверсию пояса
    (date.min/max).
    """
    service = _get_bookable_service(db, service_id)
    doctor = _get_doctor(db)
    now = datetime.now(timezone.utc)
    grid = _slot_grid(db, doctor, service, date, now)
    return schemas.SlotList(
        slots=[option.start_at for option in grid.options if option.available],
        all_slots=[
            schemas.SlotAvailability(
                start_at=option.start_at,
                available=option.available,
                reason=option.reason,
            )
            for option in grid.options
        ],
        day_closed=grid.day_closed,
    )


@router.post("/telegram/link", response_model=schemas.TelegramLinkResponse)
def create_telegram_link(
    payload: schemas.TelegramLinkRequest,
    request: Request,
    db: Session = Depends(get_db),
) -> schemas.TelegramLinkResponse:
    """Выдаёт одноразовый deep-link для привязки Telegram к телефону.

    В БД хранится только SHA-256 токена; сам токен уходит пациенту в
    ссылке ``https://t.me/<bot>?start=<token>`` и действует 30 минут.
    """
    if not payload.consent:
        raise HTTPException(
            status_code=422,
            detail="Telegram consent is required",
        )

    username = (settings.telegram_bot_username or "").strip().lstrip("@")
    if not settings.telegram_enabled or not username:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Telegram is not configured",
        )

    now = datetime.now(timezone.utc)
    expires_at = now + TELEGRAM_LINK_TTL
    token = secrets.token_hex(24)
    token_hash = hashlib.sha256(token.encode("utf-8")).hexdigest()
    ip_hash, user_agent = _request_metadata(request)

    binding = db.scalar(
        sa.select(TelegramBinding).where(TelegramBinding.phone == payload.phone)
    )
    if binding is None:
        binding = TelegramBinding(phone=payload.phone, is_active=False)
        db.add(binding)
    binding.token_hash = token_hash
    binding.token_expires_at = expires_at
    binding.consent_granted_at = now
    binding.consent_document_version = DOCUMENT_VERSION
    binding.consent_ip_hash = ip_hash
    binding.consent_user_agent = user_agent
    binding.updated_at = now
    db.commit()

    return schemas.TelegramLinkResponse(
        deep_link=f"https://t.me/{username}?start={token}",
        expires_at=to_moscow(expires_at),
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
            status_code=422,
            detail="Personal data consent is required",
        )

    service = _get_bookable_service(db, payload.service_id)
    doctor = _get_doctor(db)

    start_local = to_moscow(payload.start_at)
    start_utc = to_utc(payload.start_at)
    end_utc = start_utc + timedelta(minutes=service.duration_min)
    day = start_local.date()

    _validate_patient(payload, day)
    validate_service_matrix(
        service,
        patient_type=payload.patient_type,
        is_first_visit=payload.is_first_visit,
    )

    now = datetime.now(timezone.utc)
    slots = _available_slots(db, doctor, service, day, now)
    if start_local not in slots:
        if _has_overlap(db, doctor.id, start_utc, end_utc):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Slot is already booked",
            )
        raise HTTPException(
            status_code=422,
            detail="Slot is not available",
        )

    with booking_lock(doctor.id, day, start_utc):
        # Начинаем свежую транзакцию: SELECT до лока мог открыть snapshot
        # (SQLite держит его до конца транзакции) и скрыть чужой commit.
        # Revalidation и вставка выполняются уже в одной новой транзакции.
        db.rollback()
        end_utc = start_utc + timedelta(minutes=service.duration_min)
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
            price_at_booking=service.price,
            duration_min_at_booking=service.duration_min,
            status=AppointmentStatus.CONFIRMED,
            source="online",
        )
        db.add(appointment)
        try:
            db.flush()
            _record_consents(
                db,
                appointment,
                request,
                reminders=payload.consents.reminders,
                telegram=payload.consents.telegram,
            )
            db.add_all(
                notifications.plan_appointment_notifications(
                    appointment,
                    service.name,
                    telegram_consent=payload.consents.telegram,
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
    # Запланированные напоминания больше не актуальны: фиксируем отказ
    # от отправки в журнале, чтобы очередь не выглядела живой.
    db.execute(
        sa.update(NotificationLog)
        .where(
            NotificationLog.appointment_id == appointment.id,
            NotificationLog.kind.in_(
                [NotificationKind.REMINDER_24H, NotificationKind.REMINDER_1H]
            ),
            NotificationLog.status == NotificationStatus.PLANNED,
        )
        .values(status=NotificationStatus.SKIPPED)
    )
    db.commit()
    return schemas.CancelResponse(
        public_id=appointment.public_id, status=appointment.status
    )
