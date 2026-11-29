"""The Parts Kart API (FastAPI).

    uvicorn app.main:app --port 8000      (see apps/api/README.md)

Startup applies database migrations, seeds demo data into an empty database (local runs only) and
starts the one-second clock. Interactive API docs are at /api/docs.
"""

from __future__ import annotations

import json
import logging
import re
from contextlib import asynccontextmanager
from datetime import date, datetime
from decimal import Decimal
from pathlib import Path
from typing import Any

from fastapi import FastAPI, Request, Response
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

from . import config, db, engine, routes
from .core import ApiError, iso_text

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("partskart.api")


def _default(o: Any) -> Any:
    if isinstance(o, datetime):
        return iso_text(o)
    if isinstance(o, date):
        return o.isoformat()
    if isinstance(o, Decimal):
        return int(o) if o == o.to_integral_value() else float(o)
    if isinstance(o, (bytes, bytearray, memoryview)):
        return None
    raise TypeError(f"Cannot serialise {type(o).__name__}")


# The Android app's browser preview runs on another port, so local runs answer cross-origin requests.
# No credentials are allowed cross-origin: cookie sessions stay same-origin only.
CORS = (
    {"Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "Content-Type, Authorization", "Access-Control-Allow-Methods": "GET, POST, OPTIONS"}
    if config.LOCAL
    else {}
)


def _json(body: Any, status: int, cookies: list[tuple[str, str | None, int]] | None = None) -> Response:
    res = Response(
        json.dumps(body, default=_default, ensure_ascii=False, separators=(",", ":")),
        status_code=status,
        media_type="application/json; charset=utf-8",
        headers={"Cache-Control": "no-store", **CORS},
    )
    for name, value, max_age in cookies or []:
        res.set_cookie(name, value or "", max_age=max_age, path="/", httponly=True, samesite="lax", secure=config.COOKIE_SECURE)
    return res


def migrate() -> None:
    from alembic import command
    from alembic.config import Config

    cfg = Config(str(Path(__file__).resolve().parent.parent / "alembic.ini"))
    command.upgrade(cfg, "head")


@asynccontextmanager
async def lifespan(_: FastAPI):  # type: ignore[no-untyped-def]
    if config.AUTO_MIGRATE:
        await run_in_threadpool(migrate)
    if config.AUTO_SEED:
        from . import seed

        def seed_if_empty() -> None:
            with db.connection():
                if seed.is_empty():
                    log.info("Empty database: seeding Tumakuru demo data")
                    db.tx(seed.seed)

        await run_in_threadpool(seed_if_empty)
    if config.RUN_ENGINE:
        engine.start()
    log.info("Parts Kart API ready (local helpers %s)", "on" if config.LOCAL else "off")
    yield
    engine.stop()
    db.close_pool()


app = FastAPI(
    title="Parts Kart API",
    version="2.0.0",
    description="Customer storefront, Partner (shop) app, rider app and admin dashboard share this API. See apps/api/README.md.",
    lifespan=lifespan,
    docs_url="/api/docs",
    openapi_url="/api/openapi.json",
    redoc_url=None,
)


def _bearer(request: Request) -> str | None:
    m = re.match(r"^Bearer (.+)$", request.headers.get("authorization", ""))
    return m.group(1) if m else None


def _client_ip(request: Request) -> str:
    fwd = request.headers.get("x-forwarded-for", "")
    return (fwd.split(",")[0].strip() if fwd else "") or (request.client.host if request.client else "unknown")


def _make_endpoint(handler: routes.Handler):  # type: ignore[no-untyped-def]
    async def endpoint(request: Request) -> Response:
        body: dict[str, Any] = {}
        if request.method == "POST":
            raw = await request.body()
            if raw:
                if len(raw) > 12_000_000:
                    return _json({"error": "That upload is too large."}, 413)
                try:
                    parsed = json.loads(raw)
                except ValueError:
                    return _json({"error": "The request body is not valid JSON."}, 400)
                if isinstance(parsed, dict):
                    body = parsed
        bearer = _bearer(request)
        cookies = request.cookies
        ctx = routes.Ctx(
            params={k: str(v) for k, v in request.path_params.items()},
            query=dict(request.query_params),
            body=body,
            tokens=lambda realm: bearer or cookies.get(f"pk_{realm}"),
            ip=_client_ip(request),
        )

        def run() -> Any:
            with db.connection():
                if config.RUN_ENGINE:
                    engine.tick()
                return handler(ctx)

        try:
            out = await run_in_threadpool(run)
        except ApiError as e:
            return _json({"error": e.message}, e.status, ctx.cookies)
        except Exception:
            log.exception("api error on %s %s", request.method, request.url.path)
            return _json({"error": "Something went wrong on our side. Try again."}, 500, ctx.cookies)
        if isinstance(out, Response):
            for k, v in CORS.items():
                out.headers[k] = v
            return out
        return _json(out if out is not None else {"ok": True}, 200, ctx.cookies)

    return endpoint


for method, path, handler, tag in routes.ROUTES:
    fastapi_path = "/api" + re.sub(r":(\w+)", r"{\1}", path)
    ep = _make_endpoint(handler)
    ep.__name__ = f"{method.lower()}_{re.sub(r'[^a-z0-9]+', '_', path.lower()).strip('_') or 'root'}"
    app.add_api_route(fastapi_path, ep, methods=[method], tags=[tag], summary=f"{method} {path}")


@app.options("/api/{rest:path}", include_in_schema=False)
async def preflight(rest: str) -> Response:
    return Response(status_code=204, headers=CORS)


@app.exception_handler(StarletteHTTPException)
async def http_error(_: Request, exc: StarletteHTTPException) -> Response:
    message = {404: "Not found.", 405: "That method is not allowed here."}.get(exc.status_code, str(exc.detail))
    return _json({"error": message}, exc.status_code)
