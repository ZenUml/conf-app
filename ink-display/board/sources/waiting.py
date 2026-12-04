"""CUSTOMERS WAITING cell: customer items waiting on the owner. Local file, read-only.

The Conf App bot writes ~/.local/share/remarkable-board/inbox/customers-waiting.json:
{"generated_at": ISO, "items": [{"customer", "ask", "waiting_since": ISO, "source": email|jira|queue, "ref"?}],
 "errors": [...]?}. This module only reads it. Days = now - waiting_since, whole days.

Marker: a row is marked when it has waited more than 48 hours. When every row qualifies, the marker would
separate nothing, so only rows older than 7 days are marked.
Stale: generated_at more than 26 weekday hours old (Mon-Fri, Melbourne time; weekend hours do not count).
Customer names stay in the inbox file and the rendered PNG only.
"""
from __future__ import annotations

import datetime as dt
import json
from pathlib import Path
from zoneinfo import ZoneInfo

INBOX = Path.home() / ".local/share/remarkable-board/inbox/customers-waiting.json"
MEL = ZoneInfo("Australia/Melbourne")
MARK_AFTER = dt.timedelta(hours=48)
MARK_ALL_AFTER = dt.timedelta(days=7)
STALE_WEEKDAY_HOURS = 26


def _aware(value) -> dt.datetime:
    when = dt.datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    return when if when.tzinfo else when.replace(tzinfo=MEL)


def weekday_hours(start: dt.datetime, end: dt.datetime) -> float:
    """Hours between start and end that fall on Monday to Friday in Melbourne."""
    start, end = start.astimezone(MEL), end.astimezone(MEL)
    total, day = 0.0, start.date()
    while day <= end.date():
        if day.weekday() < 5:
            lo = max(start, dt.datetime.combine(day, dt.time(), MEL))
            hi = min(end, dt.datetime.combine(day + dt.timedelta(days=1), dt.time(), MEL))
            if hi > lo:
                total += (hi - lo).total_seconds() / 3600
        day += dt.timedelta(days=1)
    return total


def inbox_stale(generated_at, now: dt.datetime) -> bool:
    """True when generated_at is missing, unreadable or more than 26 weekday hours old. Naive now = local."""
    try:
        made = _aware(generated_at)
    except (TypeError, ValueError):
        return True
    return weekday_hours(made, _aware(now.isoformat())) > STALE_WEEKDAY_HOURS


def build(doc: dict, now: dt.datetime) -> dict:
    rows = []
    for item in doc.get("items") or []:
        waited = now - _aware(item["waiting_since"])
        rows.append({"customer": item.get("customer", ""), "ask": item.get("ask", ""),
                     "source": item.get("source", ""), "days": max(0, waited.days), "_wait": waited})
    rows.sort(key=lambda r: r["_wait"], reverse=True)
    limit = MARK_ALL_AFTER if rows and all(r["_wait"] > MARK_AFTER for r in rows) else MARK_AFTER
    for row in rows:
        row["marked"] = row.pop("_wait") > limit
    by_source: dict[str, int] = {}
    for row in rows:
        key = row["source"] or "unknown"
        by_source[key] = by_source.get(key, 0) + 1
    return {"count": len(rows), "oldest_days": rows[0]["days"] if rows else None, "rows": rows,
            "by_source": by_source,
            "generated_at": doc.get("generated_at"), "errors": len(doc.get("errors") or []),
            "checked_at": now.isoformat(timespec="minutes")}


def fetch(path: Path | str = INBOX, now: dt.datetime | None = None) -> dict:
    return build(json.loads(Path(path).read_text()), now or dt.datetime.now(MEL))
