"""Push notifications to the Android app through Expo's push service.

Expo hands each message to Firebase Cloud Messaging, so it reaches the phone even when the app is
closed. That needs an installed build of the app (not Expo Go) with Firebase credentials set up in
Expo (see apps/mobile/README.md). Phones register their token with POST /api/push/register.

Sending happens on a background thread after the database transaction commits, so a slow push
service never holds up a ping or an order.
"""

from __future__ import annotations

import logging
import queue
import threading
from typing import Any

import httpx

from . import config

log = logging.getLogger("partskart.push")

EXPO_URL = "https://exp.host/--/api/v2/push/send"

_q: queue.Queue[tuple[list[str], dict[str, Any]]] = queue.Queue(maxsize=1000)
_worker: threading.Thread | None = None
_dead_tokens: list[str] = []
_lock = threading.Lock()


def _send(tokens: list[str], message: dict[str, Any]) -> None:
    headers = {"Accept": "application/json", "Content-Type": "application/json"}
    if config.EXPO_ACCESS_TOKEN:
        headers["Authorization"] = f"Bearer {config.EXPO_ACCESS_TOKEN}"
    body = [{**message, "to": t} for t in tokens]
    try:
        res = httpx.post(EXPO_URL, json=body, headers=headers, timeout=10)
        data = res.json().get("data", []) if res.status_code < 500 else []
    except (httpx.HTTPError, ValueError) as e:
        log.warning("push send failed: %s", e)
        return
    for t, ticket in zip(tokens, data if isinstance(data, list) else []):
        if isinstance(ticket, dict) and ticket.get("status") == "error":
            details = ticket.get("details") or {}
            if details.get("error") == "DeviceNotRegistered":
                with _lock:
                    _dead_tokens.append(t)
            log.info("push rejected for a device: %s", ticket.get("message"))


def _run() -> None:
    while True:
        tokens, message = _q.get()
        try:
            _send(tokens, message)
        except Exception:  # never let the worker die
            log.exception("push worker error")


def take_dead_tokens() -> list[str]:
    """Tokens Expo says are gone; the caller deletes them from device_tokens."""
    with _lock:
        out = list(_dead_tokens)
        _dead_tokens.clear()
    return out


def enqueue(tokens: list[str], title: str, body: str, data: dict[str, Any], channel: str, ring: bool) -> bool:
    global _worker
    if not config.PUSH_ENABLED or not tokens:
        return False
    if _worker is None or not _worker.is_alive():
        _worker = threading.Thread(target=_run, name="pk-push", daemon=True)
        _worker.start()
    message = {
        "title": title,
        "body": body,
        "data": data,
        "priority": "high",
        "channelId": channel,
        "sound": "ping.wav" if ring else "default",
        "ttl": 120 if ring else 3600,
    }
    try:
        _q.put_nowait((tokens, message))
    except queue.Full:
        log.warning("push queue full; message dropped")
        return False
    return True
