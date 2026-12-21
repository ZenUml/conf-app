"""Read certified intervals and observed macro events from the first-party feed."""

from __future__ import annotations

import datetime as dt
import http.client
import json
import subprocess
import tempfile
from pathlib import Path
from urllib.parse import urlencode

from . import macro_activity

UTC = dt.timezone.utc
SYDNEY = macro_activity.SYDNEY
HOME = Path.home() / ".local/share/remarkable-board"
CACHE = HOME / "macro-feed.json"
BRIDGE = HOME / "macro-activity-bridge.json"
KEYCHAIN = HOME / "bin/macro-dashboard-keychain"
HOST = "conf-lite.zenuml.com"
PRODUCT_START = {
    "diagramly": "2026-12-21T11:16:59Z",
    "lite": "2026-12-21T11:33:49Z",
    "full": "2026-12-21T23:27:13Z",
}
PRODUCTS = (*PRODUCT_START, "asyncapi")
SEVEN_DAYS = dt.timedelta(days=7)
RECEIPT_LOOKBACK = dt.timedelta(hours=48)
EVENT_RETENTION = dt.timedelta(days=45)


class FeedError(RuntimeError):
    pass


def time(value: str) -> dt.datetime:
    parsed = dt.datetime.fromisoformat(value)
    if parsed.utcoffset() is None:
        raise ValueError("timestamp missing UTC offset")
    return parsed.astimezone(UTC)


def stamp(value: dt.datetime) -> str:
    return value.astimezone(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def midnight(day: dt.date) -> dt.datetime:
    return dt.datetime.combine(day, dt.time(), SYDNEY).astimezone(UTC)


def keychain_reader():
    try:
        result = subprocess.run([str(KEYCHAIN), "read"], capture_output=True, check=True, timeout=6)
        token = result.stdout.decode().strip()
        if not token or any(c in token for c in "\r\n"):
            raise ValueError("invalid credential")
    except (OSError, ValueError, subprocess.SubprocessError):
        raise FeedError("dashboard read credential unavailable") from None

    def request(params):
        conn = http.client.HTTPSConnection(HOST, timeout=8)
        try:
            conn.request("GET", "/api/macro-dashboard?" + urlencode(params),
                         headers={"Authorization": "Bearer " + token})
            response = conn.getresponse()
            if response.status != 200:
                raise FeedError(f"dashboard reader HTTP {response.status}")
            return json.loads(response.read())
        finally:
            conn.close()

    return request


def read_json(path: Path) -> dict:
    try:
        value = json.loads(path.read_text())
        return value if isinstance(value, dict) else {}
    except (OSError, ValueError):
        return {}


def read_pages(product, kind, start, end, request):
    rows, cursors = [], set()
    params = {"kind": kind, "product": product, "start": stamp(start), "end": stamp(end), "limit": 500}
    watermark = None
    while True:
        page = request(params)
        if not isinstance(page["rows"], list):
            raise FeedError("dashboard response has no row list")
        rows.extend(page["rows"])
        if kind == "coverage":
            current = page["firstVerifiedIngestAt"], page["lastCompleteAt"]
            if watermark is not None and watermark != current:
                raise FeedError("coverage changed while paging")
            watermark = current
        cursor = page["nextCursor"]
        if cursor is None:
            return rows, watermark
        if not isinstance(cursor, str) or not cursor or cursor in cursors:
            raise FeedError("invalid dashboard cursor")
        cursors.add(cursor)
        params["cursor"] = cursor


def ranges(start, end):
    while start < end:
        stop = min(start + SEVEN_DAYS, end)
        yield start, stop
        start = stop


def fetch_product(product, old, now, first_day, sites, request):
    start = max(time(PRODUCT_START[product]), midnight(first_day), now - EVENT_RETENTION)
    if start >= now:
        return old
    cloud_ids = set(sites.values()) - {None}
    recent = start
    events = {}
    if old and old["sites"] == sites and time(old["queried_from"]) <= start:
        recent = max(start, min(now, time(old["queried_through"])) - RECEIPT_LOOKBACK)
        events = {r["eventId"]: r for r in old["events"] if start <= time(r["eventTime"]) < recent}

    for lo, hi in ranges(recent, now):
        rows, _ = read_pages(product, "events", lo, hi, request)
        for row in rows:
            if (row["product"] != product or row["event"] not in macro_activity.EVENTS
                    or not lo <= time(row["eventTime"]) < hi or not row["eventId"] or not row["cloudId"]):
                raise FeedError("event outside requested scope")
            host = row["siteName"]
            if row["cloudId"] in cloud_ids or (host in sites and sites[host] is None):
                existing = events.get(row["eventId"])
                if existing is not None and existing != row:
                    raise FeedError("conflicting dashboard event ID")
                events[row["eventId"]] = row

    coverage, watermark = [], None
    for lo, hi in ranges(start, now):
        rows, current = read_pages(product, "coverage", lo, hi, request)
        if watermark is not None and watermark != current:
            raise FeedError("coverage changed between requested windows")
        watermark = current
        first, last = (time(value) if value is not None else None for value in watermark)
        if last is not None and (first is None or last < first):
            raise FeedError("invalid product coverage watermark")
        for row in rows:
            row_start, row_end = time(row["start"]), time(row["end"])
            if (first is None or last is None or not first <= row_start < row_end <= last
                    or not row_start < hi or not lo < row_end):
                raise FeedError("coverage interval outside certified watermarks")
            if row["cloudId"] in cloud_ids:
                coverage.append({"cloudId": row["cloudId"], "start": stamp(max(row_start, lo)),
                                 "end": stamp(min(row_end, hi))})

    first, last = watermark or (None, None)
    return {"sites": sites, "queried_from": stamp(start), "queried_through": stamp(now),
            "firstVerifiedIngestAt": first, "lastCompleteAt": last,
            "coverage": coverage, "events": list(events.values())}


def refresh(now, first_day, sites, path=CACHE, request=None):
    saved = read_json(path)
    try:
        request = request or keychain_reader()
    except FeedError as exc:
        return saved, {product: str(exc) for product in PRODUCT_START}
    errors = {}
    updated = saved.copy()
    # Match the precision accepted by the API; do not include an event at the end boundary.
    now = time(stamp(now))
    for product in PRODUCT_START:
        try:
            updated[product] = fetch_product(product, saved.get(product, {}), now, first_day, sites, request)
        except FeedError as exc:
            errors[product] = str(exc)
        except (OSError, http.client.HTTPException, KeyError, TypeError, ValueError):
            errors[product] = "dashboard request or response failed"
    if updated != saved:
        temp = None
        try:
            with tempfile.NamedTemporaryFile(mode="w", dir=path.parent, delete=False) as handle:
                temp = Path(handle.name)
                json.dump(updated, handle)
            temp.replace(path)
        except OSError:
            if temp is not None:
                temp.unlink(missing_ok=True)
            return saved, {**errors, "cache": "could not store dashboard cache"}
    return updated, errors


def covers(intervals, start, end):
    for lo, hi in sorted(intervals):
        if lo > start:
            break
        start = max(start, hi)
        if start >= end:
            return True
    return False


class Activity:
    def __init__(self, history, bridge, feed, sites, now):
        self.history = history
        self.bridge = bridge
        self.feed = feed
        self.sites = sites
        self.now = now.astimezone(UTC)

    def complete(self, site, start, end):
        begin = midnight(start)
        cutoff = min(midnight(end + dt.timedelta(days=1)), self.now)
        cloud = self.sites.get(site)
        historical = []
        if self.history is not None and site in self.history.sites:
            historical = [(midnight(self.history.coverage_start), self.history.observed_through)]
        for product in PRODUCTS:
            spans = historical.copy()
            bridge_end = self.bridge.get("ends", {}).get(product)
            if bridge_end and site in self.bridge.get("sites", []):
                spans.append((time(self.bridge["start"]), time(bridge_end)))
            if cloud:
                retention_floor = self.now - EVENT_RETENTION
                spans.extend((max(retention_floor, time(row["start"])), time(row["end"]))
                             for row in self.feed.get(product, {}).get("coverage", [])
                             if row["cloudId"] == cloud and time(row["end"]) > retention_floor)
            if not covers(spans, begin, cutoff):
                return False
        return True

    def steps(self, site, start, end):
        begin = midnight(start)
        cutoff = min(midnight(end + dt.timedelta(days=1)), self.now)
        cloud = self.sites.get(site)
        days = {}
        if self.history is not None and site in self.history.sites:
            days = {day: set(events) for day, events in self.history.sites[site].items() if start <= day <= end}

        for product in PRODUCTS:
            for row in self.feed.get(product, {}).get("events", []):
                matches = row["cloudId"] == cloud if cloud else row["siteName"] == site
                if matches:
                    observed = time(row["eventTime"])
                    if begin <= observed < cutoff:
                        days.setdefault(observed.astimezone(SYDNEY).date(), set()).add(row["event"])

        for _, host, timestamp, event in self.bridge.get("events", []):
            observed = time(timestamp)
            if host == site and begin <= observed < cutoff:
                days.setdefault(observed.astimezone(SYDNEY).date(), set()).add(event)
        names = set().union(*days.values())
        reached = "macro_viewed" in names, "macro_create_succeeded" in names, len(days) >= 3
        negative = False if self.complete(site, start, end) else None
        return [True if positive else negative for positive in reached]


def load(history, now, first_day, sites):
    products, errors = refresh(now, first_day, sites)
    return Activity(history, read_json(BRIDGE), products, sites, now), products, errors
