from sqlalchemy import create_engine, func, select
from sqlalchemy.orm import Session

import app.seed as seed_module
from app.config import settings
from app.db import Base
from app.models import (
    AdminUser,
    ScheduleTemplate,
    Service,
    ServiceCategory,
    SiteContent,
)
from app.seed import SERVICES, seed

ADMIN_PASSWORD = "test-admin-pass"


def _run_seed(engine) -> None:
    with Session(engine) as session:
        seed(session, ADMIN_PASSWORD)


def test_seed_requires_admin_password(monkeypatch, capsys):
    monkeypatch.setattr(settings, "demo_admin_password", "")

    try:
        seed_module.main()
    except SystemExit as error:
        assert error.code == 1
    else:  # pragma: no cover - защита от регрессии
        raise AssertionError("seed must exit non-zero without DEMO_ADMIN_PASSWORD")

    assert "DEMO_ADMIN_PASSWORD is not set" in capsys.readouterr().err


def test_seed_requires_existing_schema(monkeypatch, tmp_path, capsys):
    monkeypatch.setattr(settings, "demo_admin_password", ADMIN_PASSWORD)
    empty_engine = create_engine(f"sqlite+pysqlite:///{tmp_path / 'empty.db'}")
    monkeypatch.setattr(seed_module, "engine", empty_engine)

    try:
        seed_module.main()
    except SystemExit as error:
        assert error.code == 1
    else:  # pragma: no cover - защита от регрессии
        raise AssertionError("seed must exit non-zero without schema")

    assert "alembic upgrade head" in capsys.readouterr().err
    empty_engine.dispose()


def test_seed_requires_complete_schema(monkeypatch, tmp_path, capsys):
    """Частично созданная схема (только admin_users) не должна проходить seed."""
    monkeypatch.setattr(settings, "demo_admin_password", ADMIN_PASSWORD)
    partial_engine = create_engine(f"sqlite+pysqlite:///{tmp_path / 'partial.db'}")
    Base.metadata.tables["admin_users"].create(partial_engine)
    monkeypatch.setattr(seed_module, "engine", partial_engine)

    try:
        seed_module.main()
    except SystemExit as error:
        assert error.code == 1
    else:  # pragma: no cover - защита от регрессии
        raise AssertionError("seed must exit non-zero on a partial schema")

    error_output = capsys.readouterr().err
    assert "alembic upgrade head" in error_output
    assert "alembic_version" in error_output
    assert "services" in error_output
    partial_engine.dispose()


def test_seed_is_idempotent(engine):
    _run_seed(engine)
    _run_seed(engine)

    with Session(engine) as session:
        assert session.scalar(select(func.count()).select_from(ServiceCategory)) == 3
        assert session.scalar(select(func.count()).select_from(Service)) == 32
        assert (
            session.scalar(select(func.count()).select_from(ScheduleTemplate)) == 6
        )
        assert session.scalar(select(func.count()).select_from(SiteContent)) == 4
        assert session.scalar(select(func.count()).select_from(AdminUser)) == 1

        admin = session.scalar(
            select(AdminUser).where(AdminUser.username == settings.demo_admin_username)
        )
        assert admin is not None
        assert admin.password_hash.startswith("$argon2id$")

        seeded_services = session.scalars(
            select(Service).where(Service.seed_managed.is_(True))
        ).all()
        assert len(seeded_services) == 32

        duplicates = session.execute(
            select(Service.slug, func.count())
            .group_by(Service.slug)
            .having(func.count() > 1)
        ).all()
        assert duplicates == []


def test_seed_upserts_services_by_slug(engine):
    _run_seed(engine)

    with Session(engine) as session:
        service = session.scalar(
            select(Service).where(Service.slug == "consultation-child-primary")
        )
        assert service is not None
        service.name = "Переименованная услуга"
        session.commit()

    _run_seed(engine)

    with Session(engine) as session:
        renamed = session.scalar(
            select(Service).where(Service.slug == "consultation-child-primary")
        )
        assert renamed is not None
        assert renamed.name.startswith("Первичная консультация")
        assert renamed.seed_managed is True


def test_seed_keeps_admin_created_service(engine):
    _run_seed(engine)

    with Session(engine) as session:
        category = session.scalar(
            select(ServiceCategory).where(ServiceCategory.slug == "consultations")
        )
        session.add(
            Service(
                category_id=category.id,
                slug="admin-added-service",
                code="ADMIN.001",
                name="Услуга, добавленная в админке",
                price=1000,
            )
        )
        session.commit()

    _run_seed(engine)

    with Session(engine) as session:
        admin_service = session.scalar(
            select(Service).where(Service.slug == "admin-added-service")
        )
        assert admin_service is not None
        assert admin_service.seed_managed is False
        assert admin_service.is_active is True

        active = session.scalar(
            select(func.count())
            .select_from(Service)
            .where(Service.is_active.is_(True))
        )
        assert active == 33


def test_seed_deactivates_only_seeded_services_missing_from_price(
    engine, monkeypatch
):
    _run_seed(engine)

    kept_slug = SERVICES[0][1]
    removed_slug = SERVICES[1][1]
    monkeypatch.setattr(seed_module, "SERVICES", (SERVICES[0],))

    _run_seed(engine)

    with Session(engine) as session:
        kept = session.scalar(select(Service).where(Service.slug == kept_slug))
        removed = session.scalar(select(Service).where(Service.slug == removed_slug))
        assert kept is not None
        assert kept.is_active is True
        assert kept.seed_managed is True
        assert removed is not None
        assert removed.is_active is False
        assert removed.seed_managed is True
