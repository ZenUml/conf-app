"""FIGMAMCP cell: installs of the FigmaMCP plugin that made at least one tool call. Mixpanel raw Export API, read-only.

Event px_usage with product=figmamcp in project 3373228; calls = calls_ok + calls_err. The event has no
installId property: the FigmaMCP site-worker sends the installId as distinct_id (mirror(..., installId, ...)
and the hourly fold's distinct_id: b.installId), so distinct_id is the install identity. active_7d = distinct ids with calls on any of the last 7 Melbourne days, including today;
internal ids (is_internal) are counted and also reported separately. daily = the same count per day, 14 days.
The export's events are grouped per (distinct_id, UTC hour, is_internal) exactly as the retired JQL query did, so
build() and the numbers are unchanged. One Export call per fetch.
"""
from __future__ import annotations

import datetime as dt
from zoneinfo import ZoneInfo

from . import mpapi

MEL = ZoneInfo("Australia/Melbourne")
GOAL, GOAL_DATE = 30, "12-20"
DAYS = 14


def query(now: dt.datetime) -> dict:
    today = now.astimezone(MEL).date()
    from_date, to_date = mpapi.export_dates(today - dt.timedelta(days=DAYS), today, now)
    return {"from_date": from_date, "to_date": to_date, "events": ["px_usage"],
            "where": 'properties["product"]=="figmamcp"'}


def rows_from_events(events: list[dict]) -> list[dict]:
    """{"key": [distinct_id, utc hour index, is_internal], "value": calls_ok + calls_err}, as the old JQL rows."""
    totals: dict[tuple, int] = {}
    for event in events:
        p = event.get("properties", {})
        if p.get("product") != "figmamcp":
            continue
        key = (p.get("distinct_id"), int(p["time"]) // 3600, p.get("is_internal"))
        totals[key] = totals.get(key, 0) + (p.get("calls_ok") or 0) + (p.get("calls_err") or 0)
    return [{"key": list(key), "value": value} for key, value in totals.items()]


def run_query(spec: dict) -> list[dict]:
    return rows_from_events(mpapi.export(**spec))


def build(rows: list[dict], now: dt.datetime) -> dict:
    today = now.astimezone(MEL).date()
    by_day: dict[dt.date, set] = {}
    internal = set()
    for row in rows:
        ident, hour, is_internal = row["key"]
        if not row.get("value"):
            continue
        day = dt.datetime.fromtimestamp(int(hour) * 3600, MEL).date()
        by_day.setdefault(day, set()).add(ident)
        if is_internal:
            internal.add(ident)
    week = set().union(*(by_day.get(today - dt.timedelta(days=i), set()) for i in range(7)))
    days = [today - dt.timedelta(days=i) for i in range(DAYS - 1, -1, -1)]
    return {"active_7d": len(week), "internal_7d": len(week & internal), "goal": GOAL, "goal_date": GOAL_DATE,
            "daily": [{"day": f"{d:%m-%d}", "active": len(by_day.get(d, ()))} for d in days],
            "checked_at": now.isoformat(timespec="minutes")}


def fetch(runner=None, now: dt.datetime | None = None) -> dict:
    now = now or dt.datetime.now(MEL)
    return build((runner or run_query)(query(now)), now)
