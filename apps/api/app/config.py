"""Settings, read once from the environment (and apps/api/.env when present).

Nothing secret has a default here. Keys that are missing switch the matching feature to its local
stand-in (maps fall back to straight-line distance, push falls back to the outbox only).
"""

from __future__ import annotations

import os
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def _load_dotenv() -> None:
    """A tiny .env reader, so local runs need no extra package. Real environment variables win."""
    path = ROOT / ".env"
    if not path.exists():
        return
    for raw in path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        value = value.strip().strip('"').strip("'")
        os.environ.setdefault(key, value)


_load_dotenv()


def _flag(name: str, default: bool) -> bool:
    value = os.environ.get(name)
    if value is None or value == "":
        return default
    return value.strip().lower() not in ("0", "false", "no", "off")


DATABASE_URL = os.environ.get(
    "DATABASE_URL",
    "postgresql://{user}:{pw}@{host}:{port}/{name}".format(
        user=os.environ.get("PK_DB_USER", "partskart"),
        pw=os.environ.get("PK_DB_PASSWORD", "partskart_local"),
        host=os.environ.get("PK_DB_HOST", "127.0.0.1"),
        port=os.environ.get("PK_DB_PORT", "5433"),
        name=os.environ.get("PK_DB_NAME", "partskart"),
    ),
)

# Local-only helpers: login codes on screen, /demo, the reset button, autopilot. PK_LOCAL=0 turns them off.
LOCAL = _flag("PK_LOCAL", True)
# Create tables and seed demo data on startup when the database is empty.
AUTO_MIGRATE = _flag("PK_AUTO_MIGRATE", True)
AUTO_SEED = _flag("PK_AUTO_SEED", LOCAL)
# Run the one-second clock (pings, waves, holds, autopilot) inside the API process.
RUN_ENGINE = _flag("PK_RUN_ENGINE", True)

COOKIE_SECURE = _flag("PK_COOKIE_SECURE", False)

# Team accounts created by the demo seed sign in with this password. Never committed: set it in .env.
SEED_ADMIN_PASSWORD = os.environ.get("PK_SEED_ADMIN_PASSWORD", "")

# Google Maps Platform. The server key stays on the server (Geocoding, Places, Routes, Static Maps).
# The browser key is public by design and must be restricted to your domains in Google Cloud.
GOOGLE_MAPS_SERVER_KEY = os.environ.get("GOOGLE_MAPS_SERVER_KEY", "")
GOOGLE_MAPS_BROWSER_KEY = os.environ.get("GOOGLE_MAPS_BROWSER_KEY", "")

# Push notifications through Expo's push service (which hands them to Firebase Cloud Messaging).
PUSH_ENABLED = _flag("PK_PUSH", True)
EXPO_ACCESS_TOKEN = os.environ.get("EXPO_ACCESS_TOKEN", "")

ADMIN_SESSION_HOURS = int(os.environ.get("PK_ADMIN_SESSION_HOURS", "12"))
USER_SESSION_DAYS = int(os.environ.get("PK_USER_SESSION_DAYS", "30"))
