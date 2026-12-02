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
    except Exception:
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
