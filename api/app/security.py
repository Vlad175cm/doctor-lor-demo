"""Безопасность: argon2, JWT HS256 и журнал попыток входа.

JWT реализован на стандартной библиотеке (HMAC-SHA256, base64url):
демо не тянет PyJWT ради одного алгоритма, а формат остаётся обычным
JWT, который может проверить любой клиент.

Пароли хранятся только как argon2-хеш (``pwdlib``). IP-адреса в
``login_attempts`` не хранятся: пишется только keyed-хеш с
``settings.jwt_secret``, поэтому дампа таблицы недостаточно для
восстановления адресов.

Rate limit общий для gate и admin: 5 неудач за 10 минут. Успешный вход
стирает неудачи этого ключа. Порог проверяется вызывающим кодом:
``/admin/login`` отвечает 429, а ``/internal/attempts`` — всегда 200 с
``allowed=false`` (контракт Next.js).
"""

from __future__ import annotations

import base64
import binascii
import hashlib
import hmac
import json
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

import sqlalchemy as sa
from pwdlib import PasswordHash
from pwdlib.exceptions import PwdlibError
from sqlalchemy.orm import Session

from .config import settings
from .models import AdminRole, LoginAttempt, LoginKind

JWT_ALGORITHM = "HS256"
ACCESS_TOKEN_TTL = timedelta(hours=8)

RATE_LIMIT_WINDOW = timedelta(minutes=10)
RATE_LIMIT_MAX_FAILURES = 5

_password_hash = PasswordHash.recommended()

# Хеш заведомо неверного пароля: проверяется, когда пользователя нет,
# чтобы время ответа не выдавало существование логина. Секрета не содержит.
DUMMY_PASSWORD_HASH = (
    "$argon2id$v=19$m=65536,t=3,p=4$SuZFYjXMmwraA+E1GCNoWA$"
    "5Og05AwWsCoxgpSd7DDrUHKwpQPdXmlZRaepT0+cask"
)


class InvalidTokenError(Exception):
    """Токен не разбирается, подпись неверна или истёк срок."""


@dataclass(frozen=True)
class TokenClaims:
    user_id: int
    role: AdminRole
    issued_at: datetime
    expires_at: datetime


def hash_password(password: str) -> str:
    return _password_hash.hash(password)


def verify_password(password: str, password_hash: str) -> bool:
    """Проверяет пароль; битый хеш считается неверным, а не 500."""
    try:
        return _password_hash.verify(password, password_hash)
    except PwdlibError:
        return False


def hash_rate_limit_key(value: str) -> str:
    """Keyed-хеш IP (HMAC-SHA256): сырой адрес не попадает в БД и логи."""
    return hmac.new(
        settings.jwt_secret.encode(), value.encode(), hashlib.sha256
    ).hexdigest()


def _as_utc(value: datetime) -> datetime:
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


def _b64encode(value: bytes) -> str:
    return base64.urlsafe_b64encode(value).rstrip(b"=").decode("ascii")


def _b64decode(value: str) -> bytes:
    padding = "=" * (-len(value) % 4)
    return base64.urlsafe_b64decode(value + padding)


def _json_segment(value: dict) -> str:
    encoded = json.dumps(
        value, separators=(",", ":"), sort_keys=True
    ).encode()
    return _b64encode(encoded)


def _signature(message: bytes) -> bytes:
    return hmac.new(
        settings.jwt_secret.encode(), message, hashlib.sha256
    ).digest()


def create_access_token(
    user_id: int,
    role: str | AdminRole,
    *,
    now: datetime | None = None,
) -> str:
    """Собирает JWT HS256 на 8 часов с ``sub`` (id) и ``role``."""
    issued_at = _as_utc(now or datetime.now(timezone.utc))
    expires_at = issued_at + ACCESS_TOKEN_TTL
    role_value = role.value if isinstance(role, AdminRole) else str(role)

    header = _json_segment({"alg": JWT_ALGORITHM, "typ": "JWT"})
    payload = _json_segment(
        {
            "sub": str(user_id),
            "role": role_value,
            "iat": int(issued_at.timestamp()),
            "exp": int(expires_at.timestamp()),
        }
    )
    signing_input = f"{header}.{payload}".encode()
    return f"{header}.{payload}.{_b64encode(_signature(signing_input))}"


def decode_access_token(
    token: str, *, now: datetime | None = None
) -> TokenClaims:
    """Проверяет подпись и срок; любые отклонения — ``InvalidTokenError``."""
    try:
        header_b64, payload_b64, signature_b64 = token.split(".")
        signing_input = f"{header_b64}.{payload_b64}".encode()
        provided_signature = _b64decode(signature_b64)
    except (AttributeError, ValueError, binascii.Error):
        raise InvalidTokenError("Malformed token") from None

    if not hmac.compare_digest(provided_signature, _signature(signing_input)):
        raise InvalidTokenError("Invalid signature")

    try:
        header = json.loads(_b64decode(header_b64))
        payload = json.loads(_b64decode(payload_b64))
    except (ValueError, binascii.Error, UnicodeDecodeError):
        raise InvalidTokenError("Malformed token") from None

    if not isinstance(header, dict) or header.get("alg") != JWT_ALGORITHM:
        raise InvalidTokenError("Unsupported token algorithm")
    if not isinstance(payload, dict):
        raise InvalidTokenError("Malformed token")

    expires = payload.get("exp")
    issued = payload.get("iat")
    subject = payload.get("sub")
    role = payload.get("role")
    if (
        not isinstance(expires, int)
        or isinstance(expires, bool)
        or not isinstance(issued, int)
        or isinstance(issued, bool)
        or not isinstance(subject, str)
        or not isinstance(role, str)
    ):
        raise InvalidTokenError("Malformed token")

    now_ts = int(_as_utc(now or datetime.now(timezone.utc)).timestamp())
    if expires <= now_ts:
        raise InvalidTokenError("Token expired")

    try:
        user_id = int(subject)
        role_value = AdminRole(role)
    except ValueError:
        raise InvalidTokenError("Malformed token") from None
    if user_id <= 0:
        raise InvalidTokenError("Malformed token")

    return TokenClaims(
        user_id=user_id,
        role=role_value,
        issued_at=datetime.fromtimestamp(issued, timezone.utc),
        expires_at=datetime.fromtimestamp(expires, timezone.utc),
    )


def _cutoff(now: datetime) -> datetime:
    return _as_utc(now) - RATE_LIMIT_WINDOW


def count_recent_failures(
    db: Session,
    ip_hash: str,
    kind: LoginKind,
    *,
    now: datetime | None = None,
) -> int:
    """Считает неудачи ключа за окно 10 минут (success не считается)."""
    moment = _as_utc(now or datetime.now(timezone.utc))
    return (
        db.scalar(
            sa.select(sa.func.count())
            .select_from(LoginAttempt)
            .where(
                LoginAttempt.ip_hash == ip_hash,
                LoginAttempt.kind == kind,
                LoginAttempt.success.is_(False),
                LoginAttempt.created_at >= _cutoff(moment),
            )
        )
        or 0
    )


def record_login_attempt(
    db: Session,
    ip_hash: str,
    kind: LoginKind,
    success: bool,
    *,
    now: datetime | None = None,
) -> bool:
    """Пишет попытку и возвращает ``allowed``.

    Успех стирает прошлые неудачи ключа. Неудача возвращает True, пока
    в окне не больше ``RATE_LIMIT_MAX_FAILURES`` попыток: пять неудач
    разрешены, шестая блокирует. Коммитит вызывающий код.
    """
    moment = _as_utc(now or datetime.now(timezone.utc))

    # Старые строки не нужны для решения и не должны расти бесконечно.
    db.execute(
        sa.delete(LoginAttempt).where(
            LoginAttempt.ip_hash == ip_hash,
            LoginAttempt.kind == kind,
            LoginAttempt.created_at < _cutoff(moment),
        )
    )

    if success:
        db.execute(
            sa.delete(LoginAttempt).where(
                LoginAttempt.ip_hash == ip_hash,
                LoginAttempt.kind == kind,
                LoginAttempt.success.is_(False),
            )
        )
        db.add(
            LoginAttempt(
                ip_hash=ip_hash, kind=kind, success=True, created_at=moment
            )
        )
        db.flush()
        return True

    db.add(
        LoginAttempt(
            ip_hash=ip_hash, kind=kind, success=False, created_at=moment
        )
    )
    db.flush()
    return (
        count_recent_failures(db, ip_hash, kind, now=moment)
        <= RATE_LIMIT_MAX_FAILURES
    )
