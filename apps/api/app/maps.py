"""Google Maps Platform, used for every location feature:

  Places API (New)  address search and place details, for customer addresses and shop locations
  Geocoding API     pin code or typed address to coordinates (admin pin codes, saved addresses)
  Routes API        road distance and travel time for rider jobs and delivery estimates
  Maps Static API   map images for the Android app, drawn on the server so no key ships in the app
  Maps JavaScript   interactive maps on the website (browser key, see GOOGLE_MAPS_BROWSER_KEY)

The server key never leaves the server. Without a key every function returns None (or a clearly
labelled estimate) and the screens say the map needs a key, so nothing pretends to be live data.
Shop radius checks stay straight-line on purpose: calling Google for every candidate shop on every
request would cost money and add nothing the radius rule needs.
"""

from __future__ import annotations

import logging
import threading
import time
from typing import Any

import httpx

from . import config
from .core import km, round1

log = logging.getLogger("partskart.maps")

GEOCODE_URL = "https://maps.googleapis.com/maps/api/geocode/json"
AUTOCOMPLETE_URL = "https://places.googleapis.com/v1/places:autocomplete"
PLACE_URL = "https://places.googleapis.com/v1/places/{id}"
ROUTES_URL = "https://routes.googleapis.com/directions/v2:computeRoutes"
STATIC_URL = "https://maps.googleapis.com/maps/api/staticmap"

_cache: dict[str, tuple[float, Any]] = {}
_cache_lock = threading.Lock()


def server_enabled() -> bool:
    return bool(config.GOOGLE_MAPS_SERVER_KEY)


def browser_key() -> str | None:
    return config.GOOGLE_MAPS_BROWSER_KEY or None


def _cached(key: str, ttl_s: float, fn):  # type: ignore[no-untyped-def]
    now = time.time()
    with _cache_lock:
        hit = _cache.get(key)
        if hit and now - hit[0] < ttl_s:
            return hit[1]
    value = fn()
    if value is not None:
        with _cache_lock:
            if len(_cache) > 2000:
                _cache.clear()
            _cache[key] = (now, value)
    return value


def _client() -> httpx.Client:
    return httpx.Client(timeout=6)


def geocode(address: str) -> dict[str, Any] | None:
    if not server_enabled() or not address.strip():
        return None

    def call() -> dict[str, Any] | None:
        try:
            with _client() as c:
                res = c.get(GEOCODE_URL, params={"address": address, "region": "in", "key": config.GOOGLE_MAPS_SERVER_KEY})
            data = res.json()
        except (httpx.HTTPError, ValueError) as e:
            log.warning("geocode failed: %s", e)
            return None
        if data.get("status") != "OK" or not data.get("results"):
            if data.get("status") not in ("ZERO_RESULTS", None):
                log.warning("geocode status %s: %s", data.get("status"), data.get("error_message"))
            return None
        top = data["results"][0]
        loc = top["geometry"]["location"]
        postal = next((c["long_name"] for c in top.get("address_components", []) if "postal_code" in c.get("types", [])), None)
        return {"lat": loc["lat"], "lng": loc["lng"], "formatted": top.get("formatted_address"), "pincode": postal, "placeId": top.get("place_id")}

    return _cached(f"geo:{address.lower()}", 86_400, call)


def autocomplete(query: str, session: str, bias: tuple[float, float] | None) -> list[dict[str, Any]] | None:
    """Address suggestions, biased to the city. None when no key is set."""
    if not server_enabled():
        return None
    body: dict[str, Any] = {"input": query, "includedRegionCodes": ["in"], "languageCode": "en"}
    if session:
        body["sessionToken"] = session
    if bias:
        body["locationBias"] = {"circle": {"center": {"latitude": bias[0], "longitude": bias[1]}, "radius": 25_000.0}}
    try:
        with _client() as c:
            res = c.post(AUTOCOMPLETE_URL, json=body, headers={"X-Goog-Api-Key": config.GOOGLE_MAPS_SERVER_KEY})
        data = res.json()
    except (httpx.HTTPError, ValueError) as e:
        log.warning("autocomplete failed: %s", e)
        return []
    if res.status_code >= 400:
        log.warning("autocomplete error %s: %s", res.status_code, (data.get("error") or {}).get("message"))
        return []
    out = []
    for sug in data.get("suggestions", []):
        p = sug.get("placePrediction")
        if not p:
            continue
        fmt = p.get("structuredFormat") or {}
        out.append(
            {
                "placeId": p.get("placeId"),
                "text": (p.get("text") or {}).get("text", ""),
                "main": (fmt.get("mainText") or {}).get("text", ""),
                "secondary": (fmt.get("secondaryText") or {}).get("text", ""),
            }
        )
    return out


def place(place_id: str, session: str) -> dict[str, Any] | None:
    if not server_enabled() or not place_id:
        return None

    def call() -> dict[str, Any] | None:
        headers = {"X-Goog-Api-Key": config.GOOGLE_MAPS_SERVER_KEY, "X-Goog-FieldMask": "id,formattedAddress,location,addressComponents"}
        params = {"sessionToken": session} if session else {}
        try:
            with _client() as c:
                res = c.get(PLACE_URL.format(id=place_id), headers=headers, params=params)
            data = res.json()
        except (httpx.HTTPError, ValueError) as e:
            log.warning("place details failed: %s", e)
            return None
        if res.status_code >= 400 or "location" not in data:
            return None
        postal = next((c.get("longText") for c in data.get("addressComponents", []) if "postal_code" in c.get("types", [])), None)
        return {
            "placeId": data.get("id"),
            "formatted": data.get("formattedAddress"),
            "lat": data["location"]["latitude"],
            "lng": data["location"]["longitude"],
            "pincode": postal,
        }

    return _cached(f"place:{place_id}", 86_400, call)


AVG_KMPH = 22.0   # city two-wheeler average, used only for clearly labelled estimates
ROAD_FACTOR = 1.35  # straight line to road distance, for the estimate


def route(a: tuple[float, float], b: tuple[float, float]) -> dict[str, Any]:
    """Road distance and time for a rider. Google Routes when a key is set, else a labelled estimate."""
    straight = km(a[0], a[1], b[0], b[1])
    estimate = {
        "km": round1(straight * ROAD_FACTOR),
        "minutes": max(1, round(straight * ROAD_FACTOR / AVG_KMPH * 60)),
        "source": "estimate",
    }
    if not server_enabled():
        return estimate

    def call() -> dict[str, Any] | None:
        body = {
            "origin": {"location": {"latLng": {"latitude": a[0], "longitude": a[1]}}},
            "destination": {"location": {"latLng": {"latitude": b[0], "longitude": b[1]}}},
            "travelMode": "TWO_WHEELER",
            "routingPreference": "TRAFFIC_AWARE",
            "regionCode": "IN",
        }
        headers = {"X-Goog-Api-Key": config.GOOGLE_MAPS_SERVER_KEY, "X-Goog-FieldMask": "routes.distanceMeters,routes.duration"}
        try:
            with _client() as c:
                res = c.post(ROUTES_URL, json=body, headers=headers)
            data = res.json()
        except (httpx.HTTPError, ValueError) as e:
            log.warning("routes failed: %s", e)
            return None
        routes = data.get("routes") or []
        if res.status_code >= 400 or not routes:
            return None
        r = routes[0]
        seconds = float(str(r.get("duration", "0s")).rstrip("s") or 0)
        return {"km": round1(r.get("distanceMeters", 0) / 1000), "minutes": max(1, round(seconds / 60)), "source": "google"}

    key = f"route:{a[0]:.4f},{a[1]:.4f}:{b[0]:.4f},{b[1]:.4f}"
    return _cached(key, 300, call) or estimate


def static_map(markers: list[tuple[str, float, float]], size: str = "600x320") -> bytes | None:
    """A PNG map with labelled markers, drawn by Google. Markers are (label letter, lat, lng)."""
    if not server_enabled() or not markers:
        return None
    params: list[tuple[str, str]] = [("size", size), ("scale", "2"), ("key", config.GOOGLE_MAPS_SERVER_KEY)]
    colors = {"S": "black", "D": "blue", "R": "red", "H": "gray", "Y": "blue"}
    for label, lat, lng in markers:
        params.append(("markers", f"color:{colors.get(label, 'black')}|label:{label}|{lat:.5f},{lng:.5f}"))
    if len(markers) == 1:
        params.append(("zoom", "15"))
    try:
        with _client() as c:
            res = c.get(STATIC_URL, params=params)
    except httpx.HTTPError as e:
        log.warning("static map failed: %s", e)
        return None
    if res.status_code != 200 or not res.headers.get("content-type", "").startswith("image/"):
        return None
    return res.content


def directions_url(a: tuple[float, float] | None, b: tuple[float, float]) -> str:
    """A link that opens Google Maps navigation on the phone."""
    base = f"https://www.google.com/maps/dir/?api=1&destination={b[0]},{b[1]}&travelmode=two-wheeler"
    return f"{base}&origin={a[0]},{a[1]}" if a else base


def place_url(lat: float, lng: float) -> str:
    return f"https://www.google.com/maps/search/?api=1&query={lat},{lng}"
