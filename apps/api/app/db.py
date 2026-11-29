"""PostgreSQL access: a connection pool, one connection bound to each request or clock tick, and
four small helpers that the modules use (all_, get, run, tx).

Queries are plain SQL with %s placeholders. Write transactions take one advisory lock so they run
one at a time, which keeps the ping engine's "first Yes wins" rules simple and safe across threads.
"""

from __future__ import annotations

import atexit
import contextlib
import contextvars
from collections.abc import Callable, Iterator
from typing import Any, TypeVar

from psycopg import Connection
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool

from . import config

T = TypeVar("T")
Row = dict[str, Any]

_pool: ConnectionPool | None = None
_conn: contextvars.ContextVar[Connection | None] = contextvars.ContextVar("pk_conn", default=None)
_depth: contextvars.ContextVar[int] = contextvars.ContextVar("pk_tx_depth", default=0)

WRITE_LOCK_KEY = 7_202_611  # any constant; shared by every write transaction


def _configure(conn: Connection) -> None:
    conn.execute("SET TIME ZONE 'UTC'")
    conn.commit()


def pool() -> ConnectionPool:
    global _pool
    if _pool is None:
        _pool = ConnectionPool(
            config.DATABASE_URL,
            min_size=2,
            max_size=20,
            kwargs={"autocommit": True, "row_factory": dict_row},
            configure=_configure,
            open=True,
            timeout=15,
        )
        atexit.register(close_pool)
    return _pool


def close_pool() -> None:
    global _pool
    if _pool is not None:
        _pool.close()
        _pool = None


@contextlib.contextmanager
def connection() -> Iterator[Connection]:
    """Bind one pooled connection to the current request or tick. Nested calls reuse it."""
    current = _conn.get()
    if current is not None:
        yield current
        return
    with pool().connection() as conn:
        token = _conn.set(conn)
        depth_token = _depth.set(0)
        try:
            yield conn
        finally:
            _conn.reset(token)
            _depth.reset(depth_token)


def _c() -> Connection:
    conn = _conn.get()
    if conn is None:
        raise RuntimeError("No database connection is bound. Wrap the call in db.connection().")
    return conn


def _clean(params: tuple[Any, ...]) -> tuple[Any, ...]:
    return tuple(params)


def all_(sql: str, *params: Any) -> list[Row]:
    with _c().cursor() as cur:
        cur.execute(sql, _clean(params))  # type: ignore[arg-type]
        return list(cur.fetchall()) if cur.description else []


def get(sql: str, *params: Any) -> Row | None:
    with _c().cursor() as cur:
        cur.execute(sql, _clean(params))  # type: ignore[arg-type]
        return cur.fetchone() if cur.description else None


def run(sql: str, *params: Any) -> int:
    """Run a statement. An INSERT ... RETURNING id gives back the new id; anything else, the row count."""
    with _c().cursor() as cur:
        cur.execute(sql, _clean(params))  # type: ignore[arg-type]
        if cur.description:
            row = cur.fetchone()
            return int(next(iter(row.values()))) if row else 0
        return cur.rowcount


def insert(table: str, row: dict[str, Any], returning: str | None = "id") -> int:
    keys = list(row.keys())
    sql = f"INSERT INTO {table} ({', '.join(keys)}) VALUES ({', '.join(['%s'] * len(keys))})"
    if returning:
        sql += f" RETURNING {returning}"
    return run(sql, *[row[k] for k in keys])


_after: contextvars.ContextVar[list[Callable[[], None]] | None] = contextvars.ContextVar("pk_after_commit", default=None)


def after_commit(fn: Callable[[], None]) -> None:
    """Run fn once the current transaction commits (at once when there is none). Used for push sends."""
    pending = _after.get()
    if _depth.get() > 0 and pending is not None:
        pending.append(fn)
    else:
        fn()


def tx(fn: Callable[[], T]) -> T:
    """Run fn inside one transaction. Nested calls join the outer transaction."""
    conn = _c()
    depth = _depth.get()
    if depth > 0:
        return fn()
    _depth.set(depth + 1)
    pending: list[Callable[[], None]] = []
    after_token = _after.set(pending)
    try:
        with conn.transaction():
            conn.execute("SELECT pg_advisory_xact_lock(%s)", (WRITE_LOCK_KEY,))
            out = fn()
    finally:
        _depth.set(depth)
        _after.reset(after_token)
    for job in pending:
        job()
    return out


def in_tx() -> bool:
    return _depth.get() > 0


def placeholders(n: int) -> str:
    return ", ".join(["%s"] * n) if n else "NULL"
