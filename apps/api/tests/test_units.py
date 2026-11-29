"""Unit tests that need no database. The end-to-end checks (apps/web/scripts/e2e.mjs) cover the API
against PostgreSQL; run them with the API up: `node apps/web/scripts/e2e.mjs`.

    cd apps/api && .venv/Scripts/python -m pytest -q
"""

from datetime import UTC, datetime

import pytest

from app import auth, core, maps, match, sim


# ---------- search matching ----------

def test_typos_and_shorthand_match_catalog_words():
    assert match.text_score(match.tokens("oil filtar"), match.tokens("Oil Filter Bosch")) >= 0.85
    assert match.text_score(match.tokens("brk pad frnt"), match.tokens("Front Brake Pads Bosch")) >= 0.8


def test_numbers_must_match_exactly():
    assert match.word_score("35", "45") == 0
    assert match.text_score(match.tokens("35 ah battery"), match.tokens("Mileage 45 Ah Battery")) < 0.9


def test_part_numbers_ignore_separators():
    assert match.squash("BOS-OF 0101") == "BOSOF0101"


# ---------- demo shelf: same answers as the old TypeScript build ----------

@pytest.mark.parametrize(
    "a,b,mixed,chance",
    [(1, 1, 2851219080, 0.8552), (7, 42, 3967561834, 0.3607), (23, 145, 542093165, 0.8933), (100000, 3, 1505167523, 0.6592)],
)
def test_sim_hash_matches_javascript(a, b, mixed, chance):
    assert sim._mix(a, b) == mixed
    assert sim.chance(a, b) == pytest.approx(chance)


# ---------- passwords ----------

def test_password_hash_round_trip():
    h = auth.hash_password("correct horse 42")
    assert h.startswith("scrypt$") and "correct" not in h
    assert auth.check_password("correct horse 42", h)
    assert not auth.check_password("wrong horse 42", h)
    assert not auth.check_password("anything", None)


def test_password_rules():
    assert auth.password_problem("short1") is not None
    assert auth.password_problem("onlyletterslong") is not None
    assert auth.password_problem("1234567890123") is not None
    assert auth.password_problem("letters and 123") is None


# ---------- input cleaning ----------

def test_phone_and_email_cleaning():
    assert core.clean_phone("+91 98765 43210") == "9876543210"
    assert core.clean_phone("12345") == ""
    assert core.clean_email(" Ops@PartsKart.Local ") == "ops@partskart.local"
    assert core.clean_email("not-an-email") == ""
    assert core.mask_phone("9876543210") == "98••••••10"


def test_coordinates_are_validated():
    assert core.valid_lat_lng(13.34, 77.1) == (13.34, 77.1)
    assert core.valid_lat_lng(0, 0) is None
    assert core.valid_lat_lng(91, 10) is None
    assert core.valid_lat_lng("x", 10) is None


def test_integer_parsing_like_the_old_api():
    assert core.integer("12") == 12
    assert core.integer(12.0) == 12
    assert core.integer("12.5") is None
    assert core.integer(True) is None
    assert core.integer("") is None


def test_times_leave_the_api_like_javascript_iso():
    dt = datetime(2026, 11, 29, 8, 5, 3, 123456, tzinfo=UTC)
    assert core.iso_text(dt) == "2026-11-29T08:05:03.123Z"
    assert core.ms(core.parse_iso("2026-11-29T08:05:03.123Z")) == 1795939503123


def test_js_round_halves_up():
    assert core.js_round(2.5) == 3
    assert core.js_round(-2.5) == -2


# ---------- maps without a key ----------

def test_route_without_a_key_is_a_labelled_estimate(monkeypatch):
    monkeypatch.setattr(maps.config, "GOOGLE_MAPS_SERVER_KEY", "")
    r = maps.route((13.3415, 77.0975), (13.3350, 77.1230))
    assert r["source"] == "estimate" and r["km"] > 0 and r["minutes"] >= 1
    assert maps.geocode("572101") is None
    assert maps.static_map([("S", 13.34, 77.1)]) is None
