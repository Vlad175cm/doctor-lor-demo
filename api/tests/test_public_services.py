"""Тесты публичного каталога услуг (``GET /public/services``).

Форма записи в web берёт отсюда стабильные id/slug услуг, поэтому
контракт фиксирует состав и порядок выдачи: только активные услуги,
категории через join, сортировка по ``category.sort_order``, затем
``service.sort_order``.
"""

from __future__ import annotations

import pytest
from sqlalchemy import select

from app.config import settings
from app.models import Service, ServiceCategory

INTERNAL_TOKEN = "test-internal-token"

CONSULTATION_PRICES = {
    "consultation-child-primary": 1200.0,
    "consultation-adult-primary": 1500.0,
    "consultation-repeat": 1000.0,
}


@pytest.fixture()
def internal(monkeypatch) -> dict[str, str]:
    monkeypatch.setattr(settings, "api_internal_token", INTERNAL_TOKEN)
    return {"X-Internal-Token": INTERNAL_TOKEN}


def get_services(client, headers: dict[str, str] | None = None):
    return client.get("/public/services", headers=headers or {})


def test_services_require_internal_token(client, seeded, internal):
    assert get_services(client).status_code == 401
    assert get_services(client, {"X-Internal-Token": "wrong"}).status_code == 401

    response = get_services(client, internal)
    assert response.status_code == 200, response.text
    assert isinstance(response.json(), list)


def test_returns_only_active_services(client, seeded, internal, db_session):
    response = get_services(client, internal)
    assert response.status_code == 200, response.text
    items = response.json()

    assert len(items) == 32
    assert len({item["code"] for item in items}) == 24
    assert sum(item["is_bookable_online"] for item in items) == 3

    active_ids = set(
        db_session.scalars(
            select(Service.id).where(Service.is_active.is_(True))
        )
    )
    assert {item["id"] for item in items} == active_ids


def test_items_have_expected_shape_and_join_category(
    client, seeded, internal, db_session
):
    items = get_services(client, internal).json()
    categories = {
        category.slug: category.name
        for category in db_session.scalars(select(ServiceCategory))
    }

    for item in items:
        assert set(item) == {
            "id",
            "slug",
            "code",
            "name",
            "price",
            "duration_min",
            "is_bookable_online",
            "category",
            "sort_order",
        }
        assert isinstance(item["price"], float)
        assert set(item["category"]) == {"slug", "name"}
        assert item["category"]["name"] == categories[item["category"]["slug"]]


def test_sorted_by_category_then_service_sort_order(
    client, seeded, internal, db_session
):
    items = get_services(client, internal).json()
    category_order = {
        category.slug: category.sort_order
        for category in db_session.scalars(select(ServiceCategory))
    }

    keys = [
        (category_order[item["category"]["slug"]], item["sort_order"])
        for item in items
    ]
    assert keys == sorted(keys)


def test_consultations_expose_stable_slugs_ids_and_prices(
    client, seeded, internal, db_session
):
    items = get_services(client, internal).json()
    by_slug = {item["slug"]: item for item in items}

    for slug, price in CONSULTATION_PRICES.items():
        assert slug in by_slug
        assert by_slug[slug]["price"] == price
        db_id = db_session.scalar(select(Service.id).where(Service.slug == slug))
        assert by_slug[slug]["id"] == db_id
        assert by_slug[slug]["is_bookable_online"] is True

    bookable = {
        item["slug"] for item in items if item["is_bookable_online"]
    }
    assert bookable == set(CONSULTATION_PRICES)


def test_inactive_service_is_excluded(client, seeded, internal, db_session):
    service = db_session.scalar(
        select(Service).where(Service.slug == "consultation-repeat")
    )
    assert service is not None
    service.is_active = False
    db_session.commit()

    items = get_services(client, internal).json()

    assert len(items) == 31
    assert "consultation-repeat" not in {item["slug"] for item in items}
