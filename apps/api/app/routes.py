"""The HTTP API: one table of routes over the backend modules. The website and the Android app talk
only to this. Paths and response shapes match the old Next.js API, so existing clients keep working.

Sessions arrive as a cookie (website) or a Bearer token (Android app). Admin routes check the team
role's permissions on the server; hiding a button in the dashboard is never the only guard.
"""

from __future__ import annotations

import re
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any

from fastapi import Response

from . import admin, auth, catalog, config, demo, inventory, maps, orders, partner, pings, profiles, seed
from .core import all_settings, at, fail, id_param, integer, s, save_settings, valid_lat_lng
from .db import get

Row = dict[str, Any]


@dataclass
class Ctx:
    params: dict[str, str]
    query: dict[str, str]
    body: Row
    tokens: Callable[[str], str | None]
    ip: str
    cookies: list[tuple[str, str | None, int]] = field(default_factory=list)

    def user(self, realm: str) -> Row | None:
        return auth.session_user(realm, self.tokens(realm))

    def need(self, realm: str) -> Row:
        return self.user(realm) or fail(401, "Sign in to continue.")

    def set_cookie(self, realm: str, value: str | None) -> None:
        hours = config.ADMIN_SESSION_HOURS if realm == "admin" else config.USER_SESSION_DAYS * 24
        self.cookies.append((auth.cookie_name(realm), value, 0 if value is None else hours * 3600))


Handler = Callable[[Ctx], Any]
ROUTES: list[tuple[str, str, Handler, str]] = []


def on(method: str, path: str, handler: Handler, tag: str) -> None:
    ROUTES.append((method, path, handler, tag))


def _id(c: Ctx, name: str = "id") -> int:
    return id_param(c.params[name])


def _realm_q(c: Ctx) -> str:
    realm = c.query.get("realm", "")
    if realm not in auth.REALMS:
        fail(400, "Unknown login type.")
    return realm


# ---------- health ----------
def _health(c: Ctx) -> Row:
    db_ok = bool(get("SELECT 1 AS ok"))
    return {"ok": db_ok, "service": "parts-kart-api", "db": "up" if db_ok else "down", "time": at()}


on("GET", "/health", _health, "system")
on("GET", "/config", lambda c: {"local": config.LOCAL, "maps": {"browserKey": maps.browser_key(), "server": maps.server_enabled()}, **catalog.service_area()}, "system")

# ---------- login ----------
def _otp(c: Ctx) -> Row:
    out = auth.request_otp(c.body)
    return out if config.LOCAL else {"sent": out["sent"], "known": out["known"]}


def _verify(c: Ctx) -> Row:
    user, token = auth.verify_otp(c.body)
    c.set_cookie(c.body["realm"], token)
    # The Android app keeps the token and sends it as a Bearer header.
    return {"user": {"name": user["name"], "role": user["role"]}, **({"token": token} if c.body.get("client") == "app" else {})}


def _admin_login(c: Ctx) -> Row:
    user, token = auth.admin_login(c.body, c.ip)
    c.set_cookie("admin", token)
    return {"user": {"name": user["name"], "role": user["role"], "email": user["email"], "permissions": auth.permissions(user)}}


def _logout(c: Ctx) -> Row:
    realm = c.body.get("realm")
    if realm not in auth.REALMS:
        fail(400, "Unknown login type.")
    ended = auth.end_session(c.tokens(realm))
    if ended and realm == "shop":
        # Nobody is answering for this shop on that device any more; the demo autopilot may take over
        # once no other device is signed in to the shop.
        if not get("SELECT 1 AS ok FROM sessions WHERE user_id = %s AND realm = 'shop'", ended["user_id"]):
            from .db import run

            run("UPDATE stores SET manual = false WHERE owner_user_id = %s", ended["user_id"])
    c.set_cookie(realm, None)
    return {"ok": True}


on("POST", "/auth/otp", _otp, "auth")
on("POST", "/auth/verify", _verify, "auth")
on("POST", "/auth/admin/login", _admin_login, "auth")
on("GET", "/auth/me", lambda c: auth.me(_realm_q(c), c.user(_realm_q(c))), "auth")
on("POST", "/auth/logout", _logout, "auth")

# ---------- profiles (every role) ----------
on("GET", "/profile", lambda c: profiles.get_profile(_realm_q(c), c.need(_realm_q(c))), "profile")
on("POST", "/profile", lambda c: profiles.update_profile(_realm_q(c), c.need(_realm_q(c)), c.body), "profile")
on("POST", "/profile/password", lambda c: auth.change_password(c.need("admin"), c.body), "profile")
on("POST", "/profile/addresses", lambda c: profiles.save_address(c.need("customer"), c.body), "profile")
on("POST", "/profile/addresses/:id/remove", lambda c: profiles.remove_address(c.need("customer"), _id(c)), "profile")
on("POST", "/profile/vehicles/:id/remove", lambda c: profiles.remove_vehicle(c.need("customer"), _id(c)), "profile")
on("POST", "/push/register", lambda c: profiles.register_device(_realm_q(c), c.need(_realm_q(c)), c.body), "profile")
on("POST", "/push/unregister", lambda c: profiles.unregister_device(c.body), "profile")

# ---------- maps (Google, through the server key) ----------
def _bias() -> tuple[float, float] | None:
    city = get("SELECT lat, lng FROM cities ORDER BY id LIMIT 1")
    return (city["lat"], city["lng"]) if city else None


def _autocomplete(c: Ctx) -> Row:
    q = s(c.query.get("q"), 120)
    if len(q) < 3:
        return {"enabled": maps.server_enabled(), "results": []}
    res = maps.autocomplete(q, s(c.query.get("session"), 80), _bias())
    return {"enabled": res is not None, "results": res or []}


def _place(c: Ctx) -> Row:
    found = maps.place(s(c.params["id"], 200), s(c.query.get("session"), 80))
    if found is None:
        fail(404 if maps.server_enabled() else 503, "That place could not be found." if maps.server_enabled() else "Google Maps is not set up on the server.")
    found["serviceable"] = bool(found.get("pincode") and catalog.find_pin(found["pincode"]))
    return found


def _static(c: Ctx) -> Response:
    markers = []
    for raw in c.query.get("m", "").split(";")[:6]:
        bits = raw.split(",")
        if len(bits) == 3 and re.fullmatch(r"[A-Z]", bits[0]):
            pt = valid_lat_lng(bits[1], bits[2])
            if pt:
                markers.append((bits[0], pt[0], pt[1]))
    png = maps.static_map(markers)
    if png is None:
        fail(503 if not maps.server_enabled() else 502, "Map images need a Google Maps server key.")
    return Response(png, media_type="image/png", headers={"Cache-Control": "private, max-age=60"})


on("GET", "/maps/autocomplete", _autocomplete, "maps")
on("GET", "/maps/place/:id", _place, "maps")
on("GET", "/maps/static", _static, "maps")

# ---------- customer: catalog ----------
on("GET", "/catalog/vehicles", lambda c: {"vehicles": catalog.vehicles(), "categories": catalog.categories()}, "catalog")
on("GET", "/catalog/search", lambda c: catalog.search_parts(c.query.get("vehicleId"), c.query.get("fuel"), c.query.get("q"), c.query.get("category")), "catalog")
on("GET", "/pincode/:pin", lambda c: catalog.pin_info(c.params["pin"]), "catalog")

# ---------- customer: availability, checkout, tracking ----------
on("POST", "/requests", lambda c: pings.start_request((c.user("customer") or {}).get("id"), c.body), "orders")
on("GET", "/requests/:id", lambda c: pings.request_state(c.params["id"]), "orders")
on("POST", "/payments", lambda c: orders.create_payment(c.need("customer"), c.body), "orders")
on("POST", "/payments/:id/complete", lambda c: orders.complete_payment(c.need("customer"), _id(c), c.body.get("outcome")), "orders")
on("POST", "/orders", lambda c: orders.place_order(c.need("customer"), c.body), "orders")
on("GET", "/orders", lambda c: {"orders": orders.orders_for_user(c.need("customer")["id"])}, "orders")


def _my_order(c: Ctx) -> Row:
    o = orders.order_by_code(c.params["code"])
    me = c.user("customer")
    staff = c.user("admin")
    if not o or (not staff and (not me or o["user_id"] != me["id"])):
        if me or staff:
            fail(404, "We could not find that order.")
        fail(401, "Sign in to see this order.")
    return o


def _part_request(c: Ctx) -> Row:
    photo = orders.save_file(c.body["photo"], "part-request") if c.body.get("photo") else None
    return admin.create_part_request(c.user("customer"), c.body, photo)


on("GET", "/orders/:code", lambda c: orders.order_for_customer(_my_order(c)), "orders")
on("POST", "/orders/:code/cancel", lambda c: orders.cancel_order(_my_order(c), s(c.body.get("reason"), 120) or "Cancelled by the customer"), "orders")
on("POST", "/orders/:code/slot", lambda c: orders.book_slot(_my_order(c), c.body.get("slotAt")), "orders")
on("POST", "/part-requests", _part_request, "orders")

# ---------- partner app ----------
def _my_store(c: Ctx) -> Row:
    return partner.store_for_user(c.need("shop"))


def _answer_mine(c: Ctx) -> Row:
    st = _my_store(c)
    p = pings.ping_by_id(_id(c))
    if not p or p["store_id"] != st["id"]:
        fail(404, "Ping not found.")
    return pings.answer_ping(p, c.body.get("answer"))


def _sample(c: Ctx) -> Response:
    st = _my_store(c)
    slug = re.sub(r"[^a-z0-9]+", "-", st["name"].lower()).strip("-")
    return Response(
        inventory.sample_export(st),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{slug}-stock-export.csv"'},
    )


on("POST", "/partner/join", lambda c: partner.join_partner(c.body), "partner")
on("GET", "/partner/state", lambda c: partner.partner_state(_my_store(c)), "partner")
on("POST", "/partner/store", lambda c: partner.update_store(_my_store(c), c.body), "partner")
on("POST", "/partner/profile", lambda c: partner.update_store_profile(_my_store(c), c.need("shop"), c.body), "partner")
on("POST", "/partner/pings/:id/answer", _answer_mine, "partner")
on("GET", "/partner/payouts", lambda c: orders.ledger_for_store(_my_store(c)["id"]), "partner")
on("GET", "/partner/stock", lambda c: inventory.stock_for_store(_my_store(c)), "partner")
on("POST", "/partner/stock/import", lambda c: inventory.import_stock(_my_store(c), c.body), "partner")
on("GET", "/partner/stock/sample", _sample, "partner")
on("POST", "/partner/orders/:id/invoice", lambda c: orders.attach_invoice(_my_store(c)["id"], _id(c), c.body.get("file")), "partner")


# The backup SMS link: the same Yes or No card, opened in the browser without a login.
def _ping_link(c: Ctx) -> Row:
    p = pings.ping_by_token(c.params["token"]) or fail(404, "This link is not valid.")
    st = pings.store_by_id(p["store_id"])
    return {"now": at(), "shop": st["name"], "ping": pings.ping_card(p)}


on("GET", "/ping/:token", _ping_link, "partner")
on("POST", "/ping/:token/answer", lambda c: pings.answer_ping(pings.ping_by_token(c.params["token"]) or fail(404, "This link is not valid."), c.body.get("answer")), "partner")


# ---------- rider ----------
def _rider_jobs(c: Ctx) -> Row:
    r = profiles.rider_for(c.need("rider"))
    return {"rider": r["name"], "onDuty": bool(r["on_duty"]), "active": bool(r["is_active"]), "jobs": orders.rider_jobs(r["id"])}


def _my_job(c: Ctx) -> Row:
    """A job opened from the rider app: it must belong to the signed-in rider."""
    r = profiles.rider_for(c.need("rider"))
    d = orders.job_by_token(c.params["token"])
    if d["rider_id"] != r["id"]:
        fail(404, "This job is not assigned to you.")
    return d


on("GET", "/rider/jobs", _rider_jobs, "rider")
on("POST", "/rider/duty", lambda c: profiles.set_duty(c.need("rider"), c.body.get("on")), "rider")
on("POST", "/rider/location", lambda c: profiles.report_location(c.need("rider"), c.body), "rider")
on("GET", "/rider/jobs/:token", lambda c: orders.job_dto(_my_job(c)), "rider")
on("POST", "/rider/jobs/:token/pickup", lambda c: orders.pickup(_my_job(c), c.body), "rider")
on("POST", "/rider/jobs/:token/fail", lambda c: orders.pickup_failed(_my_job(c), c.body.get("reason")), "rider")
on("POST", "/rider/jobs/:token/drop", lambda c: orders.drop(_my_job(c), c.body), "rider")
# The job link from the rider's SMS works without signing in (the token is the key), as in the plan.
on("GET", "/job/:token", lambda c: orders.job_dto(orders.job_by_token(c.params["token"])), "rider")
on("POST", "/job/:token/pickup", lambda c: orders.pickup(orders.job_by_token(c.params["token"]), c.body), "rider")
on("POST", "/job/:token/fail", lambda c: orders.pickup_failed(orders.job_by_token(c.params["token"]), c.body.get("reason")), "rider")
on("POST", "/job/:token/drop", lambda c: orders.drop(orders.job_by_token(c.params["token"]), c.body), "rider")
on("POST", "/job/:token/manual", lambda c: admin.set_order_autopilot(orders.job_by_token(c.params["token"])["order_id"], False), "rider")


# ---------- admin and garage ----------
def staff(c: Ctx, perm: str) -> Row:
    u = c.need("admin")
    if perm not in auth.permissions(u):
        fail(403, "Your team role cannot do this. Ask an admin.")
    return u


def _city_id() -> int:
    return get("SELECT id FROM cities ORDER BY id LIMIT 1")["id"]


def A(perm: str, fn: Callable[[Ctx], Any]) -> Handler:
    def handler(c: Ctx) -> Any:
        staff(c, perm)
        return fn(c)

    return handler


def _cancel_admin(c: Ctx) -> Row:
    o = orders.order_by_id(_id(c)) or fail(404, "Order not found.")
    return orders.cancel_order(o, s(c.body.get("reason"), 120) or "Cancelled by operations")


def _assign(c: Ctx) -> Row:
    rid = integer(c.body.get("riderId")) if c.body.get("riderId") not in (None, "") else None
    return orders.assign_rider(_id(c), rid)


def _outbox(c: Ctx) -> Row:
    from .notify import outbox

    return {"messages": outbox(100)}


on("GET", "/admin/overview", A("orders", lambda c: admin.overview()), "admin")
on("GET", "/admin/orders", A("orders", lambda c: {"orders": admin.order_board(), "riders": admin.riders_list()}), "admin")
on("POST", "/admin/orders/:id/assign", A("orders", _assign), "admin")
on("POST", "/admin/orders/:id/cancel", A("orders", _cancel_admin), "admin")
on("POST", "/admin/orders/:id/autopilot", A("orders", lambda c: admin.set_order_autopilot(_id(c), c.body.get("on"))), "admin")
on("POST", "/admin/orders/:id/sourced", A("desk", lambda c: orders.desk_sourced(_id(c))), "admin")
on("POST", "/admin/orders/:id/installed", A("garage", lambda c: orders.mark_installed(_id(c))), "admin")
on("GET", "/admin/requests", A("pings", lambda c: {"requests": admin.live_requests()}), "admin")
on("GET", "/admin/stores", A("shops", lambda c: {"stores": partner.admin_stores()}), "admin")
on("POST", "/admin/stores/:id", A("shops", lambda c: partner.admin_update_store(_id(c), c.body)), "admin")
on("GET", "/admin/riders", A("riders", lambda c: {"riders": admin.admin_riders()}), "admin")
on("POST", "/admin/riders", A("riders", lambda c: admin.add_rider(c.body)), "admin")
on("POST", "/admin/riders/:id", A("riders", lambda c: admin.update_rider(_id(c), c.body)), "admin")
on("GET", "/admin/map", A("orders", lambda c: admin.map_overview()), "admin")
on(
    "GET", "/admin/catalog",
    A("catalog", lambda c: {"parts": catalog.admin_parts(c.query.get("q"), c.query.get("category")), "categories": catalog.categories(), "vehicles": catalog.vehicles()}),
    "admin",
)
on("GET", "/admin/parts/:id", A("catalog", lambda c: catalog.admin_part(_id(c))), "admin")
on("POST", "/admin/parts", A("catalog", lambda c: catalog.save_part(None, c.body)), "admin")
on("POST", "/admin/parts/:id", A("catalog", lambda c: catalog.save_part(_id(c), c.body)), "admin")
on("GET", "/admin/matches", A("matches", lambda c: {"rows": inventory.review_queue()}), "admin")
on("POST", "/admin/matches/:id", A("matches", lambda c: inventory.resolve_match(_id(c), c.body)), "admin")
on("GET", "/admin/desk", A("desk", lambda c: {"requests": admin.desk_list()}), "admin")
on("POST", "/admin/desk/:id", A("desk", lambda c: admin.desk_update(_id(c), c.body)), "admin")
on("GET", "/admin/hub", A("hub", lambda c: {"stock": inventory.hub_stock(_city_id())}), "admin")
on("POST", "/admin/hub", A("hub", lambda c: inventory.set_hub_stock(_city_id(), c.body)), "admin")
on("GET", "/admin/zones", A("zones", lambda c: catalog.admin_zones()), "admin")
on("POST", "/admin/zones/:id", A("zones", lambda c: (catalog.save_zone(_id(c), c.body), {"ok": True})[1]), "admin")
on("POST", "/admin/pincodes", A("zones", lambda c: catalog.save_pincode(c.body)), "admin")
on("POST", "/admin/pincodes/:pin/remove", A("zones", lambda c: (catalog.remove_pincode(c.params["pin"]), {"ok": True})[1]), "admin")
on("GET", "/admin/payouts", A("payouts", lambda c: admin.payout_report()), "admin")
on("POST", "/admin/payouts/settle", A("payouts", lambda c: orders.settle(c.body.get("day"))), "admin")
on("GET", "/admin/reports/no-answers", A("reports", lambda c: {"parts": admin.no_answer_report()}), "admin")
on("GET", "/admin/garage", A("garage", lambda c: {"orders": admin.garage_board()}), "admin")
on("GET", "/admin/settings", A("settings", lambda c: all_settings()), "admin")
on("POST", "/admin/settings", A("settings", lambda c: (save_settings(c.body), all_settings())[1]), "admin")
on("GET", "/admin/outbox", A("outbox", _outbox), "admin")
on("GET", "/admin/team", A("team", lambda c: {"team": admin.team_list()}), "admin")
on("POST", "/admin/team", A("team", lambda c: admin.add_team_member(c.body)), "admin")
on("POST", "/admin/team/:id", A("team", lambda c: admin.update_team_member(c.need("admin"), _id(c), c.body)), "admin")


# ---------- files ----------
def _file(c: Ctx) -> Response:
    f = get("SELECT mime, data FROM files WHERE token = %s", s(c.params["token"], 40)) or fail(404, "File not found.")
    return Response(bytes(f["data"]), media_type=f["mime"], headers={"Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff"})


on("GET", "/files/:token", _file, "files")


# ---------- local demo ----------
def local() -> None:
    if not config.LOCAL:
        fail(404, "Not found.")


def L(fn: Callable[[Ctx], Any]) -> Handler:
    def handler(c: Ctx) -> Any:
        local()
        return fn(c)

    return handler


on("GET", "/demo", L(lambda c: {"accounts": demo.accounts(), "scenarios": demo.scenarios(), "settings": all_settings()}), "demo")
on("GET", "/demo/outbox", L(lambda c: {"messages": __import__("app.notify", fromlist=["outbox"]).outbox(60)}), "demo")
on("GET", "/demo/near/:pin", L(lambda c: {"shops": demo.shops_near(c.params["pin"])}), "demo")
on("POST", "/demo/settings", L(lambda c: (save_settings(c.body), all_settings())[1]), "demo")
on("POST", "/demo/reset", L(lambda c: (seed.reset_demo(), {"ok": True})[1]), "demo")
