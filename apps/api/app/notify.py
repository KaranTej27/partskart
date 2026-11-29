"""Notifications. Every push and SMS is written to the notifications table (the outbox), which the
Partner app, the rider screens and the admin "Messages sent" page read.

Push messages also go to the phone through Expo push when the person has a registered device.
SMS stays in the outbox: no SMS provider (MSG91) is connected yet.
"""

from __future__ import annotations

from typing import Any

from . import push
from .core import at
from .db import after_commit, all_, get, insert, placeholders, run

RING_CHANNEL = "pings-ring"
UPDATE_CHANNEL = "updates"


def _user_for(audience: str, ref_id: int | None) -> int | None:
    if ref_id is None:
        return None
    if audience == "shop":
        row = get("SELECT owner_user_id FROM stores WHERE id = %s", ref_id)
        return row["owner_user_id"] if row else None
    if audience == "rider":
        row = get("SELECT user_id FROM riders WHERE id = %s", ref_id)
        return row["user_id"] if row else None
    if audience == "customer":
        return ref_id
    return None


REALM_OF = {"shop": "shop", "rider": "rider", "customer": "customer"}


def device_tokens(audience: str, ref_id: int | None) -> list[str]:
    user_id = _user_for(audience, ref_id)
    realm = REALM_OF.get(audience)
    if not user_id or not realm:
        return []
    return [r["token"] for r in all_("SELECT token FROM device_tokens WHERE user_id = %s AND realm = %s", user_id, realm)]


def notify(
    channel: str,
    audience: str,
    ref_id: int | None,
    to_label: str,
    title: str,
    body: str,
    link: str | None = None,
    *,
    ring: bool = False,
    data: dict[str, Any] | None = None,
) -> int:
    delivery = "outbox"
    tokens: list[str] = []
    if channel == "push" and audience != "admin":
        tokens = device_tokens(audience, ref_id)
        delivery = "push_sent" if tokens else "no_device"
    nid = insert(
        "notifications",
        {
            "channel": channel,
            "audience": audience,
            "ref_id": ref_id,
            "to_label": to_label,
            "title": title,
            "body": body,
            "link": link,
            "delivery": delivery,
            "created_at": at(),
        },
    )
    if tokens:
        payload = {"url": link or "/", **(data or {})}
        after_commit(
            lambda: push.enqueue(tokens, title, body, payload, RING_CHANNEL if ring else UPDATE_CHANNEL, ring)
        )
    return nid


def forget_dead_tokens() -> None:
    dead = push.take_dead_tokens()
    if dead:
        run(f"DELETE FROM device_tokens WHERE token IN ({placeholders(len(dead))})", *dead)


def outbox(limit: int = 80) -> list[dict[str, Any]]:
    return all_("SELECT * FROM notifications ORDER BY id DESC LIMIT %s", limit)


def notices_for(audience: str, ref_id: int, limit: int = 12) -> list[dict[str, Any]]:
    return all_(
        "SELECT * FROM notifications WHERE audience = %s AND ref_id = %s ORDER BY id DESC LIMIT %s",
        audience,
        ref_id,
        limit,
    )
