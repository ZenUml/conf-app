"""The board's one door to Mixpanel (project 3373228): the Query API and the raw Export API.

Mixpanel switched JQL off for the board's service account on 2026-12-06 (403 jql_identity_not_allowed), so the
sections read raw events (Export API) or hourly event counts (Query API /events) and aggregate them in Python.

- Every call is one HTTP request with a timeout: no retries and no sleeps in the board's single refresh loop.
- A 403 or 429 raises MixpanelUnavailable, which puts every Mixpanel section on the store's shared cooldown.
- At most BUDGET_PER_HOUR calls leave this process in any rolling hour, whatever fails or retries. The project's
  query quota (60 an hour) is shared with other tools.
- Credentials come from the mixpanel skill's mp_query.request_auth (service account first).
"""
from __future__ import annotations

import datetime as dt
import importlib.util
import json
import os
import socket
import time
import urllib.error
import urllib.parse
import urllib.request
from zoneinfo import ZoneInfo

from . import marketplace

MP_QUERY = os.path.join(marketplace.CONF_APP, ".claude/skills/mixpanel/scripts/mp_query.py")
QUERY_URL = "https://mixpanel.com/api/query"
EXPORT_URL = "https://data.mixpanel.com/api/2.0/export"
# /api/query/events returns hour keys in the project timezone (measured 2026-12-06: AEDT keys, so not UTC).
PROJECT_TZ = ZoneInfo("Australia/Sydney")
BUDGET_PER_HOUR = 20
TIMEOUT = 120
CHUNK = 100  # /api/query/events takes at most 100 event names per call
NAMES_LIMIT = 1000
NAMES_TTL = 86400

_calls: list[float] = []
_names_cache: dict[str, tuple[float, list[str]]] = {}


class MixpanelUnavailable(RuntimeError):
    """Mixpanel refused the project (429 quota spent, 403 access denied) or the board's hourly budget is spent.

    The store puts every Mixpanel section on one shared backoff for it (store.COOLDOWN_GROUPS).
    """
    cooldown_group = "mixpanel"

    def __init__(self, message: str, status: int | str | None = None):
        super().__init__(message)
        self.status = status  # the HTTP code, or "budget"; the run log keeps it, never the message


def _now() -> float:
    return time.time()


def _auth():
    spec = importlib.util.spec_from_file_location("mp_query", MP_QUERY)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod.request_auth()


def _spend() -> None:
    now = _now()
    _calls[:] = [t for t in _calls if now - t < 3600]
    if len(_calls) >= BUDGET_PER_HOUR:
        raise MixpanelUnavailable(f"board Mixpanel budget spent ({BUDGET_PER_HOUR} queries in the last hour)",
                                  status="budget")
    _calls.append(now)


def request(url: str, params: dict, post: bool = False) -> bytes:
    header, extra = _auth()
    query = urllib.parse.urlencode({**params, **extra})
    req = (urllib.request.Request(url, data=query.encode(), method="POST") if post
           else urllib.request.Request(f"{url}?{query}"))
    req.add_header("Authorization", header)
    _spend()
    try:
        with urllib.request.urlopen(req, timeout=TIMEOUT) as resp:
            return resp.read()
    except urllib.error.HTTPError as error:
        if error.code not in (403, 429):
            raise
        try:
            body = json.loads(error.read().decode(errors="replace"))
            reason = body.get("error_code") or body.get("error") or ""
        except (OSError, ValueError, AttributeError):
            reason = ""
        raise MixpanelUnavailable(f"Mixpanel HTTP {error.code}: {reason}".rstrip(": "),
                                  status=error.code) from None
    except urllib.error.URLError as error:
        if isinstance(error.reason, socket.gaierror):
            # DNS failed before a request could reach Mixpanel. The refresh loop is serial.
            _calls.pop()
        raise


def export_dates(first_local: dt.date, last_local: dt.date, now: dt.datetime) -> tuple[str, str]:
    """(from_date, to_date) for the Export API covering local days first_local..last_local (a zone ahead of UTC).

    Export dates are UTC days (measured 2026-12-06: a one-day export ran 00:13Z to 23:54Z), and to_date may not
    pass Mixpanel's today, the UTC date (400 "to_date cannot be later than today"). A local day starts on the UTC
    day before it and ends on its own UTC date, so from_date is one day earlier and to_date is the local last day,
    clamped to the UTC date of `now`, which still holds every event up to now.
    """
    utc_today = now.astimezone(dt.timezone.utc).date()
    return (first_local - dt.timedelta(days=1)).isoformat(), min(last_local, utc_today).isoformat()


def export(from_date: str, to_date: str, events: list[str], where: str | None = None) -> list[dict]:
    """Raw events, one dict per event: {"event": name, "properties": {"time": epoch seconds, ...}}."""
    params = {"from_date": from_date, "to_date": to_date, "event": json.dumps(events)}
    if where:
        params["where"] = where
    body = request(EXPORT_URL, params).decode()
    return [json.loads(line) for line in body.splitlines() if line.strip()]


def event_names() -> list[str]:
    """Every event name seen in the last 31 days, fetched at most once a day."""
    cached = _names_cache.get("general")
    if cached and _now() - cached[0] < NAMES_TTL:
        return cached[1]
    names = json.loads(request(f"{QUERY_URL}/events/names", {"type": "general", "limit": NAMES_LIMIT}))
    if len(names) >= NAMES_LIMIT:
        raise RuntimeError(f"Mixpanel returned {len(names)} event names, the request limit; totals would be short")
    _names_cache["general"] = (_now(), names)
    return names


def hourly_rows(first_day: dt.date, now: dt.datetime, exclude: tuple = ()) -> list[dict]:
    """Events per UTC hour from first_day 00:00 UTC up to now, all names but `exclude`.

    Rows have the old JQL shape: {"key": [hours since the epoch], "value": count}. Any failed chunk fails the
    whole fetch, so a partial total is never saved.
    """
    names = [n for n in event_names() if n not in exclude]
    start = dt.datetime.combine(first_day, dt.time(), dt.timezone.utc)
    hours = int((now - start).total_seconds() // 3600) + 3  # margin: the series ends at the current local hour
    totals: dict[int, int] = {}
    for i in range(0, len(names), CHUNK):
        data = json.loads(request(f"{QUERY_URL}/events", {"event": json.dumps(names[i:i + CHUNK]), "type": "general",
                                                          "unit": "hour", "interval": hours}, post=True))
        for series in data["data"]["values"].values():
            for key, count in series.items():
                local = dt.datetime.fromisoformat(key).replace(tzinfo=PROJECT_TZ)
                index = int(local.timestamp() // 3600)
                totals[index] = totals.get(index, 0) + int(count)
    first = int(start.timestamp() // 3600)
    return [{"key": [index], "value": count} for index, count in sorted(totals.items()) if index >= first and count]
