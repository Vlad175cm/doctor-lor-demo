"""Тесты внутреннего rate-limit контракта для gate (Task 5).

Web-приложение вызывает ``POST /internal/attempts`` после каждой попытки
ввода пароля сайта и ожидает ``200 {allowed: bool}``. Пять неудач за
10 минут разрешены, шестая — блокирует. Успех очищает счётчик.
"""

from __future__ import annotations

import pytest
from sqlalchemy import select

from app.config import settings
from app.models import LoginAttempt

INTERNAL_TOKEN = "test-internal-token"
IP_HASH = "a" * 64


@pytest.fixture()
def internal(monkeypatch) -> dict[str, str]:
    monkeypatch.setattr(settings, "api_internal_token", INTERNAL_TOKEN)
    return {"X-Internal-Token": INTERNAL_TOKEN}


def attempt(
    client,
    headers,
    *,
    ip_hash: str = IP_HASH,
    kind: str = "gate",
    success: bool = False,
):
    return client.post(
        "/internal/attempts",
        json={"ip_hash": ip_hash, "kind": kind, "success": success},
        headers=headers,
    )


def test_attempts_require_internal_token(client, internal):
    assert attempt(client, {}).status_code == 401
    assert attempt(
        client, {"X-Internal-Token": "wrong-token"}
    ).status_code == 401


def test_five_failures_allowed_and_sixth_blocked(client, internal, db_session):
    for index in range(5):
        response = attempt(client, internal)
        assert response.status_code == 200, response.text
        assert response.json() == {"allowed": True}, index

    blocked = attempt(client, internal)
    assert blocked.status_code == 200
    assert blocked.json() == {"allowed": False}

    assert len(list(db_session.scalars(select(LoginAttempt)))) == 6


def test_success_clears_failures_and_does_not_increment(
    client, internal, db_session
):
    for _ in range(3):
        assert attempt(client, internal).json()["allowed"] is True

    success = attempt(client, internal, success=True)
    assert success.status_code == 200
    assert success.json() == {"allowed": True}

    # После успеха счётчик пуст: пять новых неудач снова разрешены.
    for _ in range(5):
        assert attempt(client, internal).json()["allowed"] is True
    assert attempt(client, internal).json()["allowed"] is False

    success_rows = list(
        db_session.scalars(
            select(LoginAttempt).where(LoginAttempt.success.is_(True))
        )
    )
    assert len(success_rows) == 1


def test_gate_and_admin_limits_are_isolated(client, internal):
    """Один IP-хеш, разные kind: лимиты не смешиваются."""
    for _ in range(5):
        assert attempt(client, internal, kind="gate").json()["allowed"] is True
    assert attempt(client, internal, kind="gate").json()["allowed"] is False

    # Тот же IP_HASH: разрешает именно kind, а не другой хеш.
    assert attempt(
        client, internal, kind="admin", ip_hash=IP_HASH
    ).json()["allowed"] is True


def test_success_is_allowed_without_prior_failures(client, internal):
    response = attempt(client, internal, success=True)

    assert response.status_code == 200
    assert response.json() == {"allowed": True}


def test_attempts_validate_payload(client, internal):
    assert attempt(client, internal, kind="login").status_code == 422
    assert attempt(client, internal, ip_hash="").status_code == 422
    assert client.post(
        "/internal/attempts",
        json={"ip_hash": IP_HASH, "kind": "gate", "success": "yes"},
        headers=internal,
    ).status_code == 422
