"""Read observed macro events and keep the spans successfully read."""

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
GAPS = HOME / "macro-feed-gaps.json"
KEYCHAIN = HOME / "bin/macro-dashboard-keychain"
# Hosts without a Keychain: MACRO_DASHBOARD_READ_TOKEN=... in an owner-only file. The helper wins when installed.
TOKEN_FILE = HOME / "macro-dashboard.env"
HOST = "conf-lite.zenuml.com"
PRODUCT_START = {
    "diagramly": "2026-12-21T11:16:59.271Z",
    "lite": "2026-12-21T11:34:30.187Z",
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


def read_token() -> str:
    if not KEYCHAIN.exists() and TOKEN_FILE.exists():
        for line in TOKEN_FILE.read_text().splitlines():
            key, _, value = line.strip().removeprefix("export ").partition("=")
            if key == "MACRO_DASHBOARD_READ_TOKEN":
                return value.strip().strip("'\"")
        return ""
    result = subprocess.run([str(KEYCHAIN), "read"], capture_output=True, check=True, timeout=6)
    return result.stdout.decode().strip()


def keychain_reader():
    try:
        token = read_token()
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


def read_pages(product, start, end, request):
    rows, cursors = [], set()
    params = {"kind": "events", "product": product, "start": stamp(start), "end": stamp(end), "limit": 500}
    while True:
        page = request(params)
        if not isinstance(page["rows"], list):
            raise FeedError("dashboard response has no row list")
        rows.extend(page["rows"])
        cursor = page["nextCursor"]
        if cursor is None:
            return rows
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
        rows = read_pages(product, lo, hi, request)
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

    return {"sites": sites, "queried_from": stamp(start), "queried_through": stamp(now),
            "events": list(events.values())}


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
    def __init__(self, history, bridge, feed, sites, now, *, errors=None, gaps=None):
        self.history = history
        self.bridge = bridge
        self.feed = feed
        self.sites = sites
        self.now = time(stamp(now))
        self.errors = errors or {}
        self.gaps = gaps or {}

    def observed_window(self, site, start, end, products):
        begin = midnight(start)
        cutoff = min(midnight(end + dt.timedelta(days=1)), self.now)
        historical = []
        if self.history is not None and site in self.history.sites:
            historical = [(midnight(self.history.coverage_start), self.history.observed_through)]
        for product in products:
            spans = historical.copy()
            bridge_end = self.bridge.get("ends", {}).get(product)
            if bridge_end and site in self.bridge.get("sites", []):
                spans.append((time(self.bridge["start"]), time(bridge_end)))
            data = self.feed.get(product) or {}
            if (product in PRODUCT_START and product not in self.errors and "gaps" not in self.errors
                    and "cache" not in self.errors and site in data.get("sites", {})
                    and data["sites"][site] == self.sites.get(site)):
                lo = max(time(data["queried_from"]), time(PRODUCT_START[product]), self.now - EVENT_RETENTION)
                hi = time(data["queried_through"])
                for gap_start, gap_end in sorted(self.gaps.get(product, ())):
                    if lo < gap_end and gap_start < hi:
                        if lo < gap_start:
                            spans.append((lo, gap_start))
                        lo = gap_end
                if lo < hi:
                    spans.append((lo, hi))
            if not covers(spans, begin, cutoff):
                return False
        return True

    def steps(self, site, start, end, products=PRODUCTS):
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
        negative = False if self.observed_window(site, start, end, products) else None
        return [True if positive else negative for positive in reached]


def read_gaps(path=GAPS):
    try:
        raw = json.loads(path.read_text())
    except FileNotFoundError:
        return {}
    gaps = {product: [(time(row["start"]), time(row["end"])) for row in rows]
            for product, rows in raw.items()}
    if any(start >= end for rows in gaps.values() for start, end in rows):
        raise ValueError("invalid collection gap")
    return gaps


def load(history, now, first_day, sites, path=CACHE):
    products, errors = refresh(now, first_day, sites, path)
    try:
        gaps = read_gaps()
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        gaps = {}
        errors["gaps"] = "collection gap file unreadable"
    return Activity(history, read_json(BRIDGE), products, sites, now, errors=errors, gaps=gaps), products, errors
