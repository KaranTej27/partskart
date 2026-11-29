"""Type A shops: getting the stock list in (plan §4; module: inventory).

A shop exports its stock from its billing software and uploads the file. Each line is matched to the
catalog in three steps: exact part or OEM number, then a fuzzy match on the name, then a person
approves the uncertain ones. Approved matches are saved per shop, so the next upload needs almost no
manual work.
"""

from __future__ import annotations

import base64
import binascii
import csv
import io
import re
from typing import Any

from .catalog import part_by_id, part_dto
from .core import at, fail, integer, now_ms, s, setting
from .db import all_, get, insert, run, tx
from .match import normalize, squash, text_score, tokens
from .pings import hub_store
from .sim import chance, shop_deals_in, shop_has_part

Row = dict[str, Any]

# ---------- reading the file ----------

def parse_csv(text: str) -> list[list[str]]:
    src = text.lstrip("﻿")
    first = src.split("\n", 1)[0]
    delim = max([",", ";", "\t", "|"], key=lambda d: len(first.split(d)))
    rows = list(csv.reader(io.StringIO(src), delimiter=delim))
    return [[c.strip() for c in r] for r in rows if any(c.strip() for c in r)]


def parse_xlsx(buf: bytes) -> list[list[str]]:
    from openpyxl import load_workbook

    try:
        wb = load_workbook(io.BytesIO(buf), read_only=True, data_only=True)
    except Exception:  # noqa: BLE001 - any parse error means the file is not a readable .xlsx
        fail(422, "That Excel file could not be opened. Save it as .xlsx or .csv and try again.")
    if not wb.worksheets:
        fail(422, "That Excel file has no sheet in it.")
    ws = wb.worksheets[0]
    out: list[list[str]] = []
    for row in ws.iter_rows(values_only=True):
        cells = ["" if v is None else (str(int(v)) if isinstance(v, float) and v.is_integer() else str(v)).strip() for v in row]
        if any(cells):
            out.append(cells)
    wb.close()
    return out


HEAD = {
    "name": ["item name", "item", "name", "description", "particulars", "product", "stock item", "part name", "item description", "product name"],
    "number": ["part no", "part number", "part no.", "part#", "code", "item code", "sku", "oem", "oem no", "oem number", "alias", "part code"],
    "qty": ["qty", "quantity", "stock", "closing", "closing stock", "closing qty", "closing quantity", "balance", "on hand", "available", "cl. qty", "cl qty"],
}

NUMERIC = re.compile(r"^-?[\d,.]+$")


def read_rows(table: list[list[str]]) -> list[Row]:
    head_at = -1
    cols = {"name": 0, "number": -1, "qty": -1}
    for i in range(min(len(table), 12)):
        cells = [re.sub(r"\s+", " ", c.lower()).strip() for c in table[i]]
        name = next((k for k, c in enumerate(cells) if c in HEAD["name"]), -1)
        if name < 0:
            continue
        head_at = i
        cols = {
            "name": name,
            "number": next((k for k, c in enumerate(cells) if c in HEAD["number"]), -1),
            "qty": next((k for k, c in enumerate(cells) if c in HEAD["qty"]), -1),
        }
        break
    body = table[head_at + 1:]
    if head_at < 0:
        # No header row: the first column is the item, the last all-number column is the quantity.
        width = max([len(r) for r in body] + [1])
        for c in range(width - 1, 0, -1):
            if all(c >= len(r) or r[c] == "" or NUMERIC.match(r[c]) for r in body):
                cols["qty"] = c
                break

    def cell(r: list[str], c: int) -> str:
        return r[c] if 0 <= c < len(r) else ""

    out = []
    for r in body:
        name = cell(r, cols["name"])[:160]
        if not name or re.fullmatch(r"(total|grand total)", name, re.I):
            continue
        qty = 1
        if cols["qty"] >= 0:
            raw = re.sub(r"[^\d.-]", "", cell(r, cols["qty"]))
            try:
                qty = max(0, round(float(raw))) if raw else 0
            except ValueError:
                qty = 0
        out.append({"name": name, "number": cell(r, cols["number"])[:60] if cols["number"] >= 0 else "", "qty": qty})
    return out


# ---------- matching ----------

def candidates() -> list[Row]:
    aliases: dict[int, str] = {}
    for a in all_("SELECT part_id, alias FROM part_aliases WHERE part_id IS NOT NULL"):
        aliases[a["part_id"]] = f"{aliases.get(a['part_id'], '')} {a['alias']}"
    out = []
    for part in all_("SELECT p.*, c.slug, c.name AS category FROM parts p JOIN categories c ON c.id = p.category_id WHERE p.active ORDER BY p.id"):
        out.append(
            {
                "part": part,
                "text": tokens(f"{part['name']} {part['brand']} {part['spec'] or ''} {aliases.get(part['id'], '')}"),
                "title": " ".join(sorted(set(tokens(f"{part['brand']} {part['name']}")))),
                "number": squash(part["part_number"]),
                "oem": squash(part["oem_number"] or ""),
            }
        )
    return out


def match_row(row: Row, store: Row, cands: list[Row], saved: dict[str, int]) -> Row:
    key = normalize(row["name"])
    if key in saved:
        return {"partId": saved[key], "score": 1.0, "how": "saved", "status": "MATCHED"}

    # 1. Exact match on the part or OEM number, from its own column or from inside the item name.
    numbers = [squash(n) for n in [row["number"], *row["name"].split()]]
    for n in [n for n in numbers if len(n) >= 5 and re.search(r"\d", n)]:
        hit = next((c for c in cands if c["number"] == n or (c["oem"] and c["oem"] == n)), None)
        if hit:
            return {"partId": hit["part"]["id"], "score": 1.0, "how": "number", "status": "MATCHED"}

    # 2. Fuzzy match on the name.
    qt = tokens(row["name"])
    if not qt:
        return {"partId": None, "score": 0.0, "how": None, "status": "UNMATCHED"}
    words = " ".join(sorted(set(qt)))
    same = [c for c in cands if c["title"] == words]
    if len(same) == 1:
        return {"partId": same[0]["part"]["id"], "score": 1.0, "how": "name", "status": "MATCHED"}
    ranked = sorted(
        ((c, text_score(qt, c["text"]) + (0.001 if shop_deals_in(store["id"], c["part"]) else 0)) for c in cands),
        key=lambda x: -x[1],
    )
    best = ranked[0] if ranked else None
    second = ranked[1] if len(ranked) > 1 else None
    if not best or best[1] < 0.5:
        return {"partId": None, "score": best[1] if best else 0.0, "how": None, "status": "UNMATCHED"}
    clear = best[1] >= 0.85 and (not second or best[1] - second[1] >= 0.08)
    # 3. Anything less than clear waits for a person.
    return {"partId": best[0]["part"]["id"], "score": min(1.0, best[1]), "how": "name", "status": "MATCHED" if clear else "REVIEW"}


def _set_stock(store_id: int, part_id: int, quantity: int, source: str) -> None:
    run(
        """INSERT INTO store_inventory (store_id, part_id, quantity, source, is_demo, last_synced_at) VALUES (%s, %s, %s, %s, false, %s)
           ON CONFLICT (store_id, part_id) DO UPDATE SET quantity = excluded.quantity, source = excluded.source,
             is_demo = false, last_synced_at = excluded.last_synced_at""",
        store_id, part_id, quantity, source, at(),
    )


DATA = re.compile(r"^data:[^;]*;base64,(.+)$", re.S)


def import_stock(store: Row, data: Row) -> Row:
    """Take one uploaded stock list in. The file is a full snapshot: items missing from it go to zero."""
    filename = s(data.get("filename"), 120) or "stock.csv"
    m = DATA.match(data.get("data") if isinstance(data.get("data"), str) else "")
    if not m:
        fail(422, "Choose a .csv or .xlsx file to upload.")
    try:
        buf = base64.b64decode(m.group(1))
    except (binascii.Error, ValueError):
        fail(422, "Choose a .csv or .xlsx file to upload.")
    if len(buf) > 5_000_000:
        fail(422, "Stock lists can be up to 5 MB.")
    if re.search(r"\.xlsx$", filename, re.I):
        table = parse_xlsx(buf)
    elif re.search(r"\.xls$", filename, re.I):
        fail(422, "Old .xls files are not supported. Save the sheet as .xlsx or .csv.")
    else:
        table = parse_csv(buf.decode("utf-8", errors="replace"))
    rows = read_rows(table)[:3000]
    if not rows:
        fail(422, "No stock lines were found in that file.")

    def work() -> Row:
        cands = candidates()
        saved = {r["raw_name"]: r["part_id"] for r in all_("SELECT raw_name, part_id FROM store_item_matches WHERE store_id = %s", store["id"])}
        import_id = insert("inventory_imports", {"store_id": store["id"], "filename": filename, "rows_total": len(rows), "rows_matched": 0, "created_at": at()})
        run("UPDATE store_inventory SET quantity = 0, last_synced_at = %s WHERE store_id = %s AND source IN ('upload', 'sync')", at(), store["id"])
        totals: dict[int, int] = {}
        count = {"MATCHED": 0, "REVIEW": 0, "UNMATCHED": 0}
        for row in rows:
            match = match_row(row, store, cands, saved)
            count[match["status"]] += 1
            insert(
                "import_rows",
                {
                    "import_id": import_id, "store_id": store["id"], "raw_name": row["name"], "raw_number": row["number"] or None,
                    "quantity": row["qty"], "part_id": match["partId"], "score": match["score"], "how": match["how"], "status": match["status"],
                },
                returning=None,
            )
            if match["status"] == "MATCHED":
                totals[match["partId"]] = totals.get(match["partId"], 0) + row["qty"]
        for part_id, qty in totals.items():
            _set_stock(store["id"], part_id, qty, "upload")
        run(
            "UPDATE inventory_imports SET rows_matched = %s, rows_review = %s, rows_unmatched = %s WHERE id = %s",
            count["MATCHED"], count["REVIEW"], count["UNMATCHED"], import_id,
        )
        # A shop with a stock list is a Type A shop from now on.
        if store["inventory_mode"] == "PING" and count["MATCHED"] > 0:
            run(
                "UPDATE stores SET inventory_mode = 'SYNCED', can_export = true, billing_software = COALESCE(%s, billing_software) WHERE id = %s",
                s(data.get("software"), 40) or None, store["id"],
            )
        return {"importId": import_id, "filename": filename, "total": len(rows), "matched": count["MATCHED"], "review": count["REVIEW"], "unmatched": count["UNMATCHED"]}

    return tx(work)


# ---------- what the shop sees ----------

def stock_for_store(store: Row) -> Row:
    stale_before = now_ms() - setting("stale_days") * 86_400_000
    rows = all_(
        """SELECT i.part_id, i.quantity, i.source, i.is_demo, i.last_synced_at, i.last_confirmed_at, p.brand || ' ' || p.name AS title, p.part_number
           FROM store_inventory i JOIN parts p ON p.id = i.part_id WHERE i.store_id = %s
           ORDER BY (i.quantity IS NULL), p.category_id, title LIMIT 400""",
        store["id"],
    )
    last = get("SELECT * FROM inventory_imports WHERE store_id = %s ORDER BY id DESC LIMIT 1", store["id"])
    waiting = get("SELECT COUNT(*) AS n FROM import_rows WHERE store_id = %s AND status = 'REVIEW'", store["id"])["n"]
    return {
        "mode": store["inventory_mode"],
        "software": store["billing_software"],
        "demoStock": any(r["is_demo"] for r in rows),
        "lastImport": {
            "filename": last["filename"], "total": last["rows_total"], "matched": last["rows_matched"], "review": last["rows_review"],
            "unmatched": last["rows_unmatched"], "at": last["created_at"],
        } if last else None,
        "waitingReview": waiting,
        "rows": [
            {
                "partId": r["part_id"],
                "title": r["title"],
                "partNumber": r["part_number"],
                "quantity": r["quantity"],
                "learned": r["source"] == "answer",
                "demo": bool(r["is_demo"]),
                "stale": r["source"] != "answer" and r["last_synced_at"] is not None and r["last_synced_at"].timestamp() * 1000 < stale_before,
                "at": r["last_confirmed_at"] if r["source"] == "answer" else r["last_synced_at"],
            }
            for r in rows
        ],
    }


def sample_export(store: Row) -> str:
    """Local demo: a stock export the way a shop's billing software would write it, with shorthand,
    so the importer and the review queue have something to chew on. Invented, like all demo stock."""
    short = {"brake": "brk", "front": "frnt", "filter": "fltr", "battery": "bty", "pads": "pad", "engine": "eng", "spark": "sprk"}
    lines = ["Item Name,Part No,Closing Qty,Rate"]
    for p in all_("SELECT p.*, c.slug, c.name AS category FROM parts p JOIN categories c ON c.id = p.category_id WHERE p.active ORDER BY p.id"):
        if not shop_has_part(store["id"], p) and chance(store["id"], p["id"]) > 0.03:
            continue
        m = re.search(r"For (.+)$", p["spec"] or "")
        model = m.group(1).split(" ")[-1] if m else ""
        style = int(chance(p["id"], store["id"] + 5) * 10)
        qty = 1 + int(chance(p["id"] + 3, store["id"]) * 9)
        number = ""
        if style < 5:
            name = f"{p['brand']} {p['name']} {model}".upper().strip()
            number = p["part_number"]
        elif style < 8:
            name = " ".join(short.get(w, w) for w in f"{p['name']} {model}".lower().split(" ")).strip()
        else:
            name = f"{p['name']} {p['brand']}".strip()
            number = p["oem_number"] or ""
        lines.append(f"{name},{number},{qty},{p['price'] - 40}")
    lines += ["WIPER BLADE 20 INCH,,6,310", "HORN 12V TWIN TONE,,3,540", "Seat cover swift,,2,450", "HEADLIGHT BULB H4,,10,180"]
    return "\r\n".join(lines)


# ---------- admin: the review queue ----------

def review_queue() -> list[Row]:
    rows = all_(
        """SELECT r.id, r.store_id, s.name AS store, r.raw_name, r.raw_number, r.quantity, r.part_id, r.score
           FROM import_rows r JOIN stores s ON s.id = r.store_id WHERE r.status = 'REVIEW' ORDER BY r.id LIMIT 120"""
    )
    if not rows:
        return []
    cands = candidates()
    out = []
    for r in rows:
        qt = tokens(r["raw_name"])
        scored = [(c, text_score(qt, c["text"])) for c in cands]
        scored = [x for x in scored if x[1] >= 0.5]
        scored.sort(key=lambda x: (-x[1], 0 if x[0]["part"]["id"] == r["part_id"] else 1))
        options = [{**part_dto(c["part"]), "score": round(min(1.0, sc) * 100)} for c, sc in scored[:4]]
        out.append({"id": r["id"], "store": r["store"], "rawName": r["raw_name"], "rawNumber": r["raw_number"], "quantity": r["quantity"], "suggestedId": r["part_id"], "options": options})
    return out


def resolve_match(row_id: int, data: Row) -> Row:
    def work() -> Row:
        row = get("SELECT * FROM import_rows WHERE id = %s", row_id)
        if not row or row["status"] != "REVIEW":
            fail(404, "That line is no longer waiting for review.")
        if data.get("action") == "reject":
            run("UPDATE import_rows SET status = 'REJECTED' WHERE id = %s", row_id)
            return {"ok": True}
        pid = integer(data.get("partId"))
        part_id = pid if pid is not None else row["part_id"]
        if not part_id or not part_by_id(part_id):
            fail(422, "Pick the catalog part this line means.")
        run("UPDATE import_rows SET status = 'APPROVED', part_id = %s WHERE id = %s", part_id, row_id)
        run(
            """INSERT INTO store_item_matches (store_id, raw_name, part_id) VALUES (%s, %s, %s)
               ON CONFLICT (store_id, raw_name) DO UPDATE SET part_id = excluded.part_id""",
            row["store_id"], normalize(row["raw_name"]), part_id,
        )
        cur = get("SELECT quantity, source FROM store_inventory WHERE store_id = %s AND part_id = %s", row["store_id"], part_id)
        base = (cur["quantity"] or 0) if cur and cur["source"] != "answer" else 0
        _set_stock(row["store_id"], part_id, base + row["quantity"], "upload")
        return {"ok": True}

    return tx(work)


# ---------- admin: hub stock ----------

def hub_stock(city_id: int) -> list[Row]:
    hub = hub_store(city_id)
    return [
        {"partId": r["part_id"], "quantity": r["quantity"], "title": r["title"], "partNumber": r["part_number"], "category": r["category"], "at": r["last_synced_at"]}
        for r in all_(
            """SELECT i.part_id, i.quantity, p.brand || ' ' || p.name AS title, p.part_number, c.name AS category, i.last_synced_at
               FROM store_inventory i JOIN parts p ON p.id = i.part_id JOIN categories c ON c.id = p.category_id
               WHERE i.store_id = %s ORDER BY p.category_id, title""",
            hub["id"],
        )
    ]


def set_hub_stock(city_id: int, data: Row) -> Row:
    hub = hub_store(city_id)
    part_id = integer(data.get("partId"))
    quantity = integer(data.get("quantity"))
    if not part_by_id(part_id):
        fail(404, "Part not found.")
    if quantity is None or not (0 <= quantity <= 9999):
        fail(422, "Quantity must be a whole number from 0 to 9999.")
    _set_stock(hub["id"], part_id, quantity, "hub")
    return {"ok": True}
