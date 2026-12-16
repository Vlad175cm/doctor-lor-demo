"""Тесты link-привязки Telegram, webhook бота и cron-рассылки."""

from __future__ import annotations

import hashlib
import re
from datetime import datetime, timedelta, timezone
from decimal import Decimal

import pytest
from sqlalchemy import select

from app import notifications as notifications_module
from app.config import settings
from app.models import (
    Appointment,
    AppointmentStatus,
    Doctor,
    NotificationChannel,
    NotificationKind,
    NotificationLog,
    NotificationStatus,
    PatientType,
    Service,
    TelegramBinding,
)
from app.routers import public as public_router
from app.routers import telegram as telegram_router_module
from app.slots import to_utc
from app.telegram import SentMessage

INTERNAL_TOKEN = "test-internal-token"
CRON_SECRET = "test-cron-secret"
WEBHOOK_SECRET = "test-webhook-secret"
ADMIN_CHAT_ID = -5309809779
PHONE = "+79001234567"


@pytest.fixture(autouse=True)
def reset_rate_limit():
    telegram_router_module.reset_start_rate_limit()
    yield
    telegram_router_module.reset_start_rate_limit()


@pytest.fixture()
def internal(monkeypatch):
    monkeypatch.setattr(settings, "api_internal_token", INTERNAL_TOKEN)
    return {"X-Internal-Token": INTERNAL_TOKEN}


def _webhook_headers(secret: str = WEBHOOK_SECRET) -> dict[str, str]:
    return {"X-Telegram-Bot-Api-Secret-Token": secret}


def _private_message(chat_id: int, text: str) -> dict:
    return {
        "update_id": 1,
        "message": {
            "message_id": 1,
            "chat": {"id": chat_id, "type": "private"},
            "text": text,
        },
    }


def _binding_with_token(
    db_session,
    *,
    phone: str = PHONE,
    token: str,
    expires_in: timedelta = timedelta(minutes=30),
    chat_id: int | None = None,
    is_active: bool = False,
) -> TelegramBinding:
    now = datetime.now(timezone.utc)
    binding = TelegramBinding(
        phone=phone,
        chat_id=chat_id,
        is_active=is_active,
        token_hash=hashlib.sha256(token.encode("utf-8")).hexdigest(),
        token_expires_at=now + expires_in,
        consent_granted_at=now,
        consent_document_version="demo-2026-12-13",
        consent_ip_hash="ip-hash",
        consent_user_agent="ua",
    )
    db_session.add(binding)
    db_session.commit()
    return binding


def _make_due_admin_log(db_session) -> tuple[Appointment, NotificationLog]:
    doctor = db_session.scalar(select(Doctor).order_by(Doctor.id))
    service = db_session.scalar(
        select(Service).where(Service.slug == "consultation-adult-primary")
    )
    start_at = datetime.now(timezone.utc) + timedelta(days=2)
    appointment = Appointment(
        doctor_id=doctor.id,
        service_id=service.id,
        patient_name="Пациент",
        patient_phone=PHONE,
        patient_type=PatientType.ADULT,
        is_first_visit=True,
        start_at=start_at,
        end_at=start_at + timedelta(minutes=service.duration_min),
        price_at_booking=service.price,
        duration_min_at_booking=service.duration_min,
        status=AppointmentStatus.CONFIRMED,
        source="online",
    )
    db_session.add(appointment)
    db_session.flush()
    log = NotificationLog(
        appointment_id=appointment.id,
        channel=NotificationChannel.TELEGRAM,
        kind=NotificationKind.ADMIN_NEW_BOOKING,
        status=NotificationStatus.PLANNED,
        scheduled_at=datetime.now(timezone.utc) - timedelta(minutes=1),
        payload_preview="Новая запись: тест",
        recipient_chat_id=ADMIN_CHAT_ID,
        attempts=0,
    )
    db_session.add(log)
    db_session.commit()
    return appointment, log


# --- Cron endpoint ---------------------------------------------------------


def test_cron_endpoint_fails_closed_without_valid_secret(client, monkeypatch):
    monkeypatch.setattr(settings, "cron_secret", CRON_SECRET)

    assert client.post("/internal/notifications/run").status_code == 401
    assert (
        client.post(
            "/internal/notifications/run",
            headers={"X-Cron-Token": "wrong-secret"},
        ).status_code
        == 401
    )

    monkeypatch.setattr(settings, "cron_secret", "")
    assert (
        client.post(
            "/internal/notifications/run",
            headers={"X-Cron-Token": ""},
        ).status_code
        == 401
    )
    assert (
        client.post(
            "/internal/notifications/run",
            headers={"X-Cron-Token": CRON_SECRET},
        ).status_code
        == 401
    )


def test_cron_disabled_returns_zeros(client, monkeypatch):
    monkeypatch.setattr(settings, "cron_secret", CRON_SECRET)
    monkeypatch.setattr(settings, "telegram_enabled", False)
    monkeypatch.setattr(settings, "telegram_bot_token", "")

    response = client.post(
        "/internal/notifications/run",
        headers={"X-Cron-Token": CRON_SECRET},
    )

    assert response.status_code == 200, response.text
    assert response.json() == {
        "sent": 0,
        "skipped": 0,
        "failed": 0,
        "retried": 0,
    }


def test_cron_sends_due_once_and_returns_summary(
    client, seeded, db_session, monkeypatch
):
    monkeypatch.setattr(settings, "cron_secret", CRON_SECRET)
    monkeypatch.setattr(settings, "telegram_enabled", True)
    monkeypatch.setattr(settings, "telegram_bot_token", "test-bot-token")
    calls = []

    def fake_send(chat_id, text, *, token, timeout=10.0, opener=None):
        assert token == "test-bot-token"
        calls.append((chat_id, text))
        return SentMessage(message_id=501)

    monkeypatch.setattr(notifications_module, "send_message", fake_send)
    _, log = _make_due_admin_log(db_session)

    first = client.post(
        "/internal/notifications/run",
        headers={"X-Cron-Token": CRON_SECRET},
    )
    assert first.status_code == 200, first.text
    assert first.json() == {
        "sent": 1,
        "skipped": 0,
        "failed": 0,
        "retried": 0,
    }
    assert len(calls) == 1
    assert calls[0][0] == ADMIN_CHAT_ID

    db_session.expire_all()
    refreshed = db_session.get(NotificationLog, log.id)
    assert refreshed.status == NotificationStatus.SENT
    assert refreshed.provider_message_id == "501"
    assert refreshed.attempts == 1

    second = client.post(
        "/internal/notifications/run",
        headers={"X-Cron-Token": CRON_SECRET},
    )
    assert second.status_code == 200
    assert second.json() == {
        "sent": 0,
        "skipped": 0,
        "failed": 0,
        "retried": 0,
    }
    assert len(calls) == 1


# --- Webhook ---------------------------------------------------------------


def test_webhook_fails_closed_without_valid_secret(client, monkeypatch):
    monkeypatch.setattr(settings, "telegram_webhook_secret", WEBHOOK_SECRET)
    body = _private_message(777, "/start token")

    assert client.post("/internal/telegram/webhook", json=body).status_code == 401
    assert (
        client.post(
            "/internal/telegram/webhook",
            json=body,
            headers=_webhook_headers("wrong"),
        ).status_code
        == 401
    )

    monkeypatch.setattr(settings, "telegram_webhook_secret", "")
    assert (
        client.post(
            "/internal/telegram/webhook",
            json=body,
            headers=_webhook_headers(""),
        ).status_code
        == 401
    )
    assert (
        client.post(
            "/internal/telegram/webhook",
            json=body,
            headers=_webhook_headers(WEBHOOK_SECRET),
        ).status_code
        == 401
    )


@pytest.mark.parametrize(
    "payload",
    [
        {},
        {"update_id": 1},
        {"update_id": 2, "edited_message": {"chat": {"id": 1, "type": "private"}}},
        {"update_id": 3, "message": "not-a-dict"},
    ],
)
def test_webhook_ignores_malformed_and_non_message_updates(
    client, monkeypatch, payload
):
    monkeypatch.setattr(settings, "telegram_webhook_secret", WEBHOOK_SECRET)

    response = client.post(
        "/internal/telegram/webhook",
        json=payload,
        headers=_webhook_headers(),
    )

    assert response.status_code == 200
    assert response.json() == {"ok": True}


def test_webhook_invalid_json_returns_ok(client, monkeypatch):
    monkeypatch.setattr(settings, "telegram_webhook_secret", WEBHOOK_SECRET)

    response = client.post(
        "/internal/telegram/webhook",
        content=b"not-json",
        headers=_webhook_headers(),
    )

    assert response.status_code == 200
    assert response.json() == {"ok": True}


def test_webhook_ignores_group_non_text_and_unknown_commands(
    client, db_session, monkeypatch
):
    monkeypatch.setattr(settings, "telegram_webhook_secret", WEBHOOK_SECRET)
    token = "a" * 48
    binding = _binding_with_token(db_session, token=token)

    payloads = [
        {
            "update_id": 1,
            "message": {
                "chat": {"id": 10, "type": "group"},
                "text": f"/start {token}",
            },
        },
        {
            "update_id": 2,
            "message": {
                "chat": {"id": 11, "type": "supergroup"},
                "text": f"/start {token}",
            },
        },
        {
            "update_id": 3,
            "message": {
                "chat": {"id": 12, "type": "private"},
                "photo": [{"file_id": "x"}],
            },
        },
        _private_message(13, "просто текст"),
        _private_message(14, "/unknown"),
        _private_message(15, "/start"),
    ]
    for payload in payloads:
        response = client.post(
            "/internal/telegram/webhook",
            json=payload,
            headers=_webhook_headers(),
        )
        assert response.status_code == 200
        assert response.json() == {"ok": True}

    db_session.expire_all()
    refreshed = db_session.get(TelegramBinding, binding.id)
    assert refreshed.chat_id is None
    assert refreshed.is_active is False
    assert refreshed.token_hash == hashlib.sha256(token.encode()).hexdigest()


def test_webhook_start_binds_private_chat_and_consumes_token(
    client, db_session, monkeypatch
):
    monkeypatch.setattr(settings, "telegram_webhook_secret", WEBHOOK_SECRET)
    first_token = "1" * 48
    second_token = "2" * 48
    expired_token = "3" * 48
    binding1 = _binding_with_token(
        db_session, phone="+79000000001", token=first_token
    )
    binding2 = _binding_with_token(
        db_session, phone="+79000000002", token=second_token
    )
    expired = _binding_with_token(
        db_session,
        phone="+79000000003",
        token=expired_token,
        expires_in=timedelta(minutes=-1),
    )

    response = client.post(
        "/internal/telegram/webhook",
        json=_private_message(777, f"/start@doctorlorPZ_bot {first_token}"),
        headers=_webhook_headers(),
    )
    assert response.status_code == 200
    assert response.json() == {"ok": True}

    db_session.expire_all()
    bound = db_session.get(TelegramBinding, binding1.id)
    assert bound.chat_id == 777
    assert bound.is_active is True
    assert bound.token_hash is None
    assert bound.token_expires_at is None
    assert bound.consent_document_version == "demo-2026-12-13"

    # Повторное использование того же токена из другого чата не перепривязывает.
    replay = client.post(
        "/internal/telegram/webhook",
        json=_private_message(888, f"/start {first_token}"),
        headers=_webhook_headers(),
    )
    assert replay.status_code == 200
    db_session.expire_all()
    bound = db_session.get(TelegramBinding, binding1.id)
    assert bound.chat_id == 777

    # Просроченный и неизвестный токены игнорируются.
    for chat_id, token in ((999, expired_token), (1000, "f" * 48)):
        ignored = client.post(
            "/internal/telegram/webhook",
            json=_private_message(chat_id, f"/start {token}"),
            headers=_webhook_headers(),
        )
        assert ignored.status_code == 200
    db_session.expire_all()
    expired_row = db_session.get(TelegramBinding, expired.id)
    assert expired_row.chat_id is None
    assert expired_row.is_active is False

    valid = client.post(
        "/internal/telegram/webhook",
        json=_private_message(778, f"/start {second_token}"),
        headers=_webhook_headers(),
    )
    assert valid.status_code == 200
    db_session.expire_all()
    bound2 = db_session.get(TelegramBinding, binding2.id)
    assert bound2.chat_id == 778
    assert bound2.is_active is True
    assert bound2.token_hash is None


def test_webhook_start_rate_limited_per_chat(
    client, db_session, monkeypatch
):
    monkeypatch.setattr(settings, "telegram_webhook_secret", WEBHOOK_SECRET)
    token1 = "4" * 48
    token2 = "5" * 48
    token3 = "6" * 48
    binding1 = _binding_with_token(
        db_session, phone="+79000000004", token=token1
    )
    binding2 = _binding_with_token(
        db_session, phone="+79000000005", token=token2
    )
    binding3 = _binding_with_token(
        db_session, phone="+79000000006", token=token3
    )

    assert (
        client.post(
            "/internal/telegram/webhook",
            json=_private_message(777, f"/start {token1}"),
            headers=_webhook_headers(),
        ).status_code
        == 200
    )
    # Второй /start с того же chat_id в окне 5 секунд игнорируется.
    assert (
        client.post(
            "/internal/telegram/webhook",
            json=_private_message(777, f"/start {token2}"),
            headers=_webhook_headers(),
        ).status_code
        == 200
    )
    db_session.expire_all()
    assert db_session.get(TelegramBinding, binding1.id).chat_id == 777
    assert db_session.get(TelegramBinding, binding2.id).chat_id is None

    # Другой chat_id не ограничен.
    assert (
        client.post(
            "/internal/telegram/webhook",
            json=_private_message(888, f"/start {token3}"),
            headers=_webhook_headers(),
        ).status_code
        == 200
    )
    db_session.expire_all()
    assert db_session.get(TelegramBinding, binding3.id).chat_id == 888

    # После окна лимита тот же chat_id снова может привязаться.
    monkeypatch.setattr(
        telegram_router_module, "_START_RATE_LIMIT_SECONDS", 0.0
    )
    assert (
        client.post(
            "/internal/telegram/webhook",
            json=_private_message(777, f"/start {token2}"),
            headers=_webhook_headers(),
        ).status_code
        == 200
    )
    db_session.expire_all()
    assert db_session.get(TelegramBinding, binding2.id).chat_id == 777


def test_webhook_stop_deactivates_binding(client, db_session, monkeypatch):
    monkeypatch.setattr(settings, "telegram_webhook_secret", WEBHOOK_SECRET)
    active = _binding_with_token(
        db_session,
        phone="+79000000007",
        token="7" * 48,
        chat_id=777,
        is_active=True,
    )
    # Токен после привязки обычно очищен; для проверки /stop очистим вручную.
    active.token_hash = None
    active.token_expires_at = None
    other = _binding_with_token(
        db_session,
        phone="+79000000008",
        token="8" * 48,
        chat_id=888,
        is_active=True,
    )
    other.token_hash = None
    other.token_expires_at = None
    db_session.commit()

    response = client.post(
        "/internal/telegram/webhook",
        json=_private_message(777, "/stop@doctorlorPZ_bot"),
        headers=_webhook_headers(),
    )

    assert response.status_code == 200
    assert response.json() == {"ok": True}
    db_session.expire_all()
    stopped = db_session.get(TelegramBinding, active.id)
    assert stopped.is_active is False
    assert stopped.chat_id is None
    assert stopped.token_hash is None
    assert stopped.token_expires_at is None
    still_active = db_session.get(TelegramBinding, other.id)
    assert still_active.is_active is True
    assert still_active.chat_id == 888


# --- POST /public/telegram/link -------------------------------------------


def test_telegram_link_requires_internal_token(
    client, internal, monkeypatch
):
    monkeypatch.setattr(settings, "telegram_enabled", True)
    monkeypatch.setattr(settings, "telegram_bot_username", "@doctorlorPZ_bot")
    body = {"phone": PHONE, "consent": True}

    assert client.post("/public/telegram/link", json=body).status_code == 401
    assert (
        client.post(
            "/public/telegram/link",
            json=body,
            headers={"X-Internal-Token": "wrong"},
        ).status_code
        == 401
    )


@pytest.mark.parametrize(
    "phone",
    ["89001234567", "+7 900 123-45-67", "+7900123456", "+89001234567", ""],
)
def test_telegram_link_validates_phone_and_consent(
    client, internal, monkeypatch, phone
):
    monkeypatch.setattr(settings, "telegram_enabled", True)
    monkeypatch.setattr(settings, "telegram_bot_username", "@doctorlorPZ_bot")

    invalid = client.post(
        "/public/telegram/link",
        json={"phone": phone, "consent": True},
        headers=internal,
    )
    assert invalid.status_code == 422
    if phone:
        assert phone not in invalid.text
    assert (
        client.post(
            "/public/telegram/link",
            json={"phone": PHONE, "consent": False},
            headers=internal,
        ).status_code
        == 422
    )
    assert (
        client.post(
            "/public/telegram/link",
            json={"phone": PHONE},
            headers=internal,
        ).status_code
        == 422
    )


def test_telegram_link_returns_503_when_disabled_or_no_username(
    client, internal, monkeypatch
):
    body = {"phone": PHONE, "consent": True}

    monkeypatch.setattr(settings, "telegram_enabled", False)
    monkeypatch.setattr(settings, "telegram_bot_username", "@doctorlorPZ_bot")
    assert (
        client.post(
            "/public/telegram/link", json=body, headers=internal
        ).status_code
        == 503
    )

    monkeypatch.setattr(settings, "telegram_enabled", True)
    for username in ("", "   ", "@"):
        monkeypatch.setattr(settings, "telegram_bot_username", username)
        assert (
            client.post(
                "/public/telegram/link", json=body, headers=internal
            ).status_code
            == 503
        )


def test_telegram_link_creates_token_hash_deep_link_and_metadata(
    client, db_session, internal, monkeypatch
):
    monkeypatch.setattr(settings, "telegram_enabled", True)
    monkeypatch.setattr(settings, "telegram_bot_username", "@doctorlorPZ_bot")
    headers = {
        **internal,
        "X-Client-IP": "203.0.113.7",
        "X-Client-User-Agent": "TrustedProxy/1.0",
    }
    before = datetime.now(timezone.utc)

    response = client.post(
        "/public/telegram/link",
        json={"phone": f" {PHONE} ", "consent": True},
        headers=headers,
    )

    assert response.status_code == 200, response.text
    body = response.json()
    assert set(body) == {"deep_link", "expires_at"}
    match = re.fullmatch(
        r"https://t\.me/doctorlorPZ_bot\?start=([0-9a-f]{48})",
        body["deep_link"],
    )
    assert match is not None
    token = match.group(1)
    expires_at = datetime.fromisoformat(body["expires_at"])
    assert expires_at.utcoffset() == timedelta(hours=3)
    delta = expires_at.astimezone(timezone.utc) - before
    assert timedelta(minutes=29, seconds=50) <= delta <= timedelta(minutes=30, seconds=10)

    binding = db_session.scalar(
        select(TelegramBinding).where(TelegramBinding.phone == PHONE)
    )
    assert binding is not None
    assert binding.token_hash == hashlib.sha256(token.encode()).hexdigest()
    assert binding.token_hash != token
    assert binding.is_active is False
    assert binding.chat_id is None
    assert binding.token_expires_at is not None
    assert abs(
        (
            to_utc(binding.token_expires_at)
            - expires_at.astimezone(timezone.utc)
        ).total_seconds()
    ) < 1
    assert binding.consent_granted_at is not None
    assert binding.consent_document_version == public_router.DOCUMENT_VERSION
    expected_ip_hash = hashlib.sha256(
        f"consent:{settings.jwt_secret}:203.0.113.7".encode()
    ).hexdigest()
    assert binding.consent_ip_hash == expected_ip_hash
    assert binding.consent_user_agent == "TrustedProxy/1.0"


def test_telegram_link_upserts_existing_phone_and_accepts_username_without_at(
    client, db_session, internal, monkeypatch
):
    monkeypatch.setattr(settings, "telegram_enabled", True)
    monkeypatch.setattr(settings, "telegram_bot_username", "doctorlorPZ_bot")

    first = client.post(
        "/public/telegram/link",
        json={"phone": PHONE, "consent": True},
        headers=internal,
    )
    second = client.post(
        "/public/telegram/link",
        json={"phone": PHONE, "consent": True},
        headers=internal,
    )

    assert first.status_code == 200, first.text
    assert second.status_code == 200, second.text
    first_token = re.search(r"start=([0-9a-f]+)", first.json()["deep_link"]).group(1)
    second_token = re.search(r"start=([0-9a-f]+)", second.json()["deep_link"]).group(1)
    assert first.json()["deep_link"].startswith(
        "https://t.me/doctorlorPZ_bot?start="
    )
    assert second.json()["deep_link"].startswith(
        "https://t.me/doctorlorPZ_bot?start="
    )
    assert first_token != second_token

    bindings = list(
        db_session.scalars(
            select(TelegramBinding).where(TelegramBinding.phone == PHONE)
        )
    )
    assert len(bindings) == 1
    assert bindings[0].token_hash == hashlib.sha256(
        second_token.encode()
    ).hexdigest()
    assert bindings[0].token_hash != hashlib.sha256(
        first_token.encode()
    ).hexdigest()
