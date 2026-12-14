"""Тесты публичного контента (``GET /public/content/{key}``).

Next.js отдаёт страницы из этих блоков, поэтому контракт фиксирует
точный JSON: ``key``, JSON-``value`` и ``updated_at`` в поясе клиники.
Маршрут закрыт ``X-Internal-Token``, как и остальной public API.
"""

from __future__ import annotations

from datetime import datetime, timezone

import pytest

from app.config import settings
from app.models import SiteContent
from app.seed import SITE_CONTENT

INTERNAL_TOKEN = "test-internal-token"


@pytest.fixture()
def internal(monkeypatch) -> dict[str, str]:
    monkeypatch.setattr(settings, "api_internal_token", INTERNAL_TOKEN)
    return {"X-Internal-Token": INTERNAL_TOKEN}


def get_content(client, key: str, headers: dict[str, str] | None = None):
    return client.get(f"/public/content/{key}", headers=headers or {})


def test_content_requires_internal_token(client, seeded, internal):
    assert get_content(client, "home.hero").status_code == 401
    assert get_content(
        client, "home.hero", {"X-Internal-Token": "wrong"}
    ).status_code == 401

    response = get_content(client, "home.hero", internal)
    assert response.status_code == 200, response.text


def test_returns_seeded_home_hero(client, seeded, internal):
    response = get_content(client, "home.hero", internal)

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["key"] == "home.hero"
    assert body["value"] == SITE_CONTENT["home.hero"]


def test_unknown_key_returns_404(client, seeded, internal):
    response = get_content(client, "missing.key", internal)

    assert response.status_code == 404
    assert response.json()["detail"] == "Content not found"


def test_exact_value_and_updated_at_serialization(
    client, seeded, internal, db_session
):
    content = db_session.get(SiteContent, "home.hero")
    assert content is not None
    content.value = {"title": "Заголовок", "items": [1, "two", None]}
    content.updated_at = datetime(2026, 1, 2, 3, 4, 5, tzinfo=timezone.utc)
    db_session.commit()

    response = get_content(client, "home.hero", internal)

    assert response.status_code == 200, response.text
    assert response.json() == {
        "key": "home.hero",
        "value": {"title": "Заголовок", "items": [1, "two", None]},
        # Наивное время SQLite считается UTC и отдаётся в поясе клиники.
        "updated_at": "2026-01-02T06:04:05+03:00",
    }


@pytest.mark.parametrize(
    "key",
    [
        "bad key",
        "bad$key",
        "a" * 101,
    ],
)
def test_invalid_key_is_rejected(client, seeded, internal, key):
    assert get_content(client, key, internal).status_code == 422
