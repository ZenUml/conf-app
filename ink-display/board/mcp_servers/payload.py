"""What a get_<section> tool returns: the cached section, its age, and the last read's status. Standard library only.

Reads the cache and the run log; no source, no credential, no write.

waiting, sites and revenue hold customer names. Their answers are rebuilt field by field: a name becomes 客户甲 / 站点甲,
free text (requests, errors) is left out, and a value that does not have the expected shape becomes null. A field a
source adds later stays out until it is listed here. Amounts are returned as they are.
"""
from __future__ import annotations

import json
import re
from datetime import datetime
from pathlib import Path

from sources.waiting import inbox_stale
from store import Store

SECTIONS = ("tokens", "waiting", "figmamcp", "diagramly", "sites", "revenue", "aws", "gcp", "mixpanel")

STEMS = "甲乙丙丁戊己庚辛壬癸"
PRODUCTS = {"LITE", "FULL", "BOTH", "DIAGRAMLY", "ASYNCAPI", "MINISITE"}
KINDS = {"reply", "decision", "followup"}
SOURCES = {"email", "jsm", "slack", "marketplace", "github", "in-product"}
SALE_TYPES = {"New", "Renewal", "Upgrade", "Downgrade", "Refund"}
STATUSES = {"exact", "lower_bound", "not_observed", "unknown"}
MONEY = r"-?\$\d{1,3}(,\d{3})*(\.\d\d)?"
SEATS = r"\d{1,3}(,\d{3})*|\d+ users?|"  # a bare number (sites) or "10 users" (revenue)
WORD = r"(?:[^\W\d_]|[ .,'()&-])"  # a letter in any script, or name punctuation
PLACE = rf"{WORD}{{0,40}}( / {WORD}{{1,40}})?"
DAY = r"\d{1,2} [A-Z][a-z]{2}"
WINDOW = r"\d\d [A-Z]{3}–\d\d [A-Z]{3}"


def _shaped(value, pattern: str):
    return value if isinstance(value, str) and re.fullmatch(pattern, value) else None


def _one_of(value, allowed: set):
    return value if isinstance(value, str) and value in allowed else None


def _number(value):
    return value if isinstance(value, (int, float)) else None  # bool is an int


def _time(value):
    try:
        datetime.fromisoformat(value.replace("Z", "+00:00"))
    except (AttributeError, ValueError):
        return None
    return value


def _aliases(prefix: str):
    """The same name gets the same label within one answer; the label says nothing about the name."""
    seen: dict = {}

    def label(name) -> str:
        index = seen.setdefault(str(name), len(seen))
        lap = index // len(STEMS)
        return f"{prefix}{STEMS[index % len(STEMS)]}{lap + 1 if lap else ''}"

    return label


def _waiting(data: dict) -> dict:
    if data.get("unavailable"):
        return {"unavailable": True, "checked_at": _time(data.get("checked_at"))}
    label = _aliases("客户")
    by_source: dict = {}
    for source, n in (data.get("by_source") or {}).items():
        key = _one_of(source, SOURCES) or "other"
        by_source[key] = by_source.get(key, 0) + (_number(n) or 0)
    return {
        **{key: _number(data.get(key)) for key in ("count", "oldest_days", "errors")},
        **{key: bool(data.get(key)) for key in ("read_errors", "evidence_expired")},
        **{key: _time(data.get(key)) for key in ("generated_at", "checked_at")},
        "by_source": by_source,
        "rows": [{"customer": label(row.get("customer")), "kind": _one_of(row.get("kind"), KINDS),
                  "source": _one_of(row.get("source"), SOURCES) or "other", "days": _number(row.get("days")),
                  "marked": bool(row.get("marked"))} for row in data.get("rows") or []],
    }


def _sites(data: dict) -> dict:
    label = _aliases("站点")

    def row(item: dict) -> dict:
        key, _, event = str(item.get("name", "")).partition(" ")  # "host", "host trial" or "host paid"
        out = {"product": _one_of(item.get("product"), PRODUCTS), "name": label(key),
               "event": _one_of(event, {"trial", "paid"}) or "install",
               "place": _shaped(item.get("place"), PLACE), "seats": _shaped(item.get("seats"), SEATS),
               "steps": [step if isinstance(step, bool) else None for step in item.get("steps") or []],
               "recent": bool(item.get("recent"))}
        if "confirmed_at" in item:
            out.update(confirmed_at=_time(item["confirmed_at"]), kept=bool(item.get("kept")))
        return out

    funnel, status = data.get("funnel") or {}, data.get("funnel_status") or {}
    return {
        "funnel": {window: [_number(n) for n in funnel.get(window) or []] for window in ("now", "before")},
        "funnel_status": {window: [_one_of(s, STATUSES) for s in status.get(window) or []]
                          for window in ("now", "before")},
        "window_labels": [_shaped(value, WINDOW) for value in data.get("window_labels") or []],
        "tracked_since": _shaped(data.get("tracked_since"), r"\d\d [A-Z]{3}|—"),
        "activity_observed_through": _time(data.get("activity_observed_through")),
        "partial": bool(data.get("partial")),
        "commercial_incomplete": bool(data.get("commercial_incomplete")),
        "rows": [row(item) for item in data.get("rows") or []],
    }


def _revenue(data: dict) -> dict:
    label = _aliases("站点")
    return {
        **{key: _shaped(data.get(key), MONEY) for key in ("d30", "d90", "ytd")},
        "partial": bool(data.get("partial")),
        "rows": [{"product": _one_of(row.get("product"), PRODUCTS), "name": label(row.get("name")),
                  "amount": _shaped(row.get("amount"), MONEY), "date": _shaped(row.get("date"), DAY),
                  "type": _one_of(row.get("type"), SALE_TYPES), "seats": _shaped(row.get("seats"), SEATS)}
                 for row in data.get("rows") or []],
    }


def _tokens(data: dict) -> dict:
    return {key: value for key, value in data.items() if key != "errors"}  # exception text holds local paths


REDACT = {"waiting": _waiting, "sites": _sites, "revenue": _revenue, "tokens": _tokens}


def last_result(name: str, out: Path) -> str | None:
    """The newest status the run log has for this section, other than "cached" (not due)."""
    try:
        lines = (out / "runs.jsonl").read_text().splitlines()
    except OSError:
        return None
    for line in reversed(lines):
        try:
            result = json.loads(line)["sections"][name]
        except (ValueError, KeyError, TypeError):
            continue
        if result != "cached":
            return result
    return None


def _bad_feed(data: dict, now: datetime) -> bool:
    """The waiting feed is written elsewhere: a new cache of an old or broken feed is stale, as on the board."""
    return bool(data.get("unavailable") or data.get("evidence_expired") or inbox_stale(data.get("generated_at"), now))


def get(name: str, out: Path, now: datetime) -> dict:
    store = Store(out / "cache")
    record = store.record(name)
    data, stale = None, store.stale(name, now)
    if record is not None:
        data = store.load(name)
        stale = stale or (name == "waiting" and _bad_feed(data, now))
        data = REDACT.get(name, lambda value: value)(data)
    return {"available": record is not None, "data": data,
            "fetched_at": record[0].isoformat() if record else None,
            "stale": stale, "last_result": last_result(name, out)}
