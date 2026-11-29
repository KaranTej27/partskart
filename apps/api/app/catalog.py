"""Zones and the catalog (plan §9: zones, catalog). Cars only: the bike option was removed."""

from __future__ import annotations

import re
from typing import Any

from . import maps
from .core import fail, integer, number, s, valid_lat_lng
from .db import all_, get, run, tx
from .match import squash, text_score, tokens

Row = dict[str, Any]

# ---------- zones ----------

def find_pin(pincode: Any) -> Row | None:
    return get(
        """SELECT p.pincode, p.area, p.lat, p.lng, p.zone_id, z.name AS zone, z.radius_km, z.city_id, c.name AS city
           FROM pincodes p JOIN zones z ON z.id = p.zone_id JOIN cities c ON c.id = z.city_id WHERE p.pincode = %s""",
        s(pincode, 6) if isinstance(pincode, str) else str(pincode or "")[:6],
    )


def pin_info(pincode: str) -> Row:
    if not re.fullmatch(r"\d{6}", pincode):
        fail(422, "A pin code has 6 digits.")
    pin = find_pin(pincode)
    if not pin:
        return {"pincode": pincode, "serviceable": False}
    return {
        "pincode": pincode,
        "serviceable": True,
        "area": pin["area"],
        "zone": pin["zone"],
        "city": pin["city"],
        "lat": pin["lat"],
        "lng": pin["lng"],
    }


def service_area() -> Row:
    """The pin codes we deliver to, for hints and the map. Public: nothing private in it."""
    city = get("SELECT id, name, lat, lng FROM cities ORDER BY id LIMIT 1")
    pins = all_("SELECT pincode, area, lat, lng FROM pincodes ORDER BY pincode")
    return {
        "city": city["name"] if city else "",
        "center": {"lat": city["lat"], "lng": city["lng"]} if city else None,
        "pincodes": pins,
        "examplePincode": pins[0]["pincode"] if pins else "",
    }


# ---------- vehicles ----------

def vehicles() -> list[Row]:
    return [
        {
            "id": v["id"],
            "kind": v["kind"],
            "make": v["make"],
            "model": v["model"],
            "yearFrom": v["year_from"],
            "yearTo": v["year_to"],
            "fuels": v["fuels"].split(","),
        }
        for v in all_("SELECT * FROM vehicle_models ORDER BY make, model")
    ]


def vehicle_label(v: Row | None, year: Any = None, fuel: Any = None) -> str:
    if not v:
        return ""
    bits = [v["make"], v["model"], str(year) if year else "", fuel if fuel and fuel != "any" else ""]
    return " ".join(b for b in bits if b)


def vehicle_of(o: Row) -> str:
    v = get("SELECT make, model FROM vehicle_models WHERE id = %s", o.get("vehicle_model_id")) if o.get("vehicle_model_id") else None
    return vehicle_label(v, o.get("year"), o.get("fuel"))


def categories() -> list[Row]:
    return all_("SELECT id, slug, name FROM categories ORDER BY id")


# ---------- parts ----------
PART_SQL = "SELECT p.*, c.slug, c.name AS category FROM parts p JOIN categories c ON c.id = p.category_id"


def part_by_id(pid: Any) -> Row | None:
    if pid is None:
        return None
    return get(f"{PART_SQL} WHERE p.id = %s", pid)


def part_dto(p: Row) -> Row:
    return {
        "id": p["id"],
        "name": p["name"],
        "brand": p["brand"],
        "title": f"{p['brand']} {p['name']}",
        "partNumber": p["part_number"],
        "oemNumber": p["oem_number"],
        "spec": p["spec"],
        "mrp": p["mrp"],
        "price": p["price"],
        "category": p["slug"],
        "categoryName": p["category"],
        "active": bool(p["active"]),
    }


def _alias_map() -> dict[int, str]:
    m: dict[int, str] = {}
    for a in all_("SELECT part_id, alias FROM part_aliases WHERE part_id IS NOT NULL"):
        m[a["part_id"]] = f"{m.get(a['part_id'], '')} {a['alias']}"
    return m


def search_parts(vehicle_id: Any, fuel: Any, q: Any, category: Any) -> Row:
    """Search by part name or by OEM or part number, for one vehicle."""
    vid = integer(vehicle_id)
    fuel = s(fuel, 12) or "petrol"
    q = s(q, 80)
    category = s(category, 30)

    if vid is not None:
        fitting = all_(
            f"""{PART_SQL} WHERE p.active AND p.id IN
                (SELECT part_id FROM part_fitment WHERE vehicle_model_id = %s AND (fuel = 'any' OR fuel = %s))
                ORDER BY p.id""",
            vid,
            fuel,
        )
    else:
        fitting = all_(f"{PART_SQL} WHERE p.active ORDER BY p.id")
    fit_ids = {p["id"] for p in fitting}

    pool = [p for p in fitting if p["slug"] == category] if category else fitting
    if not q:
        pool = sorted(pool, key=lambda p: (p["category_id"], p["price"]))
        return {"query": q, "byNumber": False, "parts": [{**part_dto(p), "fits": True} for p in pool]}

    # A part or OEM number is looked up across the whole catalog, so a wrong-vehicle number can say so.
    key = squash(q)
    if len(key) >= 4 and re.search(r"\d", key):
        def by_number(p: Row) -> bool:
            pn = squash(p["part_number"])
            oem = squash(p["oem_number"] or "")
            return pn == key or oem == key or (len(key) >= 5 and (pn.startswith(key) or (oem and oem.startswith(key))))

        hits = [p for p in all_(f"{PART_SQL} WHERE p.active ORDER BY p.id") if by_number(p)]
        if hits:
            return {
                "query": q,
                "byNumber": True,
                "parts": [{**part_dto(p), "fits": vid is None or p["id"] in fit_ids} for p in hits],
            }

    qt = tokens(q)
    aliases = _alias_map()

    def rank(rows: list[Row]) -> list[tuple[Row, float]]:
        scored = [
            (p, text_score(qt, tokens(f"{p['name']} {p['brand']} {p['spec'] or ''} {p['category']} {aliases.get(p['id'], '')}")))
            for p in rows
        ]
        scored = [x for x in scored if x[1] >= 0.6]
        return sorted(scored, key=lambda x: (-x[1], x[0]["price"]))

    scored = rank(pool)
    # Nothing in the chosen category: the words may belong to another one.
    if not scored and category:
        scored = rank(fitting)
    return {"query": q, "byNumber": False, "parts": [{**part_dto(p), "fits": True} for p, _ in scored]}


def part_fits(part_id: int, vehicle_id: int, fuel: str) -> bool:
    return bool(
        get(
            "SELECT 1 AS ok FROM part_fitment WHERE part_id = %s AND vehicle_model_id = %s AND (fuel = 'any' OR fuel = %s)",
            part_id,
            vehicle_id,
            fuel,
        )
    )


# ---------- admin: the catalog editor ----------

def admin_parts(q: Any, category: Any) -> list[Row]:
    q = s(q, 80)
    category = s(category, 30)
    rows = all_(f"{PART_SQL} ORDER BY p.category_id, p.name, p.brand")
    if category:
        rows = [p for p in rows if p["slug"] == category]
    if q:
        key = squash(q)
        qt = tokens(q)
        rows = [
            p
            for p in rows
            if key in squash(p["part_number"])
            or key in squash(p["oem_number"] or "")
            or text_score(qt, tokens(f"{p['name']} {p['brand']} {p['spec'] or ''}")) >= 0.6
        ]
    fit = {
        f["part_id"]: f["n"]
        for f in all_("SELECT part_id, COUNT(DISTINCT vehicle_model_id) AS n FROM part_fitment GROUP BY part_id")
    }
    return [{**part_dto(p), "fitsCount": fit.get(p["id"], 0)} for p in rows[:300]]


def admin_part(pid: int) -> Row:
    p = part_by_id(pid) or fail(404, "Part not found.")
    fitment = all_("SELECT vehicle_model_id, fuel FROM part_fitment WHERE part_id = %s", pid)
    return {**part_dto(p), "fitment": [{"vehicleId": f["vehicle_model_id"], "fuel": f["fuel"]} for f in fitment]}


def save_part(pid: int | None, data: Row) -> Row:
    name = s(data.get("name"), 120)
    brand = s(data.get("brand"), 60)
    part_number = s(data.get("partNumber"), 40).upper()
    mrp = integer(data.get("mrp"))
    price = integer(data.get("price"))
    cat = get("SELECT id FROM categories WHERE slug = %s", s(data.get("category"), 30))
    if not name or not brand or not part_number:
        fail(422, "Name, brand and part number are needed.")
    if not cat:
        fail(422, "Pick a category.")
    if not (mrp and mrp > 0) or not (price and price > 0):
        fail(422, "MRP and price must be whole rupees above zero.")
    if price > mrp:
        fail(422, "The selling price must be at or below MRP.")
    if get("SELECT id FROM parts WHERE part_number = %s AND id IS DISTINCT FROM %s", part_number, pid):
        fail(409, "Another part already uses this part number.")

    def work() -> Row:
        fields = [
            cat["id"], name, brand, part_number, s(data.get("oemNumber"), 40) or None, s(data.get("spec"), 200) or None,
            mrp, price, data.get("active") is not False,
        ]
        part_id = pid
        if part_id:
            run(
                """UPDATE parts SET category_id = %s, name = %s, brand = %s, part_number = %s, oem_number = %s, spec = %s,
                   mrp = %s, price = %s, active = %s WHERE id = %s""",
                *fields,
                part_id,
            )
        else:
            part_id = run(
                """INSERT INTO parts (category_id, name, brand, part_number, oem_number, spec, mrp, price, active)
                   VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s) RETURNING id""",
                *fields,
            )
        if isinstance(data.get("fitment"), list):
            run("DELETE FROM part_fitment WHERE part_id = %s", part_id)
            for f in data["fitment"]:
                if not isinstance(f, dict):
                    continue
                vid = integer(f.get("vehicleId"))
                fuel = s(f.get("fuel"), 12) or "any"
                if vid is None or not get("SELECT 1 AS ok FROM vehicle_models WHERE id = %s", vid):
                    continue
                run(
                    "INSERT INTO part_fitment (part_id, vehicle_model_id, fuel) VALUES (%s, %s, %s) ON CONFLICT DO NOTHING",
                    part_id,
                    vid,
                    fuel,
                )
        return admin_part(part_id)

    return tx(work)


# ---------- admin: zones and pin codes ----------

def admin_zones() -> Row:
    return {
        "cities": all_("SELECT * FROM cities ORDER BY id"),
        "zones": all_("SELECT * FROM zones ORDER BY id"),
        "pincodes": all_("SELECT * FROM pincodes ORDER BY zone_id, pincode"),
        "mapsServer": maps.server_enabled(),
    }


def save_zone(zid: int, data: Row) -> None:
    z = get("SELECT * FROM zones WHERE id = %s", zid) or fail(404, "Zone not found.")
    name = s(data.get("name"), 60) or z["name"]
    radius = number(data.get("radiusKm", z["radius_km"]))
    if radius is None or not (1 <= radius <= 25):
        fail(422, "The radius must be between 1 and 25 km.")
    run("UPDATE zones SET name = %s, radius_km = %s WHERE id = %s", name, radius, zid)


def save_pincode(data: Row) -> Row:
    """Add or change a pin code. Without coordinates, Google geocoding finds the pin code's centre."""
    pincode = s(data.get("pincode"), 6)
    area = s(data.get("area"), 60)
    zone_id = integer(data.get("zoneId"))
    zone = get("SELECT z.lat, z.lng, c.name AS city FROM zones z JOIN cities c ON c.id = z.city_id WHERE z.id = %s", zone_id)
    if not re.fullmatch(r"\d{6}", pincode):
        fail(422, "A pin code has 6 digits.")
    if not area:
        fail(422, "Give the area a name.")
    if not zone:
        fail(422, "Pick a zone.")
    point = valid_lat_lng(data.get("lat"), data.get("lng"))
    located_by = "given"
    if not point:
        found = maps.geocode(f"{area}, {zone['city']} {pincode}, India")
        if found:
            point = (found["lat"], found["lng"])
            located_by = "google"
        else:
            point = (zone["lat"], zone["lng"])
            located_by = "zone_centre"
    run(
        """INSERT INTO pincodes (pincode, zone_id, area, lat, lng) VALUES (%s, %s, %s, %s, %s)
           ON CONFLICT (pincode) DO UPDATE SET zone_id = excluded.zone_id, area = excluded.area, lat = excluded.lat, lng = excluded.lng""",
        pincode,
        zone_id,
        area,
        point[0],
        point[1],
    )
    return {"ok": True, "locatedBy": located_by, "lat": point[0], "lng": point[1]}


def remove_pincode(pincode: str) -> None:
    run("DELETE FROM pincodes WHERE pincode = %s", pincode)
