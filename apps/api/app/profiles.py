"""Profiles for every kind of account: customer, shop, rider and team.

Every endpoint works on the signed-in account only; no profile id is ever taken from the request, so
nobody can read or change someone else's profile by changing an id. Phone numbers are shown masked
and cannot be changed here (the phone number is the login).
"""

from __future__ import annotations

import re
from typing import Any

from . import maps
from .catalog import find_pin, vehicle_label
from .core import at, clean_email, fail, integer, mask_phone, s, valid_lat_lng
from .db import all_, get, insert, run, tx
from .partner import store_dto

Row = dict[str, Any]


def _base(user: Row, realm: str) -> Row:
    u = get("SELECT id, phone, email, name, role, status, created_at FROM users WHERE id = %s", user["id"])
    return {
        "realm": realm,
        "role": u["role"],
        "name": u["name"],
        "email": u["email"],
        "phone": mask_phone(u["phone"]) if u["phone"] else None,
        "status": u["status"],
        "memberSince": u["created_at"],
    }


def _addresses(user_id: int) -> list[Row]:
    return [
        {
            "id": a["id"], "label": a["label"], "line": a["line"], "pincode": a["pincode"], "lat": a["lat"], "lng": a["lng"],
            "isDefault": bool(a["is_default"]), "area": (find_pin(a["pincode"]) or {}).get("area"),
            "serviceable": bool(find_pin(a["pincode"])),
        }
        for a in all_("SELECT * FROM addresses WHERE user_id = %s ORDER BY is_default DESC, id", user_id)
    ]


def _vehicles(user_id: int) -> list[Row]:
    return [
        {"id": v["id"], "vehicleId": v["vehicle_model_id"], "year": v["year"], "fuel": v["fuel"], "label": vehicle_label(v, v["year"], v["fuel"])}
        for v in all_(
            """SELECT uv.id, uv.vehicle_model_id, uv.year, uv.fuel, vm.make, vm.model FROM user_vehicles uv
               JOIN vehicle_models vm ON vm.id = uv.vehicle_model_id WHERE uv.user_id = %s ORDER BY uv.id DESC""",
            user_id,
        )
    ]


def get_profile(realm: str, user: Row) -> Row:
    out = _base(user, realm)
    if realm == "customer":
        out["addresses"] = _addresses(user["id"])
        out["vehicles"] = _vehicles(user["id"])
        out["orders"] = get("SELECT COUNT(*) AS n FROM orders WHERE user_id = %s", user["id"])["n"]
    elif realm == "shop":
        st = get("SELECT * FROM stores WHERE owner_user_id = %s", user["id"]) or fail(404, "No shop is linked to this login.")
        out["shop"] = {**store_dto(st), "gstin": st["gstin"], "joinedAt": st["joined_at"]}
    elif realm == "rider":
        r = get("SELECT * FROM riders WHERE user_id = %s", user["id"]) or fail(404, "No rider profile for this login.")
        done = get("SELECT COUNT(*) AS n FROM deliveries WHERE rider_id = %s AND status = 'DROPPED'", r["id"])["n"]
        out["rider"] = {
            "vehicleNumber": r["vehicle_number"], "active": bool(r["is_active"]), "onDuty": bool(r["on_duty"]),
            "locationShared": r["location_at"] is not None, "locationAt": r["location_at"], "delivered": done,
        }
    elif realm == "admin":
        from .auth import permissions

        out["permissions"] = permissions(user)
    return out


def update_profile(realm: str, user: Row, data: Row) -> Row:
    """Name and email for everyone; rider vehicle number; shop details through partner.update_store_profile."""
    if "name" in data:
        name = s(data.get("name"), 80)
        if not name:
            fail(422, "Your name cannot be empty.")
        run("UPDATE users SET name = %s, updated_at = now() WHERE id = %s", name, user["id"])
        if realm == "rider":
            run("UPDATE riders SET name = %s WHERE user_id = %s", name, user["id"])
        if realm == "shop":
            run("UPDATE stores SET owner = %s WHERE owner_user_id = %s", name, user["id"])
    if "email" in data:
        raw = s(data.get("email"), 254)
        email = clean_email(raw) if raw else ""
        if raw and not email:
            fail(422, "That email address does not look right.")
        if realm == "admin" and not email:
            fail(422, "Team accounts need an email: it is how you sign in.")
        if email and get("SELECT 1 AS ok FROM users WHERE email = %s AND id <> %s", email, user["id"]):
            fail(409, "That email is already used by another account.")
        run("UPDATE users SET email = %s, updated_at = now() WHERE id = %s", email or None, user["id"])
    if realm == "rider" and "vehicleNumber" in data:
        vn = re.sub(r"\s+", " ", s(data.get("vehicleNumber"), 20).upper())
        run("UPDATE riders SET vehicle_number = %s WHERE user_id = %s", vn or None, user["id"])
    return get_profile(realm, user)


# ---------- customer addresses ----------

def save_address(user: Row, data: Row) -> Row:
    aid = integer(data.get("id"))
    label = s(data.get("label"), 30) or "Home"
    line = s(data.get("line"), 240)
    pincode = s(data.get("pincode"), 6)
    point = valid_lat_lng(data.get("lat"), data.get("lng"))
    place_id = s(data.get("placeId"), 200) or None
    if place_id and not point:
        found = maps.place(place_id, s(data.get("session"), 80))
        if found:
            point = (found["lat"], found["lng"])
            pincode = pincode or (found["pincode"] or "")
            line = line or (found["formatted"] or "")
    if len(line) < 6:
        fail(422, "Add the full address: house, street and landmark.")
    if not re.fullmatch(r"\d{6}", pincode):
        fail(422, "A pin code has 6 digits.")
    if not point:
        found = maps.geocode(f"{line}, {pincode}, India")
        if found:
            point = (found["lat"], found["lng"])
    count = get("SELECT COUNT(*) AS n FROM addresses WHERE user_id = %s", user["id"])["n"]
    if aid is None and count >= 10:
        fail(409, "You can keep up to 10 addresses. Remove one first.")

    def work() -> Row:
        make_default = data.get("isDefault") is True or count == 0
        if make_default:
            run("UPDATE addresses SET is_default = false WHERE user_id = %s", user["id"])
        fields = {"label": label, "line": line, "pincode": pincode, "lat": point[0] if point else None, "lng": point[1] if point else None, "place_id": place_id}
        if aid is not None:
            get("SELECT id FROM addresses WHERE id = %s AND user_id = %s", aid, user["id"]) or fail(404, "Address not found.")
            run(
                "UPDATE addresses SET label = %s, line = %s, pincode = %s, lat = %s, lng = %s, place_id = %s, is_default = is_default OR %s WHERE id = %s",
                *fields.values(), make_default, aid,
            )
            new_id = aid
        else:
            new_id = insert("addresses", {"user_id": user["id"], **fields, "is_default": make_default, "created_at": at()})
        return {"ok": True, "id": new_id, "located": bool(point), "addresses": _addresses(user["id"])}

    return tx(work)


def remove_address(user: Row, aid: int) -> Row:
    def work() -> Row:
        row = get("SELECT id, is_default FROM addresses WHERE id = %s AND user_id = %s", aid, user["id"]) or fail(404, "Address not found.")
        run("DELETE FROM addresses WHERE id = %s", row["id"])
        if row["is_default"]:
            run("UPDATE addresses SET is_default = true WHERE id = (SELECT id FROM addresses WHERE user_id = %s ORDER BY id LIMIT 1)", user["id"])
        return {"ok": True, "addresses": _addresses(user["id"])}

    return tx(work)


def remove_vehicle(user: Row, vid: int) -> Row:
    if run("DELETE FROM user_vehicles WHERE id = %s AND user_id = %s", vid, user["id"]) == 0:
        fail(404, "Vehicle not found.")
    return {"ok": True, "vehicles": _vehicles(user["id"])}


# ---------- push devices ----------

def register_device(realm: str, user: Row, data: Row) -> Row:
    t = s(data.get("token"), 200)
    if not re.fullmatch(r"(Expo|Exponent)PushToken\[[A-Za-z0-9_\-]+\]", t):
        fail(422, "That is not an Expo push token.")
    platform = s(data.get("platform"), 12) or "android"
    run(
        """INSERT INTO device_tokens (user_id, realm, token, platform, created_at, last_seen_at) VALUES (%s, %s, %s, %s, now(), now())
           ON CONFLICT (token) DO UPDATE SET user_id = excluded.user_id, realm = excluded.realm, platform = excluded.platform, last_seen_at = now()""",
        user["id"], realm, t, platform,
    )
    return {"ok": True}


def unregister_device(data: Row) -> Row:
    t = s(data.get("token"), 200)
    if t:
        run("DELETE FROM device_tokens WHERE token = %s", t)
    return {"ok": True}


# ---------- riders: duty and location ----------

def rider_for(user: Row) -> Row:
    return get("SELECT * FROM riders WHERE user_id = %s", user["id"]) or fail(404, "No rider profile for this login.")


def set_duty(user: Row, on: Any) -> Row:
    r = rider_for(user)
    if not isinstance(on, bool):
        fail(422, "Say on or off duty.")
    if not on and get("SELECT 1 AS ok FROM deliveries WHERE rider_id = %s AND status IN ('ASSIGNED', 'PICKED_UP')", r["id"]):
        fail(409, "Finish or hand back your current job before going off duty.")
    run("UPDATE riders SET on_duty = %s WHERE id = %s", on, r["id"])
    if not on:
        # Stop showing an old position once the rider is off duty.
        run("UPDATE riders SET location_at = NULL WHERE id = %s", r["id"])
    return {"ok": True, "onDuty": on}


def report_location(user: Row, data: Row) -> Row:
    """The rider's phone reports where it is while on duty. Customers see it only for their own order
    while it is out for delivery; shops never see it."""
    r = rider_for(user)
    if not r["on_duty"]:
        fail(409, "Go on duty to share your location.")
    point = valid_lat_lng(data.get("lat"), data.get("lng"))
    if not point:
        fail(422, "That location could not be read.")
    run("UPDATE riders SET lat = %s, lng = %s, location_at = %s WHERE id = %s", point[0], point[1], at(), r["id"])
    return {"ok": True}
