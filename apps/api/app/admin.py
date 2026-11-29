"""Read models for the admin dashboard and the garage (plan §8), plus rider and team management."""

from __future__ import annotations

from typing import Any

from . import auth
from .catalog import part_by_id, part_dto, vehicle_of
from .core import at, clean_email, clean_phone, fail, mask_phone, ms, now_ms, s, setting
from .db import all_, get, insert, run, tx
from .orders import ACTIVE, LOCATION_FRESH_MS

Row = dict[str, Any]


def _n(sql: str, *params: Any) -> int:
    row = get(sql, *params)
    return int(row["n"] or 0) if row else 0


def overview() -> Row:
    marks = ", ".join(["%s"] * len(ACTIVE))
    return {
        "activeOrders": _n(f"SELECT COUNT(*) AS n FROM orders WHERE status IN ({marks})", *ACTIVE),
        "liveRequests": _n("SELECT COUNT(*) AS n FROM part_requests WHERE status IN ('PINGING', 'OFFERED')"),
        "needRider": _n("SELECT COUNT(*) AS n FROM orders WHERE status = 'SHOP_CONFIRMED'"),
        "deskOrders": _n("SELECT COUNT(*) AS n FROM orders WHERE status = 'HUB_FALLBACK'"),
        "pendingShops": _n("SELECT COUNT(*) AS n FROM stores WHERE status = 'PENDING'"),
        "reviewLines": _n("SELECT COUNT(*) AS n FROM import_rows WHERE status = 'REVIEW'"),
        "partRequests": _n("SELECT COUNT(*) AS n FROM catalog_requests WHERE status IN ('NEW', 'SOURCING')"),
        "unpaid": _n("SELECT COALESCE(SUM(payout), 0) AS n FROM payout_ledger WHERE settlement_id IS NULL"),
        "ridersOnDuty": _n("SELECT COUNT(*) AS n FROM riders WHERE is_active AND on_duty"),
        "garageWaiting": _n("SELECT COUNT(*) AS n FROM orders WHERE delivery = 'garage' AND status IN ('AT_GARAGE', 'SLOT_BOOKED')"),
        "autopilot": bool(setting("autopilot")),
    }


def _booking(order_id: int) -> Row | None:
    return get("SELECT b.slot_at, g.name FROM service_bookings b JOIN garage_bays g ON g.id = b.bay_id WHERE b.order_id = %s", order_id)


def order_board() -> list[Row]:
    rows = all_(
        """SELECT o.*, s.name AS store, s.inventory_mode AS mode, u.phone FROM orders o JOIN stores s ON s.id = o.store_id JOIN users u ON u.id = o.user_id
           ORDER BY (o.status IN ('DELIVERED', 'INSTALLED', 'CANCELLED', 'REFUNDED')), o.updated_at DESC LIMIT 60"""
    )
    out = []
    for o in rows:
        part = part_by_id(o["part_id"])
        d = get(
            """SELECT d.rider_id, r.name, d.token, d.status FROM deliveries d JOIN riders r ON r.id = d.rider_id
               WHERE d.order_id = %s AND d.status IN ('ASSIGNED', 'PICKED_UP', 'DROPPED') ORDER BY d.id DESC LIMIT 1""",
            o["id"],
        )
        events = all_("SELECT status, note, at FROM order_events WHERE order_id = %s ORDER BY id", o["id"])
        first = events[0]["at"] if events else None
        done = next((e["at"] for e in events if e["status"] in ("DELIVERED", "AT_GARAGE")), None)
        booking = _booking(o["id"])
        out.append(
            {
                "id": o["id"], "code": o["code"], "status": o["status"],
                "routing": o["route_state"] if o["status"] == "PLACED" else None,
                "active": o["status"] in ACTIVE, "title": f"{part['brand']} {part['name']}", "partNumber": part["part_number"],
                "vehicle": vehicle_of(o), "customer": o["customer_name"], "phone": mask_phone(o["phone"]), "pincode": o["pincode"],
                "delivery": o["delivery"], "payment": o["payment"], "price": o["price"], "commission": o["commission"],
                "store": o["store"], "source": o["source"], "pickupCode": o["otp"],
                "rider": {"id": d["rider_id"], "name": d["name"], "token": d["token"]} if d else None,
                "slot": {"at": booking["slot_at"], "bay": booking["name"]} if booking else None,
                "autopilot": bool(o["auto_advance"]), "events": events,
                "minutes": round((ms(done) - ms(first)) / 60_000) if first and done else None,
                "createdAt": o["created_at"], "updatedAt": o["updated_at"],
            }
        )
    return out


def set_order_autopilot(order_id: int, on: Any) -> Row:
    run(
        "UPDATE orders SET auto_advance = %s, next_auto_at = %s WHERE id = %s",
        bool(on), at(now_ms() + setting("auto_step_s") * 1000) if on else None, order_id,
    )
    return {"ok": True}


def riders_list() -> list[Row]:
    return [
        {"id": r["id"], "name": r["name"], "active": bool(r["is_active"]), "onDuty": bool(r["on_duty"]), "jobs": r["busy"]}
        for r in all_(
            """SELECT r.id, r.name, r.is_active, r.on_duty,
                      (SELECT COUNT(*) FROM deliveries d WHERE d.rider_id = r.id AND d.status IN ('ASSIGNED', 'PICKED_UP')) AS busy
               FROM riders r ORDER BY r.name"""
        )
    ]


def live_requests() -> list[Row]:
    out = []
    for r in all_("SELECT * FROM part_requests ORDER BY id DESC LIMIT 25"):
        part = part_by_id(r["part_id"])
        pings = all_(
            "SELECT p.*, s.name AS store FROM pings p JOIN stores s ON s.id = p.store_id WHERE p.request_id = %s AND p.order_id IS NULL ORDER BY p.wave, p.id",
            r["id"],
        )
        winner = get("SELECT name FROM stores WHERE id = %s", r["winner_store_id"]) if r["winner_store_id"] else None
        out.append(
            {
                "id": r["id"], "publicId": r["public_id"], "status": r["status"], "source": r["source"], "wave": r["wave"],
                "title": f"{part['brand']} {part['name']}", "partNumber": part["part_number"], "vehicle": vehicle_of(r),
                "pincode": r["pincode"], "winner": winner["name"] if winner else None, "holdUntil": r["hold_until"], "createdAt": r["created_at"],
                "pings": [
                    {
                        "store": p["store"], "wave": p["wave"], "status": p["status"], "ms": p["answer_ms"], "sms": bool(p["sms_sent_at"]),
                        "push": bool(p["push_sent_at"]), "auto": bool(p["sim_at"]),
                    }
                    for p in pings
                ],
            }
        )
    return out


def no_answer_report() -> list[Row]:
    rows = all_(
        """SELECT part_id, COUNT(*) AS total, COUNT(*) FILTER (WHERE status = 'YES') AS yes, COUNT(*) FILTER (WHERE status = 'NO') AS no,
                  COUNT(*) FILTER (WHERE status = 'EXPIRED') AS missed
           FROM pings WHERE kind = 'AVAILABILITY' AND status <> 'PENDING' GROUP BY part_id HAVING COUNT(*) >= 2
           ORDER BY (COUNT(*) FILTER (WHERE status = 'NO'))::float / COUNT(*) DESC, total DESC LIMIT 25"""
    )
    out = []
    for r in rows:
        p = part_by_id(r["part_id"])
        out.append({**part_dto(p), "pings": r["total"], "yes": r["yes"], "no": r["no"], "missed": r["missed"], "noShare": round(r["no"] / r["total"] * 100)})
    return out


# ---------- the part request desk ----------

def desk_list() -> list[Row]:
    out = []
    for r in all_("SELECT * FROM catalog_requests ORDER BY (status IN ('ANSWERED', 'CLOSED')), id DESC LIMIT 80"):
        photo = None
        if r["photo_file_id"]:
            f = get("SELECT token FROM files WHERE id = %s", r["photo_file_id"])
            photo = f"/api/files/{f['token']}" if f else None
        out.append(
            {
                "id": r["id"], "name": r["name"], "phone": mask_phone(r["phone"] or ""), "description": r["description"], "vehicle": r["vehicle"],
                "pincode": r["pincode"], "photo": photo, "status": r["status"], "note": r["note"], "createdAt": r["created_at"],
            }
        )
    return out


def desk_update(rid: int, data: Row) -> Row:
    get("SELECT id FROM catalog_requests WHERE id = %s", rid) or fail(404, "Request not found.")
    status = s(data.get("status"), 12)
    if status and status not in ("NEW", "SOURCING", "ANSWERED", "CLOSED"):
        fail(422, "Unknown status.")
    if status:
        run("UPDATE catalog_requests SET status = %s WHERE id = %s", status, rid)
    if isinstance(data.get("note"), str):
        run("UPDATE catalog_requests SET note = %s WHERE id = %s", s(data["note"], 400), rid)
    return {"ok": True}


def create_part_request(user: Row | None, data: Row, photo_file_id: int | None) -> Row:
    description = s(data.get("description"), 400)
    if len(description) < 4:
        fail(422, "Describe the part you need.")
    rid = insert(
        "catalog_requests",
        {
            "user_id": user["id"] if user else None, "name": s(data.get("name"), 80) or (user["name"] if user else None) or None,
            "phone": user["phone"] if user else "", "description": description, "vehicle": s(data.get("vehicle"), 120) or None,
            "pincode": s(data.get("pincode"), 6) or None, "photo_file_id": photo_file_id, "status": "NEW", "created_at": at(),
        },
    )
    return {"id": rid}


# ---------- settlement report ----------

def payout_report() -> Row:
    unpaid = all_(
        """SELECT l.store_id, s.name AS store, l.day, COUNT(*) AS n, SUM(l.sale) AS sales, SUM(l.commission) AS commission, SUM(l.payout) AS payout
           FROM payout_ledger l JOIN stores s ON s.id = l.store_id WHERE l.settlement_id IS NULL GROUP BY l.store_id, s.name, l.day ORDER BY l.day, s.name"""
    )
    paid = all_(
        """SELECT t.id, s.name AS store, t.day, t.orders_count, t.sales, t.commission, t.payout, t.ref, t.paid_at
           FROM settlements t JOIN stores s ON s.id = t.store_id ORDER BY t.paid_at DESC, t.id DESC LIMIT 60"""
    )
    days: list[str] = []
    for u in unpaid:
        if u["day"].isoformat() not in days:
            days.append(u["day"].isoformat())
    return {
        "commissionPct": setting("commission_pct"),
        "unpaid": [
            {"storeId": u["store_id"], "store": u["store"], "day": u["day"].isoformat(), "orders": u["n"], "sales": int(u["sales"]), "commission": int(u["commission"]), "payout": int(u["payout"])}
            for u in unpaid
        ],
        "unpaidDays": days,
        "unpaidTotal": sum(int(u["payout"]) for u in unpaid),
        "paid": [
            {"id": p["id"], "store": p["store"], "day": p["day"].isoformat(), "orders": p["orders_count"], "sales": p["sales"], "commission": p["commission"], "payout": p["payout"], "ref": p["ref"], "paidAt": p["paid_at"]}
            for p in paid
        ],
    }


# ---------- garage ----------

def garage_board() -> list[Row]:
    out = []
    for o in all_(
        """SELECT * FROM orders WHERE delivery = 'garage' AND status IN ('AT_GARAGE', 'SLOT_BOOKED', 'INSTALLED')
           ORDER BY (status = 'INSTALLED'), updated_at DESC LIMIT 40"""
    ):
        part = part_by_id(o["part_id"])
        booking = _booking(o["id"])
        out.append(
            {
                "id": o["id"], "code": o["code"], "status": o["status"], "title": f"{part['brand']} {part['name']}", "partNumber": part["part_number"],
                "vehicle": vehicle_of(o), "customer": o["customer_name"], "payment": o["payment"], "price": o["price"],
                "slot": {"at": booking["slot_at"], "bay": booking["name"]} if booking else None,
            }
        )
    return out


# ---------- riders ----------

def admin_riders() -> list[Row]:
    rows = all_(
        """SELECT r.*, u.phone, u.status AS account,
                  (SELECT COUNT(*) FROM deliveries d WHERE d.rider_id = r.id AND d.status IN ('ASSIGNED', 'PICKED_UP')) AS busy,
                  (SELECT COUNT(*) FROM deliveries d WHERE d.rider_id = r.id AND d.status = 'DROPPED') AS done,
                  (SELECT COUNT(*) FROM deliveries d JOIN orders o ON o.id = d.order_id
                    WHERE d.rider_id = r.id AND d.cash_collected AND d.dropped_at >= %s) AS cash_today
           FROM riders r JOIN users u ON u.id = r.user_id ORDER BY r.name""",
        at(now_ms() - 86_400_000),
    )
    fresh = now_ms() - LOCATION_FRESH_MS
    return [
        {
            "id": r["id"], "name": r["name"], "phone": mask_phone(r["phone"]), "vehicleNumber": r["vehicle_number"],
            "active": bool(r["is_active"]), "onDuty": bool(r["on_duty"]), "jobs": r["busy"], "delivered": r["done"],
            "location": {"lat": r["lat"], "lng": r["lng"], "at": r["location_at"]} if r["location_at"] and ms(r["location_at"]) > fresh else None,
        }
        for r in rows
    ]


def add_rider(data: Row) -> Row:
    name = s(data.get("name"), 80)
    phone = clean_phone(data.get("phone"))
    if not name:
        fail(422, "Enter the rider's name.")
    if not phone:
        fail(422, "Enter a 10 digit mobile number.")
    if get("SELECT 1 AS ok FROM users WHERE phone = %s", phone):
        fail(409, "This number already has an account.")
    city = get("SELECT id, lat, lng FROM cities ORDER BY id LIMIT 1")

    def work() -> Row:
        uid = insert("users", {"phone": phone, "name": name, "role": "rider", "created_at": at(), "updated_at": at()})
        rid = insert(
            "riders",
            {"user_id": uid, "city_id": city["id"], "name": name, "vehicle_number": s(data.get("vehicleNumber"), 20).upper() or None, "lat": city["lat"], "lng": city["lng"], "on_duty": False},
        )
        return {"ok": True, "id": rid}

    return tx(work)


def update_rider(rid: int, data: Row) -> Row:
    get("SELECT id FROM riders WHERE id = %s", rid) or fail(404, "Rider not found.")
    if isinstance(data.get("active"), bool):
        if not data["active"] and get("SELECT 1 AS ok FROM deliveries WHERE rider_id = %s AND status IN ('ASSIGNED', 'PICKED_UP')", rid):
            fail(409, "This rider has a job in progress. Reassign it first.")
        run("UPDATE riders SET is_active = %s WHERE id = %s", data["active"], rid)
    if "vehicleNumber" in data:
        run("UPDATE riders SET vehicle_number = %s WHERE id = %s", s(data.get("vehicleNumber"), 20).upper() or None, rid)
    return {"ok": True}


# ---------- team ----------

def team_list() -> list[Row]:
    return [
        {"id": u["id"], "name": u["name"], "email": u["email"], "role": u["role"], "active": u["status"] == "ACTIVE", "createdAt": u["created_at"]}
        for u in all_("SELECT id, name, email, role, status, created_at FROM users WHERE role IN ('admin', 'garage') ORDER BY role, name")
    ]


def add_team_member(data: Row) -> Row:
    uid = auth.create_team_account(
        s(data.get("email"), 254), s(data.get("name"), 80), s(data.get("role"), 10),
        data.get("password") if isinstance(data.get("password"), str) else "",
    )
    return {"ok": True, "id": uid}


def update_team_member(me: Row, uid: int, data: Row) -> Row:
    u = get("SELECT id, role FROM users WHERE id = %s AND role IN ('admin', 'garage')", uid) or fail(404, "Team member not found.")
    if isinstance(data.get("active"), bool):
        if u["id"] == me["id"] and not data["active"]:
            fail(409, "You cannot switch off your own account.")
        if not data["active"] and u["role"] == "admin" and _n("SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND status = 'ACTIVE'") <= 1:
            fail(409, "Keep at least one active admin.")
        run("UPDATE users SET status = %s, updated_at = now() WHERE id = %s", "ACTIVE" if data["active"] else "DISABLED", uid)
        if not data["active"]:
            run("DELETE FROM sessions WHERE user_id = %s", uid)
    if data.get("role") in ("admin", "garage"):
        if u["id"] == me["id"] and data["role"] != "admin":
            fail(409, "You cannot remove your own admin role.")
        run("UPDATE users SET role = %s, updated_at = now() WHERE id = %s", data["role"], uid)
    return {"ok": True}


# ---------- map ----------

def map_overview() -> Row:
    """Everything with a location, for the admin map: shops by type, the hub, riders, zones."""
    city = get("SELECT * FROM cities ORDER BY id LIMIT 1")
    shops = all_("SELECT id, name, area, lat, lng, inventory_mode, status, is_open, location_exact, is_demo FROM stores ORDER BY id")
    fresh = now_ms() - LOCATION_FRESH_MS
    riders = all_("SELECT id, name, lat, lng, location_at, on_duty, is_active FROM riders ORDER BY id")
    return {
        "center": {"lat": city["lat"], "lng": city["lng"]} if city else None,
        "zones": all_("SELECT id, name, lat, lng, radius_km FROM zones ORDER BY id"),
        "shops": [
            {
                "id": x["id"], "name": x["name"], "area": x["area"], "lat": x["lat"], "lng": x["lng"], "type": {"SYNCED": "A", "PING": "B", "HUB": "HUB"}[x["inventory_mode"]],
                "status": x["status"], "open": bool(x["is_open"]), "exact": bool(x["location_exact"]), "demo": bool(x["is_demo"]),
            }
            for x in shops
        ],
        "riders": [
            {"id": r["id"], "name": r["name"], "lat": r["lat"], "lng": r["lng"], "at": r["location_at"], "onDuty": bool(r["on_duty"])}
            for r in riders
            if r["is_active"] and r["location_at"] and ms(r["location_at"]) > fresh
        ],
    }


def clean_team_email(value: Any) -> str:
    return clean_email(value)
