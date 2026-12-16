"""Тесты stdlib-клиента Telegram Bot API без реальной сети."""

from __future__ import annotations

import io
import json
import urllib.error

import pytest

from app import telegram
from app.telegram import SentMessage, TelegramAPIError, send_message

TOKEN = "123456:super-secret-bot-token"


class _FakeResponse:
    def __init__(self, body):
        self._body = body
        self.closed = False

    def read(self):
        return self._body

    def close(self):
        self.closed = True


def _fake_opener(body):
    calls = []

    def opener(request, timeout):
        calls.append((request, timeout))
        return _FakeResponse(body)

    return opener, calls


def test_send_message_posts_json_and_returns_message_id():
    opener, calls = _fake_opener(
        json.dumps({"ok": True, "result": {"message_id": 42}}).encode()
    )

    result = send_message(
        777,
        "Привет, тест!",
        token=TOKEN,
        timeout=5.0,
        opener=opener,
    )

    assert result == SentMessage(message_id=42)
    assert len(calls) == 1
    request, timeout = calls[0]
    assert timeout == 5.0
    assert request.full_url == f"https://api.telegram.org/bot{TOKEN}/sendMessage"
    assert request.get_method() == "POST"
    assert request.headers["Content-type"] == "application/x-www-form-urlencoded"
    import urllib.parse

    payload = urllib.parse.parse_qs(request.data.decode("utf-8"))
    assert payload == {"chat_id": ["777"], "text": ["Привет, тест!"]}


@pytest.mark.parametrize("token", ["", "   "])
def test_send_message_requires_non_empty_token(token):
    called = []

    def opener(request, timeout):
        called.append(True)
        return _FakeResponse(b'{"ok": true, "result": {"message_id": 1}}')

    with pytest.raises(TelegramAPIError):
        send_message(1, "text", token=token, opener=opener)

    assert called == []


def test_send_message_429_parses_retry_after_without_leaking_token():
    body = json.dumps(
        {
            "ok": False,
            "error_code": 429,
            "description": "Too Many Requests",
            "parameters": {"retry_after": 17},
        }
    ).encode()
    url = f"https://api.telegram.org/bot{TOKEN}/sendMessage"

    def opener(request, timeout):
        raise urllib.error.HTTPError(
            url, 429, "Too Many Requests", hdrs=None, fp=io.BytesIO(body)
        )

    with pytest.raises(TelegramAPIError) as error:
        send_message(1, "text", token=TOKEN, opener=opener)

    exc = error.value
    assert exc.retry_after == 17
    assert "rate limited" in str(exc)
    assert TOKEN not in str(exc)
    assert "api.telegram.org" not in str(exc)
    assert url not in str(exc)


@pytest.mark.parametrize("status_code", [400, 401, 403, 404, 500, 502])
def test_send_message_http_error_is_safe(status_code):
    body = json.dumps(
        {
            "ok": False,
            "error_code": status_code,
            "description": f"failure with {TOKEN} at https://api.telegram.org/bot{TOKEN}/sendMessage",
        }
    ).encode()
    url = f"https://api.telegram.org/bot{TOKEN}/sendMessage"

    def opener(request, timeout):
        raise urllib.error.HTTPError(
            url, status_code, "Failure", hdrs=None, fp=io.BytesIO(body)
        )

    with pytest.raises(TelegramAPIError) as error:
        send_message(1, "text", token=TOKEN, opener=opener)

    text = str(error.value)
    assert TOKEN not in text
    assert "api.telegram.org" not in text
    assert "[redacted]" in text or "Telegram API" in text


@pytest.mark.parametrize(
    "failure",
    [
        urllib.error.URLError(f"network down https://api.telegram.org/bot{TOKEN}"),
        TimeoutError(f"timeout {TOKEN}"),
        OSError(f"connection reset {TOKEN}"),
    ],
)
def test_send_message_network_errors_are_safe(failure):
    def opener(request, timeout):
        raise failure

    with pytest.raises(TelegramAPIError) as error:
        send_message(1, "text", token=TOKEN, opener=opener)

    text = str(error.value)
    assert TOKEN not in text
    assert "api.telegram.org" not in text
    assert error.value.retry_after is None


def test_send_message_invalid_json_and_missing_message_id():
    def invalid_json(request, timeout):
        return _FakeResponse(b"not json")

    with pytest.raises(TelegramAPIError):
        send_message(1, "text", token=TOKEN, opener=invalid_json)

    def missing_id(request, timeout):
        return _FakeResponse(b'{"ok": true, "result": {}}')

    with pytest.raises(TelegramAPIError):
        send_message(1, "text", token=TOKEN, opener=missing_id)

    def ok_false(request, timeout):
        return _FakeResponse(
            json.dumps(
                {
                    "ok": False,
                    "description": "Bad Request",
                    "parameters": {"retry_after": 3},
                }
            ).encode()
        )

    with pytest.raises(TelegramAPIError) as error:
        send_message(1, "text", token=TOKEN, opener=ok_false)
    assert error.value.retry_after == 3


def test_default_opener_is_used_when_not_passed(monkeypatch):
    opener, calls = _fake_opener(
        json.dumps({"ok": True, "result": {"message_id": 9}}).encode()
    )
    monkeypatch.setattr(telegram.urllib.request, "urlopen", opener)

    result = send_message(10, "text", token=TOKEN)

    assert result.message_id == 9
    assert len(calls) == 1
