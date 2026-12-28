"""Raw Export reads shared by the report scripts (Mixpanel refuses JQL for our service accounts).

One request streams one date range. Rows are deduplicated by Mixpanel's four-field key
(event, distinct_id, time, $insert_id), which the export itself does not apply; a row
missing one of the four is kept. A failed or truncated stream restarts the whole request,
so a partial result is never returned.

`fetch_days` takes project calendar days (Australia/Sydney), as Mixpanel reports and JQL
do. The export's own from_date/to_date are UTC days for this project, so it asks for the
covering UTC days and drops the rows outside. Credentials are mp_events.auth_header().
Stdlib only.
"""
import argparse
import datetime as dt
import gzip
import http.client
import json
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from zoneinfo import ZoneInfo

import mp_events

EXPORT_URL = "https://data.mixpanel.com/api/2.0/export"
PROJECT_TZ = "Australia/Sydney"
CHUNK_DAYS = 14          # one Raw Export request; the API allows 60 an hour
RETRY_WAITS = (60, 120, 240)                        # seconds, broken stream or 5xx
LIMIT_WAITS = (60, 120, 240, 480, 900, 900, 900)    # 429: outlast the hourly limit


class ToolError(RuntimeError):
    pass


def export_rows(params):
    """Stream one Raw Export response (gzip) as event dicts."""
    url = EXPORT_URL + "?" + urllib.parse.urlencode(
        {"project_id": mp_events.PROJECT, "time_in_ms": "true", **params})
    req = urllib.request.Request(url, headers={"Authorization": mp_events.auth_header(),
                                               "Accept-Encoding": "gzip"})
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), mp_events.NoRedirect())
    with opener.open(req, timeout=180) as resp:
        stream = gzip.GzipFile(fileobj=resp) if resp.headers.get("Content-Encoding") == "gzip" else resp
        for line in stream:
            if line.strip():
                yield json.loads(line)
        if getattr(resp, "length", None):
            raise http.client.IncompleteRead(b"", resp.length)


def deduplicated(rows):
    seen = set()   # hashes, so that a chunk of events costs little memory
    for row in rows:
        key = mp_events.four_key(row)
        if key is not None:
            digest = hash(key)
            if digest in seen:
                continue
            seen.add(digest)
        yield row


def fetch(params, fold):
    """fold(deduplicated rows) of one export request."""
    span = f"{params['from_date']}..{params['to_date']}"
    failures = limited = 0
    while True:
        try:
            return fold(deduplicated(export_rows(params)))
        except urllib.error.HTTPError as e:
            error = f"Mixpanel Raw Export HTTP {e.code} for {span}"
            if e.code == 429 and limited < len(LIMIT_WAITS):
                wait, limited = LIMIT_WAITS[limited], limited + 1
            elif e.code >= 500 and failures < len(RETRY_WAITS):
                wait, failures = RETRY_WAITS[failures], failures + 1
            else:
                raise ToolError(error) from None
        except (OSError, EOFError, ValueError, http.client.HTTPException) as e:
            error = f"Mixpanel Raw Export failed ({type(e).__name__}) for {span}"
            if failures == len(RETRY_WAITS):
                raise ToolError(error) from None
            wait, failures = RETRY_WAITS[failures], failures + 1
        except RuntimeError as e:  # Keychain
            raise ToolError(str(e)) from None
        print(f"{error}; retrying in {wait}s", file=sys.stderr, flush=True)
        time.sleep(wait)


def split_days(first, last, size=CHUNK_DAYS):
    """Inclusive (first, last) date runs of at most `size` days."""
    out = []
    while first <= last:
        stop = min(first + dt.timedelta(days=size - 1), last)
        out.append((first, stop))
        first = stop + dt.timedelta(days=1)
    return out


def project_today(now=None):
    """Today in the project time zone."""
    return (now or dt.datetime.now(dt.timezone.utc)).astimezone(ZoneInfo(PROJECT_TZ)).date()


def fetch_chunks(first, last, fold, **request):
    """fetch_days over first..last in CHUNK_DAYS requests: one fold result per chunk.

    A retried request runs its fold again, so a fold builds and returns its own result."""
    for start, stop in split_days(first, last):
        yield fetch_days(start, stop, fold, **request)


def fetch_days(first, last, fold, events=None, where=None, now=None):
    """fold(rows) of the project days first..last (dates, both included), in one request."""
    args = argparse.Namespace(start=first.isoformat(), end=last.isoformat(),
                              timezone=PROJECT_TZ, export_date_zone="UTC")
    start, stop, params = mp_events.get_window(args, now)
    if events:
        params["event"] = json.dumps(list(events))
    if where:
        params["where"] = where
    return fetch(params, lambda rows: fold(r for r in rows if start <= r["properties"]["time"] < stop))
