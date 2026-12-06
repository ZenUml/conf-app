"""DIAGRAMLY cell: signed-in users who generated a diagram, per Melbourne calendar day. Mixpanel raw Export API, read-only.

Definition confirmed 4 Dec 2026: project 3373228, server event diagram_generated
(diagramly.ai packages/analytics/server.ts), product_type = diagramly-web, environment = production,
user_id and diagram_id both non-empty; distinct user_id per Australia/Melbourne day. Internal accounts are
included. The window is the 14 full days before today plus today, which is marked partial.
Check against Mixpanel, 20 Nov to 3 Dec: 7,6,10,5,7,1,5,0,3,4,2,0,3,6.

The export's events are filtered and grouped per (UTC hour, user_id) as the retired JQL query did. One Export call
per fetch.
The query is a plain callable `query(first_day, last_day) -> {date: count}`, so another source can be plugged in.
"""
from __future__ import annotations

import datetime as dt
from typing import Callable
from zoneinfo import ZoneInfo

from . import mpapi

MEL = ZoneInfo("Australia/Melbourne")
FULL_DAYS = 14
Query = Callable[[dt.date, dt.date], dict]


def window(now: dt.datetime) -> tuple[dt.date, dt.date]:
    today = now.astimezone(MEL).date()
    return today - dt.timedelta(days=FULL_DAYS), today


def build(counts: dict, now: dt.datetime) -> dict:
    first, today = window(now)
    daily = []
    for i in range(FULL_DAYS + 1):
        day = first + dt.timedelta(days=i)
        point = {"day": f"{day:%m-%d}", "users": int(counts.get(day, 0))}
        if day == today:
            point["partial"] = True
        daily.append(point)
    return {"daily": daily, "includes_internal": True, "checked_at": now.isoformat(timespec="minutes")}


def query(first: dt.date, last: dt.date, now: dt.datetime) -> dict:
    # UTC export days around the Melbourne days (mpapi.export_dates); days are cut in Python.
    from_date, to_date = mpapi.export_dates(first, last, now)
    return {"from_date": from_date, "to_date": to_date,
            "events": ["diagram_generated"],
            "where": 'properties["product_type"]=="diagramly-web" and properties["environment"]=="production"'}


def rows_from_events(events: list[dict]) -> list[dict]:
    """{"key": [utc hour index, user_id], "value": count}, filtered like the old JQL rows."""
    counts: dict[tuple, int] = {}
    for event in events:
        p = event.get("properties", {})
        if not (p.get("product_type") == "diagramly-web" and p.get("environment") == "production"
                and p.get("user_id") and p.get("diagram_id")):
            continue
        key = (int(p["time"]) // 3600, p["user_id"])
        counts[key] = counts.get(key, 0) + 1
    return [{"key": list(key), "value": n} for key, n in counts.items()]


def distinct_per_day(rows: list[dict]) -> dict:
    users: dict[dt.date, set] = {}
    for row in rows:
        hour, user = row["key"]
        users.setdefault(dt.datetime.fromtimestamp(int(hour) * 3600, MEL).date(), set()).add(user)
    return {day: len(ids) for day, ids in users.items()}


def mixpanel_query(first: dt.date, last: dt.date) -> dict:
    counts = distinct_per_day(rows_from_events(mpapi.export(**query(first, last, dt.datetime.now(MEL)))))
    return {day: n for day, n in counts.items() if first <= day <= last}


def fetch(query: Query | None = None, now: dt.datetime | None = None) -> dict:
    now = now or dt.datetime.now(MEL)
    return build((query or mixpanel_query)(*window(now)), now)
