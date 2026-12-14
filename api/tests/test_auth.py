"""Тесты админ-аутентификации, JWT и ролей (Task 5)."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import func, select

from app import security
from app.config import settings
from app.models import AdminRole, AdminUser, LoginAttempt

ADMIN_USERNAME = "lyzlov"
ADMIN_PASSWORD = "test-admin-pass"
TRUSTED_IP = "203.0.113.10"
INTERNAL_TOKEN = "test-internal-token"

pytestmark = pytest.mark.usefixtures("seeded")


@pytest.fixture(autouse=True)
def internal(monkeypatch) -> dict[str, str]:
    # /admin/login и весь /admin/* закрыты X-Internal-Token.
    monkeypatch.setattr(settings, "api_internal_token", INTERNAL_TOKEN)
    return {"X-Internal-Token": INTERNAL_TOKEN}


def login(
    client,
    *,
    username: str = ADMIN_USERNAME,
    password: str = ADMIN_PASSWORD,
    ip: str | None = TRUSTED_IP,
):
    headers = {"X-Internal-Token": INTERNAL_TOKEN}
    if ip:
        headers["X-Client-IP"] = ip
    return client.post(
        "/admin/login",
        json={"username": username, "password": password},
        headers=headers,
    )


@pytest.fixture()
def owner_headers(client, internal) -> dict[str, str]:
    response = login(client)
    assert response.status_code == 200, response.text
    return {
        **internal,
        "Authorization": f"Bearer {response.json()['access_token']}",
    }


def test_login_returns_bearer_token_and_user(client):
    response = login(client)

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["token_type"] == "bearer"
    assert body["user"]["username"] == ADMIN_USERNAME
    assert body["user"]["role"] == "owner"

    claims = security.decode_access_token(body["access_token"])
    assert claims.user_id == body["user"]["id"]
    assert claims.role is AdminRole.OWNER
    assert claims.expires_at - claims.issued_at == timedelta(hours=8)


def test_login_requires_internal_token_and_spoof_cannot_seed_bucket(
    client, db_session
):
    """Без внутреннего токена login недоступен; X-Client-IP не создаёт bucket."""
    spoofed = "198.51.100.99"
    missing = client.post(
        "/admin/login",
        json={"username": ADMIN_USERNAME, "password": "wrong"},
        headers={"X-Client-IP": spoofed},
    )
    assert missing.status_code == 401
    assert missing.headers["Cache-Control"] == "no-store"
    wrong_token = client.post(
        "/admin/login",
        json={"username": ADMIN_USERNAME, "password": "wrong"},
        headers={"X-Client-IP": spoofed, "X-Internal-Token": "wrong-token"},
    )
    assert wrong_token.status_code == 401
    assert wrong_token.headers["Cache-Control"] == "no-store"

    db_session.expire_all()
    assert db_session.scalar(select(func.count()).select_from(LoginAttempt)) == 0

    # Подделанный IP не создал свежий bucket: пять неудач снова разрешены,
    # блокировка наступает только на шестой.
    for _ in range(5):
        assert login(client, password="wrong", ip=spoofed).status_code == 401
    assert login(client, password="wrong", ip=spoofed).status_code == 429


def test_login_responses_are_not_cacheable(client):
    success = login(client)

    assert success.status_code == 200
    assert success.headers["Cache-Control"] == "no-store"

    for _ in range(5):
        failed = login(client, password="wrong", ip="198.51.100.30")
        assert failed.status_code == 401
        assert failed.headers["Cache-Control"] == "no-store"

    blocked = login(client, password="wrong", ip="198.51.100.30")
    assert blocked.status_code == 429
    assert blocked.headers["Cache-Control"] == "no-store"
    assert blocked.headers["Retry-After"]


def test_validation_errors_mask_password(client, internal):
    secret = "x" * 201
    response = client.post(
        "/admin/login",
        json={"username": ADMIN_USERNAME, "password": secret},
        headers=internal,
    )

    assert response.status_code == 422
    assert response.headers["Cache-Control"] == "no-store"
    assert secret not in response.text
    assert "[redacted]" in response.text


def test_wrong_password_and_unknown_user_share_401(client, db_session):
    wrong = login(client, password="not-the-password")
    unknown = login(client, username="nobody")

    assert wrong.status_code == 401
    assert unknown.status_code == 401
    assert wrong.json()["detail"] == unknown.json()["detail"]
    assert "access_token" not in wrong.json()

    attempts = list(db_session.scalars(select(LoginAttempt)))
    assert len(attempts) == 2
    assert all(attempt.success is False for attempt in attempts)
    assert all(len(attempt.ip_hash) == 64 for attempt in attempts)
    # Сырой IP не хранится: только keyed-хеш.
    assert all(TRUSTED_IP not in attempt.ip_hash for attempt in attempts)


def test_rate_limit_blocks_after_five_failures(client, db_session):
    for _ in range(5):
        assert login(client, password="wrong").status_code == 401

    blocked = login(client, password="wrong")
    assert blocked.status_code == 429

    # Блокировка не зависит от правильности пароля: проверка идёт до него.
    assert login(client).status_code == 429

    # Другой IP не блокируется.
    assert login(client, password="wrong", ip="198.51.100.20").status_code == 401

    key = security.hash_rate_limit_key(TRUSTED_IP)
    stored = db_session.scalar(
        select(func.count())
        .select_from(LoginAttempt)
        .where(LoginAttempt.ip_hash == key)
    )
    assert stored == 5


def test_rate_limit_falls_back_to_client_host(client, db_session):
    """Без X-Client-IP лимит считается по адресу TCP-соединения."""
    for _ in range(5):
        assert login(client, password="wrong", ip=None).status_code == 401

    assert login(client, password="wrong", ip=None).status_code == 429

    # Другой доверенный IP — другой bucket.
    assert login(client, password="wrong", ip="198.51.100.20").status_code == 401

    fallback = list(
        db_session.scalars(
            select(LoginAttempt).where(
                LoginAttempt.ip_hash
                != security.hash_rate_limit_key("198.51.100.20")
            )
        )
    )
    assert len(fallback) == 5
    assert len({attempt.ip_hash for attempt in fallback}) == 1


def test_successful_login_clears_failures(client):
    for _ in range(4):
        assert login(client, password="wrong").status_code == 401

    assert login(client).status_code == 200

    for _ in range(5):
        assert login(client, password="wrong").status_code == 401
    assert login(client, password="wrong").status_code == 429


def test_me_returns_current_admin(client, owner_headers):
    response = client.get("/admin/me", headers=owner_headers)

    assert response.status_code == 200
    body = response.json()
    assert body["username"] == ADMIN_USERNAME
    assert body["role"] == "owner"
    assert body["is_active"] is True
    assert set(body) == {"id", "username", "role", "is_active"}


def test_admin_routes_require_bearer_token(client, internal):
    assert client.get("/admin/me").status_code == 401
    assert client.get(
        "/admin/me", headers={**internal, "Authorization": "Token abc"}
    ).status_code == 401
    assert client.get(
        "/admin/me", headers={**internal, "Authorization": "Bearer not-a-jwt"}
    ).status_code == 401
    # Внутренний токен не является админским.
    assert client.get("/admin/me", headers=internal).status_code == 401


def test_tampered_token_is_rejected(client, db_session, internal):
    user_id = db_session.scalar(select(AdminUser.id))
    token = security.create_access_token(user_id, "owner")
    tampered = token[:-2] + ("aa" if not token.endswith("aa") else "bb")

    response = client.get(
        "/admin/me",
        headers={**internal, "Authorization": f"Bearer {tampered}"},
    )
    assert response.status_code == 401


def test_expired_token_is_rejected(client, db_session, internal):
    user_id = db_session.scalar(select(AdminUser.id))
    expired = security.create_access_token(
        user_id,
        "owner",
        now=datetime.now(timezone.utc) - timedelta(hours=9),
    )

    response = client.get(
        "/admin/me",
        headers={**internal, "Authorization": f"Bearer {expired}"},
    )
    assert response.status_code == 401
    with pytest.raises(security.InvalidTokenError):
        security.decode_access_token(expired)


def test_token_signed_with_another_secret_is_rejected(
    client, monkeypatch, internal
):
    response = login(client)
    token = response.json()["access_token"]

    monkeypatch.setattr(settings, "jwt_secret", "another-secret-value")

    assert client.get(
        "/admin/me",
        headers={**internal, "Authorization": f"Bearer {token}"},
    ).status_code == 401


def test_inactive_admin_cannot_login(client, db_session):
    admin = db_session.scalar(
        select(AdminUser).where(AdminUser.username == ADMIN_USERNAME)
    )
    admin.is_active = False
    db_session.commit()

    assert login(client).status_code == 401


def test_login_validates_payload(client, internal):
    assert client.post(
        "/admin/login", json={}, headers=internal
    ).status_code == 422
    assert client.post(
        "/admin/login", json={"username": ADMIN_USERNAME}, headers=internal
    ).status_code == 422
    assert client.post(
        "/admin/login",
        json={"username": "", "password": ADMIN_PASSWORD},
        headers=internal,
    ).status_code == 422


def test_admin_role_is_enforced(client, owner_headers, internal):
    created = client.post(
        "/admin/users",
        json={
            "username": "operator",
            "password": "operator-pass",
            "role": "admin",
        },
        headers=owner_headers,
    )
    assert created.status_code == 201, created.text

    response = login(client, username="operator", password="operator-pass")
    assert response.status_code == 200
    admin_headers = {
        **internal,
        "Authorization": f"Bearer {response.json()['access_token']}",
    }

    assert client.get("/admin/me", headers=admin_headers).json()["role"] == "admin"
    assert client.get("/admin/dashboard", headers=admin_headers).status_code == 200
    assert client.get("/admin/users", headers=admin_headers).status_code == 403
    assert client.get("/admin/users", headers=owner_headers).status_code == 200
