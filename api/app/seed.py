"""Идемпотентный seed демо-данных: врач, прайс, расписание, админ, контент.

Запуск: `python -m app.seed` из каталога `api/` после `alembic upgrade head`.
Секреты берутся только из env; `.env` модуль не читает.
`DEMO_ADMIN_PASSWORD` обязателен: фиксированного пароля в коде нет.
"""

from __future__ import annotations

import sys
from datetime import time
from decimal import Decimal

import sqlalchemy as sa
from pwdlib import PasswordHash
from sqlalchemy import select
from sqlalchemy.orm import Session

from .config import settings
from .db import Base, SessionLocal, engine
from .models import (
    AdminRole,
    AdminUser,
    Doctor,
    ScheduleTemplate,
    Service,
    ServiceCategory,
    SiteContent,
)

CATEGORIES: tuple[tuple[str, str, int], ...] = (
    ("consultations", "Консультации", 1),
    ("diagnostics", "Диагностика", 2),
    ("procedures", "Процедуры", 3),
)

# (category_slug, slug, code, name, price, duration_min, is_bookable_online)
# Названия и цены — из «Прайс 14.09.2026.doc» (приложение A опросника).
# Онлайн бронируются только консультации; длительности процедур — демо-заглушки.
# slug — стабильный ключ upsert: name можно менять, не создавая дубликат.
SERVICES: tuple[tuple[str, str, str, str, int, int, bool], ...] = (
    ("consultations", "consultation-child-primary", "B01.028.001", "Первичная консультация врача-оториноларинголога (детская)", 1200, 30, True),
    ("consultations", "consultation-adult-primary", "B01.028.001", "Первичная консультация врача-оториноларинголога (взрослая)", 1500, 30, True),
    ("consultations", "consultation-repeat", "B01.028.002", "Повторная консультация врача-оториноларинголога", 1000, 20, True),
    ("consultations", "consultation-audiologist", "B01.046.001", "Консультация врача-сурдолога", 2500, 30, False),
    ("diagnostics", "video-visualization-lor", "A03.08.004.003", "Видеовизуализация ЛОР-органов", 800, 30, False),
    ("diagnostics", "tympanometry", "A12.25.007", "Тимпанометрия", 700, 30, False),
    ("diagnostics", "fibroscopy", "A03.08.004.003", "Фиброскопия", 1000, 30, False),
    ("diagnostics", "strep-test", "—", "Стрептотест", 600, 15, False),
    ("procedures", "nasal-wash", "A11.08.021.001", "Промывание полости носа", 500, 30, False),
    ("procedures", "eustachian-catheterization-one", "A16.25.036", "Катетеризация устья слуховой трубы с одной стороны", 1500, 30, False),
    ("procedures", "eustachian-catheterization-both", "A16.25.036", "Катетеризация устья слуховой трубы с двух сторон", 2500, 30, False),
    ("procedures", "ear-canal-treatment", "A16.25.007", "Обработка наружного слухового прохода", 600, 30, False),
    ("procedures", "foreign-body-nose", "A16.08.011", "Удаление инородного тела из полости носа", 1000, 30, False),
    ("procedures", "foreign-body-oropharynx", "A16.08.007", "Удаление инородного тела из ротоглотки", 1000, 30, False),
    ("procedures", "foreign-body-laryngopharynx", "A16.08.007", "Удаление инородного тела из гортаноглотки", 1000, 30, False),
    ("procedures", "foreign-body-ear-canal", "A16.25.008", "Удаление инородного тела из наружного слухового прохода", 1000, 30, False),
    ("procedures", "earwax-removal-one", "A16.25.007", "Удаление серной пробки с одной стороны", 1000, 30, False),
    ("procedures", "earwax-removal-both", "A16.25.007", "Удаление серных пробок с двух сторон", 1500, 30, False),
    ("procedures", "tonsil-lacunae-wash", "A16.08.016", "Промывание лакун небных миндалин", 800, 30, False),
    ("procedures", "maxillary-sinus-puncture-one", "A11.08.004", "Пункция верхнечелюстной пазухи с одной стороны", 2500, 30, False),
    ("procedures", "yamik-procedure", "A16.08.023", "Процедура «ЯМИК»", 3500, 30, False),
    ("procedures", "cyst-opening", "A16.08.018", "Вскрытие кисты", 1000, 30, False),
    ("procedures", "paratonsillar-abscess-opening-one", "A16.08.012", "Вскрытие паратонзиллярного абсцесса с одной стороны", 2500, 45, False),
    ("procedures", "tympanic-membrane-paracentesis-one", "A16.25.016", "Парацентез барабанной перепонки с одной стороны", 1000, 30, False),
    ("procedures", "nasal-septum-vessel-coagulation", "A16.08.074", "Коагуляция сосудов перегородки носа", 2000, 30, False),
    ("procedures", "nosebleed-stopping", "A16.08.006", "Остановка носового кровотечения", 2500, 30, False),
    ("procedures", "hematoma-furuncle-opening", "A16.08.018", "Вскрытие гематомы, фурункула", 3000, 30, False),
    ("procedures", "nasal-bones-reposition", "A16.08.014", "Репозиция костей носа", 5000, 45, False),
    ("procedures", "nasal-synechiae-dissection", "A16.08.055", "Рассечение синехий полости носа", 8000, 60, False),
    ("procedures", "nose-wing-piercing", "A21.01.010", "Прокол крыла носа", 1500, 15, False),
    ("procedures", "earlobe-piercing", "A21.01.010", "Прокол мочек уха", 1500, 15, False),
    ("procedures", "cryotherapy", "A24.01.005.003", "Криотерапия", 1500, 30, False),
)

SCHEDULE: tuple[tuple[int, time, time], ...] = (
    (0, time(10, 0), time(19, 0)),
    (1, time(10, 0), time(19, 0)),
    (2, time(10, 0), time(19, 0)),
    (3, time(10, 0), time(19, 0)),
    (4, time(10, 0), time(19, 0)),
    (5, time(10, 0), time(16, 0)),
)
LUNCH_START = time(13, 0)
LUNCH_END = time(13, 15)

DOCTOR = {
    "full_name": "Лызлов Василий Михайлович",
    "slug": "lyzlov",
    "position": "Врач-оториноларинголог, сурдолог, директор кабинета",
    "bio": (
        "Врач-оториноларинголог. Ведёт приём с 2003 года. "
        "Основатель кабинета «Доктор ЛОР» в Переславле-Залесском."
    ),
    "education": (
        "Ярославская государственная медицинская академия, 1997–2003. "
        "Ординатура по оториноларингологии, 2003–2005."
    ),
    "experience": "Стаж 24 года",
    "photo_url": "/images/doctor.webp",
}

SITE_CONTENT: dict[str, dict] = {
    "home.hero": {
        "title": "ЛОР-кабинет в Переславле-Залесском",
        "subtitle": (
            "Консультации, диагностика и лечение заболеваний уха, горла и носа. "
            "Врач-оториноларинголог Лызлов Василий Михайлович."
        ),
        "primary_cta": "Записаться",
        "secondary_cta": "Позвонить",
    },
    "home.about": {
        "title": "О кабинете",
        "text": (
            "«Доктор ЛОР» — частный ЛОР-кабинет в Переславле-Залесском. "
            "Врач ведёт приём с 2003 года, кабинет работает с 2011 года. Врач принимает взрослых и детей с первого месяца жизни."
        ),
    },
    "contacts": {
        "address": (
            "152020, Ярославская обл., г. Переславль-Залесский, "
            "ул. Ростовская, д. 6"
        ),
        "phones": [
            "+7 (48535) 6-01-06",
            "+7 (901) 485-81-06",
            "+7 (905) 647-37-47",
        ],
        "email": "lyzlov_79@mail.ru",
        "hours": "пн–пт 10:00–19:00, сб 10:00–16:00, вс — выходной",
    },
    "legal.requisites": {
        "name": "ООО «Доктор ЛОР»",
        "inn": "7608018861",
        "kpp": "760801001",
        "ogrn": "1117608000730",
        "license": (
            "Л041-01132-76/00310404 от 12.12.2016, "
            "Департамент здравоохранения и фармации Ярославской области"
        ),
    },
}


def _find(session: Session, model: type, **lookup):
    return session.scalar(select(model).filter_by(**lookup))


def seed(session: Session, admin_password: str | None = None) -> dict[str, int | str]:
    """Создаёт или обновляет демо-данные. Возвращает сводку.

    Пароль админа приходит из env (или явного аргумента): фиксированного
    пароля нет. Вызывающий код отвечает за наличие схемы
    (alembic upgrade head).
    """
    password = (
        settings.demo_admin_password if admin_password is None else admin_password
    ) or ""
    if not password.strip():
        raise ValueError("DEMO_ADMIN_PASSWORD is required to seed the admin user")

    summary: dict[str, int | str] = {}

    doctor = _find(session, Doctor, slug=DOCTOR["slug"])
    if doctor is None:
        doctor = Doctor(**DOCTOR)
        session.add(doctor)
    for field, value in DOCTOR.items():
        setattr(doctor, field, value)
    doctor.is_active = True
    session.flush()

    categories: dict[str, ServiceCategory] = {}
    for slug, name, sort_order in CATEGORIES:
        category = _find(session, ServiceCategory, slug=slug)
        if category is None:
            category = ServiceCategory(slug=slug)
            session.add(category)
        category.name = name
        category.sort_order = sort_order
        categories[slug] = category
    session.flush()

    seeded_slugs: set[str] = set()
    for sort_order, (
        category_slug,
        slug,
        code,
        name,
        price,
        duration,
        online,
    ) in enumerate(SERVICES, start=1):
        seeded_slugs.add(slug)
        service = _find(session, Service, slug=slug)
        if service is None:
            service = Service(slug=slug)
            session.add(service)
        service.category_id = categories[category_slug].id
        service.code = code
        service.name = name
        service.price = Decimal(price)
        service.duration_min = duration
        service.is_bookable_online = online
        service.is_active = True
        service.seed_managed = True
        service.sort_order = sort_order

    # Услуги из прошлых версий прайса не удаляем (на них могут ссылаться
    # записи), а снимаем с публикации. Услуги, созданные вручную в админке
    # (seed_managed=False), seed не трогает.
    for service in session.scalars(
        select(Service).where(
            Service.seed_managed.is_(True),
            Service.slug.not_in(seeded_slugs),
        )
    ):
        service.is_active = False

    for weekday, start_time, end_time in SCHEDULE:
        template = _find(session, ScheduleTemplate, weekday=weekday)
        if template is None:
            template = ScheduleTemplate(weekday=weekday)
            session.add(template)
        template.start_time = start_time
        template.end_time = end_time
        template.lunch_start = LUNCH_START
        template.lunch_end = LUNCH_END
        template.is_active = True

    password_hash = PasswordHash.recommended().hash(password)
    admin = _find(session, AdminUser, username=settings.demo_admin_username)
    if admin is None:
        admin = AdminUser(
            username=settings.demo_admin_username,
            password_hash=password_hash,
            role=AdminRole.OWNER,
        )
        session.add(admin)
    else:
        admin.password_hash = password_hash
    admin.role = AdminRole.OWNER
    admin.is_active = True

    for key, value in SITE_CONTENT.items():
        content = _find(session, SiteContent, key=key)
        if content is None:
            content = SiteContent(key=key)
            session.add(content)
        content.value = value

    session.commit()

    summary["admin"] = settings.demo_admin_username
    summary["categories"] = len(CATEGORIES)
    summary["services"] = len(SERVICES)
    summary["schedule_days"] = len(SCHEDULE)
    summary["site_content"] = len(SITE_CONTENT)
    return summary


REQUIRED_TABLES = frozenset(Base.metadata.tables)


def _require_schema() -> None:
    """Seed не создаёт таблицы: схема обязана приходить из миграций.

    Проверяем не только `admin_users`, но и `alembic_version` со всеми
    таблицами моделей: частично созданная схема не должна проходить seed.
    """
    inspector = sa.inspect(engine)
    existing = set(inspector.get_table_names())
    missing = sorted(REQUIRED_TABLES - existing)

    revision: str | None = None
    if "alembic_version" in existing:
        with engine.connect() as connection:
            revision = connection.execute(
                sa.text("SELECT version_num FROM alembic_version")
            ).scalar()
    if not revision:
        missing.insert(0, "alembic_version")

    if missing:
        print(
            "error: database schema is missing or not migrated: "
            + ", ".join(missing)
            + ". Run `alembic upgrade head` before `python -m app.seed`.",
            file=sys.stderr,
        )
        raise SystemExit(1)


def main() -> None:
    try:
        settings.validate_runtime()
    except RuntimeError as error:
        print(f"error: {error}", file=sys.stderr)
        raise SystemExit(1) from None

    admin_password = (settings.demo_admin_password or "").strip()
    if not admin_password:
        print(
            "error: DEMO_ADMIN_PASSWORD is not set. "
            "Export it before running `python -m app.seed`.",
            file=sys.stderr,
        )
        raise SystemExit(1)

    _require_schema()
    with SessionLocal() as session:
        summary = seed(session, admin_password)

    print(
        "seeded "
        + " ".join(
            f"{key}={value}" for key, value in summary.items() if key != "admin"
        )
        + f" admin={summary['admin']}"
    )
    print("seeded")


if __name__ == "__main__":
    main()
