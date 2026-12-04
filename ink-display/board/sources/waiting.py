"""CUSTOMERS WAITING cell: owner decisions in the private customer follow-up queue. Local file, read-only.

An item counts when status is pending_user and needs is not "none". Wait = now - first_seen_tick;
`overdue` = more than 48 hours. Customer names stay in the private file and the rendered PNG only.
"""
from __future__ import annotations

import datetime as dt
import json
from pathlib import Path

QUEUE = Path.home() / "workspaces/zenuml/conf-app/private/operations/customer-followup-loop/queue.json"
OVERDUE = dt.timedelta(hours=48)


def build(queue: dict, now: dt.datetime) -> dict:
    rows, scanned = [], []
    for item in queue.get("items") or []:
        if item.get("last_checked_tick"):
            scanned.append(item["last_checked_tick"])
        if item.get("status") != "pending_user" or str(item.get("needs", "none")).strip().lower() == "none":
            continue
        waited = now - dt.datetime.fromisoformat(item["first_seen_tick"])
        rows.append({"customer": item.get("customer", ""), "phrase": item.get("needs", ""),
                     "days": max(0, waited.days), "overdue": waited > OVERDUE, "_wait": waited})
    rows.sort(key=lambda r: r["_wait"], reverse=True)
    for row in rows:
        del row["_wait"]
    newest = max(scanned, key=dt.datetime.fromisoformat) if scanned else None
    return {"count": len(rows), "oldest_days": rows[0]["days"] if rows else None, "rows": rows,
            "scanned_at": newest, "checked_at": now.isoformat(timespec="minutes")}


def fetch(path: Path | str = QUEUE, now: dt.datetime | None = None) -> dict:
    return build(json.loads(Path(path).read_text()), now or dt.datetime.now().astimezone())
