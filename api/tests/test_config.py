import importlib

import pytest
from pydantic import ValidationError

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
    "TELEGRAM_ENABLED",
    "TELEGRAM_BOT_TOKEN",
    "TELEGRAM_BOT_USERNAME",
    "TELEGRAM_ADMIN_CHAT_ID",
    "TELEGRAM_WEBHOOK_SECRET",
    "CRON_SECRET",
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


def test_invalid_timezone_fails_at_settings_construction(env):
    """Опечатка в TIMEZONE должна падать на старте, а не 500 в каждом запросе."""
    env.setenv("TIMEZONE", "Europe/Moskow")

    with pytest.raises(ValidationError, match="Unknown TIMEZONE"):
        Settings()


def test_timezone_is_validated_outside_production_too(env):
    env.setenv("APP_ENV", "test")
    env.setenv("TIMEZONE", "Not/AZone")

    with pytest.raises(ValidationError, match="Unknown TIMEZONE"):
        Settings()


def test_telegram_settings_defaults(env):
    settings = Settings()

    assert settings.telegram_enabled is False
    assert settings.telegram_bot_token == ""
    assert settings.telegram_bot_username == ""
    assert settings.telegram_admin_chat_id is None
    assert settings.telegram_webhook_secret == ""
    assert settings.cron_secret == ""


def test_telegram_settings_read_from_env(env):
    env.setenv("APP_ENV", "test")
    env.setenv("TELEGRAM_ENABLED", "true")
    env.setenv("TELEGRAM_BOT_TOKEN", "123:token")
    env.setenv("TELEGRAM_BOT_USERNAME", "@doctorlorPZ_bot")
    env.setenv("TELEGRAM_ADMIN_CHAT_ID", "-5309809779")
    env.setenv("TELEGRAM_WEBHOOK_SECRET", "webhook-secret")
    env.setenv("CRON_SECRET", "cron-secret")

    settings = Settings()

    assert settings.telegram_enabled is True
    assert settings.telegram_bot_token == "123:token"
    assert settings.telegram_bot_username == "@doctorlorPZ_bot"
    assert settings.telegram_admin_chat_id == -5309809779
    assert settings.telegram_webhook_secret == "webhook-secret"
    assert settings.cron_secret == "cron-secret"


def test_empty_telegram_admin_chat_id_is_none(env):
    env.setenv("TELEGRAM_ADMIN_CHAT_ID", "")

    assert Settings().telegram_admin_chat_id is None


@pytest.mark.parametrize("environment", ["development", "test", "DEVELOPMENT"])
def test_development_and_test_env_allow_local_defaults(env, environment):
    env.setenv("APP_ENV", environment)

    settings = Settings()
    settings.validate_runtime()

    assert settings.environment == environment
    assert settings.database_url.startswith("sqlite")
    assert settings.api_internal_token == DEV_API_INTERNAL_TOKEN
    assert settings.jwt_secret == DEV_JWT_SECRET


@pytest.mark.parametrize(
    "environment",
    ["production", "prod", "staging", "Production", "typo", ""],
)
def test_any_other_environment_runs_production_guard(env, environment):
    """Fail closed: всё, кроме development/test, — production."""
    env.setenv("APP_ENV", environment)

    with pytest.raises(RuntimeError, match="Invalid production configuration"):
        Settings().validate_runtime()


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


def test_production_env_rejects_whitespace_padded_tokens(env):
    """Пробелы вокруг dev-токена не должны обходить production-guard."""
    env.setenv("APP_ENV", "production")
    env.setenv("DATABASE_URL", "postgresql+psycopg://user:pass@localhost:5432/db")
    env.setenv("API_INTERNAL_TOKEN", f"  {DEV_API_INTERNAL_TOKEN}  ")
    env.setenv("JWT_SECRET", f"\t{DEV_JWT_SECRET}\n")

    with pytest.raises(RuntimeError) as error:
        Settings().validate_runtime()

    message = str(error.value)
    assert "API_INTERNAL_TOKEN" in message
    assert "JWT_SECRET" in message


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


@pytest.mark.parametrize(
    "environment",
    ["production", "prod", "staging", "Production", "typo", ""],
)
def test_any_non_dev_env_disables_api_docs(monkeypatch, environment):
    import app.main as main_module

    monkeypatch.setattr(main_module.settings, "environment", environment)
    assert main_module.docs_urls() == {
        "docs_url": None,
        "redoc_url": None,
        "openapi_url": None,
    }


@pytest.mark.parametrize("environment", ["development", "test"])
def test_dev_env_enables_api_docs(monkeypatch, environment):
    import app.main as main_module

    monkeypatch.setattr(main_module.settings, "environment", environment)
    assert main_module.docs_urls() == {}
    assert main_module.app.docs_url == "/docs"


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
