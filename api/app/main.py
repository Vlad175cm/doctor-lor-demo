from typing import Any

from fastapi import Depends, FastAPI, Request
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from .config import is_non_production_env, settings
from .db import get_db
from .routers.admin import router as admin_router
from .routers.admin_auth import router as admin_auth_router
from .routers.internal import router as internal_router
from .routers.public import router as public_router
from .routers.telegram import router as telegram_router

# Fail fast при старте: в production SQLite/dev-токены недопустимы.
settings.validate_runtime()


def docs_urls() -> dict[str, str | None]:
    """В production не публикуем схемы API: /docs, /redoc, /openapi.json.

    Публичный API всё равно закрыт внутренним токеном, но лишняя
    карта эндпоинтов облегчает разведку; в development и test она удобна.
    Любое значение APP_ENV, кроме development/test, считается production.
    """
    if not is_non_production_env(settings.environment):
        return {"docs_url": None, "redoc_url": None, "openapi_url": None}
    return {}


# Поля, значения которых нельзя возвращать в 422: пароль и ПДн пациента.
# FastAPI по умолчанию кладёт исходный input в detail, поэтому маскируем.
_SENSITIVE_FIELDS = frozenset(
    {
        "password",
        "patient_name",
        "patient_phone",
        "patient_email",
        "patient_birth_date",
        "guardian_name",
        "phone",
    }
)
_REDACTED = "[redacted]"


def _redact_input(value: Any) -> Any:
    if isinstance(value, dict):
        return {
            key: _REDACTED if key in _SENSITIVE_FIELDS else _redact_input(item)
            for key, item in value.items()
        }
    if isinstance(value, list):
        return [_redact_input(item) for item in value]
    return value


def _validation_error_detail(error: RequestValidationError) -> list[dict]:
    detail = []
    for item in error.errors():
        safe = dict(item)
        loc = safe.get("loc") or ()
        if loc and loc[-1] in _SENSITIVE_FIELDS:
            safe["input"] = _REDACTED
        elif "input" in safe:
            safe["input"] = _redact_input(safe["input"])
        detail.append(safe)
    return detail


async def _validation_exception_handler(
    request: Request, error: RequestValidationError
) -> JSONResponse:
    return JSONResponse(
        status_code=422,
        content={"detail": jsonable_encoder(_validation_error_detail(error))},
        headers={"Cache-Control": "no-store"},
    )


app = FastAPI(title="Doctor Lor API", version="0.1.0", **docs_urls())
app.add_exception_handler(
    RequestValidationError, _validation_exception_handler  # type: ignore[arg-type]
)
app.include_router(public_router)
app.include_router(internal_router)
app.include_router(telegram_router)
app.include_router(admin_auth_router)
app.include_router(admin_router)


@app.get("/health")
def health(db: Session = Depends(get_db)):
    try:
        db.execute(text("SELECT 1"))
    except SQLAlchemyError:
        return JSONResponse(
            status_code=503, content={"status": "degraded", "db": "error"}
        )
    return {"status": "ok", "db": "ok"}
