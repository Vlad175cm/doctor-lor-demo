from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import AliasChoices, Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

DEV_API_INTERNAL_TOKEN = "dev-internal-token"
DEV_JWT_SECRET = "dev-jwt-secret"

# Только эти значения отключают production-guard. Всё остальное —
# production, prod, staging, опечатка — считается production (fail closed).
NON_PRODUCTION_ENVIRONMENTS = frozenset({"development", "test"})

# Значения из `.env.example`: они тоже считаются заглушками и не годятся
# для production.
_PLACEHOLDER_TOKENS = {
    "",
    "change-me-internal-token",
    "change-me-jwt-secret",
}


def is_non_production_env(environment: str) -> bool:
    """True только для явных development/test; остальное — production."""
    return environment.strip().lower() in NON_PRODUCTION_ENVIRONMENTS


class Settings(BaseSettings):
    """Настройки API из переменных окружения.

    Fail closed: только явные `APP_ENV=development` и `APP_ENV=test`
    считаются не-production. Любое другое значение (включая production,
    prod, staging и опечатки) проходит production-guard, который отвергает
    SQLite и dev-токены. Локальная разработка обязана явно выставить
    `APP_ENV=development` (см. `.env.example`).
    """

    model_config = SettingsConfigDict(
        env_file=None,
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
        populate_by_name=True,
    )

    # Fail closed: забытый APP_ENV = production, а не development.
    environment: str = Field(
        default="production",
        validation_alias=AliasChoices("APP_ENV", "ENVIRONMENT"),
    )
    database_url: str = "sqlite+pysqlite:///./doctorlor.db"
    api_internal_token: str = DEV_API_INTERNAL_TOKEN
    jwt_secret: str = DEV_JWT_SECRET
    demo_admin_username: str = "lyzlov"
    demo_admin_password: str = ""
    # Legacy-флаг mock-уведомлений: оставлен для совместимости env,
    # новая отправка управляется только TELEGRAM_ENABLED.
    notifications_enabled: bool = False
    telegram_enabled: bool = False
    telegram_bot_token: str = ""
    telegram_bot_username: str = ""
    telegram_admin_chat_id: int | None = None
    telegram_webhook_secret: str = ""
    cron_secret: str = ""
    timezone: str = "Europe/Moscow"

    @field_validator("telegram_admin_chat_id", mode="before")
    @classmethod
    def empty_chat_id_to_none(cls, value: object) -> object:
        if isinstance(value, str) and not value.strip():
            return None
        return value

    @field_validator("database_url")
    @classmethod
    def normalize_database_url(cls, value: str) -> str:
        """Приводим URL к драйверу psycopg, который установлен в образе."""
        if value.startswith("postgres://"):
            return "postgresql+psycopg://" + value[len("postgres://") :]
        if value.startswith("postgresql://"):
            return "postgresql+psycopg://" + value[len("postgresql://") :]
        return value

    @field_validator("timezone")
    @classmethod
    def validate_timezone(cls, value: str) -> str:
        """Опечатка в TIMEZONE должна падать на старте, а не в каждом запросе.

        `ZoneInfo` проверяется всегда, независимо от окружения: иначе
        неизвестное имя базы часовых поясов даёт 500 только при генерации
        слотов.
        """
        normalized = value.strip()
        if not normalized:
            raise ValueError("TIMEZONE must not be empty")
        try:
            ZoneInfo(normalized)
        except (ZoneInfoNotFoundError, ValueError) as exc:
            raise ValueError(f"Unknown TIMEZONE: {value!r}") from exc
        return normalized

    def validate_runtime(self) -> None:
        """Fail fast при опасной production-конфигурации.

        В development и test проверки не мешают. Любое другое значение
        окружения (production, prod, staging, опечатка) считается
        production: запрещены SQLite, пустые/dev-токены и значения-заглушки
        из примера.
        """
        if is_non_production_env(self.environment):
            return

        problems: list[str] = []
        if self.database_url.startswith("sqlite"):
            problems.append(
                "DATABASE_URL must point to PostgreSQL, not SQLite, in production"
            )
        # Сравниваем значения без пробелов: " dev-token " иначе обходит guard.
        api_internal_token = self.api_internal_token.strip()
        jwt_secret = self.jwt_secret.strip()
        if (
            not api_internal_token
            or api_internal_token in _PLACEHOLDER_TOKENS
            or api_internal_token == DEV_API_INTERNAL_TOKEN
        ):
            problems.append(
                "API_INTERNAL_TOKEN must be set to a strong non-default value"
            )
        if (
            not jwt_secret
            or jwt_secret in _PLACEHOLDER_TOKENS
            or jwt_secret == DEV_JWT_SECRET
        ):
            problems.append("JWT_SECRET must be set to a strong non-default value")

        if problems:
            raise RuntimeError(
                "Invalid production configuration: " + "; ".join(problems)
            )


settings = Settings()
