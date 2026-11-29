"""Local demo helpers: who to sign in as, and requests that show each path through the system."""

from __future__ import annotations

from typing import Any
from urllib.parse import quote

from .catalog import find_pin, part_dto
from .core import js_round, km
from .db import all_, get
from .pings import instant_sources, ping_candidates
from .sim import shop_has_part

Row = dict[str, Any]


def accounts() -> Row:
    users = all_("SELECT phone, email, name, role FROM users WHERE role IN ('admin', 'garage', 'customer', 'mechanic') ORDER BY id LIMIT 8")
    shops = all_(
        """SELECT s.name, s.area, s.inventory_mode, s.status, u.phone FROM stores s JOIN users u ON u.id = s.owner_user_id
           ORDER BY s.inventory_mode DESC, s.name"""
    )
    riders = all_("SELECT r.name, u.phone FROM riders r JOIN users u ON u.id = r.user_id ORDER BY r.id")
    return {
        # Team accounts sign in with email and password; the password is PK_SEED_ADMIN_PASSWORD in apps/api/.env.
        "team": [{"name": u["name"], "role": u["role"], "email": u["email"]} for u in users if u["role"] in ("admin", "garage")],
        "customers": [{"phone": u["phone"], "name": u["name"], "role": u["role"]} for u in users if u["role"] in ("customer", "mechanic")],
        "shops": [
            {"name": x["name"], "area": x["area"], "type": "A" if x["inventory_mode"] == "SYNCED" else "B", "status": x["status"], "phone": x["phone"]}
            for x in shops
        ],
        "riders": riders,
    }


SCENARIOS = [
    ("stock", "On a shop’s stock list", "A Type A shop has it on its uploaded list. The offer is instant; the shop confirms with one tap after you pay.", "572101"),
    ("likely", "Likely available", "The only stock list that has it is days old, so it shows as likely available, not in stock.", "572105"),
    ("ping", "Ask the shops", "No stock list has it. The nearest five shops get a Yes or No ping and the first Yes holds the part.", "572106"),
    ("hub", "From the garage shelf", "No shop list has it, but the flagship garage keeps it as buffer stock.", "572104"),
    ("desk", "Nobody has it", "Two waves of shops say No. The request falls back to the garage’s technical desk. Takes up to two wave windows.", "572101"),
]


def scenarios() -> list[Row]:
    """One ready-made request for each path: stock list, likely, ping wave, hub shelf, hub desk."""
    parts = all_("SELECT p.*, c.slug, c.name AS category FROM parts p JOIN categories c ON c.id = p.category_id WHERE p.active ORDER BY p.id")
    out: list[Row] = []
    for key, title, what, pincode in SCENARIOS:
        pin = find_pin(pincode)
        if not pin:
            continue
        for p in parts:
            instant = instant_sources(p["id"], pin["lat"], pin["lng"], pin["city_id"], pin["radius_km"])
            first = instant[0] if instant else None
            ok = False
            if key == "stock":
                ok = bool(first and first["kind"] == "TYPE_A" and first["label"] == "IN_STOCK" and shop_has_part(first["store"]["id"], p))
            elif key == "likely":
                ok = bool(first and first["kind"] == "TYPE_A" and first["label"] == "LIKELY")
            elif key == "hub":
                ok = bool(first and first["kind"] == "HUB_STOCK")
            elif not instant:
                shops = ping_candidates(p, pin["lat"], pin["lng"], pin["city_id"], pin["radius_km"], [])
                if key == "ping":
                    ok = len(shops) >= 3 and any(shop_has_part(x["store"]["id"], p) and x["store"]["answer_score"] >= 0.85 for x in shops[:5])
                else:
                    ok = bool(p["sim_scarce"]) and len(shops) > 0
            if not ok:
                continue
            fit = get(
                """SELECT f.vehicle_model_id, f.fuel, v.make, v.model, v.fuels, v.year_to FROM part_fitment f
                   JOIN vehicle_models v ON v.id = f.vehicle_model_id WHERE f.part_id = %s ORDER BY f.vehicle_model_id LIMIT 1""",
                p["id"],
            )
            if not fit:
                continue
            fuel = fit["fuels"].split(",")[0] if fit["fuel"] == "any" else fit["fuel"]
            year = fit["year_to"] - 3
            out.append(
                {
                    "key": key, "title": title, "what": what, "pincode": pincode, "area": pin["area"],
                    "vehicle": f"{fit['make']} {fit['model']} {year} {fuel}", "part": part_dto(p),
                    "link": f"/search?v={fit['vehicle_model_id']}&y={year}&f={fuel}&pin={pincode}&q={quote(p['part_number'])}",
                }
            )
            break
    return out


def shops_near(pincode: str) -> list[Row]:
    """Shops near a pin code, nearest first, so the demo page can say which shop to sign in as."""
    pin = find_pin(pincode)
    if not pin:
        return []
    rows = all_("SELECT * FROM stores WHERE status = 'ACTIVE' AND inventory_mode <> 'HUB' ORDER BY id")
    out = [
        {"name": x["name"], "area": x["area"], "type": "A" if x["inventory_mode"] == "SYNCED" else "B", "km": js_round(km(pin["lat"], pin["lng"], x["lat"], x["lng"]) * 10) / 10}
        for x in rows
    ]
    return sorted(out, key=lambda x: x["km"])[:6]
