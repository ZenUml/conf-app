#!/usr/bin/env python3
"""Full's soak check: did Lite's errors grow since the Lite release?

Window: from the Lite release's publishedAt (--since) to now. Baseline: the
same clock window 7 and 14 days earlier for growth, 7..28 days earlier for
new signatures (same weekday and hours, so daily and weekly cycles cancel). Counts Lite (`product_type=lite`)
error events from real tenants, grouped by the error radar's signature and
weighted by 1/sample_rate, exactly as the radar does. Reads Mixpanel Raw
Export (JQL is refused since 2026-12-02) and groups it with soak_aggregate.js,
which reuses the radar's signature.js. Needs `node` on the path.

BLOCK when either is true:
  - all errors together > TOTAL_RATIO x the baseline median and >= TOTAL_MIN_DELTA above it,
    and still so without the one real tenant whose errors repeat the most of what
    it sent in the growth weeks (that tenant's pairs leave the window up to each
    pair's highest growth week, and leave those weeks in full);
  - one signature on >= MIN_TENANTS tenants is new, or spikes by the radar's
    ratio and delta.

A BLOCK gets a second look with one known page's repeat opens counted once: a
page with missing diagrams reports all of them again each time it is opened.
Only missing content (load_custom_content_v2_missing, 404) is treated so, only
on the one page of a real tenant with the most repeats, and only if that page
already reported it in the 28 days before the release. Each different diagram on
it still counts. A growth or spike finding stands only if it is still there; a
new signature always stands. Known gap: a page that already missed content and
gets worse with the release can pass.

Prints one line starting `OK:` or `BLOCK:` (no tenant names) and exits 0 / 1.
Exits 2 when Mixpanel cannot be queried; the caller treats that as BLOCK.
"""
import argparse
import datetime as dt
import hashlib
import json
import os
import re
import shutil
import statistics
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import defaultdict

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "../../error-radar/scripts"))
import radar  # noqa: E402

BASELINE_WEEKS = 4   # a signature absent from all of these weeks is new
GROWTH_WEEKS = 2     # growth compares with these most recent weeks only: Lite's
                     # error volume fell week on week in 2026-11 (sampling, fixes),
                     # so older weeks would hide a return to the old level
TOTAL_RATIO = 1.5
TOTAL_MIN_DELTA = 100
# Per signature, stricter than the radar's daily thresholds: an 8-hour window is
# small, and a backtest of 13 Lite releases (2026-11-19..25) with the radar's
# NEW_MIN_TENANTS=2 blocked 9 of them, mostly on one tenant's network errors.
# A release-wide regression shows up on several tenants.
MIN_TENANTS = 3
NEW_MIN_EVENTS = 20
MAX_LISTED = 5


def parse_time(s):
    return dt.datetime.fromisoformat(s.replace("Z", "+00:00")).astimezone(dt.timezone.utc)


def windows(since, now):
    """[(start_ms, end_ms)]: index 0 is the soak window, 1..N the weeks before it."""
    out = []
    for week in range(BASELINE_WEEKS + 1):
        shift = dt.timedelta(weeks=week)
        out.append((int((since - shift).timestamp() * 1000), int((now - shift).timestamp() * 1000)))
    return out


def export(first_day, last_day, where, retries=4):
    """Open a Raw Export stream (JSON lines) of [first_day, last_day], filtered by `where`.

    JQL answers 403 for both service accounts since 2026-12-02; the error radar
    reads Raw Export too (same URL, auth and error prefilter).
    """
    from_date, to_date = first_day.isoformat(), last_day.isoformat()
    for attempt in range(retries):
        q = urllib.parse.urlencode({"project_id": radar.PROJECT_ID, "from_date": from_date,
                                    "to_date": to_date, "where": where})
        req = urllib.request.Request(radar.EXPORT_URL + "?" + q)
        req.add_header("Authorization", radar.auth_header())
        try:
            return urllib.request.urlopen(req, timeout=600)
        except urllib.error.HTTPError as e:
            msg = e.read().decode(errors="replace")
            today = re.search(r"today=(\d{4}-\d{2}-\d{2})", msg)
            if e.code == 400 and today and attempt < retries - 1:
                to_date = today.group(1)  # the padding ran past the project's today
                continue
            if e.code == 429 and attempt < retries - 1:
                time.sleep(60 * (attempt + 1))
                continue
            raise RuntimeError(f"Export HTTP {e.code}: {msg[:300]}") from None
    raise RuntimeError("Export retries exhausted")


def fetch_rows(variant, wins):
    """Rows keyed [window, signature, tenant] -> {sum, count[, repeat]}, built by soak_aggregate.js."""
    first = dt.datetime.fromtimestamp(wins[-1][0] / 1000, dt.timezone.utc).date() - dt.timedelta(days=1)
    last = dt.datetime.fromtimestamp(wins[0][1] / 1000, dt.timezone.utc).date() + dt.timedelta(days=1)
    where = f'({radar.EXPORT_WHERE}) and properties["product_type"] == {json.dumps(variant)}'
    opts = json.dumps({"variant": variant, "internal": radar.INTERNAL_DOMAINS,
                       "noTenant": sorted(radar.NO_TENANT), "windows": wins})
    stream = export(first, last, where)
    proc = subprocess.Popen(["node", os.path.join(HERE, "soak_aggregate.js"), opts],
                            stdin=subprocess.PIPE, stdout=subprocess.PIPE)
    try:
        with stream:
            shutil.copyfileobj(stream, proc.stdin)
    finally:
        proc.stdin.close()
    with proc.stdout:
        out = proc.stdout.read()
    if proc.wait() != 0:
        raise RuntimeError(f"soak_aggregate.js exited {proc.returncode}")
    return json.loads(out)


def aggregate(rows):
    """-> total[(win, sig)], raw[(win, sig)], tenants[(win, sig)] = set of real tenants."""
    total, raw, tenants = defaultdict(float), defaultdict(float), defaultdict(set)
    for row in rows:
        win, sig, tenant = row["key"]
        value = row["value"]
        total[(win, sig)] += value["sum"]
        raw[(win, sig)] += value["count"]
        if tenant not in radar.NO_TENANT:
            tenants[(win, sig)].add(tenant)
    return total, raw, tenants


def over_limit(total, base_totals):
    median = statistics.median(base_totals)
    return total > TOTAL_RATIO * max(median, 1.0) and total - median >= TOTAL_MIN_DELTA


def without_repeats(rows):
    """The same rows with the known page's repeat opens counted once."""
    out = []
    for row in rows:
        value, repeat = row["value"], row["value"].get("repeat", {"sum": 0, "count": 0})
        out.append({"key": row["key"], "value": {"sum": value["sum"] - repeat["sum"], "count": value["count"] - repeat["count"]}})
    return out


def decide(rows):
    """(blocked, summary, findings) for rows keyed [window, signature, tenant]."""
    findings, summary = judge(rows)
    if findings and any("repeat" in row["value"] for row in rows):
        once, once_summary = judge(without_repeats(rows))
        findings = {kind: text for kind, text in findings.items() if kind[0] == "new" or kind in once}
        summary += f"; with one page's repeat opens counted once: {once_summary}"
    return bool(findings), summary, list(findings.values())


def judge(rows):
    """({(kind, signature): text}, summary): every rule applied once to these rows."""
    total, raw, tenants = aggregate(rows)
    weeks = range(1, GROWTH_WEEKS + 1)
    now_total = sum(n for (w, _), n in total.items() if w == 0)
    base_totals = [sum(n for (w, _), n in total.items() if w == week) for week in weeks]
    base_median = statistics.median(base_totals)
    exempt = ""
    findings = {}
    if over_limit(now_total, base_totals):
        # One real tenant re-sending what it already sent is not a release
        # regression (2026-12-09: one site's repeated 404 burst lifted the total
        # from ~145 to 443). Judge the window again without that tenant's known
        # pairs: each pair leaves the window up to its highest growth week (the same
        # recent weeks the baseline uses, not older highs), and leaves those weeks in full. Only the one tenant with the most such
        # volume; (none) and unknown_atlassian_domain stand for many sites.
        pair = defaultdict(float)
        for row in rows:
            pair[tuple(row["key"])] += row["value"]["sum"]
        known = defaultdict(float)
        for (w, sig, tenant), n in pair.items():
            if w == 0 and tenant not in radar.NO_TENANT:
                known[(tenant, sig)] = min(n, max(pair.get((week, sig, tenant), 0.0) for week in weeks))
        by_tenant = defaultdict(float)
        for (tenant, _), n in known.items():
            by_tenant[tenant] += n
        top = max(by_tenant, key=by_tenant.get, default=None)
        mine = [sig for (tenant, sig) in known if tenant == top]
        without = [base - sum(pair.get((week, sig, top), 0.0) for sig in mine) for week, base in zip(weeks, base_totals)]
        if over_limit(now_total - by_tenant.get(top, 0.0), without):
            findings[("total", "")] = f"all errors {now_total:.0f} vs median {base_median:.0f}"
        else:
            exempt = f"; without one tenant's known errors ({hashlib.sha1(top.encode()).hexdigest()[:6]}): {now_total - by_tenant[top]:.0f} vs median {statistics.median(without):.0f}"

    for sig in sorted({s for (w, s) in total if w == 0}, key=lambda s: -total[(0, s)]):
        count, received, n_tenants = total[(0, sig)], raw[(0, sig)], len(tenants[(0, sig)])
        history = [total.get((week, sig), 0.0) for week in weeks]
        if not any(total.get((week, sig)) for week in range(1, BASELINE_WEEKS + 1)):
            if received >= radar.NEW_MIN_RAW and n_tenants >= MIN_TENANTS and count >= NEW_MIN_EVENTS:
                findings[("new", sig)] = f"new `{sig}` {count:.0f} events, {n_tenants} tenants"
            continue
        median = statistics.median(history)
        if (received >= radar.MIN_RAW and n_tenants >= MIN_TENANTS and count > radar.SPIKE_RATIO * max(median, 1.0)
                and count - median >= radar.SPIKE_MIN_DELTA):
            findings[("spike", sig)] = f"spike `{sig}` {count:.0f} vs median {median:.0f}, {n_tenants} tenants"

    summary = f"{now_total:.0f} errors in the soak window, baseline median {base_median:.0f} (weeks: {', '.join(f'{n:.0f}' for n in base_totals)}){exempt}"
    return findings, summary


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--since", required=True, help="soak start, ISO 8601 (the Lite release's publishedAt)")
    ap.add_argument("--now", help="soak end, ISO 8601 (default: now)")
    ap.add_argument("--variant", default="lite", help="product_type to check (default: lite)")
    ap.add_argument("--input", help="read rows ([window, signature, tenant] -> {sum, count}) from this file instead of querying")
    args = ap.parse_args(argv)
    since = parse_time(args.since)
    now = parse_time(args.now) if args.now else dt.datetime.now(dt.timezone.utc)

    try:
        if args.input:
            with open(args.input) as f:
                rows = json.load(f)
        else:
            rows = fetch_rows(args.variant, windows(since, now))
    except (Exception, SystemExit) as e:  # noqa: BLE001 - any failure means "not checked"
        print(f"BLOCK: {args.variant} error check could not query Mixpanel: {e}")
        return 2

    hours = (now - since).total_seconds() / 3600
    blocked, summary, findings = decide(rows)
    if blocked:
        listed = "; ".join(findings[:MAX_LISTED]) + (f"; +{len(findings) - MAX_LISTED} more" if len(findings) > MAX_LISTED else "")
        print(f"BLOCK: {args.variant} errors grew during the {hours:.1f} h soak: {listed}. {summary}")
        return 1
    print(f"OK: no {args.variant} error growth in the {hours:.1f} h soak; {summary}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
