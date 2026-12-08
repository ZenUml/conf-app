#!/usr/bin/env python3
"""
Run the paywall daily-monitoring Mixpanel queries.

Usage:
    paywall_queries.py daily [--window-days N]
        Run Q1 (paywall_triggered), Q3 (advocacy_message_copied),
        Q4 (macro_save_succeeded, macro_save_failed,
        paywall_continued_editing, macro_create_succeeded) — all
        broken down by client_domain. (Q2/upgrade_modal_shown removed
        2026-05-12: it duplicated paywall_triggered 1:1 in practice.)

    paywall_queries.py per-space <domain> [--window-days N]
        Run Q5 for a SINGLE domain: paywall_triggered, macro_save_succeeded,
        macro_create_succeeded, paywall_continued_editing — filtered to
        <domain>, broken down by confluence_space.

    paywall_queries.py per-space-all --domains D1 D2 ... [--window-days N]
        Run Q5 for ALL listed CSS domains in ONE batch (4 JQL calls instead
        of N×4 segmentation calls). Faster than calling per-space N times.
        Output: {event: {domain: {space: count}}}

    paywall_queries.py ab-metrics [--window-days N]
        A/B analysis: macro_save_succeeded (total + unique), macro_viewed
        (total + unique), paywall_triggered (total) — all by client_domain.
        Replaces the two slow MCP unique-user queries. Default window: 7 days.
        Output keys: macro_save_succeeded, paywall_triggered, macro_viewed,
                     macro_save_succeeded__unique, macro_viewed__unique

Window defaults to last 1 day (except ab-metrics: 7 days). Measurement
defaults to `total` (segmentation API). `--measurement unique` on daily/
per-space uses JQL for true period-unique semantics.

Output is JSON to stdout:
    {"<event_name>": {"<breakdown_value>": <count>, ...}, ...}

Auth: mp_query.py's rules. A Mixpanel service account (MIXPANEL_SA_USER + MIXPANEL_SA_SECRET, environment
or .env.mixpanel) first; the project API secret is a fallback that Mixpanel refuses since 2026-12-02.

Why this exists (read before "improving"): the Mixpanel Insights
filter shape is easy to get wrong (filters: [...] plural vs filter:
{...} singular) — wrong shape silently returns global totals. The
Insights filter shape change burned a previous run badly enough to
warrant a CRITICAL note in the skill. Centralising payload
construction here removes the footgun and saves ~12 hand-built JSON
payloads per daily run.
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

MIXPANEL_SEGMENTATION_URL = "https://mixpanel.com/api/2.0/segmentation/"
MIXPANEL_JQL_URL = "https://mixpanel.com/api/2.0/jql"
PROJECT_ROOT = Path(__file__).resolve().parents[4]  # conf-app project root


sys.path.insert(0, str(PROJECT_ROOT / ".claude/skills/mixpanel/scripts"))
import mp_query  # noqa: E402  (shared Mixpanel credentials: service account first, API secret as fallback)
from sampling_boundary import boundary_note  # noqa: E402


def load_api_secret() -> str:
    try:
        return mp_query.load_api_secret()
    except (FileNotFoundError, RuntimeError) as error:
        sys.exit(f"error: {error}")


def _auth(secret: str) -> tuple[str, dict[str, str]]:
    """(Authorization header, extra request parameters). A service account adds project_id."""
    return mp_query.request_auth(secret)


def _open_with_retry(
    req: urllib.request.Request,
    timeout: int,
    delays: list[float] | None = None,
) -> bytes:
    """Open with exponential backoff on 429.

    Segmentation calls use short delays (default: [2, 5, 12]s).
    JQL calls pass longer delays ([10, 30, 60]s) because the JQL endpoint
    has a stricter per-minute rate limit and callers can exhaust it quickly
    after a heavy daily run.
    """
    if delays is None:
        delays = [2.0, 5.0, 12.0]
    last_err: Exception | None = None
    for attempt, delay in enumerate([0.0, *delays]):
        if delay:
            time.sleep(delay)
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                return resp.read()
        except urllib.error.HTTPError as e:
            if e.code == 429 and attempt < len(delays):
                wait = delays[attempt] if attempt < len(delays) else delays[-1]
                print(
                    f"[rate-limit] 429 on attempt {attempt + 1}/{len(delays) + 1},"
                    f" retrying in {wait:.0f}s …",
                    file=sys.stderr,
                )
                last_err = e
                continue
            if e.code == 429:
                print(
                    "error: Mixpanel API rate limit exhausted (hourly quota)."
                    " Wait ~60 min or run again after the top of the next UTC hour.",
                    file=sys.stderr,
                )
            raise
    assert last_err is not None
    raise last_err


# Mixpanel's segmentation API returns only its top-N `on` buckets by volume when
# `limit` is omitted (default N = 60). Every other bucket is silently absent and
# reads as zero downstream. Observed 2026-09-06: a fleet-wide client_domain
# breakdown came back with exactly 60 domains while MCP Insights returned 209 for
# the same window. Any breakdown query must therefore send an explicit limit that
# comfortably exceeds the fleet (662 Lite tenants at the time). See SKILL.md
# "CORRUPTION GUARD #3".
SEGMENTATION_BUCKET_LIMIT = 5000


def call_segmentation(
    secret: str,
    event: str,
    from_date: str,
    to_date: str,
    on: str | None = None,
    where: str | None = None,
) -> dict[str, int]:
    """Event totals (segmentation type=general) returning {breakdown: count}."""
    params: dict[str, str] = {
        "event": event,
        "from_date": from_date,
        "to_date": to_date,
        "type": "general",
        "unit": "day",
    }
    if on:
        params["on"] = on
        params["limit"] = str(SEGMENTATION_BUCKET_LIMIT)
    if where:
        params["where"] = where
    authorization, auth_params = _auth(secret)
    url = MIXPANEL_SEGMENTATION_URL + "?" + urllib.parse.urlencode({**params, **auth_params})
    req = urllib.request.Request(url, headers={"Authorization": authorization})
    payload = json.loads(_open_with_retry(req, timeout=60).decode())
    values = (payload.get("data") or {}).get("values") or {}
    return {bucket: sum(by_day.values()) for bucket, by_day in values.items()}


# JQL is used for `unique` because the segmentation API's type=unique returns
# *per-day* uniques. Summing those over-counts users active on multiple days,
# which doesn't match what the Insights UI / MCP reports for a multi-day
# window. JQL's groupByUser folds events to one row per user first, then
# groupBy counts users per breakdown — true period-unique semantics.
_JQL_UNIQUE_SCRIPT = """
function main() {
  var script = Events({
    from_date: params.from_date,
    to_date: params.to_date,
    event_selectors: [{event: params.event}]
  });
  if (params.where_domain) {
    script = script.filter(function(ev) {
      return ev.properties.client_domain === params.where_domain;
    });
  }
  return script
    .groupByUser([params.on_property], mixpanel.reducer.null())
    .groupBy(["key.1"], mixpanel.reducer.count());
}
"""

# JQL for per-space-all: groups by (client_domain, confluence_space) in one
# query for a list of domains. Replaces N×4 segmentation calls with 4 JQL
# calls — one per event, all domains in parallel.
_JQL_PER_SPACE_ALL = """
function main() {
  return Events({
    from_date: params.from_date,
    to_date: params.to_date,
    event_selectors: [{event: params.event}]
  })
  .filter(function(ev) {
    return params.domains.indexOf(ev.properties.client_domain) !== -1;
  })
  .groupBy(
    ["properties.client_domain", "properties.confluence_space"],
    mixpanel.reducer.count()
  );
}
"""

# JQL for ab-metrics unique users: true period-unique count per client_domain.
_JQL_UNIQUE_BY_DOMAIN = """
function main() {
  return Events({
    from_date: params.from_date,
    to_date: params.to_date,
    event_selectors: [{event: params.event}]
  })
  .groupByUser(["properties.client_domain"], mixpanel.reducer.null())
  .groupBy(["key.1"], mixpanel.reducer.count());
}
"""


def call_jql_unique(
    secret: str,
    event: str,
    from_date: str,
    to_date: str,
    on_property: str,
    where_domain: str | None = None,
) -> dict[str, int]:
    """True period-unique users per breakdown, via JQL.

    on_property is a dotted JQL path like "properties.client_domain".
    where_domain optionally restricts to one client_domain (for per-space mode).
    """
    params = {
        "from_date": from_date,
        "to_date": to_date,
        "event": event,
        "on_property": on_property,
        "where_domain": where_domain,
    }
    authorization, auth_params = _auth(secret)
    body = urllib.parse.urlencode(
        {"script": _JQL_UNIQUE_SCRIPT, "params": json.dumps(params), **auth_params}
    ).encode()
    req = urllib.request.Request(
        MIXPANEL_JQL_URL,
        data=body,
        headers={
            "Authorization": authorization,
            "Content-Type": "application/x-www-form-urlencoded",
        },
    )
    rows = json.loads(_open_with_retry(req, timeout=120, delays=[10.0, 30.0, 60.0]).decode())
    return {(r["key"][0] if (r["key"] and r["key"][0] is not None) else "<null>"): r["value"] for r in rows}


def call_jql_unique_by_domain(
    secret: str,
    event: str,
    from_date: str,
    to_date: str,
) -> dict[str, int]:
    """True period-unique users per client_domain, no domain filter.
    Used by ab-metrics for global unique-user breakdown.
    """
    params = {"from_date": from_date, "to_date": to_date, "event": event}
    authorization, auth_params = _auth(secret)
    body = urllib.parse.urlencode(
        {"script": _JQL_UNIQUE_BY_DOMAIN, "params": json.dumps(params), **auth_params}
    ).encode()
    req = urllib.request.Request(
        MIXPANEL_JQL_URL,
        data=body,
        headers={
            "Authorization": authorization,
            "Content-Type": "application/x-www-form-urlencoded",
        },
    )
    rows = json.loads(_open_with_retry(req, timeout=120, delays=[10.0, 30.0, 60.0]).decode())
    return {(r["key"][0] if (r["key"] and r["key"][0] is not None) else "<null>"): r["value"] for r in rows}


def call_jql_per_space_all(
    secret: str,
    event: str,
    from_date: str,
    to_date: str,
    domains: list[str],
) -> dict[str, dict[str, int]]:
    """Event totals grouped by (client_domain, confluence_space) for a list of
    domains in a single JQL call. Returns {domain: {space: count}}.
    """
    params = {
        "from_date": from_date,
        "to_date": to_date,
        "event": event,
        "domains": domains,
    }
    authorization, auth_params = _auth(secret)
    body = urllib.parse.urlencode(
        {"script": _JQL_PER_SPACE_ALL, "params": json.dumps(params), **auth_params}
    ).encode()
    req = urllib.request.Request(
        MIXPANEL_JQL_URL,
        data=body,
        headers={
            "Authorization": authorization,
            "Content-Type": "application/x-www-form-urlencoded",
        },
    )
    rows = json.loads(_open_with_retry(req, timeout=120, delays=[10.0, 30.0, 60.0]).decode())
    result: dict[str, dict[str, int]] = {}
    for r in rows:
        domain = r["key"][0] or "<null>"
        space = r["key"][1] or "<null>"
        result.setdefault(domain, {})[space] = r["value"]
    return result


def call_event(
    secret: str,
    event: str,
    from_date: str,
    to_date: str,
    on_property: str,
    where_domain: str | None = None,
    measurement: str = "total",
) -> dict[str, int]:
    """Dispatch to segmentation (total) or JQL (unique) based on measurement."""
    if measurement == "total":
        on = f'properties["{on_property}"]'
        where = f'properties["client_domain"] == "{where_domain}"' if where_domain else None
        return call_segmentation(secret, event, from_date, to_date, on, where)
    if measurement == "unique":
        return call_jql_unique(
            secret, event, from_date, to_date, f"properties.{on_property}", where_domain
        )
    raise ValueError(f"unknown measurement: {measurement!r}")


def date_range(window_days: int) -> tuple[str, str]:
    # Mixpanel resolves date strings in the PROJECT timezone (US-based),
    # not the local machine's. Using local dt.date.today() from AEST asked
    # for a project-tz day that hadn't started yet, so daily runs returned
    # near-empty data with empty __unique maps (2026-06-03/04/10 incidents).
    # Fix: anchor the window start on the earliest plausible project-tz
    # date (UTC-8) and end on the local date — the span always contains
    # the live project day. window_days=1 therefore covers ~1-2 calendar
    # days (rolling "today, tz-safe"), summed by the callers.
    local_today = dt.date.today()
    project_today = (dt.datetime.now(dt.timezone.utc) - dt.timedelta(hours=8)).date()
    return (
        (project_today - dt.timedelta(days=window_days - 1)).isoformat(),
        local_today.isoformat(),
    )


DAILY_EVENTS = [
    "paywall_triggered",
    "advocacy_message_copied",
    "macro_save_succeeded",
    "macro_save_failed",
    "paywall_continued_editing",
    "macro_create_succeeded",
]

# Subset of DAILY_EVENTS where unique-user counts (in addition to event totals)
# materially change outreach interpretation. Without these, you cannot tell
# "10 distinct users hit the paywall" from "1 user hit it 10 times" — and the
# right outreach action is very different in each case.
DAILY_EVENTS_UNIQUE = [
    "paywall_triggered",
    "advocacy_message_copied",
    "paywall_continued_editing",
    "macro_save_succeeded",
]

PER_SPACE_EVENTS = [
    "paywall_triggered",
    "macro_save_succeeded",
    "macro_create_succeeded",
    "paywall_continued_editing",
]

# Events for A/B analysis. Unique variants run via _JQL_UNIQUE_BY_DOMAIN.
AB_EVENTS_TOTAL = [
    "macro_save_succeeded",
    "paywall_triggered",
    "macro_viewed",
]
AB_EVENTS_UNIQUE = [
    "macro_save_succeeded",  # → macro_save_succeeded__unique (save_users)
    "macro_viewed",          # → macro_viewed__unique (view_users)
]


def run_daily(secret: str, window_days: int) -> dict[str, dict[str, int]]:
    # Always returns BOTH total (event counts) and unique (period-unique users)
    # for the key events. Unique variants use the `__unique` suffix.
    # Rationale: event counts alone hide the difference between "broad-base
    # friction" (many users, few clicks each) and "one frustrated power user
    # repeatedly hitting the wall" — and outreach decisions depend on which.
    from_date, to_date = date_range(window_days)
    work: list[tuple[str, str]] = (
        [(e, "total") for e in DAILY_EVENTS]
        + [(e, "unique") for e in DAILY_EVENTS_UNIQUE]
    )
    results: dict[str, dict[str, int]] = {}
    with ThreadPoolExecutor(max_workers=4) as pool:
        futures = {
            pool.submit(
                call_event, secret, e, from_date, to_date,
                "client_domain", None, m,
            ): (e, m)
            for e, m in work
        }
        for fut in as_completed(futures):
            event, m = futures[fut]
            key = event if m == "total" else f"{event}__unique"
            results[key] = fut.result()
    return results


def run_per_space(
    secret: str, domain: str, window_days: int, measurement: str
) -> dict[str, dict[str, int]]:
    from_date, to_date = date_range(window_days)
    results: dict[str, dict[str, int]] = {}
    with ThreadPoolExecutor(max_workers=4) as pool:
        futures = {
            pool.submit(
                call_event, secret, e, from_date, to_date,
                "confluence_space", domain, measurement,
            ): e
            for e in PER_SPACE_EVENTS
        }
        for fut in as_completed(futures):
            event = futures[fut]
            results[event] = fut.result()
    return results


def run_per_space_all(
    secret: str, domains: list[str], window_days: int
) -> dict[str, dict[str, dict[str, int]]]:
    """Q5 for all domains in one parallel batch using the segmentation API.

    Runs all len(domains) × len(PER_SPACE_EVENTS) segmentation calls inside
    a single ThreadPoolExecutor, so wall time ≈ one slow call instead of
    N sequential batches. Returns {event: {domain: {space: count}}}.

    Uses segmentation API (not JQL) to avoid the JQL per-minute rate limit,
    which is easily exhausted when called right after a heavy daily run.
    """
    from_date, to_date = date_range(window_days)
    results: dict[str, dict[str, dict[str, int]]] = {e: {} for e in PER_SPACE_EVENTS}
    with ThreadPoolExecutor(max_workers=4) as pool:
        futures: dict = {}
        for domain in domains:
            for event in PER_SPACE_EVENTS:
                fut = pool.submit(
                    call_event, secret, event, from_date, to_date,
                    "confluence_space", domain, "total",
                )
                futures[fut] = (event, domain)
        for fut in as_completed(futures):
            event, domain = futures[fut]
            results[event][domain] = fut.result()
    return results


def run_ab_metrics(secret: str, window_days: int) -> dict[str, dict[str, int]]:
    """A/B analysis: saves/views/triggers totals + unique users by client_domain.

    Replaces two MCP unique-user queries with native JQL calls.
    Output keys: macro_save_succeeded, paywall_triggered, macro_viewed,
                 macro_save_succeeded__unique, macro_viewed__unique

    Segmentation (total) calls run in parallel; JQL (unique) calls are staggered
    to avoid rate limiting when called after a heavy daily run.
    """
    from_date, to_date = date_range(window_days)
    results: dict[str, dict[str, int]] = {}

    # Total counts — segmentation API is more permissive; run in parallel
    with ThreadPoolExecutor(max_workers=3) as pool:
        futures: dict = {}
        for event in AB_EVENTS_TOTAL:
            fut = pool.submit(
                call_event, secret, event, from_date, to_date,
                "client_domain", None, "total",
            )
            futures[fut] = event
        for fut in as_completed(futures):
            results[futures[fut]] = fut.result()

    # Unique users via JQL — stagger to avoid rate limiting
    for i, event in enumerate(AB_EVENTS_UNIQUE):
        if i > 0:
            time.sleep(1.5)
        results[f"{event}__unique"] = call_jql_unique_by_domain(secret, event, from_date, to_date)

    return results



def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    sub = parser.add_subparsers(dest="cmd", required=True)

    daily = sub.add_parser("daily", help="Q1–Q4 daily monitoring queries")
    daily.add_argument("--window-days", type=int, default=1)
    # `daily` always returns both event totals and unique-user counts.
    # Unique variants appear in output with the `__unique` suffix.

    per_space = sub.add_parser("per-space", help="Q5 per-space breakdown for one domain")
    per_space.add_argument("domain")
    per_space.add_argument("--window-days", type=int, default=1)
    per_space.add_argument(
        "--measurement", choices=["total", "unique"], default="total",
    )

    per_space_all = sub.add_parser(
        "per-space-all",
        help="Q5 for all listed CSS domains in one batch (faster than N × per-space)",
    )
    per_space_all.add_argument(
        "--domains", nargs="+", required=True,
        metavar="DOMAIN",
        help="CSS customer domain prefixes, e.g. --domains example-one example-two example-three",
    )
    per_space_all.add_argument("--window-days", type=int, default=1)

    ab = sub.add_parser(
        "ab-metrics",
        help="A/B analysis: saves/views (total+unique) + triggers by client_domain",
    )
    ab.add_argument("--window-days", type=int, default=7)

    args = parser.parse_args(argv)
    secret = load_api_secret()

    if args.cmd == "daily":
        out = run_daily(secret, args.window_days)
    elif args.cmd == "per-space":
        out = run_per_space(secret, args.domain, args.window_days, args.measurement)
    elif args.cmd == "per-space-all":
        out = run_per_space_all(secret, args.domains, args.window_days)
    elif args.cmd == "ab-metrics":
        out = run_ab_metrics(secret, args.window_days)
        # macro_viewed totals here are raw rows and __unique counts users; from
        # the December 2026 release both cover only the 10% user cohort.
        frm, to = date_range(args.window_days)
        note = boundary_note(AB_EVENTS_TOTAL + AB_EVENTS_UNIQUE, frm, to)
        if note:
            print(note + " macro_viewed raw counts and users are not comparable across the boundary;"
                  " compare arms only within one side of it.", file=sys.stderr)
    else:
        parser.print_help()
        return 1

    json.dump(out, sys.stdout, indent=2, sort_keys=True)
    sys.stdout.write("\n")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
