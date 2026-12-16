"""Реальный прогон миграций Alembic на файловой SQLite.

`create_all` не ловит ошибки batch-миграций: на заполненной SQLite
`batch_alter_table` пересоздаёт таблицу и копирует только уже существующие
колонки. Поэтому здесь поднимаем 0001, вставляем данные, затем 0002 и
проверяем значения, NOT NULL и уникальность даты исключения.
"""

from __future__ import annotations

from datetime import date
from decimal import Decimal
from pathlib import Path

import pytest
import sqlalchemy as sa
from alembic import command
from alembic.config import Config
from sqlalchemy.exc import IntegrityError

import app.config as config_module

API_DIR = Path(__file__).resolve().parents[1]


def _alembic_config(database_url: str) -> Config:
    config = Config(str(API_DIR / "alembic.ini"))
    # Не зависим от cwd: pytest можно запускать и из корня, и из api/.
    config.set_main_option("script_location", str(API_DIR / "alembic"))
    config.set_main_option("prepend_sys_path", str(API_DIR))
    # Явный разделитель убирает DeprecationWarning Alembic про legacy split.
    config.set_main_option("path_separator", "os")
    # env.py переопределяет URL из app.config.settings; выставляем и здесь,
    # чтобы конфиг был самодостаточным для ручного запуска.
    config.set_main_option("sqlalchemy.url", database_url.replace("%", "%%"))
    return config


@pytest.fixture()
def migrated_db(tmp_path, monkeypatch):
    db_path = tmp_path / "migration.db"
    database_url = f"sqlite+pysqlite:///{db_path}"

    # Настоящий файл, а не in-memory: batch-миграция должна видеть данные
    # в отдельном соединении между шагами.
    # Патчим текущий объект из app.config: тест конфигурации может
    # перезагрузить модуль, и env.py должен увидеть именно этот URL.
    monkeypatch.setattr(config_module.settings, "database_url", database_url)
    monkeypatch.setenv("DATABASE_URL", database_url)

    config = _alembic_config(database_url)
    command.upgrade(config, "0001")

    engine = sa.create_engine(database_url)
    try:
        yield db_path, config, engine
    finally:
        engine.dispose()


def _seed_0001(engine: sa.Engine) -> None:
    with engine.begin() as connection:
        connection.execute(
            sa.text(
                """
                INSERT INTO doctors (id, full_name, slug, position, is_active)
                VALUES (1, 'Тест Врач', 'test-doctor', 'ЛОР', 1)
                """
            )
        )
        connection.execute(
            sa.text(
                """
                INSERT INTO service_categories (id, name, slug, sort_order)
                VALUES (1, 'Консультации', 'test-category', 0)
                """
            )
        )
        connection.execute(
            sa.text(
                """
                INSERT INTO services (
                    id, category_id, slug, code, name, price, duration_min,
                    is_bookable_online, is_active, seed_managed, sort_order
                ) VALUES (1, 1, 'test-service', 'TEST.001', 'Консультация',
                          1500.00, 30, 1, 1, 1, 0)
                """
            )
        )
        # service_id=999: услуга отсутствует, fallback миграции должен дать 0.
        connection.execute(
            sa.text(
                """
                INSERT INTO appointments (
                    id, public_id, doctor_id, service_id, patient_name,
                    patient_phone, patient_type, is_first_visit, start_at,
                    end_at, status, source, created_at, updated_at
                ) VALUES
                    (1, '11111111111111111111111111111111', 1, 1, 'Пациент',
                     '+79000000000', 'adult', 1, '2026-12-20 10:00:00',
                     '2026-12-20 10:30:00', 'confirmed', 'online',
                     '2026-12-13 10:00:00', '2026-12-13 10:00:00'),
                    (2, '22222222222222222222222222222222', 1, 999, 'Пациент',
                     '+79000000001', 'adult', 1, '2026-12-20 12:00:00',
                     '2026-12-20 12:30:00', 'confirmed', 'online',
                     '2026-12-13 10:00:00', '2026-12-13 10:00:00')
                """
            )
        )
        connection.execute(
            sa.text(
                """
                INSERT INTO consent_logs (
                    id, appointment_id, consent_type, document_version,
                    accepted_at
                ) VALUES
                    (1, 1, 'pd', 'v1', '2026-12-13 10:00:00'),
                    (2, 1, 'reminders', 'v1', '2026-12-13 10:00:00')
                """
            )
        )
        # Дубликат даты: 0002 должна оставить закрытую строку (id=1).
        # На второй дате закрытая строка имеет больший id: survivor — id=5,
        # потому что закрытый день важнее открытого.
        connection.execute(
            sa.text(
                """
                INSERT INTO schedule_exceptions (id, date, is_closed, reason)
                VALUES
                    (1, '2026-12-25', 1, 'дубликат, остаётся'),
                    (2, '2026-12-25', 0, 'дубликат, удаляется'),
                    (3, '2026-12-26', 1, 'уникальная дата'),
                    (4, '2026-12-27', 0, 'открытый дубликат, удаляется'),
                    (5, '2026-12-27', 1, 'закрытый дубликат, остаётся')
                """
            )
        )


def _insert_appointment(
    connection: sa.Connection,
    *,
    appointment_id: int,
    public_id: str,
    status: str,
    start_at: str,
    end_at: str,
) -> None:
    connection.execute(
        sa.text(
            """
            INSERT INTO appointments (
                id, public_id, doctor_id, service_id, patient_name,
                patient_phone, patient_type, is_first_visit, start_at,
                end_at, status, source, created_at, updated_at,
                price_at_booking, duration_min_at_booking
            ) VALUES (
                :appointment_id, :public_id, 1, 1, 'Пациент',
                '+79000000000', 'adult', 1, :start_at, :end_at, :status,
                'online', '2029-12-01 10:00:00', '2029-12-01 10:00:00',
                1500.00, 30
            )
            """
        ),
        {
            "appointment_id": appointment_id,
            "public_id": public_id,
            "status": status,
            "start_at": start_at,
            "end_at": end_at,
        },
    )


def test_0002_upgrades_populated_sqlite(migrated_db):
    _, config, engine = migrated_db
    _seed_0001(engine)

    command.upgrade(config, "0002")

    inspector = sa.inspect(engine)
    appointment_columns = {
        column["name"]: column for column in inspector.get_columns("appointments")
    }
    consent_columns = {
        column["name"]: column for column in inspector.get_columns("consent_logs")
    }
    assert appointment_columns["price_at_booking"]["nullable"] is False
    assert appointment_columns["duration_min_at_booking"]["nullable"] is False
    assert consent_columns["granted"]["nullable"] is False

    unique_constraints = {
        constraint["name"]
        for constraint in inspector.get_unique_constraints("schedule_exceptions")
    }
    assert "uq_schedule_exceptions_date" in unique_constraints

    metadata = sa.MetaData()
    appointments = sa.Table("appointments", metadata, autoload_with=engine)
    consent_logs = sa.Table("consent_logs", metadata, autoload_with=engine)
    schedule_exceptions = sa.Table(
        "schedule_exceptions", metadata, autoload_with=engine
    )

    with engine.connect() as connection:
        rows = connection.execute(
            sa.select(appointments).order_by(appointments.c.id)
        ).mappings().all()
        consents = connection.execute(
            sa.select(consent_logs).order_by(consent_logs.c.id)
        ).mappings().all()
        exceptions = connection.execute(
            sa.select(schedule_exceptions.c.id, schedule_exceptions.c.date)
            .order_by(schedule_exceptions.c.id)
        ).all()

    assert rows[0]["price_at_booking"] == Decimal("1500.00")
    assert rows[0]["duration_min_at_booking"] == 30
    # Услуга не найдена — старые записи не должны падать на NOT NULL.
    assert rows[1]["price_at_booking"] == Decimal("0.00")
    assert rows[1]["duration_min_at_booking"] == 0

    # Раньше строка означала согласие: существующие строки получили True.
    assert [row["granted"] for row in consents] == [True, True]

    # Дубликаты дат удалены: закрытая строка важнее открытой, иначе min(id).
    assert exceptions == [
        (1, date(2026, 12, 25)),
        (3, date(2026, 12, 26)),
        (5, date(2026, 12, 27)),
    ]

    with pytest.raises(IntegrityError):
        with engine.begin() as connection:
            connection.execute(
                sa.insert(schedule_exceptions).values(
                    id=6, date=date(2026, 12, 25), is_closed=False
                )
            )


def test_alembic_check_is_clean_at_head(migrated_db):
    """`alembic check`: модели и миграции совпадают после upgrade head."""
    _, config, engine = migrated_db
    _seed_0001(engine)

    command.upgrade(config, "head")

    command.check(config)


def test_0002_keeps_partial_unique_index_on_appointments(migrated_db):
    """0002 пересобирает appointments, но partial unique index должен выжить."""
    _, config, engine = migrated_db
    _seed_0001(engine)

    command.upgrade(config, "0002")

    inspector = sa.inspect(engine)
    indexes = {
        index["name"]: index for index in inspector.get_indexes("appointments")
    }
    partial = indexes["uq_appointments_doctor_start_active"]
    assert partial["column_names"] == ["doctor_id", "start_at"]
    assert partial["unique"]
    predicate = partial["dialect_options"]["sqlite_where"]
    assert str(predicate) == "status <> 'cancelled'"

    # Отменённая запись слот не держит: подтверждённая на тот же старт
    # вставляется, а вторая подтверждённая — уже нет.
    start_at = "2030-01-15 10:00:00"
    end_at = "2030-01-15 10:30:00"
    with engine.begin() as connection:
        _insert_appointment(
            connection,
            appointment_id=10,
            public_id="a" * 32,
            status="cancelled",
            start_at=start_at,
            end_at=end_at,
        )
        _insert_appointment(
            connection,
            appointment_id=11,
            public_id="b" * 32,
            status="confirmed",
            start_at=start_at,
            end_at=end_at,
        )

    with pytest.raises(IntegrityError):
        with engine.begin() as connection:
            _insert_appointment(
                connection,
                appointment_id=12,
                public_id="c" * 32,
                status="confirmed",
                start_at=start_at,
                end_at=end_at,
            )


def test_0002_downgrade_removes_columns_and_constraint(migrated_db):
    """downgrade до 0001 убирает новые колонки и unique, re-upgrade работает."""
    _, config, engine = migrated_db
    _seed_0001(engine)

    command.upgrade(config, "0002")
    command.downgrade(config, "0001")

    inspector = sa.inspect(engine)
    appointment_columns = {
        column["name"] for column in inspector.get_columns("appointments")
    }
    consent_columns = {
        column["name"] for column in inspector.get_columns("consent_logs")
    }
    schedule_constraints = {
        constraint["name"]
        for constraint in inspector.get_unique_constraints("schedule_exceptions")
    }
    assert "price_at_booking" not in appointment_columns
    assert "duration_min_at_booking" not in appointment_columns
    assert "granted" not in consent_columns
    assert "uq_schedule_exceptions_date" not in schedule_constraints

    command.upgrade(config, "0002")

    inspector = sa.inspect(engine)
    appointment_columns = {
        column["name"] for column in inspector.get_columns("appointments")
    }
    consent_columns = {
        column["name"] for column in inspector.get_columns("consent_logs")
    }
    schedule_constraints = {
        constraint["name"]
        for constraint in inspector.get_unique_constraints("schedule_exceptions")
    }
    assert "price_at_booking" in appointment_columns
    assert "duration_min_at_booking" in appointment_columns
    assert "granted" in consent_columns
    assert "uq_schedule_exceptions_date" in schedule_constraints


def _insert_old_notification_log(engine: sa.Engine) -> None:
    with engine.begin() as connection:
        connection.execute(
            sa.text(
                """
                INSERT INTO notification_logs (
                    id, appointment_id, channel, kind, status,
                    scheduled_at, payload_preview, created_at
                ) VALUES (
                    1, 1, 'sms', 'confirmation', 'mock_planned',
                    '2026-12-20 10:00:00', 'старый mock', '2026-12-13 10:00:00'
                )
                """
            )
        )


def _insert_new_telegram_rows(engine: sa.Engine) -> None:
    with engine.begin() as connection:
        connection.execute(
            sa.text(
                """
                INSERT INTO consent_logs (
                    id, appointment_id, consent_type, granted,
                    document_version, accepted_at
                ) VALUES (
                    3, 1, 'telegram', 1, 'v2', '2026-12-16 10:00:00'
                )
                """
            )
        )
        for row_id, status_value in enumerate(
            ("planned", "sending", "sent", "failed"), start=2
        ):
            connection.execute(
                sa.text(
                    """
                    INSERT INTO notification_logs (
                        id, appointment_id, channel, kind, status,
                        scheduled_at, payload_preview, created_at,
                        recipient_chat_id, attempts, provider_message_id
                    ) VALUES (
                        :id, 1, 'telegram', 'admin_new_booking', :status,
                        '2026-12-20 10:00:00', 'Новая запись: тест',
                        '2026-12-16 10:00:00', -5309809779, 0, NULL
                    )
                    """
                ),
                {"id": row_id, "status": status_value},
            )
        connection.execute(
            sa.text(
                """
                INSERT INTO telegram_bindings (
                    id, phone, chat_id, is_active, token_hash,
                    token_expires_at, consent_granted_at,
                    consent_document_version, consent_ip_hash,
                    consent_user_agent, created_at, updated_at
                ) VALUES (
                    1, '+79001234567', 555, 1, :token_hash,
                    '2026-12-16 12:00:00', '2026-12-16 10:00:00',
                    'v2', 'ip-hash', 'ua', '2026-12-16 10:00:00',
                    '2026-12-16 10:00:00'
                )
                """
            ),
            {"token_hash": "a" * 64},
        )


def test_0003_upgrades_populated_sqlite_and_checks(migrated_db):
    _, config, engine = migrated_db
    _seed_0001(engine)
    command.upgrade(config, "0002")
    _insert_old_notification_log(engine)

    command.upgrade(config, "0003")

    inspector = sa.inspect(engine)
    tables = set(inspector.get_table_names())
    assert "telegram_bindings" in tables

    notification_columns = {
        column["name"] for column in inspector.get_columns("notification_logs")
    }
    assert {
        "recipient_chat_id",
        "sent_at",
        "failed_at",
        "locked_at",
        "attempts",
        "provider_message_id",
        "error",
    } <= notification_columns
    attempts_column = next(
        column
        for column in inspector.get_columns("notification_logs")
        if column["name"] == "attempts"
    )
    assert attempts_column["nullable"] is False

    indexes = {
        index["name"]: index
        for index in inspector.get_indexes("notification_logs")
    }
    assert indexes["ix_notification_logs_status_scheduled_at"]["column_names"] == [
        "status",
        "scheduled_at",
    ]
    assert "ix_notification_logs_appointment_id" in indexes

    binding_uniques = {
        tuple(constraint["column_names"])
        for constraint in inspector.get_unique_constraints("telegram_bindings")
    }
    assert ("phone",) in binding_uniques
    assert ("token_hash",) in binding_uniques
    binding_indexes = {
        index["name"]
        for index in inspector.get_indexes("telegram_bindings")
    }
    assert "ix_telegram_bindings_chat_id" in binding_indexes

    with engine.connect() as connection:
        old_row = connection.execute(
            sa.text(
                """
                SELECT channel, kind, status, payload_preview, attempts,
                       recipient_chat_id, sent_at, failed_at, locked_at,
                       provider_message_id, error
                FROM notification_logs WHERE id = 1
                """
            )
        ).mappings().one()
    assert old_row["channel"] == "sms"
    assert old_row["kind"] == "confirmation"
    assert old_row["status"] == "mock_planned"
    assert old_row["payload_preview"] == "старый mock"
    assert old_row["attempts"] == 0
    assert old_row["recipient_chat_id"] is None
    assert old_row["sent_at"] is None
    assert old_row["failed_at"] is None
    assert old_row["locked_at"] is None
    assert old_row["provider_message_id"] is None
    assert old_row["error"] is None

    _insert_new_telegram_rows(engine)

    binding_columns = {
        column["name"] for column in inspector.get_columns("telegram_bindings")
    }
    assert {
        "phone",
        "chat_id",
        "is_active",
        "token_hash",
        "token_expires_at",
        "consent_granted_at",
        "consent_document_version",
        "consent_ip_hash",
        "consent_user_agent",
        "created_at",
        "updated_at",
    } <= binding_columns

    with pytest.raises(IntegrityError):
        with engine.begin() as connection:
            connection.execute(
                sa.text(
                    """
                    INSERT INTO notification_logs (
                        id, appointment_id, channel, kind, status, created_at
                    ) VALUES (
                        100, 1, 'push', 'confirmation', 'planned',
                        '2026-12-16 10:00:00'
                    )
                    """
                )
            )
    with pytest.raises(IntegrityError):
        with engine.begin() as connection:
            connection.execute(
                sa.text(
                    """
                    INSERT INTO consent_logs (
                        id, appointment_id, consent_type, granted,
                        document_version, accepted_at
                    ) VALUES (
                        100, 1, 'marketing', 1, 'v2',
                        '2026-12-16 10:00:00'
                    )
                    """
                )
            )
    with pytest.raises(IntegrityError):
        with engine.begin() as connection:
            connection.execute(
                sa.text(
                    """
                    INSERT INTO telegram_bindings (
                        id, phone, is_active, consent_granted_at,
                        consent_document_version, created_at, updated_at
                    ) VALUES (
                        2, '+79001234567', 0, '2026-12-16 10:00:00',
                        'v2', '2026-12-16 10:00:00', '2026-12-16 10:00:00'
                    )
                    """
                )
            )

    command.check(config)


def test_0003_downgrade_restores_0002_constraints(migrated_db):
    _, config, engine = migrated_db
    _seed_0001(engine)
    command.upgrade(config, "0002")
    _insert_old_notification_log(engine)
    command.upgrade(config, "0003")
    _insert_new_telegram_rows(engine)

    command.downgrade(config, "0002")

    inspector = sa.inspect(engine)
    assert "telegram_bindings" not in set(inspector.get_table_names())
    notification_columns = {
        column["name"] for column in inspector.get_columns("notification_logs")
    }
    assert not {
        "recipient_chat_id",
        "sent_at",
        "failed_at",
        "locked_at",
        "attempts",
        "provider_message_id",
        "error",
    } & notification_columns
    indexes = {
        index["name"] for index in inspector.get_indexes("notification_logs")
    }
    assert "ix_notification_logs_status_scheduled_at" not in indexes
    assert "ix_notification_logs_appointment_id" in indexes

    with engine.connect() as connection:
        logs = connection.execute(
            sa.text("SELECT id, channel, status FROM notification_logs")
        ).all()
        consents = connection.execute(
            sa.text("SELECT id, consent_type FROM consent_logs ORDER BY id")
        ).all()
    assert [tuple(row) for row in logs] == [(1, "sms", "mock_planned")]
    assert [tuple(row) for row in consents] == [
        (1, "pd"),
        (2, "reminders"),
    ]

    # Старые значения снова проходят CHECK, новые — отвергаются.
    with engine.begin() as connection:
        connection.execute(
            sa.text(
                """
                INSERT INTO notification_logs (
                    id, appointment_id, channel, kind, status, created_at
                ) VALUES (
                    2, 1, 'max', 'reminder_1h', 'skipped',
                    '2026-12-16 10:00:00'
                )
                """
            )
        )
    with pytest.raises(IntegrityError):
        with engine.begin() as connection:
            connection.execute(
                sa.text(
                    """
                    INSERT INTO notification_logs (
                        id, appointment_id, channel, kind, status, created_at
                    ) VALUES (
                        3, 1, 'telegram', 'confirmation', 'planned',
                        '2026-12-16 10:00:00'
                    )
                    """
                )
            )
    with pytest.raises(IntegrityError):
        with engine.begin() as connection:
            connection.execute(
                sa.text(
                    """
                    INSERT INTO consent_logs (
                        id, appointment_id, consent_type, granted,
                        document_version, accepted_at
                    ) VALUES (
                        4, 1, 'telegram', 1, 'v2',
                        '2026-12-16 10:00:00'
                    )
                    """
                )
            )

    command.upgrade(config, "head")
    command.check(config)
