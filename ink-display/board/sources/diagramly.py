"""DIAGRAMLY cell: signed-in users who generated a diagram, per Melbourne calendar day. Mixpanel raw Export API, read-only.

Definition confirmed 4 Dec 2026: project 3373228, server event diagram_generated
(diagramly.ai packages/analytics/server.ts), product_type = diagramly-web, environment = production,
user_id and diagram_id both non-empty; distinct user_id per Australia/Melbourne day. The window is the 14 full days before today plus today, which is marked partial.
Check against Mixpanel, 20 Nov to 3 Dec: 7,6,10,5,7,1,5,0,3,4,2,0,3,6.

Internal accounts are dropped by user_id. diagram_generated carries no email or internal flag, and the
production sign-up check's account is a personal-mail address that is deleted and recreated, so a new id each run.
The ids come from two local files, never the repo:
- ~/.local/share/remarkable-board/diagramly-internal.json, hand-kept: {"user_ids": ["..."]}
- ~/.local/state/diagramly/signup-e2e.log, the sign-up check's run log (diagramly.ai signup-e2e skill); every
  Diagramly user id (a cuid) in it is the check's account.
When neither file is readable nothing is dropped and includes_internal stays True, so the board says so.

The export's events are filtered and grouped per (UTC hour, user_id) as the retired JQL query did. One Export call
per fetch.
The query is a plain callable `query(first_day, last_day, internal_ids) -> {date: count}`, so another source can be plugged in.
"""
from __future__ import annotations

import datetime as dt
import json
import re
from pathlib import Path
from typing import Callable
from zoneinfo import ZoneInfo

from . import mpapi

MEL = ZoneInfo("Australia/Melbourne")
FULL_DAYS = 14
INTERNAL_PATH = Path.home() / ".local/share/remarkable-board/diagramly-internal.json"
SIGNUP_LOG = Path.home() / ".local/state/diagramly/signup-e2e.log"
CUID = re.compile(r"\bc[a-z0-9]{24}\b")
Query = Callable[[dt.date, dt.date, set], dict]


def internal_ids(config: Path = INTERNAL_PATH, signup_log: Path = SIGNUP_LOG) -> set | None:
    """Internal Diagramly user ids from the local list and the sign-up check's log; None when neither is readable."""
    ids, loaded = set(), False
    try:
        ids.update(json.loads(config.read_text()).get("user_ids", []))
        loaded = True
    except (OSError, ValueError, AttributeError):
        pass
    try:
        ids.update(CUID.findall(signup_log.read_text()))
        loaded = True
    except OSError:
        pass
    return ids if loaded else None


def window(now: dt.datetime) -> tuple[dt.date, dt.date]:
    today = now.astimezone(MEL).date()
    return today - dt.timedelta(days=FULL_DAYS), today


def build(counts: dict, now: dt.datetime, includes_internal: bool = True) -> dict:
    first, today = window(now)
    daily = []
    for i in range(FULL_DAYS + 1):
        day = first + dt.timedelta(days=i)
        point = {"day": f"{day:%m-%d}", "users": int(counts.get(day, 0))}
        if day == today:
            point["partial"] = True
        daily.append(point)
    return {"daily": daily, "includes_internal": includes_internal, "checked_at": now.isoformat(timespec="minutes")}


def query(first: dt.date, last: dt.date, now: dt.datetime) -> dict:
    # UTC export days around the Melbourne days (mpapi.export_dates); days are cut in Python.
    from_date, to_date = mpapi.export_dates(first, last, now)
    return {"from_date": from_date, "to_date": to_date,
            "events": ["diagram_generated"],
            "where": 'properties["product_type"]=="diagramly-web" and properties["environment"]=="production"'}


def rows_from_events(events: list[dict], internal: set = frozenset()) -> list[dict]:
    """{"key": [utc hour index, user_id], "value": count}, filtered like the old JQL rows, internal ids dropped."""
    counts: dict[tuple, int] = {}
    for event in events:
        p = event.get("properties", {})
        if not (p.get("product_type") == "diagramly-web" and p.get("environment") == "production"
                and p.get("user_id") and p.get("diagram_id") and p["user_id"] not in internal):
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


def mixpanel_query(first: dt.date, last: dt.date, internal: set) -> dict:
    events = mpapi.export(**query(first, last, dt.datetime.now(MEL)))
    counts = distinct_per_day(rows_from_events(events, internal))
    return {day: n for day, n in counts.items() if first <= day <= last}


_UNSET = object()


def fetch(query: Query | None = None, now: dt.datetime | None = None, internal=_UNSET) -> dict:
    now = now or dt.datetime.now(MEL)
    if internal is _UNSET:
        internal = internal_ids()
    counts = (query or mixpanel_query)(*window(now), internal or set())
    return build(counts, now, includes_internal=internal is None)
