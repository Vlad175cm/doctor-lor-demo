"""FastAPI-зависимости.

Публичный API закрыт внутренним токеном: браузер общается только с
Next.js, а Next.js проксирует запросы в FastAPI. Админка защищена
отдельно — JWT в ``Authorization: Bearer`` и ролью пользователя:
``require_admin`` пускает owner и admin, ``require_owner`` — только owner.
"""

from __future__ import annotations

import hmac

from fastapi import Depends, Header, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.orm import Session

from .config import settings
from .db import get_db
from .models import AdminRole, AdminUser
from .security import InvalidTokenError, decode_access_token

_bearer_scheme = HTTPBearer(auto_error=False, scheme_name="AdminJWT")


def require_internal(
    x_internal_token: str | None = Header(default=None, alias="X-Internal-Token"),
) -> None:
    """Требует ``X-Internal-Token`` и сравнивает его за постоянное время."""
    expected = settings.api_internal_token
    provided = x_internal_token or ""
    if (
        not expected
        or not provided
        or not hmac.compare_digest(provided.encode(), expected.encode())
    ):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid internal token",
            headers={"Cache-Control": "no-store"},
        )


def _unauthorized(detail: str = "Invalid or missing bearer token") -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail=detail,
        headers={"WWW-Authenticate": "Bearer"},
    )


def get_current_admin(
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer_scheme),
    db: Session = Depends(get_db),
) -> AdminUser:
    """Разбирает Bearer JWT и возвращает активного администратора."""
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise _unauthorized()
    try:
        claims = decode_access_token(credentials.credentials)
    except InvalidTokenError:
        raise _unauthorized("Invalid or expired token") from None

    admin = db.get(AdminUser, claims.user_id)
    if admin is None or not admin.is_active:
        raise _unauthorized()
    return admin


def require_admin(admin: AdminUser = Depends(get_current_admin)) -> AdminUser:
    """Любая админ-роль: owner или admin."""
    return admin


def require_owner(admin: AdminUser = Depends(get_current_admin)) -> AdminUser:
    """Только owner: управление пользователями."""
    if admin.role != AdminRole.OWNER:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Owner role required",
        )
    return admin
