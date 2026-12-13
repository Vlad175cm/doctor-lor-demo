"""FastAPI-зависимости.

Здесь только ``require_internal``: Task 5 добавит сюда административные
зависимости (JWT и роли). Публичный API закрыт внутренним токеном,
потому что браузер общается только с Next.js, а Next.js проксирует
запросы в FastAPI.
"""

from __future__ import annotations

import hmac

from fastapi import Header, HTTPException, status

from .config import settings


def require_internal(
    x_internal_token: str | None = Header(default=None, alias="X-Internal-Token"),
) -> None:
    """Требует ``X-Internal-Token`` и сравнивает его за постоянное время."""
    expected = settings.api_internal_token
    provided = x_internal_token or ""
    if not expected or not provided or not hmac.compare_digest(provided, expected):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid internal token",
        )
