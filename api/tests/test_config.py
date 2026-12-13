import importlib

import pytest

from app.config import DEV_API_INTERNAL_TOKEN, DEV_JWT_SECRET, Settings

# Переменные, которые могут быть выставлены в оболочке разработчика:
# тесты конфигурации должны видеть только то, что выставили сами.
_ENV_KEYS = (
    "APP_ENV",
    "ENVIRONMENT",
    "DATABASE_URL",
    "API_INTERNAL_TOKEN",
    "JWT_SECRET",
    "DEMO_ADMIN_USERNAME",
    "DEMO_ADMIN_PASSWORD",
    "NOTIFICATIONS_ENABLED",
    "TIMEZONE",
)


@pytest.fixture()
def env(monkeypatch):
    for key in _ENV_KEYS:
        monkeypatch.delenv(key, raising=False)
    return monkeypatch


def test_database_url_normalizes_postgres_scheme(env):
    env.setenv("DATABASE_URL", "postgres://user:pass@localhost:5432/db")
    assert Settings().database_url == (
        "postgresql+psycopg://user:pass@localhost:5432/db"
    )


def test_database_url_normalizes_postgresql_scheme(env):
    env.setenv("DATABASE_URL", "postgresql://user:pass@localhost:5432/db")
    assert Settings().database_url == (
        "postgresql+psycopg://user:pass@localhost:5432/db"
    )


def test_database_url_keeps_explicit_driver(env):
    url = "postgresql+psycopg://user:pass@localhost:5432/db"
    env.setenv("DATABASE_URL", url)
    assert Settings().database_url == url


def test_missing_app_env_defaults_to_production_and_fails_closed(env):
    settings = Settings()

    assert settings.environment == "production"
    with pytest.raises(RuntimeError) as error:
        settings.validate_runtime()

    message = str(error.value)
    assert "DATABASE_URL" in message
    assert "API_INTERNAL_TOKEN" in message
    assert "JWT_SECRET" in message


def test_development_env_allows_local_defaults(env):
    env.setenv("APP_ENV", "development")

    settings = Settings()
    settings.validate_runtime()

    assert settings.database_url.startswith("sqlite")
    assert settings.api_internal_token == DEV_API_INTERNAL_TOKEN
    assert settings.jwt_secret == DEV_JWT_SECRET


def test_production_env_rejects_sqlite(env):
    env.setenv("APP_ENV", "production")
    env.setenv("DATABASE_URL", "sqlite+pysqlite:///./doctorlor.db")
    env.setenv("API_INTERNAL_TOKEN", "strong-internal-token")
    env.setenv("JWT_SECRET", "strong-jwt-secret")

    with pytest.raises(RuntimeError, match="DATABASE_URL"):
        Settings().validate_runtime()


def test_production_env_rejects_dev_tokens(env):
    env.setenv("APP_ENV", "production")
    env.setenv("DATABASE_URL", "postgresql+psycopg://user:pass@localhost:5432/db")
    env.setenv("API_INTERNAL_TOKEN", DEV_API_INTERNAL_TOKEN)
    env.setenv("JWT_SECRET", DEV_JWT_SECRET)

    with pytest.raises(RuntimeError) as error:
        Settings().validate_runtime()

    message = str(error.value)
    assert "API_INTERNAL_TOKEN" in message
    assert "JWT_SECRET" in message


def test_production_env_rejects_placeholder_tokens(env):
    env.setenv("APP_ENV", "production")
    env.setenv("DATABASE_URL", "postgresql+psycopg://user:pass@localhost:5432/db")
    env.setenv("API_INTERNAL_TOKEN", "change-me-internal-token")
    env.setenv("JWT_SECRET", "change-me-jwt-secret")

    with pytest.raises(RuntimeError, match="API_INTERNAL_TOKEN"):
        Settings().validate_runtime()


def test_production_env_accepts_secure_configuration(env):
    env.setenv("APP_ENV", "production")
    env.setenv("DATABASE_URL", "postgres://user:pass@localhost:5432/db")
    env.setenv("API_INTERNAL_TOKEN", "strong-internal-token")
    env.setenv("JWT_SECRET", "strong-jwt-secret")

    settings = Settings()
    settings.validate_runtime()

    assert settings.database_url == (
        "postgresql+psycopg://user:pass@localhost:5432/db"
    )


def test_app_startup_invokes_production_guard(monkeypatch):
    """Импорт app.main должен падать на плохой production-конфигурации."""
    import app.config
    import app.main

    try:
        with monkeypatch.context() as patched_env:
            patched_env.setenv("APP_ENV", "production")
            patched_env.setenv("DATABASE_URL", "sqlite+pysqlite:///./doctorlor.db")
            patched_env.setenv("API_INTERNAL_TOKEN", DEV_API_INTERNAL_TOKEN)
            patched_env.setenv("JWT_SECRET", DEV_JWT_SECRET)

            importlib.reload(app.config)
            with pytest.raises(RuntimeError, match="Invalid production configuration"):
                importlib.reload(app.main)
    finally:
        # Вернуть модули в test-окружение для остальных тестов.
        importlib.reload(app.config)
        importlib.reload(app.main)
