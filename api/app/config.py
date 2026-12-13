from pydantic import AliasChoices, Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

DEV_API_INTERNAL_TOKEN = "dev-internal-token"
DEV_JWT_SECRET = "dev-jwt-secret"

# Значения из `.env.example`: они тоже считаются заглушками и не годятся
# для production.
_PLACEHOLDER_TOKENS = {
    "",
    "change-me-internal-token",
    "change-me-jwt-secret",
}


class Settings(BaseSettings):
    """Настройки API из переменных окружения.

    Fail closed: без явного `APP_ENV=development` окружение считается
    production, и `validate_runtime()` отвергает SQLite и dev-токены.
    Локальная разработка обязана явно выставить `APP_ENV=development`
    (см. `.env.example`).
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
    notifications_enabled: bool = False
    timezone: str = "Europe/Moscow"

    @field_validator("database_url")
    @classmethod
    def normalize_database_url(cls, value: str) -> str:
        """Приводим URL к драйверу psycopg, который установлен в образе."""
        if value.startswith("postgres://"):
            return "postgresql+psycopg://" + value[len("postgres://") :]
        if value.startswith("postgresql://"):
            return "postgresql+psycopg://" + value[len("postgresql://") :]
        return value

    def validate_runtime(self) -> None:
        """Fail fast при опасной production-конфигурации.

        В development и на локальном SQLite проверки не мешают. В production
        запрещены SQLite, пустые/dev-токены и значения-заглушки из примера.
        """
        if self.environment.strip().lower() != "production":
            return

        problems: list[str] = []
        if self.database_url.startswith("sqlite"):
            problems.append(
                "DATABASE_URL must point to PostgreSQL, not SQLite, in production"
            )
        if (
            not self.api_internal_token.strip()
            or self.api_internal_token in _PLACEHOLDER_TOKENS
            or self.api_internal_token == DEV_API_INTERNAL_TOKEN
        ):
            problems.append(
                "API_INTERNAL_TOKEN must be set to a strong non-default value"
            )
        if (
            not self.jwt_secret.strip()
            or self.jwt_secret in _PLACEHOLDER_TOKENS
            or self.jwt_secret == DEV_JWT_SECRET
        ):
            problems.append("JWT_SECRET must be set to a strong non-default value")

        if problems:
            raise RuntimeError(
                "Invalid production configuration: " + "; ".join(problems)
            )


settings = Settings()
