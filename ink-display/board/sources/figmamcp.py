"""FIGMAMCP cell: installs of the FigmaMCP plugin that made at least one tool call. Mixpanel JQL, read-only.

Event px_usage with product=figmamcp in project 3373228; calls = calls_ok + calls_err. The event has no
installId property: the FigmaMCP site-worker sends the installId as distinct_id (mirror(..., installId, ...)
and the hourly fold's distinct_id: b.installId), so distinct_id is the install identity. active_7d = distinct ids with calls on any of the last 7 Melbourne days, including today;
internal ids (is_internal) are counted and also reported separately. daily = the same count per day, 14 days.
"""
from __future__ import annotations

import datetime as dt
import importlib.util
from zoneinfo import ZoneInfo

from . import sites

MEL = ZoneInfo("Australia/Melbourne")
GOAL, GOAL_DATE = 30, "12-20"
DAYS = 14


def jql(now: dt.datetime) -> str:
    today = now.astimezone(MEL).date()
    first = today - dt.timedelta(days=DAYS + 1)
    return ("function main(){return Events({from_date:'%s',to_date:'%s',event_selectors:[{event:'px_usage'}]})"
            ".filter(function(e){return e.properties.product=='figmamcp'})"
            ".groupBy(['distinct_id',function(e){return Math.floor(e.time/3600000);},'properties.is_internal'],"
            "function(acc,evs){var c=0;for(var j=0;j<acc.length;j++)c+=acc[j];for(var i=0;i<evs.length;i++)"
            "c+=(evs[i].properties.calls_ok||0)+(evs[i].properties.calls_err||0);return c;});}" % (first, today))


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


def run_jql(script: str) -> list[dict]:
    spec = importlib.util.spec_from_file_location("mp_query", sites.MP_QUERY)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod.run_jql(script, mod.load_api_secret(), pace=0)


def fetch(runner=None, now: dt.datetime | None = None) -> dict:
    now = now or dt.datetime.now(MEL)
    return build((runner or run_jql)(jql(now)), now)
