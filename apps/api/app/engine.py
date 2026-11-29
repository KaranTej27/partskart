"""The clock. In the plan this is a worker process on Redis queues. Here one background thread calls
tick() every second; API requests also nudge it so screens never wait a whole second. It moves every
countdown forward: ping answers and expiry, push reminders, the SMS backup, waves, holds, the hub
fallback and the demo autopilot.
"""

from __future__ import annotations

import logging
import threading
import time

from . import db
from .notify import forget_dead_tokens
from .orders import tick_orders
from .pings import tick_pings

log = logging.getLogger("partskart.engine")

_lock = threading.Lock()
_last = 0.0
_stop = threading.Event()
_thread: threading.Thread | None = None


def tick(force: bool = False) -> None:
    """Run one tick unless another is running or one ran in the last 0.4 s."""
    global _last
    now = time.monotonic()
    if not force and now - _last < 0.4:
        return
    if not _lock.acquire(blocking=False):
        return
    try:
        _last = now
        with db.connection():
            tick_pings()
            tick_orders()
            forget_dead_tokens()
    except Exception:  # keep the clock alive; the next tick tries again
        log.exception("tick failed")
    finally:
        _lock.release()


def _loop() -> None:
    while not _stop.wait(1.0):
        tick(force=True)


def start() -> None:
    global _thread
    if _thread and _thread.is_alive():
        return
    _stop.clear()
    _thread = threading.Thread(target=_loop, name="pk-engine", daemon=True)
    _thread.start()


def stop() -> None:
    _stop.set()
