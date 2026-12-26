"""Read site/day evidence from a private snapshot, with explicit coverage."""

from __future__ import annotations

import datetime as dt
import json
from dataclasses import dataclass
from pathlib import Path
from zoneinfo import ZoneInfo

SYDNEY = ZoneInfo("Australia/Sydney")
SNAPSHOT = Path.home() / ".local/share/remarkable-board/macro-activity.json"
EVENTS = frozenset(("macro_viewed", "macro_create_succeeded", "macro_save_succeeded"))


@dataclass(frozen=True)
class Snapshot:
    coverage_start: dt.date
    observed_through: dt.datetime
    sites: dict[str, dict[dt.date, frozenset[str]]]

    def steps(self, site: str, start: dt.date, end: dt.date) -> list[bool | None]:
        days = self.sites.get(site)
        if days is None:
            return [None, None, None]
        # A positive observation remains valid across gaps. A negative needs
        # the whole requested window, through the snapshot's latest observation
        # on the capture day. The snapshot never follows the board into a new day.
        complete = self.coverage_start <= start and end <= self.observed_through.astimezone(SYDNEY).date()
        in_window = [events for day, events in days.items() if start <= day <= end]
        names = EVENTS.intersection(name for events in in_window for name in events)
        reached = ("macro_viewed" in names, "macro_create_succeeded" in names, len(in_window) >= 3)
        return [True if step else False if complete else None for step in reached]


def parse(value: dict) -> Snapshot:
    coverage_start = dt.date.fromisoformat(value["coverage_start"])
    observed_through = dt.datetime.fromisoformat(value["observed_through"])
    if observed_through.utcoffset() is None:
        raise ValueError("activity observation timestamp needs a UTC offset")
    last_day = observed_through.astimezone(SYDNEY).date()
    if coverage_start > last_day:
        raise ValueError("activity coverage starts after observation")

    sites = {}
    for site, rows in value["sites"].items():
        if not site or site != site.lower():
            raise ValueError("activity site must match the canonical lower-case hostname key")
        days = {}
        for stamp, events in rows.items():
            day = dt.date.fromisoformat(stamp)
            if not isinstance(events, list) or not events or not EVENTS.issuperset(events):
                raise ValueError("activity day must contain the original macro event names")
            if not coverage_start <= day <= last_day:
                raise ValueError("activity day outside the declared coverage")
            days[day] = frozenset(events)
        sites[site] = days
    return Snapshot(coverage_start, observed_through, sites)


def load(path: Path = SNAPSHOT) -> Snapshot | None:
    try:
        return parse(json.loads(path.read_text()))
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        return None
