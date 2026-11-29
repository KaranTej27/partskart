"""Availability and shop pings (plan §3 and §5; modules: availability, pings).

One request is one customer asking for one exact catalog part at one pin code.
  1. Type A shops (stock list) and the hub's stock inside the radius answer at once.
  2. Otherwise the nearest Type B shops (no stock list) get a Yes or No ping, a wave at a time.
  3. The first Yes wins and holds the part. Later Yes answers are kept as backups.
  4. If no wave produces a Yes, the request goes to the hub.
"""

from __future__ import annotations

from typing import Any

from . import orders
from .catalog import find_pin, part_by_id, part_dto, part_fits, vehicle_of
from .core import ApiError, at, fail, integer, js_round, km, ms, now_ms, rand, round1, s, setting, token
from .db import all_, get, insert, run, tx
from .notify import notify
from .sim import shop_has_part

Row = dict[str, Any]


def store_by_id(sid: Any) -> Row | None:
    return get("SELECT * FROM stores WHERE id = %s", sid) if sid is not None else None


def hub_store(city_id: int) -> Row:
    return get("SELECT * FROM stores WHERE city_id = %s AND inventory_mode = 'HUB' LIMIT 1", city_id) or fail(
        500, "This city has no flagship hub yet."
    )


def commission_for(price: int) -> int:
    return js_round(price * setting("commission_pct") / 100)


PRESENT_WINDOW_MS = 20_000


def has_push_device(s_: Row) -> bool:
    if not s_.get("owner_user_id"):
        return False
    return bool(get("SELECT 1 AS ok FROM device_tokens WHERE user_id = %s AND realm = 'shop' LIMIT 1", s_["owner_user_id"]))


def person_at(s_: Row) -> bool:
    """Is a person answering for this shop? True when someone is signed in to the shop (manual) and
    either has the Partner app open right now or has a phone registered for push, so the ping reaches
    them even with the app closed. Otherwise the demo autopilot answers, so no shop is left silent."""
    if not s_.get("manual"):
        return False
    if ms(s_.get("last_seen_at")) > now_ms() - PRESENT_WINDOW_MS:
        return True
    return has_push_device(s_)


def pings_last_hour(store_id: int) -> int:
    row = get(
        "SELECT COUNT(*) AS n FROM pings WHERE store_id = %s AND kind = 'AVAILABILITY' AND sent_at >= %s",
        store_id,
        at(now_ms() - 3_600_000),
    )
    return int(row["n"]) if row else 0


# ---------- sources ----------

def instant_sources(part_id: int, lat: float, lng: float, city_id: int, radius_km: float, exclude: list[int] | None = None) -> list[Row]:
    """Shops with a stock list, and the hub's own shelf. No waiting: the data is already here."""
    exclude = exclude or []
    stale_before = now_ms() - setting("stale_days") * 86_400_000
    rows = all_(
        """SELECT s.*, i.last_synced_at FROM stores s JOIN store_inventory i ON i.store_id = s.id AND i.part_id = %s
           WHERE s.city_id = %s AND s.status = 'ACTIVE' AND s.is_open AND s.inventory_mode IN ('SYNCED', 'HUB') AND i.quantity > 0
           ORDER BY s.id""",
        part_id,
        city_id,
    )
    out: list[Row] = []
    for st in rows:
        if st["id"] in exclude:
            continue
        distance = km(lat, lng, st["lat"], st["lng"])
        if st["inventory_mode"] == "HUB":
            out.append({"store": st, "kind": "HUB_STOCK", "label": "IN_STOCK", "distance": distance})
        elif distance <= radius_km:
            label = "IN_STOCK" if ms(st["last_synced_at"]) >= stale_before else "LIKELY"
            out.append({"store": st, "kind": "TYPE_A", "label": label, "distance": distance})

    def rank(x: Row) -> int:
        return 2 if x["kind"] == "HUB_STOCK" else 0 if x["label"] == "IN_STOCK" else 1

    return sorted(out, key=lambda x: (rank(x), x["distance"]))


def ping_candidates(part: Row, lat: float, lng: float, city_id: int, radius_km: float, exclude: list[int]) -> list[Row]:
    """Type B shops worth pinging: open, inside the radius, dealing in the category and brand, and under
    their hourly limit. Nearest and most reliable first; a shop that said Yes to this part before moves up."""
    limit = setting("pings_per_hour")
    shops = all_(
        """SELECT s.*, sc.brands FROM stores s JOIN store_categories sc ON sc.store_id = s.id AND sc.category_id = %s
           WHERE s.city_id = %s AND s.status = 'ACTIVE' AND s.is_open AND s.inventory_mode = 'PING' ORDER BY s.id""",
        part["category_id"],
        city_id,
    )
    brand = part["brand"].lower()
    out: list[Row] = []
    for st in shops:
        if st["id"] in exclude:
            continue
        if brand not in [b.strip().lower() for b in st["brands"].split(",")]:
            continue
        distance = km(lat, lng, st["lat"], st["lng"])
        if distance > radius_km:
            continue
        if pings_last_hour(st["id"]) >= limit:
            continue
        known = get(
            "SELECT 1 AS ok FROM store_inventory WHERE store_id = %s AND part_id = %s AND source = 'answer'", st["id"], part["id"]
        )
        out.append({"store": st, "distance": distance, "rank": ((distance + 0.3) / (0.4 + st["answer_score"])) * (0.6 if known else 1)})
    return sorted(out, key=lambda x: x["rank"])


# ---------- sending ----------

def create_ping(
    *,
    store: Row,
    part: Row,
    kind: str,
    wave: int,
    window_s: float,
    auto: bool,
    vehicle: str,
    request_id: int | None = None,
    order_id: int | None = None,
    order_code: str | None = None,
    hold_yes: bool = False,
) -> int:
    now = now_ms()
    payout = part["price"] - commission_for(part["price"])
    sim_answer: str | None = None
    sim_at = None
    delivered = None
    if auto and not person_at(store):
        # Local demo: the shop answers by itself, from the same hidden shelf the seeded stock lists used.
        missed_push = rand() < 0.12
        responds = rand() < (0.95 if kind == "CONFIRM" else store["answer_score"])
        if kind == "CONFIRM":
            delay_s = 4 + rand() * 6
        elif missed_push:
            delay_s = setting("sms_backup_s") + 4 + rand() * 18
        else:
            delay_s = 4 + rand() * rand() * 26
        if responds:
            sim_answer = "YES" if shop_has_part(store["id"], part) else "NO"
            # The person gets to answer first. Their answer, or three quarters of the window, releases the rest.
            wait_s = window_s * 0.75 if hold_yes and sim_answer == "YES" else min(delay_s, window_s * 0.85)
            sim_at = at(now + wait_s * 1000)
        delivered = None if missed_push and kind == "AVAILABILITY" else at(now)
    ping_id = insert(
        "pings",
        {
            "token": token(12),
            "request_id": request_id,
            "order_id": order_id,
            "store_id": store["id"],
            "part_id": part["id"],
            "kind": kind,
            "wave": wave,
            "status": "PENDING",
            "payout": payout,
            "sent_at": at(now),
            "expires_at": at(now + window_s * 1000),
            "delivered_at": delivered,
            "sim_answer": sim_answer,
            "sim_at": sim_at,
        },
    )
    what = f"{part['brand']} {part['name']}, {part['part_number']}" + (f", for {vehicle}" if vehicle else "")
    title = f"Confirm order {order_code or ''}".strip() if kind == "CONFIRM" else "Do you have this part?"
    nid = notify(
        "push",
        "shop",
        store["id"],
        store["name"],
        title,
        f"{what}. You get ₹{payout}. Tap Yes or No.",
        "/partner",
        ring=True,
        data={"pingId": ping_id, "kind": kind},
    )
    if get("SELECT 1 AS ok FROM notifications WHERE id = %s AND delivery = 'push_sent'", nid):
        run("UPDATE pings SET push_sent_at = %s WHERE id = %s", at(now), ping_id)
    return ping_id


def _send_wave(req: Row, wave: int) -> bool:
    part = part_by_id(req["part_id"])
    pin = find_pin(req["pincode"])
    already = [r["store_id"] for r in all_("SELECT store_id FROM pings WHERE request_id = %s", req["id"])]
    shops = ping_candidates(part, req["lat"], req["lng"], pin["city_id"], pin["radius_km"], already)[: int(setting("wave_size"))]
    if not shops:
        return False
    window_s = setting("wave_window_s")
    vehicle = vehicle_of(req)
    hold_yes = any(person_at(x["store"]) for x in shops)
    for x in shops:
        create_ping(
            request_id=req["id"], store=x["store"], part=part, kind="AVAILABILITY", wave=wave, window_s=window_s,
            auto=bool(req["auto_answer"]), vehicle=vehicle, hold_yes=hold_yes,
        )
    run(
        "UPDATE part_requests SET status = 'PINGING', wave = %s, wave_ends_at = %s WHERE id = %s",
        wave,
        at(now_ms() + window_s * 1000),
        req["id"],
    )
    return True


def _offer(req_id: int, store_id: int, source: str, label: str, distance: float, no_shop: bool = False) -> None:
    now = at()
    run(
        """UPDATE part_requests SET status = 'OFFERED', winner_store_id = %s, source = %s, stock_label = %s, distance_km = %s,
             offered_at = %s, hold_until = %s, no_shop_at = CASE WHEN %s THEN %s ELSE no_shop_at END WHERE id = %s""",
        store_id, source, label, round1(distance), now, at(now_ms() + setting("hold_minutes") * 60_000), no_shop, now, req_id,
    )


def _hub_fallback(req: Row) -> None:
    """No shop said Yes: the hub takes it, from its shelf or through its technical desk."""
    pin = find_pin(req["pincode"])
    hub = hub_store(pin["city_id"])
    stock = get("SELECT 1 AS ok FROM store_inventory WHERE store_id = %s AND part_id = %s AND quantity > 0", hub["id"], req["part_id"])
    _offer(
        req["id"], hub["id"], "HUB_STOCK" if stock else "HUB_DESK", "IN_STOCK" if stock else "DESK",
        km(req["lat"], req["lng"], hub["lat"], hub["lng"]), True,
    )


# ---------- a customer's request ----------

def start_request(user_id: int | None, data: Row) -> Row:
    part_id = integer(data.get("partId"))
    vehicle_id = integer(data.get("vehicleId"))
    fuel = s(data.get("fuel"), 12) or "petrol"
    year = integer(data.get("year"))
    part = part_by_id(part_id)
    if not part or not part["active"]:
        fail(404, "That part is not in the catalog.")
    pin = find_pin(data.get("pincode")) or fail(422, "We do not deliver to this pin code yet.")
    if vehicle_id is not None:
        if not get("SELECT 1 AS ok FROM vehicle_models WHERE id = %s", vehicle_id):
            fail(422, "Pick a car from the list.")
        if not part_fits(part_id, vehicle_id, fuel):
            fail(422, "This part does not fit the vehicle you picked.")

    def work() -> Row:
        public_id = token(9)
        req_id = insert(
            "part_requests",
            {
                "public_id": public_id, "user_id": user_id, "part_id": part_id, "vehicle_model_id": vehicle_id, "year": year,
                "fuel": fuel, "pincode": pin["pincode"], "zone_id": pin["zone_id"], "lat": pin["lat"], "lng": pin["lng"],
                "status": "PINGING", "auto_answer": bool(setting("autopilot")), "created_at": at(),
            },
        )
        instant = instant_sources(part_id, pin["lat"], pin["lng"], pin["city_id"], pin["radius_km"])
        if instant:
            first = instant[0]
            _offer(req_id, first["store"]["id"], first["kind"], first["label"], first["distance"])
        else:
            req = get("SELECT * FROM part_requests WHERE id = %s", req_id)
            if not _send_wave(req, 1):
                _hub_fallback(req)
        return {"id": public_id}

    return tx(work)


def request_by_public_id(public_id: Any) -> Row:
    return get("SELECT * FROM part_requests WHERE public_id = %s", s(public_id, 40)) or fail(404, "We could not find that request.")


def request_state(public_id: str) -> Row:
    """Everything the "Checking shops near you" screen shows. Shops stay anonymous."""
    req = request_by_public_id(public_id)
    part = part_by_id(req["part_id"])
    pin = find_pin(req["pincode"])
    pings = all_("SELECT * FROM pings WHERE request_id = %s AND order_id IS NULL ORDER BY wave, id", req["id"])
    winner = store_by_id(req["winner_store_id"]) if req["winner_store_id"] else None
    order = get("SELECT code FROM orders WHERE id = %s", req["order_id"]) if req["order_id"] else None
    desk = req["source"] == "HUB_DESK"
    shops = []
    for i, p in enumerate(pings):
        st = store_by_id(p["store_id"])
        shops.append(
            {
                "slot": i + 1,
                "wave": p["wave"],
                "status": p["status"],
                "distanceKm": round1(km(req["lat"], req["lng"], st["lat"], st["lng"])),
                "winner": p["store_id"] == req["winner_store_id"] and p["status"] == "YES",
            }
        )
    offer = None
    if winner and req["status"] in ("OFFERED", "ORDERED"):
        is_hub = winner["inventory_mode"] == "HUB"
        offer = {
            "from": "Parts Kart flagship garage" if is_hub else f"A partner shop in {winner['area']}",
            "hub": is_hub,
            "distanceKm": req["distance_km"],
            "label": req["stock_label"],
            "price": part["price"],
            "mrp": part["mrp"],
            "etaMin": None if desk else setting("delivery_target_min"),
            "afterNoShop": bool(req["no_shop_at"]),
            "demoStock": bool(
                not is_hub
                and get("SELECT 1 AS ok FROM stores WHERE id = %s AND is_demo", winner["id"])
            ),
        }
    return {
        "id": req["public_id"],
        "now": at(),
        "status": req["status"],
        "source": req["source"],
        "wave": req["wave"],
        "maxWaves": setting("max_waves"),
        "waveSize": setting("wave_size"),
        "waveEndsAt": req["wave_ends_at"],
        "waveWindowS": setting("wave_window_s"),
        "holdUntil": req["hold_until"],
        "holdMinutes": setting("hold_minutes"),
        "autopilot": bool(req["auto_answer"]),
        "part": part_dto(part),
        "vehicle": vehicle_of(req),
        "vehicleId": req["vehicle_model_id"],
        "year": req["year"],
        "fuel": req["fuel"],
        "pincode": req["pincode"],
        "area": pin["area"] if pin else "",
        "shops": shops,
        "offer": offer,
        "orderCode": order["code"] if order else None,
    }


# ---------- answers ----------

def _bump_score(store_id: int, answered: bool) -> None:
    run(
        "UPDATE stores SET answer_score = GREATEST(0.05, LEAST(1, answer_score * 0.9 + %s * 0.1)) WHERE id = %s",
        1 if answered else 0,
        store_id,
    )


def penalise_wrong_yes(store_id: int, ping_id: int | None = None) -> None:
    """A wrong Yes costs more than a missed ping."""
    if ping_id:
        run("UPDATE pings SET wrong_yes = true WHERE id = %s", ping_id)
    run("UPDATE stores SET answer_score = GREATEST(0.05, answer_score - 0.15) WHERE id = %s", store_id)


def answer_ping(ping: Row, answer: Any) -> Row:
    if answer not in ("YES", "NO"):
        fail(422, "Answer Yes or No.")

    def work() -> None:
        # Read the ping again under the write lock: two answers can arrive at the same moment
        # (the person and the autopilot, or two taps), and only the first may count.
        p = get("SELECT * FROM pings WHERE id = %s FOR UPDATE", ping["id"])
        if p["status"] != "PENDING":
            fail(409, "This ping has timed out." if p["status"] == "EXPIRED" else "This ping was already answered.")
        now = now_ms()
        if now > ms(p["expires_at"]):
            fail(409, "This ping has timed out.")
        run(
            "UPDATE pings SET status = %s, answered_at = %s, answer_ms = %s, delivered_at = COALESCE(delivered_at, %s) WHERE id = %s",
            answer, at(now), now - ms(p["sent_at"]), at(now), p["id"],
        )
        _bump_score(p["store_id"], True)
        if p["kind"] == "AVAILABILITY" and person_at(store_by_id(p["store_id"])):
            # The person has answered: scripted shops in the same wave stop holding back.
            scope = "order_id = %s" if p["order_id"] else "request_id = %s AND order_id IS NULL"
            run(
                f"UPDATE pings SET sim_at = %s WHERE status = 'PENDING' AND sim_answer IS NOT NULL AND id <> %s AND {scope}",
                at(now + 1500), p["id"], p["order_id"] or p["request_id"],
            )
        if answer == "YES" and p["kind"] == "AVAILABILITY":
            # Every Yes teaches us what this shop carries.
            run(
                """INSERT INTO store_inventory (store_id, part_id, quantity, source, last_confirmed_at) VALUES (%s, %s, NULL, 'answer', %s)
                   ON CONFLICT (store_id, part_id) DO UPDATE SET last_confirmed_at = excluded.last_confirmed_at""",
                p["store_id"], p["part_id"], at(now),
            )
        if p["order_id"]:
            orders.on_order_ping_answer(p, answer)
            return
        if not p["request_id"] or answer != "YES":
            return
        req = get("SELECT * FROM part_requests WHERE id = %s", p["request_id"])
        if req["status"] == "PINGING":
            # The first Yes wins and holds the part.
            st = store_by_id(p["store_id"])
            _offer(req["id"], st["id"], "TYPE_B", "HELD", km(req["lat"], req["lng"], st["lat"], st["lng"]))
        # A later Yes stays on the ping row as a backup.

    tx(work)
    return {"ok": True}


def ping_by_id(pid: int) -> Row | None:
    return get("SELECT * FROM pings WHERE id = %s", pid)


def ping_by_token(t: str) -> Row | None:
    return get("SELECT * FROM pings WHERE token = %s", s(t, 40))


def ping_card(p: Row) -> Row:
    """The card a shop sees: the part, the vehicle, the payout and the countdown."""
    part = part_by_id(p["part_id"])
    if p["order_id"]:
        src = get("SELECT vehicle_model_id, year, fuel, code FROM orders WHERE id = %s", p["order_id"])
    else:
        src = get("SELECT vehicle_model_id, year, fuel FROM part_requests WHERE id = %s", p["request_id"])
    return {
        "id": p["id"],
        "token": p["token"],
        "kind": p["kind"],
        "status": p["status"],
        "sentAt": p["sent_at"],
        "expiresAt": p["expires_at"],
        "answeredAt": p["answered_at"],
        "payout": p["payout"],
        "orderCode": (src or {}).get("code"),
        "part": part_dto(part),
        "vehicle": vehicle_of(src) if src else "",
    }


# ---------- the clock ----------
REMINDER_AFTER_MS = 40_000


def tick_pings() -> None:
    now = now_ms()
    now_at = at(now)

    # Local demo: shops on autopilot answer by themselves.
    for p in all_(
        "SELECT * FROM pings WHERE status = 'PENDING' AND sim_at IS NOT NULL AND sim_at <= %s AND expires_at > %s ORDER BY id",
        now_at,
        now_at,
    ):
        try:
            answer_ping(p, p["sim_answer"])
        except ApiError:
            pass

    # No answer counts as No and lowers the shop's answer score.
    for p in all_("SELECT * FROM pings WHERE status = 'PENDING' AND expires_at <= %s ORDER BY id", now_at):
        def expire(p: Row = p) -> None:
            if run("UPDATE pings SET status = 'EXPIRED' WHERE id = %s AND status = 'PENDING'", p["id"]) == 0:
                return
            _bump_score(p["store_id"], False)
            if p["order_id"]:
                orders.on_order_ping_expired(p)

        tx(expire)

    # A push the shop has not opened in 40 seconds gets one reminder (only shops with a registered phone).
    for p in all_(
        """SELECT * FROM pings WHERE status = 'PENDING' AND push_sent_at IS NOT NULL AND reminder_sent_at IS NULL
           AND delivered_at IS NULL AND sent_at <= %s ORDER BY id""",
        at(now - REMINDER_AFTER_MS),
    ):
        st = store_by_id(p["store_id"])
        part = part_by_id(p["part_id"])
        run("UPDATE pings SET reminder_sent_at = %s WHERE id = %s", now_at, p["id"])
        left = max(0, round((ms(p["expires_at"]) - now) / 1000))
        notify(
            "push", "shop", st["id"], st["name"], "Still waiting: do you have this part?",
            f"{part['brand']} {part['name']} ({part['part_number']}). {left} seconds left. You get ₹{p['payout']}.",
            "/partner", ring=True, data={"pingId": p["id"], "kind": p["kind"]},
        )

    # A push that has not reached the phone in 30 seconds is followed by an SMS with a link.
    sms_before = at(now - setting("sms_backup_s") * 1000)
    for p in all_(
        "SELECT * FROM pings WHERE status = 'PENDING' AND delivered_at IS NULL AND sms_sent_at IS NULL AND sent_at <= %s ORDER BY id",
        sms_before,
    ):
        st = store_by_id(p["store_id"])
        part = part_by_id(p["part_id"])
        run("UPDATE pings SET sms_sent_at = %s WHERE id = %s", now_at, p["id"])
        notify(
            "sms", "shop", st["id"], st["name"], "Parts Kart ping",
            f"Do you have {part['brand']} {part['name']} ({part['part_number']})? You get ₹{p['payout']}. Answer here:",
            f"/p/{p['token']}",
        )

    # Waves: when a wave is spent with no Yes, ping the next shops, then fall back to the hub.
    for req in all_("SELECT * FROM part_requests WHERE status = 'PINGING' ORDER BY id"):
        pending = get(
            "SELECT COUNT(*) AS n FROM pings WHERE request_id = %s AND order_id IS NULL AND wave = %s AND status = 'PENDING'",
            req["id"],
            req["wave"],
        )["n"]
        if pending > 0 and now < ms(req["wave_ends_at"]):
            continue

        def next_wave(req_id: int = req["id"]) -> None:
            r = get("SELECT * FROM part_requests WHERE id = %s", req_id)
            if r["status"] != "PINGING":
                return
            if r["wave"] < setting("max_waves") and _send_wave(r, r["wave"] + 1):
                return
            _hub_fallback(r)

        tx(next_wave)

    # A hold that runs out without payment is released, and the shop is told.
    for req in all_(
        "SELECT * FROM part_requests WHERE status = 'OFFERED' AND order_id IS NULL AND hold_until <= %s ORDER BY id", now_at
    ):
        def release(req: Row = req) -> None:
            if run("UPDATE part_requests SET status = 'RELEASED' WHERE id = %s AND status = 'OFFERED' AND order_id IS NULL", req["id"]) == 0:
                return
            run("UPDATE pings SET status = 'EXPIRED' WHERE request_id = %s AND order_id IS NULL AND status = 'PENDING'", req["id"])
            if req["source"] == "TYPE_B" and req["winner_store_id"]:
                st = store_by_id(req["winner_store_id"])
                part = part_by_id(req["part_id"])
                notify(
                    "push", "shop", st["id"], st["name"], "Hold released",
                    f"The customer did not pay in time. {part['brand']} {part['name']} ({part['part_number']}) is free to sell.",
                    "/partner",
                )

        tx(release)

