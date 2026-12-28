#!/usr/bin/env python3
"""G1 team-share outcome: share-strip sites that got a second saver within N days.

For each customer site whose first `team_share_prompt_shown` falls in the window,
check whether any OTHER Atlassian account saved a diagram on that site
(`macro_create_succeeded` or `macro_save_succeeded`) within N days after it.
Compares sites where someone copied (`team_share_copied`) against the rest.

Prints aggregates only, never site names. Events come from Raw Export
(mp_export.py: deduplicated, project days in Australia/Sydney).

Usage (from the conf-app root):
    python3 .claude/skills/mixpanel/scripts/team_share_outcome.py [--since 2026-11-28] [--days 30]

Sites whose window has not closed yet are counted as "open" and kept out of the rate.
"""

import argparse
import datetime as dt
import os
import re
import sys

sys.path.insert(0, os.path.dirname(__file__))
import mp_export  # noqa: E402

BASELINE = ["zenuml", "whimet", "full-stg", "lite-stg", "lite-dev", "lite-prod",
            "dia-stg", "asyncapi-stg", "diagramly", "danshuitaihejie"]
PRIVATE = "private/operations/internal-analytics-domain-exclusions.md"


def internal_markers():
    markers = list(BASELINE)
    if os.path.exists(PRIVATE):
        with open(PRIVATE) as f:
            section = f.read().split("## Confirmed internal tenants", 1)[-1].split("##", 1)[0]
        markers += re.findall(r"`([a-z0-9-]+)`", section)
    else:
        print(f"warning: {PRIVATE} missing; using public baseline only", file=sys.stderr)
    return markers


EVENTS = ["team_share_prompt_shown", "team_share_copied",
          "macro_create_succeeded", "macro_save_succeeded"]
SAVES = EVENTS[2:]


def site_result(events, window_ms):
    """(shown time, copied, second saver) of one site's (name, time, user) events, or None."""
    events = sorted(events, key=lambda x: x[1])
    shown = next((x for x in events if x[0] == "team_share_prompt_shown"), None)
    if not shown:
        return None
    _, at, owner = shown
    copied = any(name == "team_share_copied" and t >= at for name, t, _ in events)
    second = any(name in SAVES and at < t <= at + window_ms and user not in (owner, "unknown_user_account_id")
                 for name, t, user in events)
    return at, copied, second


def outcome(since, days, now=None):
    now = now or dt.datetime.now(dt.timezone.utc)
    first, last = dt.date.fromisoformat(since), mp_export.project_today(now)
    internal = internal_markers()

    def fold(rows):
        out = []
        for row in rows:
            p = row["properties"]
            domain = p.get("client_domain")
            if not domain or domain.startswith("unknown") or any(m in domain for m in internal):
                continue
            out.append((domain, row["event"], p["time"], p.get("distinct_id")))
        return out

    sites = {}
    for chunk in mp_export.fetch_chunks(first, last, fold, events=EVENTS):
        for domain, *event in chunk:
            sites.setdefault(domain, []).append(event)

    window_ms = days * 86_400_000
    cutoff = now.timestamp() * 1000 - window_ms
    groups = {name: {"closed": 0, "second": 0, "open": 0, "open_second": 0} for name in ("copied", "not copied")}
    shown_at = []
    for events in sites.values():
        result = site_result(events, window_ms)
        if not result:
            continue
        at, copied, second = result
        shown_at.append(at)
        group = groups["copied" if copied else "not copied"]
        closed = at <= cutoff
        group["closed" if closed else "open"] += 1
        group["second" if closed else "open_second"] += second
    day = lambda ms: mp_export.project_today(dt.datetime.fromtimestamp(ms / 1000, dt.timezone.utc)).isoformat()
    return {"groups": groups,
            "first_prompt_days": (day(min(shown_at)), day(max(shown_at))) if shown_at else None,
            "read_days": (first.isoformat(), last.isoformat())}


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--since", default="2026-11-28")
    p.add_argument("--days", type=int, default=30)
    a = p.parse_args()
    try:
        result = outcome(a.since, a.days)
    except mp_export.ToolError as error:
        sys.exit(f"error: {error}")
    groups = result["groups"]
    total = {key: sum(g[key] for g in groups.values()) for key in ("closed", "second", "open", "open_second")}
    shown = total["closed"] + total["open"]
    print(f"window: first prompt since {a.since}, second saver within {a.days} days")
    print(f"events read: {result['read_days'][0]} .. {result['read_days'][1]} (Australia/Sydney days)")
    if result["first_prompt_days"]:
        print("first prompts: {} .. {}".format(*result["first_prompt_days"]))
    print(f"sites with a first prompt: {shown}; with a second saver so far: {total['second'] + total['open_second']}")
    print(f"{'group':<12}{'closed':>8}{'2nd saver':>11}{'rate':>8}{'open':>7}{'2nd so far':>12}")
    for name, g in [*groups.items(), ("all", total)]:
        rate = f"{g['second'] / g['closed']:.0%}" if g["closed"] else "-"
        print(f"{name:<12}{g['closed']:>8}{g['second']:>11}{rate:>8}{g['open']:>7}{g['open_second']:>12}")


if __name__ == "__main__":
    main()
