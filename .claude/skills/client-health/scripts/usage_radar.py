#!/usr/bin/env python3
"""Client usage radar: flag large weekly usage changes at the biggest client sites.

One run looks at one complete week (Monday to Sunday, UTC; default: the last
one) and compares each site's weekly distinct people with the median of its 4
weeks before, for two metrics:

  viewers  people who viewed a diagram            (macro_viewed)
  savers   people who created or edited a diagram (macro_create_succeeded, macro_save_succeeded)

A shared swing (holidays, an outage) is discounted: a site must also move that
much against the other sites' trend. The run is stateless; a change that
already alerted in the 3 weeks before is listed as ongoing unless it got much worse.

Usage:
    usage_radar.py                             # last complete week, print the Slack text
    usage_radar.py --week 2026-12-07 --post    # post to $SLACK_USAGE_RADAR_WEBHOOK
    usage_radar.py --backtest 6                # the last 6 complete weeks, one block each
    usage_radar.py --save-data d.json          # keep the weekly counts (no user ids)
    usage_radar.py --input d.json --backtest 6

Output names real clients. Never write it to the public repo, a public issue or
a CI log; --quiet prints a client-free summary for CI.
"""

import argparse
import datetime as dt
import http.client
import json
import os
import re
import statistics
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import defaultdict

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, "../../error-radar/scripts"))
import radar  # noqa: E402
from editor_share import PLACEHOLDER_IDS, is_internal  # noqa: E402

METRIC_EVENTS = {
    "viewers": ["macro_viewed"],
    "savers": ["macro_create_succeeded", "macro_save_succeeded"],
}
EVENT_METRIC = {e: m for m, events in METRIC_EVENTS.items() for e in events}
BOARD_URL = "https://mixpanel.com/project/3373228/app/boards#id=11582139"

BASELINE_WEEKS = 4
SUPPRESS_WEEKS = 3
# Tuned on 2026-09-14..12-13, see SKILL.md. min_base: the 4-week median that
# makes a site big enough to judge; min_delta: people gained or lost.
RULES = {
    "viewers": {"min_base": 30, "min_delta": 15, "ratio": 0.5},
    "savers": {"min_base": 10, "min_delta": 5, "ratio": 0.5},
}
FLEET_WARN = 0.3         # a fleet-wide move this large gets its own warning
WORSE_RATIO = 0.5        # an ongoing drop re-alerts when it halves again
MOVED_MIN_SHARE = 0.5    # share of a new host's people who came from this site that suggests a rename
MAX_SHOWN = 20
# Seconds Raw Export may stay silent before the attempt is retried. A healthy
# 13-week export starts streaming within seconds; on 2026-12-21 one sent no
# status line for 600 s and the run died with no retry.
READ_TIMEOUT = 240


# --------------------------------------------------------------------------
# Mixpanel
# --------------------------------------------------------------------------

def monday(day):
    return day - dt.timedelta(days=day.weekday())


def site_of(props):
    """The client's subdomain, or None for internal, missing and placeholder sites."""
    site = str(props.get("client_domain") or "").strip().lower().removesuffix(".atlassian.net")
    if not site or site in ("undefined", "null") or site.startswith("unknown"):
        return None
    if is_internal(site) or any(d in site for d in radar.INTERNAL_DOMAINS):
        return None
    return site


def collect(lines, first_week, last_week):
    """Export lines -> people[metric][site][week] = set of account ids."""
    people = {m: defaultdict(lambda: defaultdict(set)) for m in METRIC_EVENTS}
    for line in lines:
        if not line.strip():
            continue
        event = json.loads(line)
        metric, props = EVENT_METRIC.get(event.get("event")), event["properties"]
        user = str(props.get("distinct_id") or "").strip()
        site = site_of(props)
        if not metric or not site or user.lower() in PLACEHOLDER_IDS:
            continue
        week = monday(dt.datetime.fromtimestamp(props["time"], dt.timezone.utc).date())
        if first_week <= week <= last_week:
            people[metric][site][week].add(user)
    return people


def fetch(first_week, last_week, retries=4):
    """Raw Export of the metric events (JQL is refused for both service accounts)."""
    # Project-timezone day boundaries differ from UTC; pad and re-bucket by UTC.
    from_date = (first_week - dt.timedelta(days=1)).isoformat()
    to_date = (last_week + dt.timedelta(days=7)).isoformat()
    for attempt in range(retries):
        q = urllib.parse.urlencode({"project_id": radar.PROJECT_ID, "from_date": from_date,
                                    "to_date": to_date, "event": json.dumps(list(EVENT_METRIC))})
        req = urllib.request.Request(radar.EXPORT_URL + "?" + q)
        req.add_header("Authorization", radar.auth_header())
        try:
            with urllib.request.urlopen(req, timeout=READ_TIMEOUT) as resp:
                return collect(resp, first_week, last_week)
        except urllib.error.HTTPError as e:
            msg = e.read().decode(errors="replace")
            today = re.search(r"today=(\d{4}-\d{2}-\d{2})", msg)
            if attempt < retries - 1:
                if e.code == 400 and today:
                    to_date = today.group(1)  # the padding ran past the project's today
                    continue
                if e.code == 429:
                    time.sleep(60 * (attempt + 1))
                    continue
            raise RuntimeError(f"Export HTTP {e.code}: {msg[:300]}") from None
        except (TimeoutError, ConnectionError, urllib.error.URLError, http.client.HTTPException) as e:
            # A stalled or dropped export: start it again from scratch.
            if attempt == retries - 1:
                raise RuntimeError(f"Export failed {retries} times, last: {type(e).__name__}: {e}") from None
            wait = 30 * (attempt + 1)
            print(f"Export attempt {attempt + 1} failed ({type(e).__name__}), retrying in {wait}s", file=sys.stderr)
            time.sleep(wait)
    raise RuntimeError("Export retries exhausted")


def count(people):
    """people -> counts[metric][site][week] = distinct people."""
    return {m: {s: {w: len(u) for w, u in weeks.items()} for s, weeks in sites.items()}
            for m, sites in people.items()}


def load_counts(path):
    with open(path) as f:
        raw = json.load(f)
    return {m: {s: {dt.date.fromisoformat(w): n for w, n in weeks.items()} for s, weeks in raw.get(m, {}).items()}
            for m in METRIC_EVENTS}


def save_counts(path, counts):
    with open(path, "w") as f:
        json.dump({m: {s: {w.isoformat(): n for w, n in weeks.items()} for s, weeks in sites.items()}
                   for m, sites in counts.items()}, f)


# --------------------------------------------------------------------------
# Detection
# --------------------------------------------------------------------------

def baseline_weeks(week):
    return [week - dt.timedelta(weeks=i) for i in range(1, BASELINE_WEEKS + 1)]


def totals(sites, week):
    """(people this week, 4-week median) summed over all sites."""
    per_week = [sum(weeks.get(w, 0) for weeks in sites.values()) for w in [week] + baseline_weeks(week)]
    return per_week[0], statistics.median(per_week[1:])


def changes(counts, week):
    """{(metric, site): change} for every rule met in `week`, before suppression."""
    out = {}
    for metric, rule in RULES.items():
        sites = counts[metric]
        fleet = [sum(weeks.get(w, 0) for weeks in sites.values()) for w in [week] + baseline_weeks(week)]
        for site, weeks in sites.items():
            now = weeks.get(week, 0)
            history = [weeks.get(w, 0) for w in baseline_weeks(week)]
            base = statistics.median(history)
            if base < rule["min_base"]:
                continue
            # The other sites' trend, so a big site does not excuse its own drop.
            rest_base = statistics.median(f - h for f, h in zip(fleet[1:], history))
            trend = (fleet[0] - now) / rest_base if rest_base else 1.0
            low, high = base * min(1.0, trend), base * max(1.0, trend)
            if now <= low * (1 - rule["ratio"]) and low - now >= rule["min_delta"]:
                direction = "down"
            elif now >= high * (1 + rule["ratio"]) and now - high >= rule["min_delta"]:
                direction = "up"
            else:
                continue
            out[(metric, site)] = {"metric": metric, "site": site, "direction": direction,
                                   "now": now, "base": base, "change": now / base - 1}
    return out


def detect(counts, week):
    """(new alerts, ongoing changes) for `week`, largest loss or gain first."""
    earlier = defaultdict(list)
    for back in range(1, SUPPRESS_WEEKS + 1):
        for key, c in changes(counts, week - dt.timedelta(weeks=back)).items():
            earlier[key + (c["direction"],)].append(c)
    fresh, ongoing = [], []
    for key, c in changes(counts, week).items():
        seen = earlier.get(key + (c["direction"],))
        if not seen:
            fresh.append(c)
            continue
        worst = min(s["now"] for s in seen)
        if c["direction"] == "down" and worst > 0 and c["now"] <= worst * WORSE_RATIO:
            fresh.append(c)
        else:
            # Once a drop enters its own baseline the median shrinks; show the original level.
            ongoing.append({**c, "base": max(s["base"] for s in seen) if c["direction"] == "down" else seen[-1]["base"]})
    order = lambda c: -abs(c["now"] - c["base"])  # noqa: E731
    return sorted(fresh, key=order), sorted(ongoing, key=order)


def moved_to(people, site, week):
    """Another host where most of this site's earlier viewers appear now, else None (a rename)."""
    viewers = people["viewers"]
    before = set().union(*(viewers[site].get(w, set()) for w in baseline_weeks(week))) if site in viewers else set()
    best = None
    for other, weeks in viewers.items():
        if other == site or any(weeks.get(w) for w in baseline_weeks(week)[1:]):
            continue  # an established site is not the new name of this one
        now = weeks.get(week, set())
        share = len(before & now) / len(now) if now else 0
        if len(before & now) >= 5 and share >= MOVED_MIN_SHARE and (best is None or len(before & now) > best[1]):
            best = (other, len(before & now))
    return best[0] if best else None


# --------------------------------------------------------------------------
# Rendering
# --------------------------------------------------------------------------

def line(c):
    return f"*{c['site']}* {c['metric']} {c['base']:g} → {c['now']} ({c['now'] / c['base'] - 1:+.0%})"


def fleet_change(counts, week):
    now, base = totals(counts["viewers"], week)
    return now, base, (now / base - 1 if base else 0.0)


def render(counts, week, people=None):
    fresh, ongoing = detect(counts, week)
    now, _, change = fleet_change(counts, week)
    end = week + dt.timedelta(days=6)
    out = [f"*Client usage radar — week {week.isoformat()} to {end.isoformat()} (UTC)* · {len(fresh)} new change(s)",
           f"All clients: {now:,} weekly viewers ({change:+.0%} against the 4-week median)"]
    if abs(change) >= FLEET_WARN:
        out.append(":warning: Usage moved across all clients: holidays, an outage or a tracking change. "
                   "Single-client alerts are discounted by this trend.")
    if not fresh:
        out.append("No big client changed sharply this week.")
    for c in fresh[:MAX_SHOWN]:
        icon = ":small_red_triangle_down:" if c["direction"] == "down" else ":chart_with_upwards_trend:"
        text = f"{icon} {line(c)}"
        if c["direction"] == "down":
            host = moved_to(people, c["site"], week) if people else None
            if host:
                text += f" · probably renamed to *{host}*"
            elif c["now"] == 0:
                text += " · check for an uninstall or a site rename"
        out.append(text)
    if len(fresh) > MAX_SHOWN:
        out.append(f"…and {len(fresh) - MAX_SHOWN} more")
    if ongoing:
        out.append("Ongoing, already reported: " + "; ".join(line(c) for c in ongoing[:MAX_SHOWN]))
    out.append(f"People per week against the median of the 4 weeks before. <{BOARD_URL}|Client Usage board>")
    return "\n".join(out)


def summary(counts, week):
    """One client-free line for public logs."""
    fresh, ongoing = detect(counts, week)
    now, _, change = fleet_change(counts, week)
    kinds = ", ".join(f"{m} {d}={sum(c['metric'] == m and c['direction'] == d for c in fresh)}"
                      for m in RULES for d in ("down", "up"))
    return (f"usage radar {week.isoformat()}: {len(fresh)} new ({kinds}), {len(ongoing)} ongoing, "
            f"{now} viewers in total ({change:+.0%})")


# --------------------------------------------------------------------------
# CLI
# --------------------------------------------------------------------------

def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--week", type=dt.date.fromisoformat, help="any day of the week to examine (default: last complete week)")
    ap.add_argument("--backtest", type=int, metavar="N", help="report the last N weeks up to --week; never posts")
    ap.add_argument("--input", help="read weekly counts from this file instead of Mixpanel")
    ap.add_argument("--save-data", help="write the weekly counts here (contains client names)")
    ap.add_argument("--post", action="store_true", help="post to $SLACK_USAGE_RADAR_WEBHOOK")
    ap.add_argument("--quiet", action="store_true", help="print only a client-free summary (for CI logs)")
    args = ap.parse_args(argv)

    last_complete = monday(dt.datetime.now(dt.timezone.utc).date()) - dt.timedelta(weeks=1)
    week = monday(args.week) if args.week else last_complete
    if week > last_complete:
        ap.error(f"the week of {week} is not complete yet")
    if args.backtest and args.post:
        ap.error("--backtest never posts")
    url = os.environ.get("SLACK_USAGE_RADAR_WEBHOOK")
    if args.post and not url:
        print("SLACK_USAGE_RADAR_WEBHOOK is not set; nothing posted", file=sys.stderr)
        return 2

    weeks = [week - dt.timedelta(weeks=i) for i in reversed(range(args.backtest or 1))]
    people = None
    if args.input:
        counts = load_counts(args.input)
    else:
        people = fetch(weeks[0] - dt.timedelta(weeks=BASELINE_WEEKS + SUPPRESS_WEEKS), week)
        counts = count(people)
    if args.save_data:
        save_counts(args.save_data, counts)
    if not totals(counts["viewers"], week)[0]:
        # An empty export would otherwise report every client as gone.
        raise SystemExit(f"No viewers at all in the week of {week}: the Mixpanel read failed or tracking stopped.")

    for w in weeks:
        print(summary(counts, w) if args.quiet else render(counts, w, people) + "\n")
    if args.post:
        radar.post_webhook(url, render(counts, week, people))
        print("posted to Slack", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
