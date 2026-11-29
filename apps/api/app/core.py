"""Small shared pieces: time, distance, tokens, errors, the tunable settings and input cleaning."""

from __future__ import annotations

import math
import re
import secrets
import time
from datetime import UTC, date, datetime, timedelta
from typing import Any, NoReturn

from .db import all_, get, run


class ApiError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status
        self.message = message


def fail(status: int, message: str) -> NoReturn:
    raise ApiError(status, message)


# ---------- time ----------
# Times are timezone-aware UTC datetimes in Python and timestamptz in PostgreSQL. They leave the API
# as ISO 8601 strings with milliseconds and a Z, the same shape JavaScript's toISOString() writes.

def now_ms() -> int:
    return int(time.time() * 1000)


def at(ms_value: float | None = None) -> datetime:
    """The datetime for an epoch-milliseconds value (now when omitted)."""
    if ms_value is None:
        return datetime.now(UTC)
    return datetime.fromtimestamp(ms_value / 1000, UTC)


def ms(value: datetime | str | None) -> int:
    """Epoch milliseconds of a datetime or ISO string; 0 when empty."""
    if not value:
        return 0
    if isinstance(value, str):
        value = parse_iso(value)
        if value is None:
            return 0
    return int(value.timestamp() * 1000)


def parse_iso(text: Any) -> datetime | None:
    if not isinstance(text, str) or not text:
        return None
    try:
        dt = datetime.fromisoformat(text.replace("Z", "+00:00"))
    except ValueError:
        return None
    return dt if dt.tzinfo else dt.replace(tzinfo=UTC)


def iso_text(dt: datetime | None) -> str | None:
    if dt is None:
        return None
    return dt.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%S.") + f"{dt.microsecond // 1000:03d}Z"


IST = timedelta(hours=5, minutes=30)


def day_of(ms_value: float | None = None) -> date:
    """The India-time calendar day a payout belongs to."""
    return (at(ms_value) + IST).date()


# ---------- ids ----------

def token(nbytes: int = 9) -> str:
    return secrets.token_urlsafe(nbytes)


def digits(n: int) -> str:
    return str(secrets.randbelow(10**n)).zfill(n)


def rand() -> float:
    return secrets.randbelow(1_000_000) / 1_000_000


# ---------- distance ----------

def km(a_lat: float, a_lng: float, b_lat: float, b_lng: float) -> float:
    """Straight-line distance. Used for the shop radius; road distance comes from maps.route()."""
    r = 6371.0
    d_lat = math.radians(b_lat - a_lat)
    d_lng = math.radians(b_lng - a_lng)
    s = math.sin(d_lat / 2) ** 2 + math.cos(math.radians(a_lat)) * math.cos(math.radians(b_lat)) * math.sin(d_lng / 2) ** 2
    return 2 * r * math.asin(math.sqrt(s))


def round1(n: float) -> float:
    return math.floor(n * 10 + 0.5) / 10


def js_round(n: float) -> int:
    """Math.round from JavaScript: halves go up."""
    return math.floor(n + 0.5)


# ---------- settings ----------
# The plan's starting values. All of them can be tuned from the admin dashboard during the pilot.
SETTING_DEFAULTS: dict[str, float] = {
    "wave_size": 5,            # shops per ping wave
    "wave_window_s": 120,      # seconds a wave stays open
    "max_waves": 2,            # then the hub
    "hold_minutes": 10,        # a Yes holds the part this long
    "sms_backup_s": 30,        # missed push, then SMS
    "confirm_window_s": 120,   # a Type A shop's one-tap confirm
    "pings_per_hour": 12,      # availability pings per shop per hour, so the app does not turn into noise
    "stale_days": 3,           # older stock rows read "likely available"
    "commission_pct": 12,      # placeholder: the real rate is still undecided
    "delivery_target_min": 60,
    "autopilot": 1,            # local demo: shops and riders act by themselves
    "auto_step_s": 8,          # local demo: seconds between autopilot steps
}

LIMITS: dict[str, tuple[float, float]] = {
    "wave_size": (1, 10),
    "wave_window_s": (10, 600),
    "max_waves": (1, 4),
    "hold_minutes": (1, 60),
    "sms_backup_s": (5, 300),
    "confirm_window_s": (10, 600),
    "pings_per_hour": (1, 200),
    "stale_days": (1, 30),
    "commission_pct": (0, 40),
    "delivery_target_min": (15, 240),
    "autopilot": (0, 1),
    "auto_step_s": (2, 120),
}


def _num(value: str) -> float | None:
    try:
        n = float(value)
    except (TypeError, ValueError):
        return None
    return n if math.isfinite(n) else None


def _tidy(n: float) -> float | int:
    return int(n) if float(n).is_integer() else n


def setting(key: str) -> float:
    row = get("SELECT value FROM settings WHERE key = %s", key)
    n = _num(row["value"]) if row else None
    return _tidy(n if n is not None else SETTING_DEFAULTS[key])


def all_settings() -> dict[str, float]:
    out = {k: _tidy(v) for k, v in SETTING_DEFAULTS.items()}
    for r in all_("SELECT key, value FROM settings"):
        n = _num(r["value"])
        if r["key"] in out and n is not None:
            out[r["key"]] = _tidy(n)
    return out


def save_settings(data: dict[str, Any]) -> None:
    for key in SETTING_DEFAULTS:
        if key not in data:
            continue
        n = _num(data[key]) if not isinstance(data[key], bool) else float(data[key])
        if n is None:
            fail(422, f"{key} must be a number.")
        lo, hi = LIMITS[key]
        if n < lo or n > hi:
            fail(422, f"{key} must be between {_tidy(lo)} and {_tidy(hi)}.")
        run(
            "INSERT INTO settings (key, value) VALUES (%s, %s) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
            key,
            str(_tidy(n)),
        )


# ---------- input helpers ----------

def s(value: Any, max_len: int = 400) -> str:
    """A trimmed string, or '' for anything that is not a string."""
    return value.strip()[:max_len] if isinstance(value, str) else ""


def integer(value: Any) -> int | None:
    if isinstance(value, bool):
        return None
    if isinstance(value, int):
        return value
    if isinstance(value, float) and value.is_integer():
        return int(value)
    if isinstance(value, str) and value.strip():
        try:
            f = float(value.strip())
        except ValueError:
            return None
        return int(f) if f.is_integer() else None
    return None


def number(value: Any) -> float | None:
    if isinstance(value, bool) or value is None:
        return None
    try:
        n = float(value)
    except (TypeError, ValueError):
        return None
    return n if math.isfinite(n) else None


def clean_phone(value: Any) -> str:
    d = re.sub(r"\D", "", str(value if value is not None else ""))
    ten = d[2:] if len(d) == 12 and d.startswith("91") else d
    return ten if re.fullmatch(r"[6-9]\d{9}", ten) else ""


EMAIL_RE = re.compile(r"^[^@\s]{1,64}@[^@\s]{1,190}\.[A-Za-z]{2,24}$")


def clean_email(value: Any) -> str:
    e = s(value, 254).lower()
    return e if EMAIL_RE.match(e) else ""


def mask_phone(p: str | None) -> str:
    """Phone numbers are never shown across parties. This is the only form that leaves the server."""
    return f"{p[:2]}••••••{p[-2:]}" if p else ""


def valid_lat_lng(lat: Any, lng: Any) -> tuple[float, float] | None:
    la, ln = number(lat), number(lng)
    if la is None or ln is None or not (-90 <= la <= 90) or not (-180 <= ln <= 180) or (la == 0 and ln == 0):
        return None
    return la, ln


def id_param(value: str) -> int:
    n = integer(value)
    if n is None:
        fail(400, "Bad id.")
    return n
