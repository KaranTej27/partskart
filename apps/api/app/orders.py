"""Orders from checkout to payout (plan §3, §11; modules: orders, routing, dispatch, payments, garage).

  PLACED -> SHOP_CONFIRMED -> RIDER_ASSIGNED -> PICKED_UP -> DELIVERED
                                                         \\-> AT_GARAGE -> SLOT_BOOKED -> INSTALLED
  Side exits: NO_SHOP_FOUND -> HUB_FALLBACK, CANCELLED, REFUNDED

REQUESTED and OFFERED happen before the order exists; their times are copied into order_events so
one table still holds the whole timeline.
"""

from __future__ import annotations

import base64
import binascii
import re
from typing import Any

from . import maps
from . import pings as P
from .catalog import find_pin, part_by_id, part_dto, vehicle_of
from .core import at, day_of, digits, fail, integer, km, ms, now_ms, parse_iso, round1, s, setting, token, valid_lat_lng, IST
from .db import all_, get, insert, placeholders, run, tx
from .notify import notify

Row = dict[str, Any]

ACTIVE = ["PLACED", "NO_SHOP_FOUND", "HUB_FALLBACK", "SHOP_CONFIRMED", "RIDER_ASSIGNED", "PICKED_UP", "AT_GARAGE", "SLOT_BOOKED"]
CANCELLABLE = ["PLACED", "NO_SHOP_FOUND", "HUB_FALLBACK", "SHOP_CONFIRMED", "RIDER_ASSIGNED"]


def order_by_id(oid: Any) -> Row | None:
    return get("SELECT * FROM orders WHERE id = %s", oid) if oid is not None else None


def order_by_code(code: Any) -> Row | None:
    return get("SELECT * FROM orders WHERE code = %s", s(code, 20).upper())


def _city_of_zone(zone_id: int) -> Row:
    return get("SELECT city_id, radius_km FROM zones WHERE id = %s", zone_id)


def _event(order_id: int, status: str, note: str | None = None, when: Any = None) -> None:
    insert("order_events", {"order_id": order_id, "status": status, "note": note, "at": when or at()}, returning=None)


def _set_status(order_id: int, status: str, note: str | None = None) -> None:
    """Every status change writes one row to order_events."""
    o = order_by_id(order_id)
    nxt = at(now_ms() + setting("auto_step_s") * 1000) if o["auto_advance"] else None
    run("UPDATE orders SET status = %s, updated_at = %s, next_auto_at = %s WHERE id = %s", status, at(), nxt, order_id)
    _event(order_id, status, note)


# ---------- payments ----------
# Razorpay in production. Locally the checkout sheet has two buttons: paid, or failed.

def create_payment(user: Row, data: Row) -> Row:
    req = P.request_by_public_id(s(data.get("requestId"), 40))
    method = s(data.get("method"), 12)
    if method not in ("upi", "card", "netbanking"):
        fail(422, "Pick UPI, card or netbanking.")
    if req["status"] != "OFFERED":
        fail(409, "This offer is no longer open. Check availability again.")
    part = part_by_id(req["part_id"])
    ref = f"order_LOCAL{token(8)}"
    pid = insert(
        "payments",
        {"request_id": req["id"], "user_id": user["id"], "method": method, "amount": part["price"], "status": "CREATED", "gateway_ref": ref, "created_at": at()},
    )
    return {"id": pid, "amount": part["price"], "ref": ref, "method": method}


def complete_payment(user: Row, payment_id: int, outcome: Any) -> Row:
    p = get("SELECT id, user_id, status FROM payments WHERE id = %s", payment_id)
    if not p or p["user_id"] != user["id"]:
        fail(404, "Payment not found.")
    if p["status"] != "CREATED":
        fail(409, "This payment is already closed.")
    if outcome == "success":
        run("UPDATE payments SET status = 'PAID', paid_at = %s, gateway_ref = %s WHERE id = %s", at(), f"pay_LOCAL{token(8)}", payment_id)
        return {"status": "PAID"}
    run("UPDATE payments SET status = 'FAILED' WHERE id = %s", payment_id)
    return {"status": "FAILED"}


# ---------- placing an order ----------

def _new_code() -> str:
    while True:
        code = f"PK-{digits(5)}"
        if not get("SELECT 1 AS ok FROM orders WHERE code = %s", code):
            return code


SOURCE_NOTE = {
    "TYPE_A": "On a shop stock list",
    "TYPE_B": "First Yes from a shop nearby",
    "HUB_STOCK": "In the garage buffer stock",
    "HUB_DESK": "Offered by the garage desk",
}


def _delivery_point(user: Row, data: Row, pin: Row) -> tuple[float, float, str]:
    """Where the rider drops the part: a saved address, a point picked on the map, or the pin code centre."""
    address = s(data.get("address"), 240)
    addr_id = integer(data.get("addressId"))
    if addr_id is not None:
        a = get("SELECT * FROM addresses WHERE id = %s AND user_id = %s", addr_id, user["id"]) or fail(404, "That saved address was not found.")
        if a["pincode"] != pin["pincode"]:
            fail(422, f"That address is in {a['pincode']}, but this part was checked for {pin['pincode']}. Check availability again for that pin code.")
        address = address or a["line"]
        if a["lat"] is not None:
            return a["lat"], a["lng"], address
    point = valid_lat_lng(data.get("lat"), data.get("lng"))
    if point and km(point[0], point[1], pin["lat"], pin["lng"]) <= 15:
        return point[0], point[1], address
    return pin["lat"], pin["lng"], address


def place_order(user: Row, data: Row) -> Row:
    req = P.request_by_public_id(s(data.get("requestId"), 40))
    delivery = s(data.get("delivery"), 10)
    payment = s(data.get("payment"), 12)
    name = s(data.get("name"), 80)
    if delivery not in ("door", "garage"):
        fail(422, "Choose home delivery or fitting at the garage.")
    if payment not in ("upi", "card", "netbanking", "cod"):
        fail(422, "Choose how you want to pay.")
    if not name:
        fail(422, "Tell us the name for this order.")
    pin = find_pin(req["pincode"])
    lat, lng, address = (req["lat"], req["lng"], s(data.get("address"), 240))
    if delivery == "door":
        lat, lng, address = _delivery_point(user, data, pin)
        if len(address) < 6:
            fail(422, "Add the delivery address.")

    def work() -> Row:
        r = get("SELECT * FROM part_requests WHERE id = %s FOR UPDATE", req["id"])
        if r["status"] == "ORDERED":
            fail(409, "This part is already ordered.")
        if r["status"] != "OFFERED" or ms(r["hold_until"]) < now_ms():
            fail(409, "The hold on this part has run out. Check availability again.")
        part = part_by_id(r["part_id"])
        store = P.store_by_id(r["winner_store_id"])
        source = r["source"]
        pay = None
        if payment != "cod":
            pay = get(
                "SELECT id, status, method FROM payments WHERE id = %s AND request_id = %s AND user_id = %s AND order_id IS NULL",
                integer(data.get("paymentId")), r["id"], user["id"],
            )
            if not pay or pay["status"] != "PAID":
                fail(402, "The payment did not go through. Try again or choose cash on delivery.")
        now = at()
        auto = bool(setting("autopilot"))
        order_id = insert(
            "orders",
            {
                "code": _new_code(), "request_id": r["id"], "user_id": user["id"], "part_id": part["id"], "store_id": store["id"],
                "source": source, "vehicle_model_id": r["vehicle_model_id"], "year": r["year"], "fuel": r["fuel"],
                "pincode": r["pincode"], "zone_id": r["zone_id"], "lat": lat, "lng": lng, "customer_name": name,
                "address": address, "delivery": delivery, "payment": payment, "price": part["price"],
                "commission": 0 if source.startswith("HUB") else P.commission_for(part["price"]), "status": "PLACED",
                "otp": digits(4), "auto_advance": auto, "created_at": now, "updated_at": now,
            },
        )
        _event(order_id, "REQUESTED", None, r["created_at"])
        if r["no_shop_at"]:
            _event(order_id, "NO_SHOP_FOUND", "No shop said Yes in the ping waves", r["no_shop_at"])
        _event(order_id, "OFFERED", SOURCE_NOTE.get(source), r["offered_at"] or now)
        _event(order_id, "PLACED", "Cash on delivery" if payment == "cod" else f"Paid by {'UPI' if payment == 'upi' else payment}", now)

        if pay:
            run("UPDATE payments SET order_id = %s WHERE id = %s", order_id, pay["id"])
        else:
            insert(
                "payments",
                {"order_id": order_id, "request_id": r["id"], "user_id": user["id"], "method": "cod", "amount": part["price"], "status": "COD_PENDING", "created_at": now},
                returning=None,
            )
        run("UPDATE part_requests SET status = 'ORDERED', order_id = %s, user_id = %s WHERE id = %s", order_id, user["id"], r["id"])
        if not user["name"]:
            run("UPDATE users SET name = %s, updated_at = now() WHERE id = %s", name, user["id"])
        if r["vehicle_model_id"]:
            run(
                "INSERT INTO user_vehicles (user_id, vehicle_model_id, year, fuel) VALUES (%s, %s, %s, %s) ON CONFLICT DO NOTHING",
                user["id"], r["vehicle_model_id"], r["year"], r["fuel"],
            )
        order = order_by_id(order_id)
        notify("sms", "customer", user["id"], name, f"Order {order['code']} placed", f"{part['brand']} {part['name']} for ₹{part['price']}. Track it here:", f"/order/{order['code']}")
        if source == "TYPE_B":
            _shop_confirmed(order_id, store["id"], "The shop had already said Yes")
        elif source == "TYPE_A":
            _send_confirm(order_id, store)
        elif source == "HUB_STOCK":
            _shop_confirmed(order_id, store["id"], "Packed from the garage buffer stock")
        else:
            _set_status(order_id, "HUB_FALLBACK", "The garage desk is sourcing this part by hand")
        return {"code": order["code"]}

    return tx(work)


# ---------- routing: lock a shop to the order ----------

def _send_confirm(order_id: int, store: Row) -> None:
    """A Type A shop confirms with one tap, because its stock list may be out of date."""
    o = order_by_id(order_id)
    window_s = setting("confirm_window_s")
    run(
        "UPDATE orders SET store_id = %s, source = 'TYPE_A', route_state = 'CONFIRM', route_ends_at = %s, updated_at = %s WHERE id = %s",
        store["id"], at(now_ms() + window_s * 1000), at(), order_id,
    )
    P.create_ping(
        order_id=order_id, store=store, part=part_by_id(o["part_id"]), kind="CONFIRM", wave=0, window_s=window_s,
        auto=bool(o["auto_advance"]), vehicle=vehicle_of(o), order_code=o["code"],
    )


def _shop_confirmed(order_id: int, store_id: int, note: str) -> None:
    o = order_by_id(order_id)
    store = P.store_by_id(store_id)
    part = part_by_id(o["part_id"])
    hub = store["inventory_mode"] == "HUB"
    if hub:
        source = "HUB_DESK" if o["source"] == "HUB_DESK" else "HUB_STOCK"
    else:
        source = "TYPE_A" if store["inventory_mode"] == "SYNCED" else "TYPE_B"
    run(
        "UPDATE orders SET store_id = %s, source = %s, commission = %s, route_state = NULL, route_ends_at = NULL WHERE id = %s",
        store_id, source, 0 if hub else P.commission_for(o["price"]), order_id,
    )
    # Sale deduction: selling through us lowers our copy of the stock.
    run(
        """UPDATE store_inventory SET quantity = GREATEST(quantity - 1, 0), last_confirmed_at = %s
           WHERE store_id = %s AND part_id = %s AND quantity IS NOT NULL""",
        at(), store_id, o["part_id"],
    )
    _set_status(order_id, "SHOP_CONFIRMED", note)
    if not hub:
        notify(
            "push", "shop", store["id"], store["name"], "Order confirmed, pack it",
            f"{o['code']}: {part['brand']} {part['name']} ({part['part_number']}). A rider is on the way. The pickup code is in Orders.",
            "/partner",
        )


def _tried_stores(o: Row) -> list[int]:
    ids: list[int] = []

    def add(rows: list[Row]) -> None:
        for r in rows:
            if r["store_id"] not in ids:
                ids.append(r["store_id"])

    add(all_("SELECT store_id FROM pings WHERE order_id = %s AND (status IN ('NO', 'EXPIRED') OR wrong_yes) ORDER BY id", o["id"]))
    if o["request_id"]:
        add(
            all_(
                "SELECT store_id FROM pings WHERE request_id = %s AND order_id IS NULL AND (status IN ('NO', 'EXPIRED') OR wrong_yes) ORDER BY id",
                o["request_id"],
            )
        )
    add(all_("SELECT store_id FROM deliveries WHERE order_id = %s AND status = 'FAILED' ORDER BY id", o["id"]))
    return ids


def _reroute(order_id: int, failed_store_id: int | None, why: str) -> None:
    """The shop the order was with cannot supply it. Try, in order: a backup shop that already said Yes,
    another shop with a stock list, a fresh ping wave, and last the hub."""
    o = order_by_id(order_id)
    if o["status"] not in ("PLACED", "SHOP_CONFIRMED", "RIDER_ASSIGNED"):
        return
    if o["status"] != "PLACED":
        _set_status(order_id, "PLACED", why)
    else:
        _event(order_id, "PLACED", why)

    tried = _tried_stores(o)
    if failed_store_id and failed_store_id not in tried:
        tried.append(failed_store_id)
    part = part_by_id(o["part_id"])
    zone = _city_of_zone(o["zone_id"])

    backup = get(
        f"""SELECT p.store_id FROM pings p JOIN stores s ON s.id = p.store_id
            WHERE p.status = 'YES' AND NOT p.wrong_yes AND p.kind = 'AVAILABILITY'
              AND (p.order_id = %s OR (p.request_id = %s AND p.order_id IS NULL))
              AND s.status = 'ACTIVE' AND p.store_id NOT IN ({placeholders(len(tried)) if tried else '-1'})
            ORDER BY p.answered_at LIMIT 1""",
        o["id"], o["request_id"], *tried,
    )
    if backup:
        _shop_confirmed(order_id, backup["store_id"], "Moved to a backup shop that had also said Yes")
        return

    instant = P.instant_sources(o["part_id"], o["lat"], o["lng"], zone["city_id"], zone["radius_km"], tried)
    type_a = next((x for x in instant if x["kind"] == "TYPE_A"), None)
    if type_a:
        _send_confirm(order_id, type_a["store"])
        return

    if o["route_wave"] < setting("max_waves"):
        pinged = [
            r["store_id"]
            for r in all_("SELECT store_id FROM pings WHERE order_id = %s OR (request_id = %s AND order_id IS NULL)", o["id"], o["request_id"])
        ]
        shops = P.ping_candidates(part, o["lat"], o["lng"], zone["city_id"], zone["radius_km"], list({*tried, *pinged}))[: int(setting("wave_size"))]
        if shops:
            window_s = setting("wave_window_s")
            wave = o["route_wave"] + 1
            hold_yes = any(P.person_at(x["store"]) for x in shops)
            for x in shops:
                P.create_ping(
                    order_id=order_id, store=x["store"], part=part, kind="AVAILABILITY", wave=wave, window_s=window_s,
                    auto=bool(o["auto_advance"]), vehicle=vehicle_of(o), order_code=o["code"], hold_yes=hold_yes,
                )
            run(
                "UPDATE orders SET route_state = 'WAVE', route_wave = %s, route_ends_at = %s, updated_at = %s WHERE id = %s",
                wave, at(now_ms() + window_s * 1000), at(), order_id,
            )
            return

    hub = P.hub_store(zone["city_id"])
    if any(x["kind"] == "HUB_STOCK" for x in instant):
        _shop_confirmed(order_id, hub["id"], "Filled from the garage buffer stock")
        return
    run(
        "UPDATE orders SET store_id = %s, source = 'HUB_DESK', commission = 0, route_state = NULL, route_ends_at = NULL WHERE id = %s",
        hub["id"], order_id,
    )
    _set_status(order_id, "NO_SHOP_FOUND", "No other shop in the radius has it")
    _set_status(order_id, "HUB_FALLBACK", "The garage desk is sourcing this part by hand")


def on_order_ping_answer(ping: Row, answer: str) -> None:
    """Called by the ping module when a shop answers a ping that belongs to an order."""
    o = order_by_id(ping["order_id"])
    if not o or o["status"] != "PLACED":
        return
    if ping["kind"] == "CONFIRM":
        if o["route_state"] != "CONFIRM" or o["store_id"] != ping["store_id"]:
            return
        if answer == "YES":
            _shop_confirmed(o["id"], ping["store_id"], "The shop confirmed with one tap")
            return
        # The stock list was wrong. Correct our copy and move on.
        run("UPDATE store_inventory SET quantity = 0, last_confirmed_at = %s WHERE store_id = %s AND part_id = %s", at(), ping["store_id"], o["part_id"])
        _reroute(o["id"], ping["store_id"], "The shop said No on confirm. Finding another shop")
        return
    if answer == "YES" and o["route_state"] == "WAVE":
        _shop_confirmed(o["id"], ping["store_id"], "A shop nearby said Yes")


def on_order_ping_expired(ping: Row) -> None:
    o = order_by_id(ping["order_id"])
    if not o or o["status"] != "PLACED":
        return
    if ping["kind"] == "CONFIRM" and o["route_state"] == "CONFIRM" and o["store_id"] == ping["store_id"]:
        _reroute(o["id"], ping["store_id"], "The shop did not confirm in time. Finding another shop")


# ---------- dispatch ----------

def rider_by_id(rid: Any) -> Row | None:
    return get("SELECT * FROM riders WHERE id = %s", rid) if rid is not None else None


def _pick_rider(city_id: int, store: Row) -> Row | None:
    riders = all_(
        """SELECT r.*, (SELECT COUNT(*) FROM deliveries d WHERE d.rider_id = r.id AND d.status IN ('ASSIGNED', 'PICKED_UP')) AS busy
           FROM riders r WHERE r.city_id = %s AND r.is_active AND r.on_duty ORDER BY r.id""",
        city_id,
    )
    riders.sort(key=lambda r: (r["busy"], km(r["lat"], r["lng"], store["lat"], store["lng"])))
    return riders[0] if riders else None


def assign_rider(order_id: int, rider_id: int | None = None) -> Row:
    """Phase 1 is manual assignment from the order board. Without a rider id, the nearest free rider is taken."""

    def work() -> Row:
        o = order_by_id(order_id) or fail(404, "Order not found.")
        if o["status"] not in ("SHOP_CONFIRMED", "RIDER_ASSIGNED"):
            fail(409, "A rider can be assigned once the shop has confirmed.")
        store = P.store_by_id(o["store_id"])
        rider = rider_by_id(rider_id) if rider_id else _pick_rider(store["city_id"], store)
        if not rider or not rider["is_active"]:
            fail(409, "No rider is free right now.")
        if not rider["on_duty"]:
            fail(409, f"{rider['name']} is off duty.")
        old = get("SELECT * FROM deliveries WHERE order_id = %s AND status = 'ASSIGNED'", order_id)
        if old:
            if old["rider_id"] == rider["id"]:
                return {"ok": True}
            run("UPDATE deliveries SET status = 'CANCELLED' WHERE id = %s", old["id"])
            prev = rider_by_id(old["rider_id"])
            notify("push", "rider", prev["id"], prev["name"], f"Pickup {o['code']} reassigned", "This job has moved to another rider. No action needed.", "/rider")
        job_token = token(12)
        insert(
            "deliveries",
            {"order_id": order_id, "rider_id": rider["id"], "store_id": store["id"], "token": job_token, "status": "ASSIGNED", "assigned_at": at()},
            returning=None,
        )
        _set_status(order_id, "RIDER_ASSIGNED", f"{rider['name']} is heading to the {'garage' if store['inventory_mode'] == 'HUB' else 'shop'}")
        part = part_by_id(o["part_id"])
        what = f"Collect {part['brand']} {part['name']} ({part['part_number']}) from {store['name']}, {store['area']}."
        notify("sms", "rider", rider["id"], rider["name"], f"Pickup {o['code']}", f"{what} Open the job:", f"/r/{job_token}")
        notify("push", "rider", rider["id"], rider["name"], f"New pickup {o['code']}", what, f"/job/{job_token}", ring=True, data={"job": job_token})
        return {"ok": True}

    return tx(work)


LOCATION_FRESH_MS = 3 * 60_000


def _rider_point(rider: Row) -> tuple[float, float] | None:
    """The rider's real position, only when the phone reported it in the last few minutes."""
    if rider.get("location_at") and ms(rider["location_at"]) > now_ms() - LOCATION_FRESH_MS:
        return rider["lat"], rider["lng"]
    return None


def job_dto(d: Row) -> Row:
    """What the rider's screen shows. No phone numbers, in either direction."""
    o = order_by_id(d["order_id"])
    part = part_by_id(o["part_id"])
    store = P.store_by_id(d["store_id"])
    rider = rider_by_id(d["rider_id"])
    hub = P.hub_store(store["city_id"])
    pin = find_pin(o["pincode"])
    to_garage = o["delivery"] == "garage"
    drop = (hub["lat"], hub["lng"]) if to_garage else (o["lat"], o["lng"])
    shop_pt = (store["lat"], store["lng"])
    here = _rider_point(rider)
    to_pickup = maps.route(here, shop_pt) if here and d["status"] == "ASSIGNED" else None
    leg = maps.route(shop_pt, drop)
    return {
        "token": d["token"],
        "now": at(),
        "code": o["code"],
        "status": d["status"],
        "orderStatus": o["status"],
        "rider": rider["name"],
        "autopilot": bool(o["auto_advance"]),
        "part": part_dto(part),
        "vehicle": vehicle_of(o),
        "pickup": {
            "name": store["name"],
            "area": store["area"],
            "isHub": store["inventory_mode"] == "HUB",
            "lat": store["lat"],
            "lng": store["lng"],
            "exact": bool(store["location_exact"]),
            "mapsUrl": maps.directions_url(here, shop_pt),
            "route": to_pickup,
        },
        "drop": {
            "name": hub["name"] if to_garage else o["customer_name"],
            "address": f"{hub['area']}, {hub['pincode'] or ''}" if to_garage else f"{o['address']}, {pin['area'] if pin else ''} {o['pincode']}",
            "toGarage": to_garage,
            "lat": drop[0],
            "lng": drop[1],
            "distanceKm": leg["km"],
            "minutes": leg["minutes"],
            "routeSource": leg["source"],
            "mapsUrl": maps.directions_url(shop_pt, drop),
        },
        "cash": o["price"] if o["payment"] == "cod" and not to_garage else 0,
        "hasPhoto": bool(d["photo_file_id"]),
        "assignedAt": d["assigned_at"],
        "pickedAt": d["picked_at"],
        "droppedAt": d["dropped_at"],
    }


def job_by_token(t: Any) -> Row:
    return get("SELECT * FROM deliveries WHERE token = %s", s(t, 40)) or fail(404, "This job link is not valid.")


def rider_jobs(rider_id: int) -> list[Row]:
    return [job_dto(d) for d in all_("SELECT * FROM deliveries WHERE rider_id = %s AND status <> 'CANCELLED' ORDER BY id DESC LIMIT 20", rider_id)]


DATA_URL = re.compile(r"^data:([a-z0-9.+/-]+);base64,(.+)$", re.I | re.S)
ALLOWED_MIME = re.compile(r"^(image/(png|jpe?g|webp|heic|heif)|application/pdf)$", re.I)


def save_file(data_url: Any, name: str) -> int:
    m = DATA_URL.match(data_url if isinstance(data_url, str) else "")
    if not m:
        fail(422, "That file could not be read.")
    if not ALLOWED_MIME.match(m.group(1)):
        fail(422, "Upload a photo (JPG, PNG, WebP) or a PDF.")
    try:
        data = base64.b64decode(m.group(2), validate=False)
    except (binascii.Error, ValueError):
        fail(422, "That file could not be read.")
    if not data or len(data) > 6_000_000:
        fail(422, "Files can be up to 6 MB.")
    return insert("files", {"token": token(12), "mime": m.group(1).lower(), "name": name, "data": data, "created_at": at()})


def pickup(d: Row, data: Row, auto: bool = False) -> Row:
    """Pickup is checked twice: a photo of the part number, and the code the shop reads out."""

    def work() -> Row:
        job = get("SELECT * FROM deliveries WHERE id = %s", d["id"])
        o = order_by_id(job["order_id"])
        if job["status"] != "ASSIGNED" or o["status"] != "RIDER_ASSIGNED":
            fail(409, "This pickup is no longer open.")
        photo_id = None
        if not auto:
            if s(data.get("otp"), 8) != o["otp"]:
                fail(422, "That pickup code is not right. Ask the shop to read it again.")
            if not data.get("photo"):
                fail(422, "Take a photo of the part number first.")
            photo_id = save_file(data["photo"], f"pickup-{o['code']}")
        run("UPDATE deliveries SET status = 'PICKED_UP', picked_at = %s, photo_file_id = %s WHERE id = %s", at(), photo_id, job["id"])
        _set_status(o["id"], "PICKED_UP", "Autopilot: photo and code check skipped" if auto else "Part number checked by photo and OTP")
        if o["delivery"] == "door":
            notify("push", "customer", o["user_id"], o["customer_name"], f"Order {o['code']} is on the way", "Your rider has the part. Track it live:", f"/order/{o['code']}")
        return {"ok": True}

    return tx(work)


def pickup_failed(d: Row, reason: Any) -> Row:
    """The shop said Yes but does not have the exact part."""

    def work() -> Row:
        job = get("SELECT * FROM deliveries WHERE id = %s", d["id"])
        o = order_by_id(job["order_id"])
        if job["status"] != "ASSIGNED" or o["status"] != "RIDER_ASSIGNED":
            fail(409, "This pickup is no longer open.")
        why = s(reason, 120) or "Wrong part at pickup"
        run("UPDATE deliveries SET status = 'FAILED', fail_reason = %s WHERE id = %s", why, job["id"])
        yes = get(
            """SELECT id FROM pings WHERE store_id = %s AND status = 'YES' AND (order_id = %s OR (request_id = %s AND order_id IS NULL))
               ORDER BY id DESC LIMIT 1""",
            job["store_id"], o["id"], o["request_id"],
        )
        P.penalise_wrong_yes(job["store_id"], yes["id"] if yes else None)
        run("UPDATE store_inventory SET quantity = 0 WHERE store_id = %s AND part_id = %s AND quantity IS NOT NULL", job["store_id"], o["part_id"])
        _reroute(o["id"], job["store_id"], f"Pickup failed: {why}. Finding another shop")
        return {"ok": True}

    return tx(work)


def _write_ledger(o: Row) -> None:
    store = P.store_by_id(o["store_id"])
    if store["inventory_mode"] == "HUB":
        return
    if get("SELECT 1 AS ok FROM payout_ledger WHERE order_id = %s", o["id"]):
        return
    insert(
        "payout_ledger",
        {"store_id": store["id"], "order_id": o["id"], "sale": o["price"], "commission": o["commission"], "payout": o["price"] - o["commission"], "day": day_of()},
        returning=None,
    )


def drop(d: Row, data: Row, auto: bool = False) -> Row:
    def work() -> Row:
        job = get("SELECT * FROM deliveries WHERE id = %s", d["id"])
        o = order_by_id(job["order_id"])
        if job["status"] != "PICKED_UP" or o["status"] != "PICKED_UP":
            fail(409, "This delivery is not out for drop.")
        cod = o["payment"] == "cod" and o["delivery"] == "door"
        if cod and not auto and data.get("cash") is not True:
            fail(422, f"Collect ₹{o['price']} in cash before you mark it delivered.")
        run("UPDATE deliveries SET status = 'DROPPED', dropped_at = %s, cash_collected = %s WHERE id = %s", at(), cod, job["id"])
        if cod:
            run("UPDATE payments SET status = 'COD_COLLECTED', paid_at = %s WHERE order_id = %s AND status = 'COD_PENDING'", at(), o["id"])
        _write_ledger(o)
        if o["delivery"] == "garage":
            _set_status(o["id"], "AT_GARAGE", "The part is at the Parts Kart garage")
            notify("sms", "customer", o["user_id"], o["customer_name"], f"Order {o['code']}: pick a fitting slot", "Your part has reached our garage. Choose a time:", f"/order/{o['code']}")
        else:
            _set_status(o["id"], "DELIVERED", f"Delivered. ₹{o['price']} collected in cash" if cod else "Delivered")
        return {"ok": True}

    return tx(work)


# ---------- garage ----------
SLOT_HOURS = [10, 11, 12, 14, 15, 16, 17]  # India time


def slots_for(o: Row) -> list[Row]:
    city = _city_of_zone(o["zone_id"])["city_id"]
    bays = get("SELECT COUNT(*) AS n FROM garage_bays WHERE city_id = %s", city)["n"]
    out: list[Row] = []
    now = now_ms()
    ist_ms = int(IST.total_seconds() * 1000)
    day_start = ((now + ist_ms) // 86_400_000) * 86_400_000 - ist_ms
    for day in range(3):
        if len(out) >= 10:
            break
        for h in SLOT_HOURS:
            t = day_start + day * 86_400_000 + h * 3_600_000
            if t < now + 20 * 60_000:
                continue
            taken = get("SELECT COUNT(*) AS n FROM service_bookings WHERE slot_at = %s AND status = 'BOOKED'", at(t))["n"]
            out.append({"at": at(t), "free": taken < bays})
            if len(out) >= 10:
                break
    return out


def book_slot(o: Row, slot_at: Any) -> Row:
    def work() -> Row:
        cur = order_by_id(o["id"])
        if cur["status"] != "AT_GARAGE":
            fail(409, "A slot can be booked once the part reaches the garage.")
        wanted = parse_iso(slot_at)
        slot = next((x for x in slots_for(cur) if wanted and x["at"] == wanted), None)
        if not slot or not slot["free"]:
            fail(409, "That slot is taken. Pick another.")
        city = _city_of_zone(cur["zone_id"])["city_id"]
        bay = get(
            """SELECT id, name FROM garage_bays WHERE city_id = %s
               AND id NOT IN (SELECT bay_id FROM service_bookings WHERE slot_at = %s AND status = 'BOOKED') ORDER BY id LIMIT 1""",
            city, slot["at"],
        )
        insert("service_bookings", {"order_id": cur["id"], "bay_id": bay["id"], "slot_at": slot["at"]}, returning=None)
        _set_status(cur["id"], "SLOT_BOOKED", f"Fitting booked in {bay['name']}")
        return {"ok": True}

    return tx(work)


def mark_installed(order_id: int, auto: bool = False) -> Row:
    def work() -> Row:
        o = order_by_id(order_id) or fail(404, "Order not found.")
        if o["status"] != "SLOT_BOOKED":
            fail(409, "Only a booked order can be marked installed.")
        run("UPDATE service_bookings SET status = 'DONE' WHERE order_id = %s", order_id)
        if o["payment"] == "cod":
            run("UPDATE payments SET status = 'COD_COLLECTED', paid_at = %s WHERE order_id = %s AND status = 'COD_PENDING'", at(), order_id)
        note = "Autopilot: fitted at the garage" if auto else (f"Fitted. ₹{o['price']} collected at the garage" if o["payment"] == "cod" else "Fitted at the garage")
        _set_status(order_id, "INSTALLED", note)
        return {"ok": True}

    return tx(work)


def desk_sourced(order_id: int, auto: bool = False) -> Row:
    """The hub's technical desk found the part by hand."""

    def work() -> Row:
        o = order_by_id(order_id) or fail(404, "Order not found.")
        if o["status"] != "HUB_FALLBACK":
            fail(409, "This order is not waiting on the desk.")
        _shop_confirmed(order_id, o["store_id"], "Autopilot: the garage desk sourced the part" if auto else "The garage desk sourced the part")
        return {"ok": True}

    return tx(work)


# ---------- cancel and refund ----------

def cancel_order(o: Row, reason: str) -> Row:
    def work() -> Row:
        cur = order_by_id(o["id"])
        if cur["status"] not in CANCELLABLE:
            fail(409, "This order has already been picked up, so it cannot be cancelled here.")
        store = P.store_by_id(cur["store_id"])
        run("UPDATE pings SET status = 'EXPIRED' WHERE order_id = %s AND status = 'PENDING'", cur["id"])
        d = get("SELECT * FROM deliveries WHERE order_id = %s AND status = 'ASSIGNED'", cur["id"])
        if d:
            run("UPDATE deliveries SET status = 'CANCELLED' WHERE id = %s", d["id"])
            r = rider_by_id(d["rider_id"])
            notify("push", "rider", r["id"], r["name"], f"Pickup {cur['code']} cancelled", "The customer cancelled this order. No pickup needed.", "/rider")
        if cur["status"] in ("SHOP_CONFIRMED", "RIDER_ASSIGNED"):
            run("UPDATE store_inventory SET quantity = quantity + 1 WHERE store_id = %s AND part_id = %s AND quantity IS NOT NULL", cur["store_id"], cur["part_id"])
            if store["inventory_mode"] != "HUB":
                notify("push", "shop", store["id"], store["name"], f"Order {cur['code']} cancelled", "The customer cancelled. The part is free to sell.", "/partner")
        run("UPDATE orders SET cancel_reason = %s, route_state = NULL, auto_advance = false WHERE id = %s", reason, cur["id"])
        _set_status(cur["id"], "CANCELLED", reason)
        paid = get("SELECT id FROM payments WHERE order_id = %s AND status = 'PAID'", cur["id"])
        if paid:
            run("UPDATE payments SET status = 'REFUNDED' WHERE id = %s", paid["id"])
            _set_status(cur["id"], "REFUNDED", f"₹{cur['price']} sent back to the original payment method")
        return {"ok": True}

    return tx(work)


# ---------- payouts ----------

def settle(day: Any) -> Row:
    """Each day we pay the shop its sales minus our commission."""
    up_to = day if isinstance(day, str) and re.fullmatch(r"\d{4}-\d{2}-\d{2}", day) else day_of().isoformat()

    def work() -> Row:
        groups = all_(
            """SELECT store_id, day, COUNT(*) AS n, SUM(sale) AS sales, SUM(commission) AS commission, SUM(payout) AS payout
               FROM payout_ledger WHERE settlement_id IS NULL AND day <= %s GROUP BY store_id, day ORDER BY day, store_id""",
            up_to,
        )
        for g in groups:
            sid = insert(
                "settlements",
                {"store_id": g["store_id"], "day": g["day"], "orders_count": g["n"], "sales": g["sales"], "commission": g["commission"], "payout": g["payout"], "ref": f"pout_LOCAL{token(6)}", "paid_at": at()},
            )
            run("UPDATE payout_ledger SET settlement_id = %s WHERE store_id = %s AND day = %s AND settlement_id IS NULL", sid, g["store_id"], g["day"])
            st = P.store_by_id(g["store_id"])
            plural = "" if g["n"] == 1 else "s"
            notify("push", "shop", st["id"], st["name"], "Payout sent", f"₹{g['payout']} for {g['n']} order{plural} on {g['day'].isoformat()}.", "/partner")
        return {"settled": len(groups), "total": sum(int(g["payout"]) for g in groups)}

    return tx(work)


# ---------- what each side sees ----------

def _events_of(order_id: int) -> list[Row]:
    return all_("SELECT status, note, at FROM order_events WHERE order_id = %s ORDER BY id", order_id)


def order_for_customer(o: Row) -> Row:
    part = part_by_id(o["part_id"])
    store = P.store_by_id(o["store_id"])
    hub = P.hub_store(store["city_id"])
    pay = get("SELECT method, status FROM payments WHERE order_id = %s ORDER BY id DESC LIMIT 1", o["id"])
    d = get(
        "SELECT * FROM deliveries WHERE order_id = %s AND status IN ('ASSIGNED', 'PICKED_UP', 'DROPPED') ORDER BY id DESC LIMIT 1",
        o["id"],
    )
    booking = get(
        "SELECT b.slot_at, g.name FROM service_bookings b JOIN garage_bays g ON g.id = b.bay_id WHERE b.order_id = %s",
        o["id"],
    )
    pin = find_pin(o["pincode"])
    rider = rider_by_id(d["rider_id"]) if d else None
    # Live position only while the part is on its way to this customer's door, and only if the rider's
    # phone reported it in the last few minutes. Never invented.
    live = None
    if rider and o["status"] == "PICKED_UP" and o["delivery"] == "door":
        here = _rider_point(rider)
        if here:
            eta = maps.route(here, (o["lat"], o["lng"]))
            live = {"lat": here[0], "lng": here[1], "at": rider["location_at"], "minutes": eta["minutes"], "km": eta["km"], "source": eta["source"]}
    if o["status"] == "PLACED" and o["route_state"] == "WAVE":
        frm = "Asking shops near you"
    elif store["inventory_mode"] == "HUB":
        frm = "Parts Kart flagship garage"
    else:
        frm = f"A partner shop in {store['area']}"
    return {
        "code": o["code"],
        "now": at(),
        "status": o["status"],
        "routing": o["route_state"] if o["status"] == "PLACED" else None,
        "part": part_dto(part),
        "vehicle": vehicle_of(o),
        "price": o["price"],
        "delivery": o["delivery"],
        "payment": {"method": o["payment"], "status": pay["status"] if pay else "CREATED"},
        "from": frm,
        "desk": o["source"] == "HUB_DESK",
        "address": f"{hub['name']}, {hub['area']}" if o["delivery"] == "garage" else f"{o['address']}, {pin['area'] if pin else ''} {o['pincode']}",
        "destination": {"lat": hub["lat"], "lng": hub["lng"]} if o["delivery"] == "garage" else {"lat": o["lat"], "lng": o["lng"]},
        "garage": {"name": hub["name"], "area": hub["area"]},
        "rider": rider["name"] if rider else None,
        "riderLocation": live,
        "events": _events_of(o["id"]),
        "canCancel": o["status"] in CANCELLABLE,
        "slot": {"at": booking["slot_at"], "bay": booking["name"]} if booking else None,
        "slots": slots_for(o) if o["status"] == "AT_GARAGE" else [],
        "autopilot": bool(o["auto_advance"]),
        "targetMin": setting("delivery_target_min"),
        "createdAt": o["created_at"],
    }


def orders_for_user(user_id: int) -> list[Row]:
    out = []
    for o in all_("SELECT * FROM orders WHERE user_id = %s ORDER BY id DESC LIMIT 30", user_id):
        part = part_by_id(o["part_id"])
        out.append(
            {
                "code": o["code"], "status": o["status"], "title": f"{part['brand']} {part['name']}", "category": part["slug"],
                "price": o["price"], "createdAt": o["created_at"], "vehicle": vehicle_of(o), "delivery": o["delivery"],
            }
        )
    return out


def orders_for_store(store_id: int) -> list[Row]:
    """Orders as a shop sees them: its payout, the pickup code, never the customer's number."""
    out = []
    for o in all_("SELECT * FROM orders WHERE store_id = %s AND status NOT IN ('PLACED') ORDER BY id DESC LIMIT 25", store_id):
        part = part_by_id(o["part_id"])
        d = get(
            """SELECT * FROM deliveries WHERE order_id = %s AND store_id = %s AND status IN ('ASSIGNED', 'PICKED_UP', 'DROPPED')
               ORDER BY id DESC LIMIT 1""",
            o["id"], store_id,
        )
        waiting = o["status"] in ("SHOP_CONFIRMED", "RIDER_ASSIGNED")
        out.append(
            {
                "id": o["id"], "code": o["code"], "status": o["status"], "toPack": waiting, "part": part_dto(part), "vehicle": vehicle_of(o),
                "payout": o["price"] - o["commission"], "pickupCode": o["otp"] if waiting else None,
                "rider": rider_by_id(d["rider_id"])["name"] if d else None, "hasInvoice": bool(o["invoice_file_id"]), "at": o["updated_at"],
            }
        )
    return out


def attach_invoice(store_id: int, order_id: int, file: Any) -> Row:
    o = order_by_id(order_id)
    if not o or o["store_id"] != store_id:
        fail(404, "Order not found.")
    file_id = save_file(file, f"invoice-{o['code']}")
    run("UPDATE orders SET invoice_file_id = %s WHERE id = %s", file_id, order_id)
    return {"ok": True}


def ledger_for_store(store_id: int) -> Row:
    days = all_(
        """SELECT l.day, COUNT(*) AS n, SUM(l.sale) AS sales, SUM(l.commission) AS commission, SUM(l.payout) AS payout,
                  BOOL_AND(l.settlement_id IS NOT NULL) AS paid, MAX(s.paid_at) AS paid_at, MAX(s.ref) AS ref
           FROM payout_ledger l LEFT JOIN settlements s ON s.id = l.settlement_id WHERE l.store_id = %s
           GROUP BY l.day ORDER BY l.day DESC LIMIT 30""",
        store_id,
    )
    rows = all_(
        """SELECT l.day, o.code, l.sale, l.commission, l.payout, p.brand || ' ' || p.name AS title
           FROM payout_ledger l JOIN orders o ON o.id = l.order_id JOIN parts p ON p.id = o.part_id WHERE l.store_id = %s
           ORDER BY l.id DESC LIMIT 60""",
        store_id,
    )
    return {
        "commissionPct": setting("commission_pct"),
        "pending": sum(int(d["payout"]) for d in days if not d["paid"]),
        "paid": sum(int(d["payout"]) for d in days if d["paid"]),
        "days": [
            {
                "day": d["day"].isoformat(), "n": d["n"], "sales": int(d["sales"]), "commission": int(d["commission"]),
                "payout": int(d["payout"]), "paid": bool(d["paid"]), "paid_at": d["paid_at"], "ref": d["ref"],
                "rows": [{**r, "day": r["day"].isoformat()} for r in rows if r["day"] == d["day"]],
            }
            for d in days
        ],
    }


# ---------- the clock ----------

def tick_orders() -> None:
    now = now_ms()
    now_at = at(now)

    # An order's own ping wave ran out with no Yes: next wave, or the hub.
    for o in all_("SELECT * FROM orders WHERE status = 'PLACED' AND route_state = 'WAVE' ORDER BY id"):
        pending = get(
            "SELECT COUNT(*) AS n FROM pings WHERE order_id = %s AND wave = %s AND kind = 'AVAILABILITY' AND status = 'PENDING'",
            o["id"], o["route_wave"],
        )["n"]
        if pending > 0 and now < ms(o["route_ends_at"]):
            continue

        def again(oid: int = o["id"], wave: int = o["route_wave"]) -> None:
            cur = order_by_id(oid)
            if cur["status"] != "PLACED" or cur["route_state"] != "WAVE" or cur["route_wave"] != wave:
                return
            _reroute(oid, None, "No Yes in that wave. Trying further")

        tx(again)

    # Local demo autopilot: the desk, the rider and the garage act by themselves.
    for o in all_(
        """SELECT * FROM orders WHERE auto_advance AND next_auto_at IS NOT NULL AND next_auto_at <= %s
           AND status IN ('HUB_FALLBACK', 'SHOP_CONFIRMED', 'RIDER_ASSIGNED', 'PICKED_UP', 'SLOT_BOOKED') ORDER BY id""",
        now_at,
    ):
        try:
            if o["status"] == "HUB_FALLBACK":
                desk_sourced(o["id"], True)
            elif o["status"] == "SHOP_CONFIRMED":
                assign_rider(o["id"])
            elif o["status"] == "SLOT_BOOKED":
                mark_installed(o["id"], True)
            else:
                d = get(
                    "SELECT * FROM deliveries WHERE order_id = %s AND status IN ('ASSIGNED', 'PICKED_UP') ORDER BY id DESC LIMIT 1",
                    o["id"],
                )
                if not d:
                    continue
                if _rider_driven(d):
                    # A rider is signed in to the app on this job: they do the steps themselves.
                    run("UPDATE orders SET next_auto_at = NULL WHERE id = %s", o["id"])
                    continue
                if o["status"] == "RIDER_ASSIGNED":
                    pickup(d, {}, True)
                else:
                    drop(d, {}, True)
        except Exception:  # noqa: BLE001 - could not move this step (for example, no rider free); try again later
            run("UPDATE orders SET next_auto_at = %s WHERE id = %s", at(now + setting("auto_step_s") * 1000), o["id"])


def _rider_driven(d: Row) -> bool:
    """Local demo: a rider who is signed in to the app and sharing location does pickups by hand."""
    r = rider_by_id(d["rider_id"])
    return bool(r and r.get("location_at") and ms(r["location_at"]) > now_ms() - 60_000)
