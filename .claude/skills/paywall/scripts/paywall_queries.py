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
        Run Q5 for ALL listed CSS domains in ONE batch (one Raw Export
        request instead of N). Faster than calling per-space N times.
        Output: {event: {domain: {space: count}}}

    paywall_queries.py ab-metrics [--window-days N]
        A/B analysis: macro_save_succeeded (total + unique), macro_viewed
        (total + unique), paywall_triggered (total) — all by client_domain.
        Replaces the two slow MCP unique-user queries. Default window: 7 days.
        Output keys: macro_save_succeeded, paywall_triggered, macro_viewed,
                     macro_save_succeeded__unique, macro_viewed__unique

Window defaults to last 1 day (except ab-metrics: 7 days), in Mixpanel project
days (Australia/Sydney). `daily` and `per-space-all` always count events;
`per-space --measurement unique` counts period-unique users.

Output is JSON to stdout:
    {"<event_name>": {"<breakdown_value>": <count>, ...}, ...}

Every command reads Raw Export (mixpanel/scripts/mp_export.py) and counts
locally: totals are deduplicated event rows (not weighted by sample_rate),
uniques are distinct_id values over the whole window, and no bucket is
truncated. Credentials: the Keychain Service Account `SA_Local_Query`; on the
Mac run with /opt/homebrew/bin/python3. Other hosts use
mp_events.required_credentials().
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import sys
from collections import Counter, defaultdict
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parents[4]  # conf-app project root


sys.path.insert(0, str(PROJECT_ROOT / ".claude/skills/mixpanel/scripts"))
import mp_export  # noqa: E402  (shared Raw Export reader)
from sampling_boundary import boundary_note  # noqa: E402


def date_range(window_days: int) -> tuple[str, str]:
    # Mixpanel resolves date strings in the PROJECT timezone (Australia/Sydney),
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

# Events for A/B analysis.
AB_EVENTS_TOTAL = [
    "macro_save_succeeded",
    "paywall_triggered",
    "macro_viewed",
]
AB_EVENTS_UNIQUE = [
    "macro_save_succeeded",  # → macro_save_succeeded__unique (save_users)
    "macro_viewed",          # → macro_viewed__unique (view_users)
]


def aggregate(events, window_days: int, key_property: str, domains: list[str] | None = None):
    """One pass over the window's events. Returns (totals, users), both keyed by
    (event, client_domain, key_property value); `users` holds distinct_id sets."""
    first, last = (dt.date.fromisoformat(d) for d in date_range(window_days))
    where = " or ".join(f'properties["client_domain"] == {json.dumps(d)}' for d in domains or []) or None
    totals: Counter = Counter()
    users: defaultdict = defaultdict(set)

    def fold(rows):
        found_totals, found_users = Counter(), defaultdict(set)
        for row in rows:
            props = row["properties"]
            if domains and props.get("client_domain") not in domains:
                continue
            key = (row["event"], props.get("client_domain"), props.get(key_property))
            found_totals[key] += 1
            found_users[key].add(props.get("distinct_id"))
        return found_totals, found_users

    for start, stop in mp_export.split_days(first, last):
        chunk_totals, chunk_users = mp_export.fetch_days(start, stop, fold, events=events, where=where)
        totals.update(chunk_totals)
        for key, ids in chunk_users.items():
            users[key] |= ids
    return totals, users


def _label(value, missing: str) -> str:
    # The bucket names of a missing property are the ones consumers already know:
    # "undefined" for totals (segmentation), "<null>" for uniques (JQL).
    return missing if value is None else value


def total_counts(totals, event: str) -> dict[str, int]:
    out: Counter = Counter()
    for (name, _, value), n in totals.items():
        if name == event:
            out[_label(value, "undefined")] += n
    return dict(out)


def unique_counts(users, event: str) -> dict[str, int]:
    merged: defaultdict = defaultdict(set)
    for (name, _, value), ids in users.items():
        if name == event:
            merged[_label(value, "<null>")] |= ids
    return {bucket: len(ids) for bucket, ids in merged.items()}


def run_daily(window_days: int) -> dict[str, dict[str, int]]:
    # Always returns BOTH total (event counts) and unique (period-unique users)
    # for the key events. Unique variants use the `__unique` suffix.
    # Rationale: event counts alone hide the difference between "broad-base
    # friction" (many users, few clicks each) and "one frustrated power user
    # repeatedly hitting the wall" — and outreach decisions depend on which.
    totals, users = aggregate(DAILY_EVENTS, window_days, "client_domain")
    results = {e: total_counts(totals, e) for e in DAILY_EVENTS}
    results.update({f"{e}__unique": unique_counts(users, e) for e in DAILY_EVENTS_UNIQUE})
    return results


def run_per_space(domain: str, window_days: int, measurement: str) -> dict[str, dict[str, int]]:
    totals, users = aggregate(PER_SPACE_EVENTS, window_days, "confluence_space", [domain])
    if measurement == "unique":
        return {e: unique_counts(users, e) for e in PER_SPACE_EVENTS}
    return {e: total_counts(totals, e) for e in PER_SPACE_EVENTS}


def run_per_space_all(domains: list[str], window_days: int) -> dict[str, dict[str, dict[str, int]]]:
    """Q5 for all domains from one export. Returns {event: {domain: {space: count}}}."""
    totals, _ = aggregate(PER_SPACE_EVENTS, window_days, "confluence_space", domains)
    results = {e: {d: {} for d in domains} for e in PER_SPACE_EVENTS}
    for (event, domain, space), n in totals.items():
        bucket = results[event][domain]
        space = _label(space, "undefined")
        bucket[space] = bucket.get(space, 0) + n
    return results


def run_ab_metrics(window_days: int) -> dict[str, dict[str, int]]:
    """A/B analysis: saves/views/triggers totals + unique users by client_domain."""
    totals, users = aggregate(AB_EVENTS_TOTAL, window_days, "client_domain")
    results = {e: total_counts(totals, e) for e in AB_EVENTS_TOTAL}
    results.update({f"{e}__unique": unique_counts(users, e) for e in AB_EVENTS_UNIQUE})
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

    try:
        return _run(args, parser)
    except mp_export.ToolError as error:
        sys.exit(f"error: {error}")


def _run(args, parser) -> int:
    if args.cmd == "daily":
        out = run_daily(args.window_days)
    elif args.cmd == "per-space":
        out = run_per_space(args.domain, args.window_days, args.measurement)
    elif args.cmd == "per-space-all":
        out = run_per_space_all(args.domains, args.window_days)
    elif args.cmd == "ab-metrics":
        out = run_ab_metrics(args.window_days)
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
