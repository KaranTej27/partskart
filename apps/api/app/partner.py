"""Shops: onboarding, the Partner app's home state and admin shop management (plan §2, §5; module: stores).

Type A = the shop can upload a stock list, so availability is answered from its data and confirmed
with one tap. Type B = no stock list, so the shop answers Yes or No pings.
"""

from __future__ import annotations

from typing import Any

from . import maps
from .catalog import categories, find_pin
from .core import at, clean_phone, fail, km, now_ms, s, setting, valid_lat_lng
from .db import all_, get, insert, run, tx
from .notify import notices_for, notify
from .orders import orders_for_store
from .pings import has_push_device, person_at, ping_card, pings_last_hour

Row = dict[str, Any]

TYPE_OF = {"SYNCED": "A", "PING": "B", "HUB": "HUB"}
TYPE_LABEL = {"SYNCED": "Type A · stock list", "PING": "Type B · answers pings", "HUB": "Parts Kart hub"}


def store_for_user(user: Row) -> Row:
    return get("SELECT * FROM stores WHERE owner_user_id = %s", user["id"]) or fail(404, "No shop is linked to this login.")


def store_dto(st: Row) -> Row:
    return {
        "id": st["id"],
        "name": st["name"],
        "owner": st["owner"],
        "area": st["area"],
        "pincode": st["pincode"],
        "addressLine": st["address_line"],
        "lat": st["lat"],
        "lng": st["lng"],
        "locationExact": bool(st["location_exact"]),
        "type": TYPE_OF[st["inventory_mode"]],
        "typeLabel": TYPE_LABEL[st["inventory_mode"]],
        "mode": st["inventory_mode"],
        "software": st["billing_software"],
        "status": st["status"],
        "open": bool(st["is_open"]),
        "manual": bool(st["manual"]),
        "demo": bool(st["is_demo"]),
        "answerScore": round(st["answer_score"] * 100),
        "categories": all_(
            "SELECT c.slug, c.name, sc.brands FROM store_categories sc JOIN categories c ON c.id = sc.category_id WHERE sc.store_id = %s ORDER BY c.id",
            st["id"],
        ),
    }


def _delivery_health(st: Row) -> Row:
    """Why pings might not be reaching this shop, in plain words, for the Partner app and admin."""
    limit = setting("pings_per_hour")
    used = pings_last_hour(st["id"])
    problems: list[str] = []
    if st["status"] != "ACTIVE":
        problems.append("The shop is not approved yet, so it gets no pings.")
    if not st["is_open"]:
        problems.append("The shop is marked Closed, so it gets no pings.")
    if used >= limit:
        problems.append(f"The shop reached its limit of {limit} pings this hour. New pings resume as the hour rolls on.")
    return {
        "pingsThisHour": used,
        "pingLimit": limit,
        "pushDevice": has_push_device(st),
        "answeringInPerson": person_at(st),
        "problems": problems,
    }


def partner_state(store: Row) -> Row:
    """One call feeds the whole Partner app. Fetching it also tells us the shop has seen its pings."""
    now = at()
    run("UPDATE pings SET delivered_at = %s WHERE store_id = %s AND status = 'PENDING' AND delivered_at IS NULL", now, store["id"])
    run("UPDATE stores SET last_seen_at = %s WHERE id = %s", now, store["id"])
    if store["manual"]:
        # Pings sent while the app was closed may carry a scripted demo answer; a person is here now.
        run("UPDATE pings SET sim_answer = NULL, sim_at = NULL WHERE store_id = %s AND status = 'PENDING' AND sim_answer IS NOT NULL", store["id"])
    st = get("SELECT * FROM stores WHERE id = %s", store["id"])
    pending = all_("SELECT * FROM pings WHERE store_id = %s AND status = 'PENDING' AND expires_at > %s ORDER BY id", st["id"], now)
    recent = all_("SELECT * FROM pings WHERE store_id = %s AND status <> 'PENDING' ORDER BY id DESC LIMIT 12", st["id"])
    orders = orders_for_store(st["id"])
    return {
        "now": now,
        "autopilot": bool(setting("autopilot")),
        "store": store_dto(st),
        "health": _delivery_health(st),
        "pings": [ping_card(p) for p in pending],
        "recent": [ping_card(p) for p in recent],
        "orders": orders,
        "toPack": sum(1 for o in orders if o["toPack"]),
        "notices": [
            {"id": n["id"], "title": n["title"], "body": n["body"], "at": n["created_at"], "channel": n["channel"]}
            for n in notices_for("shop", st["id"], 8)
        ],
    }


def update_store(store: Row, data: Row) -> Row:
    if isinstance(data.get("open"), bool):
        run("UPDATE stores SET is_open = %s WHERE id = %s", data["open"], store["id"])
    if isinstance(data.get("manual"), bool):
        run("UPDATE stores SET manual = %s WHERE id = %s", data["manual"], store["id"])
        # Pings already out lose their scripted answer when a person takes over.
        if data["manual"]:
            run("UPDATE pings SET sim_answer = NULL, sim_at = NULL WHERE store_id = %s AND status = 'PENDING'", store["id"])
    return {"ok": True}


def update_store_profile(store: Row, user: Row, data: Row) -> Row:
    """The shop's own profile: owner name, address line and the map pin riders navigate to."""
    owner = s(data.get("owner"), 80)
    if "owner" in data:
        if not owner:
            fail(422, "Tell us the owner's name.")
        run("UPDATE stores SET owner = %s WHERE id = %s", owner, store["id"])
        run("UPDATE users SET name = %s, updated_at = now() WHERE id = %s", owner, user["id"])
    if "addressLine" in data:
        run("UPDATE stores SET address_line = %s WHERE id = %s", s(data.get("addressLine"), 200) or None, store["id"])
    point = valid_lat_lng(data.get("lat"), data.get("lng"))
    place_id = s(data.get("placeId"), 200)
    if place_id and not point:
        found = maps.place(place_id, s(data.get("session"), 80))
        if found:
            point = (found["lat"], found["lng"])
    if point:
        zone = get("SELECT z.lat, z.lng, z.radius_km FROM zones z WHERE z.id = %s", store["zone_id"])
        if km(point[0], point[1], zone["lat"], zone["lng"]) > zone["radius_km"] + 10:
            fail(422, "That location is outside the area this shop is listed in. Pick a point near the shop.")
        run("UPDATE stores SET lat = %s, lng = %s, place_id = %s, location_exact = true WHERE id = %s", point[0], point[1], place_id or None, store["id"])
    return {"ok": True}


def join_partner(data: Row) -> Row:
    """The onboarding form. Three questions decide the shop type: do you use billing software, which
    one, and can you export a stock list."""
    name = s(data.get("name"), 80)
    owner = s(data.get("owner"), 80)
    phone = clean_phone(data.get("phone"))
    pin = find_pin(data.get("pincode"))
    uses_software = data.get("usesSoftware") is True
    software = s(data.get("software"), 40) if uses_software else ""
    can_export = uses_software and data.get("canExport") is True
    cats = data.get("categories") if isinstance(data.get("categories"), list) else []
    if not name or not owner:
        fail(422, "Tell us the shop name and the owner’s name.")
    if not phone:
        fail(422, "Enter a 10 digit mobile number.")
    if not pin:
        fail(422, "We are not in this pin code yet. Leave your number with our team and we will call when we are.")
    if get("SELECT 1 AS ok FROM users WHERE phone = %s", phone):
        fail(409, "This number already has an account. Sign in, or use another number.")
    known = {c["slug"]: c for c in categories()}
    picked = []
    for c in cats:
        if isinstance(c, dict) and c.get("slug") in known and s(c.get("brands"), 200):
            picked.append((known[c["slug"]], s(c.get("brands"), 200)))
    if not picked:
        fail(422, "Pick at least one category and name the brands you deal in.")
    point = valid_lat_lng(data.get("lat"), data.get("lng"))
    if point and km(point[0], point[1], pin["lat"], pin["lng"]) > 15:
        point = None

    def work() -> Row:
        user_id = insert("users", {"phone": phone, "name": owner, "role": "shop", "created_at": at(), "updated_at": at()})
        jitter = ((now_ms() % 1000) - 500) / 250_000
        lat, lng = point if point else (pin["lat"] + jitter, pin["lng"] - jitter)
        store_id = insert(
            "stores",
            {
                "city_id": pin["city_id"], "zone_id": pin["zone_id"], "owner_user_id": user_id, "name": name, "owner": owner,
                "area": pin["area"], "pincode": pin["pincode"], "address_line": s(data.get("addressLine"), 200) or None,
                "lat": lat, "lng": lng, "location_exact": bool(point), "inventory_mode": "SYNCED" if can_export else "PING",
                "billing_software": software or None, "can_export": can_export, "gstin": s(data.get("gstin"), 20).upper() or None,
                "status": "PENDING", "answer_score": 0.8, "joined_at": at(),
            },
        )
        for cat, brands in picked:
            insert("store_categories", {"store_id": store_id, "category_id": cat["id"], "brands": brands}, returning=None)
        kind = "Type A: has a stock list." if can_export else "Type B: answers pings."
        notify("push", "admin", None, "Operations", "New shop waiting for approval", f"{name}, {pin['area']}. {kind}", "/admin#shops")
        return {"ok": True, "type": "A" if can_export else "B"}

    return tx(work)


# ---------- admin ----------

def admin_stores() -> list[Row]:
    rows = all_("SELECT * FROM stores ORDER BY (status = 'PENDING') DESC, (inventory_mode = 'HUB') DESC, name")
    out = []
    for st in rows:
        p = get(
            """SELECT COUNT(*) AS total, COUNT(*) FILTER (WHERE status = 'YES') AS yes, COUNT(*) FILTER (WHERE status = 'NO') AS no,
                      COUNT(*) FILTER (WHERE status = 'EXPIRED') AS missed FROM pings WHERE store_id = %s""",
            st["id"],
        )
        stock = get("SELECT COUNT(*) AS n FROM store_inventory WHERE store_id = %s AND (quantity IS NULL OR quantity > 0)", st["id"])["n"]
        out.append(
            {
                **store_dto(st),
                "gstin": st["gstin"],
                "joinedAt": st["joined_at"],
                "pings": {"total": p["total"], "yes": p["yes"], "no": p["no"], "missed": p["missed"]},
                "stockLines": stock,
                "health": _delivery_health(st) if st["inventory_mode"] != "HUB" else None,
            }
        )
    return out


def admin_update_store(sid: int, data: Row) -> Row:
    st = get("SELECT * FROM stores WHERE id = %s", sid) or fail(404, "Shop not found.")
    if st["inventory_mode"] == "HUB":
        fail(409, "The hub is managed under Hub stock.")
    if data.get("status") in ("ACTIVE", "REJECTED"):
        run("UPDATE stores SET status = %s WHERE id = %s", data["status"], sid)
        if data["status"] == "ACTIVE" and st["status"] != "ACTIVE":
            notify("sms", "shop", st["id"], st["name"], "Your shop is live on Parts Kart", "Sign in to the Partner app with this number to start getting pings:", "/partner")
    if data.get("mode") in ("SYNCED", "PING"):
        run("UPDATE stores SET inventory_mode = %s, can_export = %s WHERE id = %s", data["mode"], data["mode"] == "SYNCED", sid)
    if isinstance(data.get("open"), bool):
        run("UPDATE stores SET is_open = %s WHERE id = %s", data["open"], sid)
    return {"ok": True}
