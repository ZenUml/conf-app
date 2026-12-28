#!/usr/bin/env python3
"""Month-end projection of billable Mixpanel events against the plan allowance.

Usage (from the conf-app root, so .env.mixpanel is found):
    python3 mp_quota.py                         # current project month
    python3 mp_quota.py --event title_draft_requested
    python3 mp_quota.py --month 2026-12 --cap 1000000 --top 20 --json

Billable = every event whose name does not start with `$` (see
docs/ops/mixpanel-quota-check.md). The numbers are an estimate from event data;
the exact counter is Settings > Org > Plan Details & Billing > Data Usage.

Daily totals come from the Query API (events/names, then events in batches), in
Australia/Sydney calendar days. events/names covers only the last 31 days, so an
older month is refused. Credentials are those of mp_events.auth_header().
`--event` also reads that one event from Raw Export, deduplicated.

The projection uses the mean of the last `--window` complete days, split by
weekday and weekend, because weekend volume is about a fifth of a weekday's.
Today is partial and replaced by a full day of its type; every day of a past
month counts as received. Whether the billing period boundary and deduplication
match these counts is not verified, so Data Usage decides an overage.
"""

import argparse
import calendar
import datetime as dt
import json
import math
import sys
import time
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import ProxyHandler, Request, build_opener
from zoneinfo import ZoneInfo

import mp_events
import mp_export
from sampling_boundary import weight

OVERAGE_USD_PER_1000 = 0.28
QUERY_URL = "https://mixpanel.com/api/query/"
NAMES_LIMIT = 10_000     # events/names returns at most this many; reaching it means truncation
NAMES_DAYS = 31          # events/names covers only the last 31 days
BATCH = 100              # events accepts at most 100 names (HTTP 400 above it)
HOURLY_REQUESTS = 200    # Query API: 60 a minute, 200 an hour
PACE_S = 1.0
CAVEAT = (f"Days are {mp_export.PROJECT_TZ} calendar days, counted through the Query API. Whether the "
          "billing period boundary and deduplication match is not verified: this is an estimate, "
          "and Data Usage decides whether the allowance is exceeded.")


def is_weekend(day):
    return day.weekday() >= 5


def project(daily, month_end, window=7, today=None):
    """Project the month total from complete daily counts.

    daily: {date: billable count}. The newest day is partial when it is `today` or
    later (or when `today` is not given); every day of a past month is complete.
    Returns a dict with the pieces of the estimate.
    """
    days = sorted(daily)
    partial = days[-1] if days and (today is None or days[-1] >= today) else None
    complete = days[:-1] if partial else days
    if not complete:
        raise ValueError("need at least one complete day")
    recent = complete[-window:]

    def mean(want_weekend):
        pool = [daily[d] for d in recent if is_weekend(d) == want_weekend]
        if not pool:  # no such day in the window: fall back to the whole month
            pool = [daily[d] for d in complete if is_weekend(d) == want_weekend]
        return sum(pool) / len(pool) if pool else None

    weekday_mean, weekend_mean = mean(False), mean(True)
    # A month with no complete weekend (or weekday) yet borrows the other rate.
    if weekday_mean is None:
        weekday_mean = weekend_mean
    if weekend_mean is None:
        weekend_mean = weekday_mean

    used = sum(daily[d] for d in complete)
    first_open = partial or complete[-1] + dt.timedelta(days=1)
    remaining = [first_open + dt.timedelta(days=i) for i in range((month_end - first_open).days + 1)]
    rest = sum(weekend_mean if is_weekend(d) else weekday_mean for d in remaining)
    return {
        "used_complete_days": used,
        "last_complete_day": complete[-1].isoformat(),
        "weekday_mean": round(weekday_mean),
        "weekend_mean": round(weekend_mean),
        "remaining_weekdays": sum(1 for d in remaining if not is_weekend(d)),
        "remaining_weekend_days": sum(1 for d in remaining if is_weekend(d)),
        "projected_total": round(used + rest),
    }


def project_today(now=None):
    """Today in the project time zone, which is how the API dates its days."""
    return (now or dt.datetime.now(dt.timezone.utc)).astimezone(ZoneInfo(mp_export.PROJECT_TZ)).date()


def month_range(month, today):
    """(first, last) project days of the month that have data by today."""
    start = month.replace(day=1)
    if start > today:
        raise RuntimeError(f"{start:%Y-%m} has not started yet.")
    if (today - start).days >= NAMES_DAYS:
        raise RuntimeError(f"Event names cover only the last {NAMES_DAYS} days, so {start:%Y-%m} "
                           "would be incomplete. Use Settings > Data Usage for that month.")
    return start, min(today, start.replace(day=calendar.monthrange(start.year, start.month)[1]))


def query(opener, header, path, **params):
    url = QUERY_URL + path + "?" + urlencode({"project_id": mp_events.PROJECT, **params})
    try:
        with opener.open(Request(url, headers={"Authorization": header}), timeout=180) as response:
            return json.load(response)
    except HTTPError as e:
        body = " ".join(e.read().decode(errors="replace").split())[:300] if e.fp else ""
        raise RuntimeError(f"Mixpanel {path} HTTP {e.code}: {body}") from None


def fetch(month, today):
    """[(project day, event name, count)] for every billable event and every day of the month.

    Any failed or incomplete response raises: a total is never computed from part of the data.
    """
    start, end = month_range(month, today)
    days = [start + dt.timedelta(n) for n in range((end - start).days + 1)]
    header = mp_events.auth_header()
    opener = build_opener(ProxyHandler({}), mp_events.NoRedirect())
    names = query(opener, header, "events/names", type="general", limit=NAMES_LIMIT)
    if len(names) >= NAMES_LIMIT:
        raise RuntimeError(f"events/names returned {len(names)} names, its limit of {NAMES_LIMIT}; "
                           "the list may be truncated.")
    names = [n for n in names if not n.startswith("$")]
    if 1 + math.ceil(len(names) / BATCH) > HOURLY_REQUESTS:
        raise RuntimeError(f"{len(names)} events need more than {HOURLY_REQUESTS} requests an hour.")
    rows = []
    for at in range(0, len(names), BATCH):
        batch = names[at:at + BATCH]
        time.sleep(PACE_S)
        values = query(opener, header, "events", event=json.dumps(batch), type="general", unit="day",
                       from_date=start, to_date=end)["data"]["values"]
        absent = [n for n in batch if n not in values or any(str(d) not in values[n] for d in days)]
        if absent:
            raise RuntimeError(f"Mixpanel did not return every day of {len(absent)} of {len(batch)} "
                               "requested events.")
        rows.extend((d, n, values[n][str(d)]) for n in batch for d in days)
    return rows


def focus_counts(event, first, last):
    """{project day: (events received, count / sample_rate)} from deduplicated raw rows."""
    zone = ZoneInfo(mp_export.PROJECT_TZ)

    def fold(rows):
        out = {}
        for row in rows:
            props = row["properties"]
            day = dt.datetime.fromtimestamp(props["time"] / 1000, zone).date()
            count, extrapolated = out.get(day, (0, 0.0))
            out[day] = (count + 1, extrapolated + weight(props))
        return out

    counts = mp_export.fetch_days(first, last, fold, events=[event])
    return {day: (count, round(extrapolated)) for day, (count, extrapolated) in counts.items()}


def main():
    p = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    p.add_argument("--month", help="YYYY-MM (default: current project month)")
    p.add_argument("--cap", type=int, default=1_000_000, help="monthly allowance (default 1,000,000)")
    p.add_argument("--top", type=int, default=15, help="top events to list (default 15)")
    p.add_argument("--window", type=int, default=7, help="complete days used for the run rate (default 7)")
    p.add_argument("--event", help="also show this event per day: raw count and count / sample_rate")
    p.add_argument("--json", action="store_true", help="print JSON instead of tables")
    a = p.parse_args()

    today = project_today()
    month = dt.date.fromisoformat(a.month + "-01") if a.month else today.replace(day=1)
    month_end = dt.date(month.year, month.month, calendar.monthrange(month.year, month.month)[1])
    rows = fetch(month, today)

    daily, by_event = {}, {}
    for day, name, count in rows:
        daily[day] = daily.get(day, 0) + count
    focus = focus_counts(a.event, *month_range(month, today)) if a.event else {}
    days = sorted(daily)
    complete = [day for day in days if day < today]
    recent = set(complete[-a.window:])
    for day, name, count in rows:
        if day in recent and count:
            by_event[name] = by_event.get(name, 0) + count
    recent_total = sum(by_event.values()) or 1
    top = sorted(by_event.items(), key=lambda kv: -kv[1])[: a.top]

    est = project(daily, month_end, a.window, today)
    over = est["projected_total"] - a.cap
    est.update(cap=a.cap, over_by=over, overage_usd=round(max(over, 0) / 1000 * OVERAGE_USD_PER_1000, 2))

    if a.json:
        print(json.dumps({
            "note": CAVEAT,
            "estimate": est,
            "daily": {d.isoformat(): daily[d] for d in days},
            "top_events_recent_window": top,
            "event": {d.isoformat(): v for d, v in sorted(focus.items())},
        }, indent=2))
        return

    partial_note = " Newest day is partial." if days[-1] >= today else ""
    print(f"Billable events, {month:%Y-%m} (names not starting with $).{partial_note}")
    print(CAVEAT)
    for d in days:
        extra = ""
        if a.event:
            raw, ext = focus.get(d, (0, 0))
            extra = f"   {a.event}: {raw:>7,} raw  {ext:>7,} / sample_rate"
        print(f"  {d} {d:%a} {daily[d]:>9,}{extra}")
    print()
    print(f"Used to {est['last_complete_day']}: {est['used_complete_days']:,} ({est['used_complete_days'] / a.cap:.0%} of {a.cap:,})")
    print(f"Run rate (last {a.window} complete days): weekday {est['weekday_mean']:,}, weekend {est['weekend_mean']:,}")
    print(f"Remaining: {est['remaining_weekdays']} weekdays, {est['remaining_weekend_days']} weekend days (a partial day counts in full)")
    verdict = f"OVER by {over:,} (about ${est['overage_usd']})" if over > 0 else f"under by {-over:,}"
    print(f"Projected month total: {est['projected_total']:,} -> {verdict}")
    print()
    print(f"Top events, last {a.window} complete days:")
    for name, count in top:
        print(f"  {count:>9,}  {count / recent_total:>5.1%}  {name}")


if __name__ == "__main__":
    try:
        main()
    except Exception as e:  # keep the secret out of tracebacks
        print(f"mp_quota: {type(e).__name__}: {e}", file=sys.stderr)
        sys.exit(1)
