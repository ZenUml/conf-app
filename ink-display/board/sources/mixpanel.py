"""MIXPANEL cell: this month's event usage against the 1,000,000-event quota, as a burn-down. Mixpanel JQL, read-only.

Counts every event in project 3373228 except `$mp_session_record` (session replay is billed on its own quota), per UTC
hour (summed to UTC days). The project timezone is UTC and the billing month is the UTC calendar month. Calibrated on 2026-12-04 against
the organization billing page: each of the 20 distinct billing readings in November was 0.1% to 0.8% above the
project's own count up to the same moment, so the project count is the quota count within 1%.

The projection runs from now to month end at a recent rate. With a change point (CHANGE_POINT, or
`mixpanel_change_point` in the board's config.json) in the past, the rate is the events in complete hours since the
change point over those hours; once 24 complete hours have passed it is the last 24 complete hours. Otherwise (no
change point, or no complete hour since it yet) it is the mean of the last 7 complete UTC days; the query starts 7
days before the month so day 1 has a rate too. The figures are an estimate from JQL, not a billing verdict. A threshold already passed keeps the
date it was actually passed. The computed series is also written, flat, to cache/mixpanel-burn.json for other
readers (the finance bot); a failed query leaves that file and the board's cache untouched.
"""
from __future__ import annotations

import calendar
import datetime as dt
import importlib.util
import json
import os
from pathlib import Path
import tempfile

from . import sites

UTC = dt.timezone.utc
PROJECT_ID = 3373228
QUOTA = 1_000_000
THRESHOLDS = (800_000, 900_000, 1_000_000)
EXCLUDED = ("$mp_session_record",)
RATE_DAYS = 7
BOARD_HOME = Path.home() / ".local/share/remarkable-board"
BURN_PATH = BOARD_HOME / "cache/mixpanel-burn.json"
CONFIG_PATH = BOARD_HOME / "config.json"
# FigmaMCP tool_called stopped (01:26) and conf-app event sampling rolled out (03:17-03:30) on 4 Dec 2026.
CHANGE_POINT = dt.datetime(2026, 12, 4, 3, 30, tzinfo=UTC)


def _utc(now: dt.datetime) -> dt.datetime:
    return now.astimezone(UTC) if now.tzinfo else now.replace(tzinfo=dt.datetime.now().astimezone().tzinfo).astimezone(UTC)


def jql(now: dt.datetime) -> str:
    current = _utc(now)
    first = current.date().replace(day=1) - dt.timedelta(days=RATE_DAYS)
    excluded = " && ".join(f"e.name!='{name}'" for name in EXCLUDED)
    return ("function main(){return Events({from_date:'%s',to_date:'%s'})"
            ".filter(function(e){return %s})"
            ".groupBy([function(e){return Math.floor(e.time/3600000);}],mixpanel.reducer.count());}"
            % (first, current.date(), excluded))


def parse(rows: list[dict]) -> dict[dt.datetime, int]:
    """JQL rows keyed by UTC hour index (hours since the epoch) -> {hour start: count}."""
    return {dt.datetime.fromtimestamp(int(row["key"][0]) * 3600, UTC): int(row["value"]) for row in rows}


def _ceil_hour(when: dt.datetime) -> dt.datetime:
    floor = when.replace(minute=0, second=0, microsecond=0)
    return floor if floor == when else floor + dt.timedelta(hours=1)


def build(hourly: dict[dt.datetime, int], now: dt.datetime, change_point: dt.datetime | None = None,
          quota: int = QUOTA) -> dict:
    current = _utc(now)
    daily: dict[dt.date, int] = {}
    for hour, n in hourly.items():
        if hour <= current:
            daily[hour.astimezone(UTC).date()] = daily.get(hour.astimezone(UTC).date(), 0) + n
    today = current.date()
    start = today.replace(day=1)
    days_in_month = calendar.monthrange(today.year, today.month)[1]
    month_end = dt.datetime.combine(start, dt.time(), UTC) + dt.timedelta(days=days_in_month)

    days = [start + dt.timedelta(days=i) for i in range((today - start).days + 1)]
    counts = [int(daily.get(d, 0)) for d in days]
    cumulative, total = [], 0
    for d, n in zip(days, counts):
        total += n
        cumulative.append({"date": d.isoformat(), "events": total})
    used = total

    window = [today - dt.timedelta(days=i) for i in range(RATE_DAYS, 0, -1)]
    rate = sum(int(daily.get(d, 0)) for d in window) / RATE_DAYS
    basis = {"kind": "last_7_days", "from": f"{window[0]}T00:00:00+00:00", "to": f"{today}T00:00:00+00:00",
             "hours": RATE_DAYS * 24, "events": sum(int(daily.get(d, 0)) for d in window)}
    cut = _utc(change_point) if change_point else None
    if cut:
        end = current.replace(minute=0, second=0, microsecond=0)  # complete hours only
        begin = max(_ceil_hour(cut), end - dt.timedelta(hours=24))
        hours = int((end - begin).total_seconds() // 3600)
        if hours > 0:
            events = sum(n for h, n in hourly.items() if begin <= h < end)
            rate = events * 24 / hours
            basis = {"kind": "last_24h" if begin > _ceil_hour(cut) else "since_change_point",
                     "from": begin.isoformat(), "to": end.isoformat(), "hours": hours, "events": events}

    def at(when: dt.datetime) -> float:
        return used + rate * (when - current).total_seconds() / 86400

    projection = [{"date": today.isoformat(), "events": used, "at": current.isoformat()}]
    for i in range(1, (month_end.date() - today).days + 1):
        day_end = dt.datetime.combine(today, dt.time(), UTC) + dt.timedelta(days=i)
        projection.append({"date": (day_end.date() - dt.timedelta(days=1)).isoformat(), "events": round(at(day_end))})
    projected = round(at(month_end))
    projection[-1]["events"] = projected

    crossings = {}
    for level in THRESHOLDS:
        passed = next((c["date"] for c in cumulative if c["events"] >= level), None)
        if passed:
            crossings[str(level)] = {"date": passed, "kind": "actual"}
        elif rate > 0 and at(month_end) >= level:
            when = current + dt.timedelta(days=(level - used) / rate)
            crossings[str(level)] = {"date": when.date().isoformat(), "kind": "projected"}
        else:
            crossings[str(level)] = None

    return {"project_id": PROJECT_ID, "excluded_events": list(EXCLUDED), "timezone": "UTC",
            "month": f"{today:%Y-%m}", "days_in_month": days_in_month, "quota": quota,
            "daily": [{"date": d.isoformat(), "events": n, "partial": d == today} for d, n in zip(days, counts)],
            "cumulative": cumulative, "used": used,
            "rate": {"per_day": rate, "days": RATE_DAYS, "window": [window[0].isoformat(), window[-1].isoformat()]}
            if basis["kind"] == "last_7_days" else
            {"per_day": rate, "days": basis["hours"] / 24, "window": [basis["from"], basis["to"]]},
            "projection": projection, "projected_month_end": projected, "headroom": quota - projected,
            "crossings": crossings, "change_point": cut.isoformat() if cut else None, "rate_basis": basis,
            "estimate": "JQL, calibrated to billing", "updated_at": current.isoformat()}


def write_flat(data: dict, path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(mode="w", dir=path.parent, prefix=path.name + ".", delete=False) as out:
            temporary = out.name
            json.dump(data, out)
        os.replace(temporary, path)
    finally:
        if temporary and os.path.exists(temporary):
            os.unlink(temporary)


def run_jql(script: str) -> list[dict]:
    spec = importlib.util.spec_from_file_location("mp_query", sites.MP_QUERY)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod.run_jql(script, mod.load_api_secret(), pace=0)


def change_point(config_path: Path = CONFIG_PATH) -> dt.datetime | None:
    """`mixpanel_change_point` from the board config (ISO, aware), else CHANGE_POINT."""
    try:
        value = json.loads(Path(config_path).read_text()).get("mixpanel_change_point")
    except (OSError, ValueError, AttributeError):
        value = None
    if not value:
        return CHANGE_POINT
    return _utc(dt.datetime.fromisoformat(str(value).replace("Z", "+00:00")))


def fetch(runner=None, now: dt.datetime | None = None, out_path: Path = BURN_PATH,
          config_path: Path = CONFIG_PATH) -> dict:
    now = now or dt.datetime.now(UTC)
    data = build(parse((runner or run_jql)(jql(now))), now, change_point(config_path))
    write_flat(data, Path(out_path))
    return data
