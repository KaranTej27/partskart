"""Demo data for local runs. The catalog, prices, stock, people, phone numbers and order history are
invented; the shop names and localities are real (see seed_data.py) but listed only as demo shops.

    python -m app.cli reset-demo     wipe every table and seed again
"""

from __future__ import annotations

import logging
import secrets
from datetime import timedelta
from typing import Any

from . import config
from .auth import hash_password
from .core import SETTING_DEFAULTS, at, day_of, js_round, now_ms
from .db import all_, get, insert, run, tx
from .seed_data import CITY, CUSTOMERS, HUB, LOCALITY, PINCODES, RIDERS, SHOPS, TEAM, ZONES
from .sim import chance, shop_has_part

log = logging.getLogger("partskart.seed")

HOUR = 3_600_000
DAY = 24 * HOUR

# Cars only. Segment drives which parts fit.
VEHICLES = [
    ("Maruti Suzuki", "Swift", 2014, 2024, "petrol,diesel", "hatch", "MS"),
    ("Maruti Suzuki", "Baleno", 2015, 2024, "petrol", "hatch", "MS"),
    ("Maruti Suzuki", "WagonR", 2013, 2024, "petrol,cng", "hatch", "MS"),
    ("Maruti Suzuki", "Dzire", 2014, 2024, "petrol,diesel,cng", "sedan", "MS"),
    ("Maruti Suzuki", "Alto 800", 2012, 2023, "petrol,cng", "hatch", "MS"),
    ("Hyundai", "i20", 2014, 2024, "petrol,diesel", "hatch", "HY"),
    ("Hyundai", "Creta", 2015, 2024, "petrol,diesel", "suv", "HY"),
    ("Hyundai", "Grand i10", 2013, 2023, "petrol,diesel,cng", "hatch", "HY"),
    ("Tata", "Nexon", 2017, 2024, "petrol,diesel", "suv", "TA"),
    ("Tata", "Tiago", 2016, 2024, "petrol,cng", "hatch", "TA"),
    ("Honda", "City", 2014, 2024, "petrol,diesel", "sedan", "HO"),
    ("Toyota", "Innova Crysta", 2016, 2024, "petrol,diesel", "suv", "TO"),
]

CATEGORIES = [
    ("filters", "Filters"),
    ("brake-pads", "Brake pads"),
    ("oils", "Oils"),
    ("batteries", "Batteries"),
    ("spark-plugs", "Spark plugs"),
]

BRAND_CODE = {"Bosch": "BOS", "Purolator": "PUR", "Brembo": "BRE", "ASK": "ASK", "Castrol": "CAS", "Shell": "SHL", "Motul": "MOT", "Exide": "EXD", "Amaron": "AMR", "NGK": "NGK"}
BRAND_PRICE = {"Bosch": 1.0, "Purolator": 0.88, "Brembo": 1.25, "ASK": 0.85}

# Parts made for one vehicle: (category, name, type, brands, fuel or None, spec, base Bosch MRP by segment, OEM base)
SPECIFIC = [
    ("filters", "Oil Filter", "OF", ["Bosch", "Purolator"], None, "Spin-on", {"hatch": 240, "sedan": 290, "suv": 420}, 16510),
    ("filters", "Air Filter", "AF", ["Bosch", "Purolator"], None, "Panel type", {"hatch": 340, "sedan": 420, "suv": 620}, 13780),
    ("filters", "Cabin Air Filter", "CF", ["Bosch"], None, "Activated carbon", {"hatch": 450, "sedan": 520, "suv": 690}, 87139),
    ("filters", "Fuel Filter", "FF", ["Bosch"], "diesel", "Diesel, with water separator", {"hatch": 720, "sedan": 860, "suv": 1350}, 15410),
    ("brake-pads", "Front Brake Pads", "BP", ["Brembo", "Bosch", "ASK"], None, "Set of 4, front axle", {"hatch": 1450, "sedan": 1850, "suv": 2650}, 55810),
    ("brake-pads", "Rear Brake Shoes", "BS", ["ASK", "Bosch"], None, "Set of 4, rear drum", {"hatch": 980, "sedan": 1150, "suv": 1600}, 53200),
]

CARS = ["hatch", "sedan", "suv"]
# Parts shared across many vehicles: (category, name, type, brand, spec, mrp, segments, fuels or None)
SHARED = [
    ("oils", "Magnatec 5W-30 Engine Oil", "EO", "Castrol", "3.5 L, fully synthetic, petrol", 2450, CARS, ["petrol", "cng"]),
    ("oils", "Helix HX7 10W-40 Engine Oil", "EO", "Shell", "3.5 L, semi synthetic, petrol", 1890, CARS, ["petrol", "cng"]),
    ("oils", "Magnatec Diesel 5W-40 Engine Oil", "EO", "Castrol", "3.5 L, fully synthetic, diesel", 2650, CARS, ["diesel"]),
    ("oils", "Helix HX7 Diesel 10W-40 Engine Oil", "EO", "Shell", "4 L, semi synthetic, diesel", 2180, CARS, ["diesel"]),
    ("oils", "8100 X-cess 5W-40 Engine Oil", "EO", "Motul", "4 L, fully synthetic", 3650, ["suv", "sedan"], None),
    ("oils", "8100 Eco-nergy 5W-30 Engine Oil", "EO", "Motul", "3.5 L, fully synthetic, petrol", 3150, ["hatch"], ["petrol", "cng"]),
    ("batteries", "Mileage 35 Ah Battery", "BT", "Exide", "12 V, 35 Ah", 4650, ["hatch"], ["petrol", "cng"]),
    ("batteries", "Go 35 Ah Battery", "BT", "Amaron", "12 V, 35 Ah", 4400, ["hatch"], ["petrol", "cng"]),
    ("batteries", "Mileage 45 Ah Battery", "BT", "Exide", "12 V, 45 Ah", 5950, ["sedan"], None),
    ("batteries", "Flo 45 Ah Battery", "BT", "Amaron", "12 V, 45 Ah", 5700, ["sedan"], None),
    ("batteries", "Mileage 45 Ah Diesel Battery", "BT", "Exide", "12 V, 45 Ah, for diesel hatchbacks", 6100, ["hatch"], ["diesel"]),
    ("batteries", "Matrix 65 Ah Battery", "BT", "Exide", "12 V, 65 Ah", 8450, ["suv"], None),
    ("batteries", "Pro 65 Ah Battery", "BT", "Amaron", "12 V, 65 Ah", 8200, ["suv"], None),
    ("spark-plugs", "Standard Spark Plug", "SP", "NGK", "Nickel, single piece", 165, ["hatch", "sedan"], ["petrol", "cng"]),
    ("spark-plugs", "Super Plus Spark Plug", "SP", "Bosch", "Nickel yttrium, single piece", 150, ["hatch", "sedan"], ["petrol", "cng"]),
    ("spark-plugs", "Iridium IX Spark Plug", "SP", "NGK", "Iridium, single piece", 640, CARS, ["petrol", "cng"]),
    ("spark-plugs", "Double Platinum Spark Plug", "SP", "Bosch", "Platinum, single piece", 520, ["sedan", "suv"], ["petrol", "cng"]),
]

ALIASES = {
    "OF": ["oil filtar", "oil filtr", "engine oil filter"],
    "AF": ["air cleaner", "hawa filter", "air filtar"],
    "CF": ["ac filter", "cabin filter", "pollen filter"],
    "FF": ["diesel filter", "fuel filtar"],
    "BP": ["disc pad", "brake pad", "brk pad", "disc brake pad"],
    "BS": ["brake liner", "brake shoe", "drum shoe", "liner"],
    "EO": ["mobil", "mobil oil", "engine oil", "lubricant", "oil"],
    "BT": ["batri", "battery", "bty"],
    "SP": ["plug", "spark plug", "sparkplug"],
}

TABLES = [
    "notifications", "settings", "catalog_requests", "service_bookings", "garage_bays", "payout_ledger", "settlements",
    "payments", "deliveries", "order_events", "pings", "orders", "part_requests", "files", "riders", "store_item_matches",
    "import_rows", "inventory_imports", "store_inventory", "store_categories", "stores", "part_aliases", "part_fitment",
    "parts", "categories", "addresses", "user_vehicles", "vehicle_models", "pincodes", "zones", "cities",
    "device_tokens", "auth_failures", "sessions", "otp_codes", "users",
]


def _round5(n: float) -> int:
    return js_round(n / 5) * 5


def _spread(i: int) -> tuple[float, float]:
    """A few tens of metres, so shops in one locality do not share one map pin."""
    return ((i * 37) % 9 - 4) * 0.0004, ((i * 53) % 9 - 4) * 0.0004


def team_password() -> str:
    if config.SEED_ADMIN_PASSWORD:
        return config.SEED_ADMIN_PASSWORD
    generated = secrets.token_urlsafe(12) + "7a"
    log.warning(
        "PK_SEED_ADMIN_PASSWORD is not set. The demo team accounts got a one-off password: %s "
        "(set PK_SEED_ADMIN_PASSWORD in apps/api/.env to choose your own).",
        generated,
    )
    return generated


def wipe() -> None:
    run(f"TRUNCATE {', '.join(TABLES)} RESTART IDENTITY CASCADE")


def is_empty() -> bool:
    return get("SELECT COUNT(*) AS n FROM cities")["n"] == 0


def seed() -> None:
    now = now_ms()

    def t(offset: float) -> Any:
        return at(now + offset)

    for key, value in SETTING_DEFAULTS.items():
        insert("settings", {"key": key, "value": str(int(value) if float(value).is_integer() else value)}, returning=None)

    # ---- places ----
    city_id = insert("cities", CITY)
    zone_ids = [insert("zones", {"city_id": city_id, "name": z["name"], "lat": z["lat"], "lng": z["lng"], "radius_km": z["radius"]}) for z in ZONES]
    for pincode, zi, area, lat, lng in PINCODES:
        insert("pincodes", {"pincode": pincode, "zone_id": zone_ids[zi], "area": area, "lat": lat, "lng": lng}, returning=None)
    pin_zone = {p[0]: zone_ids[p[1]] for p in PINCODES}

    def zone_for(lat: float, lng: float) -> int:
        best = min(ZONES, key=lambda z: (z["lat"] - lat) ** 2 + (z["lng"] - lng) ** 2)
        return zone_ids[ZONES.index(best)]

    # ---- catalog ----
    cat_ids = {slug: insert("categories", {"slug": slug, "name": name}) for slug, name in CATEGORIES}
    veh_ids = [
        insert("vehicle_models", {"kind": "car", "make": mk, "model": md, "year_from": a, "year_to": b, "fuels": f})
        for mk, md, a, b, f, _seg, _code in VEHICLES
    ]

    serial = [100]

    def add_part(cat: str, name: str, typ: str, brand: str, spec: str, mrp_raw: float, oem: str | None = None, scarce: bool = False) -> int:
        serial[0] += 1
        mrp = _round5(mrp_raw)
        price = min(mrp, _round5(mrp * 0.92))
        pid = insert(
            "parts",
            {
                "category_id": cat_ids[cat], "name": name, "brand": brand, "part_number": f"{BRAND_CODE[brand]}-{typ}-{serial[0]:04d}",
                "oem_number": oem, "spec": spec, "mrp": mrp, "price": price, "sim_scarce": scarce,
            },
        )
        for alias in ALIASES.get(typ, []):
            insert("part_aliases", {"category_id": cat_ids[cat], "part_id": pid, "alias": alias}, returning=None)
        return pid

    for vi, (make, model, _a, _b, fuels_csv, seg, code) in enumerate(VEHICLES):
        fuels = fuels_csv.split(",")
        for cat, name, typ, brands, fuel, spec, mrps, oem in SPECIFIC:
            base = mrps.get(seg)
            if not base or (fuel and fuel not in fuels):
                continue
            for brand in brands:
                # Two parts no shop in the demo stocks, so a request for them reaches the hub's desk.
                scarce = (model == "Innova Crysta" and typ == "FF") or (model == "Nexon" and typ == "BP" and brand == "Brembo")
                pid = add_part(cat, name, typ, brand, f"{spec}. For {make} {model}", base * BRAND_PRICE.get(brand, 1.0), f"{code}-{oem + vi + 1}", scarce)
                insert("part_fitment", {"part_id": pid, "vehicle_model_id": veh_ids[vi], "fuel": fuel or "any"}, returning=None)

    for cat, name, typ, brand, spec, mrp, segs, fuels in SHARED:
        pid = add_part(cat, name, typ, brand, spec, mrp)
        for vi, v in enumerate(VEHICLES):
            if v[5] not in segs:
                continue
            if not fuels:
                insert("part_fitment", {"part_id": pid, "vehicle_model_id": veh_ids[vi], "fuel": "any"}, returning=None)
                continue
            for f in v[4].split(","):
                if f in fuels:
                    insert("part_fitment", {"part_id": pid, "vehicle_model_id": veh_ids[vi], "fuel": f}, returning=None)

    parts = all_("SELECT id, category_id, brand, sim_scarce, price FROM parts ORDER BY id")

    # ---- people ----
    def user(phone: str | None, name: str, role: str, email: str | None = None, pw: str | None = None) -> int:
        return insert(
            "users",
            {"phone": phone, "email": email, "name": name, "role": role, "password_hash": hash_password(pw) if pw else None, "created_at": t(-30 * DAY), "updated_at": t(-30 * DAY)},
        )

    pw = team_password()
    for email, name, role in TEAM:
        user(None, name, role, email=email, pw=pw)
    customers = [user(phone, name, role) for phone, name, role in CUSTOMERS]

    # ---- shops ----
    store_ids: list[int] = []
    shop_rows = [(*sh, False) for sh in SHOPS] + [(HUB["name"], HUB["locality"], HUB["pincode"], "HUB", 0.9, None, {
        "filters": "Bosch,Purolator", "brake-pads": "Brembo,Bosch,ASK", "oils": "Castrol,Shell,Motul", "batteries": "Exide,Amaron", "spark-plugs": "NGK,Bosch"
    }, True)]
    for i, (name, locality, pincode, mode, score, _synced, cats, is_hub) in enumerate(shop_rows):
        base_lat, base_lng = LOCALITY[locality]
        d_lat, d_lng = (0.0, 0.0) if is_hub else _spread(i)
        lat, lng = base_lat + d_lat, base_lng + d_lng
        owner_id = None if is_hub else user(f"91111100{i + 1:02d}", f"{name} (demo login)", "shop")
        sid = insert(
            "stores",
            {
                "city_id": city_id, "zone_id": pin_zone.get(pincode or "", zone_for(lat, lng)), "owner_user_id": owner_id, "name": name,
                "owner": "Parts Kart" if is_hub else "Demo account", "area": locality, "pincode": pincode, "lat": lat, "lng": lng,
                "location_exact": is_hub, "inventory_mode": mode, "billing_software": "Demo stock list" if mode == "SYNCED" else None,
                "can_export": mode == "SYNCED", "gstin": None, "status": "ACTIVE", "is_open": True, "answer_score": score,
                "is_demo": not is_hub, "joined_at": t(-(20 + i) * DAY),
            },
        )
        store_ids.append(sid)
        for slug, brands in cats.items():
            insert("store_categories", {"store_id": sid, "category_id": cat_ids[slug], "brands": brands}, returning=None)
    hub_id = store_ids[-1]

    # Type A stock lists, as if each shop had uploaded its export. Invented demo stock.
    for i, (name, _loc, _pin, mode, _score, synced_days, _cats, _hub) in enumerate(shop_rows):
        if mode != "SYNCED":
            continue
        sid = store_ids[i]
        synced_at = t(-(synced_days or 0) * DAY - (2 + i) * HOUR)
        matched = 0
        for p in parts:
            has = shop_has_part(sid, p)
            # A few rows are wrong on purpose: the list says in stock, the shelf is empty. The confirm ping catches it.
            phantom = not has and not p["sim_scarce"] and chance(sid, p["id"]) < 0.04 and _deals(sid, p)
            if not has and not phantom:
                continue
            matched += 1
            insert(
                "store_inventory",
                {"store_id": sid, "part_id": p["id"], "quantity": 1 + int(chance(p["id"], sid) * 7), "source": "upload", "is_demo": True, "last_synced_at": synced_at},
                returning=None,
            )
        slug = "".join(ch if ch.isalnum() else "-" for ch in name.lower()).strip("-")
        insert(
            "inventory_imports",
            {"store_id": sid, "filename": f"{slug}-demo-stock.csv", "rows_total": matched + 6, "rows_matched": matched, "rows_review": 0, "rows_unmatched": 6, "created_at": synced_at},
            returning=None,
        )

    # Hub buffer stock: fast movers only.
    fast = all_(
        """SELECT p.id FROM parts p JOIN categories c ON c.id = p.category_id
           WHERE c.slug = 'oils' OR (c.slug = 'spark-plugs' AND p.brand = 'NGK') OR (c.slug = 'batteries' AND p.name LIKE %s) ORDER BY p.id""",
        "%35 Ah%",
    )
    for p in fast:
        insert(
            "store_inventory",
            {"store_id": hub_id, "part_id": p["id"], "quantity": 4 + (p["id"] % 6), "source": "hub", "is_demo": True, "last_synced_at": t(0), "last_confirmed_at": t(0)},
            returning=None,
        )

    # ---- riders and bays ----
    rider_ids = []
    for i, (name, vehicle_no) in enumerate(RIDERS):
        uid = user(f"92222200{i + 1:02d}", name, "rider")
        lat, lng = list(LOCALITY.values())[i % len(LOCALITY)]
        rider_ids.append(insert("riders", {"user_id": uid, "city_id": city_id, "name": name, "vehicle_number": vehicle_no, "lat": lat, "lng": lng, "on_duty": True}))
    insert("garage_bays", {"city_id": city_id, "name": "Bay 1"}, returning=None)
    insert("garage_bays", {"city_id": city_id, "name": "Bay 2"}, returning=None)

    _history(now, customers, store_ids, shop_rows, parts, rider_ids, zone_ids)

    # "Request a part" desk
    insert(
        "catalog_requests",
        {
            "user_id": customers[2], "name": "Kavya R", "phone": CUSTOMERS[2][0], "description": "Clutch plate set, pressure plate included",
            "vehicle": "Maruti Suzuki Swift 2017 diesel", "pincode": "572103", "status": "NEW", "created_at": t(-5 * HOUR),
        },
        returning=None,
    )
    insert(
        "catalog_requests",
        {
            "user_id": customers[3], "name": "Arjun Rao", "phone": CUSTOMERS[3][0], "description": "Left side rear view mirror, electric fold",
            "vehicle": "Hyundai Creta 2020 petrol", "pincode": "572101", "status": "SOURCING",
            "note": "Two shops on B H Road checked. Calling the distributor.", "created_at": t(-26 * HOUR),
        },
        returning=None,
    )


def _deals(store_id: int, p: dict[str, Any]) -> bool:
    from .sim import shop_deals_in

    return shop_deals_in(store_id, p)


def _history(now: int, customers: list[int], store_ids: list[int], shop_rows: list[tuple], parts: list[dict[str, Any]], rider_ids: list[int], zone_ids: list[int]) -> None:
    """A few days of finished orders, so payouts, scores and reports are not empty."""
    ping_shops = [(shop_rows[i], store_ids[i]) for i in range(len(shop_rows)) if shop_rows[i][3] != "HUB"]
    commission_pct = SETTING_DEFAULTS["commission_pct"]
    names = [c[1] for c in CUSTOMERS]
    code_n = 4100
    for n in range(16):
        days_ago = 3 - (0 if n % 4 == 3 else n % 3)
        shop, shop_id = ping_shops[(n * 5 + 3) % len(ping_shops)]
        part = next((p for p in parts if shop_has_part(shop_id, p) and (p["id"] + n) % 7 == 0), None) or next(
            (p for p in parts if shop_has_part(shop_id, p)), None
        )
        if not part:
            continue
        started = now - days_ago * DAY - (n % 5) * HOUR - 40 * 60_000
        if started > now - 50 * 60_000 and days_ago == 0:
            continue
        pin = PINCODES[(n * 3) % len(PINCODES)]
        fit = get("SELECT vehicle_model_id, fuel FROM part_fitment WHERE part_id = %s ORDER BY vehicle_model_id LIMIT 1", part["id"])
        fuel = "petrol" if not fit or fit["fuel"] == "any" else fit["fuel"]
        type_b = shop[3] == "PING"
        commission = js_round(part["price"] * commission_pct / 100)
        source = "TYPE_B" if type_b else "TYPE_A"
        cust = customers[n % len(customers)]
        req_id = insert(
            "part_requests",
            {
                "public_id": f"seed{n:04d}", "user_id": cust, "part_id": part["id"], "vehicle_model_id": fit["vehicle_model_id"] if fit else None,
                "fuel": fuel, "year": 2019, "pincode": pin[0], "zone_id": zone_ids[pin[1]], "lat": pin[3], "lng": pin[4], "status": "ORDERED",
                "source": source, "stock_label": "HELD" if type_b else "IN_STOCK", "wave": 1 if type_b else 0, "winner_store_id": shop_id,
                "distance_km": 1.4 + (n % 4) * 0.6, "offered_at": at(started + 18_000), "created_at": at(started),
            },
        )
        code_n += 7
        order_id = insert(
            "orders",
            {
                "code": f"PK-{code_n}", "request_id": req_id, "user_id": cust, "part_id": part["id"], "store_id": shop_id, "source": source,
                "vehicle_model_id": fit["vehicle_model_id"] if fit else None, "year": 2019, "fuel": fuel, "pincode": pin[0],
                "zone_id": zone_ids[pin[1]], "lat": pin[3], "lng": pin[4], "customer_name": names[n % 4], "address": f"House {12 + n}, {pin[2]}",
                "delivery": "door", "payment": "cod" if n % 3 == 0 else "upi", "price": part["price"], "commission": commission,
                "status": "DELIVERED", "otp": f"{1000 + n * 37:04d}", "auto_advance": False, "created_at": at(started + 110_000),
                "updated_at": at(started + 47 * 60_000),
            },
        )
        run("UPDATE part_requests SET order_id = %s WHERE id = %s", order_id, req_id)
        steps = [
            ("REQUESTED", 0, None),
            ("OFFERED", 18_000, "First Yes from a shop nearby" if type_b else "In stock on a synced stock list"),
            ("PLACED", 110_000, None),
            ("SHOP_CONFIRMED", 124_000, None),
            ("RIDER_ASSIGNED", 6 * 60_000, None),
            ("PICKED_UP", 21 * 60_000, "Part number checked by photo and OTP"),
            ("DELIVERED", (41 + (n % 4) * 3) * 60_000, None),
        ]
        for status, off, note in steps:
            insert("order_events", {"order_id": order_id, "status": status, "note": note, "at": at(started + off)}, returning=None)
        cod = n % 3 == 0
        insert(
            "payments",
            {
                "order_id": order_id, "request_id": req_id, "user_id": cust, "method": "cod" if cod else "upi", "amount": part["price"],
                "status": "COD_COLLECTED" if cod else "PAID", "gateway_ref": None if cod else f"pay_LOCAL{n:06d}",
                "created_at": at(started + 100_000), "paid_at": at(started + 110_000),
            },
            returning=None,
        )
        insert(
            "deliveries",
            {
                "order_id": order_id, "rider_id": rider_ids[n % len(rider_ids)], "store_id": shop_id, "token": f"seedjob{n:04d}", "status": "DROPPED",
                "cash_collected": cod, "assigned_at": at(started + 6 * 60_000), "picked_at": at(started + 21 * 60_000), "dropped_at": at(started + 44 * 60_000),
            },
            returning=None,
        )
        insert(
            "payout_ledger",
            {"store_id": shop_id, "order_id": order_id, "sale": part["price"], "commission": commission, "payout": part["price"] - commission, "day": day_of(started + 44 * 60_000)},
            returning=None,
        )
        if type_b:
            others = [x for x in ping_shops if x[0][3] == "PING" and x[1] != shop_id][n % 5:(n % 5) + 2]
            rnd = [(shop_id, "YES", 9000 + n * 400)] + [(o[1], "NO" if k == 0 else "EXPIRED", 14_000 if k == 0 else None) for k, o in enumerate(others)]
            for sid, status, taken in rnd:
                insert(
                    "pings",
                    {
                        "token": f"seedping{n:03d}{sid}", "request_id": req_id, "store_id": sid, "part_id": part["id"], "kind": "AVAILABILITY",
                        "wave": 1, "status": status, "payout": part["price"] - commission, "sent_at": at(started + 1000),
                        "expires_at": at(started + 121_000), "delivered_at": at(started + 1500),
                        "answered_at": at(started + 1000 + taken) if taken else None, "answer_ms": taken,
                    },
                    returning=None,
                )
            run(
                """INSERT INTO store_inventory (store_id, part_id, quantity, source, is_demo, last_confirmed_at) VALUES (%s, %s, NULL, 'answer', true, %s)
                   ON CONFLICT (store_id, part_id) DO UPDATE SET last_confirmed_at = excluded.last_confirmed_at""",
                shop_id, part["id"], at(started + 10_000),
            )

    # Pay out every finished day except yesterday and today, so the settlement screen has both kinds.
    cutoff = day_of(now - DAY)
    for g in all_(
        """SELECT store_id, day, COUNT(*) AS n, SUM(sale) AS sales, SUM(commission) AS commission, SUM(payout) AS payout
           FROM payout_ledger WHERE day < %s GROUP BY store_id, day ORDER BY day, store_id""",
        cutoff,
    ):
        paid_at = at(now).replace(year=g["day"].year, month=g["day"].month, day=g["day"].day, hour=18, minute=0, second=0, microsecond=0) + timedelta(days=1)
        sid = insert(
            "settlements",
            {
                "store_id": g["store_id"], "day": g["day"], "orders_count": g["n"], "sales": g["sales"], "commission": g["commission"],
                "payout": g["payout"], "ref": f"pout_LOCAL{g['store_id']}{g['day'].strftime('%Y%m%d')}", "paid_at": paid_at,
            },
        )
        run("UPDATE payout_ledger SET settlement_id = %s WHERE store_id = %s AND day = %s", sid, g["store_id"], g["day"])


def reset_demo() -> None:
    """Wipe every table and seed again, in one transaction."""

    def work() -> None:
        wipe()
        seed()

    tx(work)
