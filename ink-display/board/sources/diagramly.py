"""DIAGRAMLY cell: signed-in users who generated a diagram, per Melbourne calendar day. Mixpanel, read-only.

Definition confirmed 4 Dec 2026: project 3373228, server event diagram_generated
(diagramly.ai packages/analytics/server.ts), product_type = diagramly-web, environment = production,
user_id and diagram_id both non-empty; distinct user_id per Australia/Melbourne day. Internal accounts are
included. The window is the 14 full days before today plus today, which is marked partial.
Check against Mixpanel, 20 Nov to 3 Dec: 7,6,10,5,7,1,5,0,3,4,2,0,3,6.

The query is a plain callable `query(first_day, last_day) -> {date: count}`, so another source can be plugged in.
"""
from __future__ import annotations

import datetime as dt
from typing import Callable
from zoneinfo import ZoneInfo

from . import figmamcp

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


def jql(first: dt.date, last: dt.date) -> str:
    # One UTC day of slack before the first Melbourne day; days are cut in Python.
    return ("function main(){return Events({from_date:'%s',to_date:'%s',event_selectors:[{event:'diagram_generated'}]})"
            ".filter(function(e){var p=e.properties;return p.product_type=='diagramly-web'&&"
            "p.environment=='production'&&p.user_id&&p.diagram_id;})"
            ".groupBy([function(e){return Math.floor(e.time/3600000);},'properties.user_id'],"
            "mixpanel.reducer.count());}" % (first - dt.timedelta(days=1), last))


def distinct_per_day(rows: list[dict]) -> dict:
    users: dict[dt.date, set] = {}
    for row in rows:
        hour, user = row["key"]
        users.setdefault(dt.datetime.fromtimestamp(int(hour) * 3600, MEL).date(), set()).add(user)
    return {day: len(ids) for day, ids in users.items()}


def mixpanel_query(first: dt.date, last: dt.date) -> dict:
    counts = distinct_per_day(figmamcp.run_jql(jql(first, last)))
    return {day: n for day, n in counts.items() if first <= day <= last}


def fetch(query: Query | None = None, now: dt.datetime | None = None) -> dict:
    now = now or dt.datetime.now(MEL)
    return build((query or mixpanel_query)(*window(now)), now)
