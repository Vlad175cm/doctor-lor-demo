"""Внутренние Telegram-эндпоинты: cron-рассылка и webhook бота.

Оба маршрута fail closed: пустой или неверный секрет даёт 401, поэтому
незащищённый вызов не может запустить рассылку или подменить привязку.
Секреты сравниваются constant-time и не логируются.
"""

from __future__ import annotations

import hashlib
import hmac
import threading
import time
from datetime import datetime, timezone
from typing import Any

import sqlalchemy as sa
from fastapi import APIRouter, Depends, Header, HTTPException, Request, status
from sqlalchemy.orm import Session

from .. import notifications
from ..config import settings
from ..db import get_db
from ..models import TelegramBinding
from ..slots import to_utc

router = APIRouter(tags=["internal"])

_START_RATE_LIMIT_SECONDS = 5.0
_start_last_seen: dict[int, float] = {}
_start_rate_lock = threading.Lock()


def reset_start_rate_limit() -> None:
    """Сбросить in-memory rate limit /start (используется в тестах)."""
    with _start_rate_lock:
        _start_last_seen.clear()


def _secret_matches(provided: str | None, expected: str) -> bool:
    if not expected or not provided:
        return False
    return hmac.compare_digest(
        provided.encode("utf-8"), expected.encode("utf-8")
    )


def _require_secret(provided: str | None, expected: str, detail: str) -> None:
    if not _secret_matches(provided, expected):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=detail,
        )


def _start_rate_limited(chat_id: int) -> bool:
    now = time.monotonic()
    with _start_rate_lock:
        previous = _start_last_seen.get(chat_id)
        if previous is not None and now - previous < _START_RATE_LIMIT_SECONDS:
            return True
        _start_last_seen[chat_id] = now
        # Демо: словарь маленький; изредка чистим старые записи.
        if len(_start_last_seen) > 1000:
            cutoff = now - _START_RATE_LIMIT_SECONDS
            stale = [
                key
                for key, seen_at in _start_last_seen.items()
                if seen_at < cutoff
            ]
            for key in stale:
                del _start_last_seen[key]
        return False


@router.post("/internal/notifications/run")
def run_notifications(
    x_cron_token: str | None = Header(default=None, alias="X-Cron-Token"),
    db: Session = Depends(get_db),
) -> dict[str, int]:
    """Запускает отправку созревших уведомлений по внешнему cron."""
    _require_secret(x_cron_token, settings.cron_secret, "Invalid cron token")
    summary = notifications.dispatch_due_notifications(db)
    db.commit()
    return {
        "sent": summary.sent,
        "skipped": summary.skipped,
        "failed": summary.failed,
        "retried": summary.retried,
    }


@router.post("/internal/telegram/webhook")
async def telegram_webhook(
    request: Request,
    x_telegram_bot_api_secret_token: str | None = Header(
        default=None, alias="X-Telegram-Bot-Api-Secret-Token"
    ),
    db: Session = Depends(get_db),
) -> dict[str, bool]:
    """Принимает апдейты Telegram: только private-чат, /start и /stop."""
    _require_secret(
        x_telegram_bot_api_secret_token,
        settings.telegram_webhook_secret,
        "Invalid webhook secret",
    )

    try:
        payload: Any = await request.json()
    except Exception:
        return {"ok": True}
    if not isinstance(payload, dict):
        return {"ok": True}

    message = payload.get("message")
    if not isinstance(message, dict):
        return {"ok": True}
    chat = message.get("chat")
    if not isinstance(chat, dict) or chat.get("type") != "private":
        return {"ok": True}
    chat_id = chat.get("id")
    if isinstance(chat_id, bool) or not isinstance(chat_id, int):
        return {"ok": True}
    text = message.get("text")
    if not isinstance(text, str) or not text.strip():
        return {"ok": True}

    parts = text.strip().split()
    command = parts[0].split("@", 1)[0]
    now = datetime.now(timezone.utc)

    if command == "/start":
        if _start_rate_limited(chat_id):
            return {"ok": True}
        if len(parts) < 2:
            return {"ok": True}
        token = parts[1].strip()
        if not token:
            return {"ok": True}
        token_hash = hashlib.sha256(token.encode("utf-8")).hexdigest()
        binding = db.scalar(
            sa.select(TelegramBinding).where(
                TelegramBinding.token_hash == token_hash
            )
        )
        if binding is None or binding.token_expires_at is None:
            return {"ok": True}
        if to_utc(binding.token_expires_at) <= now:
            return {"ok": True}
        binding.chat_id = chat_id
        binding.is_active = True
        binding.token_hash = None
        binding.token_expires_at = None
        binding.updated_at = now
        db.commit()
        return {"ok": True}

    if command == "/stop":
        bindings = list(
            db.scalars(
                sa.select(TelegramBinding).where(
                    TelegramBinding.chat_id == chat_id
                )
            )
        )
        if bindings:
            for binding in bindings:
                binding.is_active = False
                binding.chat_id = None
                binding.token_hash = None
                binding.token_expires_at = None
                binding.updated_at = now
            db.commit()
        return {"ok": True}

    return {"ok": True}
