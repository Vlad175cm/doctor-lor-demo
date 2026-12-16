import os

# Должно стоять до импорта app.*: Settings по умолчанию fail closed в production
# и без APP_ENV=test импорт app.main упал бы на production-guard.
os.environ["APP_ENV"] = "test"
os.environ.pop("ENVIRONMENT", None)
# Внешнее окружение не должно менять пояс клиники (смещения слотов)
# и подключать тесты к чужой/рабочей БД.
os.environ["TIMEZONE"] = "Europe/Moscow"
os.environ["DATABASE_URL"] = "sqlite+pysqlite:///:memory:"

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import create_engine  # noqa: E402
from sqlalchemy.orm import sessionmaker  # noqa: E402
from sqlalchemy.pool import StaticPool  # noqa: E402

from app import models  # noqa: E402,F401 — регистрирует таблицы в Base.metadata
from app.db import Base, get_db  # noqa: E402
from app.main import app  # noqa: E402
from app.seed import seed  # noqa: E402


@pytest.fixture(autouse=True)
def _reset_telegram_start_rate_limit():
    """In-memory /start rate limit не должен протекать между тестами."""
    from app.routers import telegram as telegram_router

    telegram_router.reset_start_rate_limit()
    yield
    telegram_router.reset_start_rate_limit()


@pytest.fixture()
def engine():
    """Изолированная SQLite-база в памяти на каждый тест."""
    test_engine = create_engine(
        "sqlite+pysqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(test_engine)
    yield test_engine
    Base.metadata.drop_all(test_engine)
    test_engine.dispose()


@pytest.fixture()
def db_session(engine):
    testing_session = sessionmaker(
        bind=engine, autoflush=False, expire_on_commit=False
    )
    with testing_session() as session:
        yield session
        session.rollback()


@pytest.fixture()
def client(db_session):
    def override_get_db():
        yield db_session

    app.dependency_overrides[get_db] = override_get_db
    with TestClient(app) as test_client:
        yield test_client
    app.dependency_overrides.clear()


@pytest.fixture()
def seeded(db_session):
    return seed(db_session, "test-admin-pass")
