"""Минимальный клиент Telegram Bot API на стандартной библиотеке.

Токен бота и URL запроса никогда не попадают в текст исключений: они
уходят только в HTTP-запрос. Наружу отдаём безопасный код/описание и
``retry_after`` для 429.
"""

from __future__ import annotations

import json
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass
from typing import Any

API_BASE = "https://api.telegram.org"


@dataclass(frozen=True)
class SentMessage:
    """Результат успешной отправки сообщения."""

    message_id: int


class TelegramAPIError(Exception):
    """Ошибка Telegram Bot API без секретов и ПДн в сообщении."""

    def __init__(self, message: str, retry_after: int | None = None) -> None:
        super().__init__(message)
        self.message = message
        self.retry_after = retry_after


def _body_bytes(raw: Any) -> bytes:
    if isinstance(raw, bytes):
        return raw
    if isinstance(raw, bytearray):
        return bytes(raw)
    if isinstance(raw, str):
        return raw.encode("utf-8", errors="replace")
    return b""


def _parse_json_body(raw: Any) -> dict[str, Any]:
    try:
        data = json.loads(_body_bytes(raw).decode("utf-8"))
    except (UnicodeDecodeError, ValueError):
        return {}
    return data if isinstance(data, dict) else {}


def _retry_after(data: dict[str, Any]) -> int | None:
    parameters = data.get("parameters")
    if not isinstance(parameters, dict):
        return None
    value = parameters.get("retry_after")
    if isinstance(value, bool):
        return None
    try:
        parsed = int(value)
    except (TypeError, ValueError):
        return None
    return parsed if parsed >= 0 else None


def _safe_description(
    data: dict[str, Any], *, token: str, url: str
) -> str | None:
    description = data.get("description")
    if not isinstance(description, str):
        return None
    safe = description.strip()
    if token:
        safe = safe.replace(token, "[redacted]")
    safe = safe.replace(url, "[telegram]")
    safe = safe.replace(API_BASE, "[telegram]")
    safe = " ".join(safe.split())
    return safe[:200] or None


def _close_quietly(response: Any) -> None:
    close = getattr(response, "close", None)
    if callable(close):
        try:
            close()
        except Exception:
            pass


def _read_response(response: Any) -> Any:
    try:
        return response.read()
    finally:
        _close_quietly(response)


def send_message(
    chat_id: int,
    text: str,
    *,
    token: str,
    timeout: float = 10.0,
    opener: Any = None,
) -> SentMessage:
    """Отправляет текст в Telegram через ``sendMessage``.

    ``opener`` подменяется в тестах; по умолчанию используется
    ``urllib.request.urlopen``. Любая сетевая/HTTP-ошибка превращается в
    ``TelegramAPIError`` без токена и URL.
    """
    if not isinstance(token, str) or not token.strip():
        raise TelegramAPIError("Telegram bot token is not configured")

    url = f"{API_BASE}/bot{token}/sendMessage"
    payload = urllib.parse.urlencode(
        {"chat_id": int(chat_id), "text": str(text)}
    ).encode("utf-8")
    request = urllib.request.Request(
        url,
        data=payload,
        headers={"Content-Type": "application/x-www-form-urlencoded"},
        method="POST",
    )
    if opener is None:
        open_callable = urllib.request.urlopen
    elif callable(opener):
        open_callable = opener
    else:
        open_callable = opener.open

    try:
        response = open_callable(request, timeout=timeout)
    except urllib.error.HTTPError as exc:
        try:
            raw = _read_response(exc)
        except Exception:
            raw = b""
        data = _parse_json_body(raw)
        retry_after = _retry_after(data)
        description = _safe_description(data, token=token, url=url)
        if exc.code == 429:
            message = "Telegram API rate limited"
            if retry_after is not None:
                message += f" (retry after {retry_after}s)"
        else:
            message = f"Telegram API HTTP {exc.code}"
            if description:
                message += f": {description}"
        raise TelegramAPIError(message, retry_after=retry_after) from None
    except Exception as exc:
        # str(exc) у urllib содержит URL с токеном — не переносим его.
        raise TelegramAPIError(
            f"Telegram API request failed ({type(exc).__name__})"
        ) from None

    try:
        raw = _read_response(response)
    except Exception as exc:
        raise TelegramAPIError(
            f"Telegram API response failed ({type(exc).__name__})"
        ) from None

    data = _parse_json_body(raw)
    if data.get("ok") is False:
        retry_after = _retry_after(data)
        description = _safe_description(data, token=token, url=url)
        message = "Telegram API error"
        if description:
            message += f": {description}"
        raise TelegramAPIError(message, retry_after=retry_after)

    result = data.get("result")
    message_id = result.get("message_id") if isinstance(result, dict) else None
    if isinstance(message_id, bool) or not isinstance(message_id, int):
        raise TelegramAPIError("Telegram API returned invalid response")
    return SentMessage(message_id=message_id)
