"""Local demo only. Stands in for the real world the system cannot see: whether a shop actually has a
part on its shelf. Seeded stock lists and the shops' own answers on autopilot both read this, so they
agree with each other. Nothing here is a real shop's stock.
"""

from __future__ import annotations

from typing import Any

from .db import get

M32 = 0xFFFFFFFF


def _imul(a: int, b: int) -> int:
    return (a * b) & M32


def _mix(a: int, b: int) -> int:
    h = (_imul(a, 374761393) + _imul(b, 668265263)) & M32
    h = _imul(h ^ (h >> 13), 1274126177)
    return (h ^ (h >> 16)) & M32


def shop_deals_in(store_id: int, part: dict[str, Any]) -> bool:
    """Does this shop deal in the part's category and brand at all?"""
    row = get("SELECT brands FROM store_categories WHERE store_id = %s AND category_id = %s", store_id, part["category_id"])
    if not row:
        return False
    return part["brand"].lower() in [b.strip().lower() for b in row["brands"].split(",")]


def shop_has_part(store_id: int, part: dict[str, Any]) -> bool:
    """The hidden truth: is the part on this shop's shelf right now?"""
    if part.get("sim_scarce"):
        return False
    if not shop_deals_in(store_id, part):
        return False
    return _mix(store_id, part["id"]) % 100 < 55


def chance(a: int, b: int) -> float:
    """A repeatable 0..1 number for a pair of ids, for seeded variety."""
    return (_mix(a + 17, b + 91) % 10_000) / 10_000
