"""Админ-аутентификация: логин по паролю и выдача JWT.

Весь ``/admin/*`` закрыт ``X-Internal-Token``: браузер ходит только в
Next.js, а Next.js проксирует запросы в FastAPI. Поэтому заголовок
``X-Client-IP`` доверенный — его выставляет прокси; если его нет,
используется адрес TCP-соединения. ``x-forwarded-for`` и ``x-real-ip``
напрямую не принимаются: клиент может подделать их при прямом запросе.
В БД попадает только keyed-хеш.

После пяти неудач за 10 минут ``/admin/login`` отвечает 429. Ошибка
не раскрывает, существует ли пользователь: неизвестный логин и неверный
пароль дают одинаковый 401. Ответы логина не кешируются.
"""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import admin_schemas
from ..db import get_db
from ..deps import require_admin, require_internal
from ..models import AdminUser, LoginKind
from ..security import (
    DUMMY_PASSWORD_HASH,
    RATE_LIMIT_MAX_FAILURES,
    RATE_LIMIT_WINDOW,
    count_recent_failures,
    create_access_token,
    hash_rate_limit_key,
    record_login_attempt,
    verify_password,
)

router = APIRouter(
    prefix="/admin",
    tags=["admin-auth"],
    dependencies=[Depends(require_internal)],
)

_LOGIN_ERROR = "Invalid username or password"
_NO_STORE = {"Cache-Control": "no-store"}


def _client_ip(request: Request) -> str:
    """IP из доверенного прокси; ``x-forwarded-for`` не принимаем.

    Роут закрыт ``require_internal``, поэтому ``X-Client-IP`` выставляет
    только Next.js. Прямой запрос без внутреннего токена сюда не доходит.
    """
    value = request.headers.get("x-client-ip")
    if value and value.strip():
        return value.strip()
    if request.client and request.client.host:
        return request.client.host
    return "unknown"


@router.post("/login", response_model=admin_schemas.LoginResponse)
def login(
    payload: admin_schemas.LoginRequest,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
) -> admin_schemas.LoginResponse:
    ip_hash = hash_rate_limit_key(_client_ip(request))

    if count_recent_failures(db, ip_hash, LoginKind.ADMIN) >= RATE_LIMIT_MAX_FAILURES:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many login attempts, try again later",
            headers={
                **_NO_STORE,
                "Retry-After": str(int(RATE_LIMIT_WINDOW.total_seconds())),
            },
        )

    admin = db.scalar(
        select(AdminUser).where(AdminUser.username == payload.username)
    )
    # Неизвестный логин проверяется по dummy-хешу: одинаковая работа
    # argon2 не выдаёт существование пользователя по времени ответа.
    candidate_hash = (
        admin.password_hash if admin is not None else DUMMY_PASSWORD_HASH
    )
    password_ok = verify_password(payload.password, candidate_hash)
    valid = bool(admin is not None and admin.is_active and password_ok)

    # Успех стирает прошлые неудачи; неудача остаётся в журнале.
    record_login_attempt(db, ip_hash, LoginKind.ADMIN, success=valid)
    db.commit()

    if not valid or admin is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=_LOGIN_ERROR,
            headers=_NO_STORE,
        )

    response.headers.update(_NO_STORE)
    return admin_schemas.LoginResponse(
        access_token=create_access_token(admin.id, admin.role),
        user=admin_schemas.AdminUserOut.model_validate(admin),
    )


@router.get("/me", response_model=admin_schemas.AdminUserOut)
def me(admin: AdminUser = Depends(require_admin)) -> AdminUser:
    return admin
