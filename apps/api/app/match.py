"""Loose text matching, used twice: customer search ("oil filtar swift") and matching a shop's own
item names to the catalog ("brk pad swift frnt")."""

from __future__ import annotations

import re

SYNONYMS = {
    "frnt": "front", "fr": "front", "rr": "rear", "bty": "battery", "batt": "battery", "batri": "battery",
    "eng": "engine", "plg": "plug", "fltr": "filter", "filtar": "filter", "filtr": "filter", "brk": "brake",
    "pad": "pads", "shoe": "shoes", "ltr": "l", "litre": "l", "liter": "l", "maruti": "maruti", "suzuki": "suzuki",
    "msil": "maruti", "hyd": "hyundai", "syn": "synthetic", "dsl": "diesel", "ptl": "petrol",
}

STOP = {"for", "the", "of", "and", "with", "set", "pc", "pcs", "nos", "no", "type", "single", "piece", "a", "in"}

_NON_WORD = re.compile(r"[^a-z0-9.]+")
_NON_ALNUM = re.compile(r"[^A-Z0-9]")
_VOWELS = re.compile(r"[aeiou]")


def normalize(text: str) -> str:
    return _NON_WORD.sub(" ", text.lower()).strip()


def squash(text: str) -> str:
    """Part numbers compare with every separator removed: "BOS-OF 0101" is "BOSOF0101"."""
    return _NON_ALNUM.sub("", text.upper())


def tokens(text: str) -> list[str]:
    out = []
    for w in normalize(text).split(" "):
        w = SYNONYMS.get(w, w)
        if w and w not in STOP:
            out.append(w)
    return out


def _skeleton(w: str) -> str:
    return w[0] + _VOWELS.sub("", w[1:]) if len(w) > 3 else w


def _edit_distance(a: str, b: str, max_d: int) -> int:
    if abs(len(a) - len(b)) > max_d:
        return max_d + 1
    prev = list(range(len(b) + 1))
    for i in range(1, len(a) + 1):
        cur = [i]
        best = i
        for j in range(1, len(b) + 1):
            v = min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (0 if a[i - 1] == b[j - 1] else 1))
            cur.append(v)
            best = min(best, v)
        if best > max_d:
            return max_d + 1
        prev = cur
    return prev[len(b)]


def word_score(q: str, w: str) -> float:
    """How well one typed word matches one catalog word, 0..1."""
    if q == w:
        return 1.0
    if q[:1].isdigit() or w[:1].isdigit():
        return 0.0  # numbers and specs must match exactly: 35 is not 45
    if len(q) >= 3 and w.startswith(q):
        return 0.9
    if len(q) >= 4 and len(w) >= 4 and _skeleton(q) == _skeleton(w):
        return 0.85
    if 3 <= len(q) <= 5 and _skeleton(w) == q:
        return 0.85  # "brk" for "brake", "frnt" for "front"
    max_d = 2 if len(q) >= 7 else 1 if len(q) >= 4 else 0
    if max_d and _edit_distance(q, w, max_d) <= max_d:
        return 0.75
    return 0.0


def text_score(query_tokens: list[str], text_tokens: list[str]) -> float:
    """Share of the query's words found in the text, weighted by how well each one matched."""
    if not query_tokens:
        return 0.0
    total = 0.0
    for q in query_tokens:
        best = 0.0
        for w in text_tokens:
            sc = word_score(q, w)
            if sc > best:
                best = sc
            if best == 1.0:
                break
        total += best
    return total / len(query_tokens)
