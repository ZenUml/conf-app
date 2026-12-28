#!/usr/bin/env python3
"""Paid or trial Full sites must not see Lite limit prompts.

Truth is the live Marketplace licence export for Full, not the exemption list the
app reads. The list (KV `paywall:full-marketplace:v1`, written daily by
workers/first-touch) is checked against that export, so a failed or partial
write shows up even before anyone sees a prompt.

Usage:
    paid_prompts.py                              # last 48 h, live
    paid_prompts.py --from 2026-12-01 --to 2026-12-22   # history (UTC dates, inclusive)

Output (JSON) names real sites: keep it private. Read-only.
Scheduled on its own (see SKILL.md "Paid sites"); watch.py does not call it, so one finding
is never reported by two jobs.
"""
import argparse
import datetime as dt
import json
import os
import re
import subprocess
import sys

import check

HOUR_MS = 3_600_000
PROMPT_EVENTS = ["paywall_banner_shown", "paywall_triggered", "upgrade_modal_shown",
                 "paywall_blocked_edit", "paywall_blocked_create"]
PAID_TYPES = {"COMMERCIAL", "EVALUATION"}  # same rule as fullMarketplaceSnapshot
FULL_ADDON = "com.zenuml.confluence-addon"
SNAPSHOT_KEY = "paywall:full-marketplace:v1"
KV_NAMESPACE = "fe9042cb20994651b0a2ef9e68f9037c"  # production KV_FEATURE_FLAGS (wrangler-prod.toml)
ENV_FILE = os.path.expanduser("~/workspaces/zenuml/conf-app/.env.forge.local")
# A licence has a start date, not a time; one day covers the normal export and refresh delay.
PROMPT_GRACE_H = 24
SNAPSHOT_GRACE_H = 48   # the export lists a licence about a day late, then the daily run picks it up
SNAPSHOT_MAX_AGE_H = 30  # written daily; older means a run was missed
# Lite release that first asks the server before showing a prompt (PR #1663).
FIX_LIVE = dt.datetime(2026, 12, 23, 0, 32, tzinfo=dt.timezone.utc)
FIX_VERSION = (2026, 12, 230936)
STALE_PAGE_DAYS = 7     # open tabs keep running the previous version for a while


class PaidCheckError(Exception):
    pass


def _start_ms(licence):
    day = licence.get("maintenanceStartDate") or ""
    return int(dt.datetime.fromisoformat(day + "T00:00:00+00:00").timestamp() * 1000) if day else 0


def _site(licence):
    return (licence.get("cloudSiteHostname") or "").split(".")[0].lower()


def _is_stale_page(row):
    since_fix = row["t"] - FIX_LIVE.timestamp() * 1000
    if not 0 <= since_fix < STALE_PAGE_DAYS * 24 * HOUR_MS:
        return False
    m = re.match(r"v(\d+)\.(\d+)\.(\d+)", row["p"].get("app_version") or "")
    return bool(m) and tuple(map(int, m.groups())) < FIX_VERSION


def _summary(site, licence, rows):
    return {"site": site, "events": len(rows), "users": len({r["d"] for r in rows}),
            "first": check.iso(min(r["t"] for r in rows)), "last": check.iso(max(r["t"] for r in rows)),
            "license_type": licence["licenseType"], "license_start": licence.get("maintenanceStartDate"),
            "versions": sorted({r["p"].get("app_version") or "(none)" for r in rows})}


def evaluate(licences, rows, snapshot, now):
    """rows: check.fetch_export shape. snapshot: the parsed KV value, or None if unreadable."""
    paid = [l for l in licences if l.get("status") == "active" and l.get("licenseType") in PAID_TYPES]
    if not paid:
        raise PaidCheckError("Marketplace export lists no active Full licence")
    by_site = {_site(l): l for l in paid if _site(l) and not any(x in _site(l) for x in check.INTERNAL)}

    seen, hits, stale = set(), {}, {}
    for r in rows:
        key = (r["n"], r["t"], r["d"])
        site = (r["p"].get("client_domain") or "").lower()
        licence = by_site.get(site)
        if key in seen or licence is None or r["t"] < _start_ms(licence) + PROMPT_GRACE_H * HOUR_MS:
            continue
        seen.add(key)
        (stale if _is_stale_page(r) else hits).setdefault(site, []).append(r)

    now_ms = now.timestamp() * 1000
    problems, missing = [], []
    if snapshot is None:
        problems.append("snapshot_unreadable")
    else:
        if now_ms - snapshot["checkedAt"] > SNAPSHOT_MAX_AGE_H * HOUR_MS:
            problems.append("snapshot_stale")
        listed = {c.lower() for c in snapshot["cloudIds"]}
        missing = [{"site": s, "cloud_id": l["cloudId"], "license_start": l.get("maintenanceStartDate")}
                   for s, l in sorted(by_site.items())
                   if l["cloudId"].lower() not in listed and _start_ms(l) + SNAPSHOT_GRACE_H * HOUR_MS <= now_ms]
    return {
        "licensed_sites": len(by_site),
        "snapshot_age_h": None if snapshot is None else round((now_ms - snapshot["checkedAt"]) / HOUR_MS, 1),
        "sites": [_summary(s, by_site[s], hits[s]) for s in sorted(hits)],
        "stale_page_sites": [_summary(s, by_site[s], stale[s]) for s in sorted(stale)],
        "missing_from_snapshot": missing,
        "problems": problems,
    }


# ---------------------------------------------------------------- sources

def fetch_licences():
    sys.path.insert(0, os.path.join(check.REPO_ROOT, ".claude", "skills", "marketplace", "scripts"))
    import mp_report
    try:
        auth = mp_report._auth_header(*mp_report.load_creds(ENV_FILE))
        return mp_report.export("licenses", auth, addon=FULL_ADDON)
    except (SystemExit, OSError, ValueError) as e:  # mp_report exits on HTTP errors
        raise PaidCheckError(f"Marketplace export failed: {str(e)[:200]}")


def fetch_snapshot():
    cmd = ["npx", "wrangler", "kv", "key", "get", "--remote", "--namespace-id", KV_NAMESPACE, SNAPSHOT_KEY]
    try:
        out = subprocess.run(cmd, capture_output=True, text=True, timeout=120, cwd=check.REPO_ROOT).stdout
        data = json.loads(out[out.index("{"):])
        return data if isinstance(data.get("checkedAt"), int) and isinstance(data.get("cloudIds"), list) else None
    except (OSError, ValueError, subprocess.TimeoutExpired):
        return None


def collect(since_ms, until_ms, now):
    try:
        rows = check.fetch_export(since_ms, until_ms, events=PROMPT_EVENTS)
    except (check.SourceError, OSError, SystemExit) as e:  # check exits without credentials
        raise PaidCheckError(str(e)[:300])
    rows = [r for r in rows if since_ms <= r["t"] < until_ms]
    return evaluate(fetch_licences(), rows, fetch_snapshot(), now)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--hours", type=float, default=48)
    ap.add_argument("--from", dest="since", help="UTC date; needs --to")
    ap.add_argument("--to", dest="until", help="UTC date, inclusive")
    args = ap.parse_args()
    now = dt.datetime.now(dt.timezone.utc)
    until_ms = int(now.timestamp() * 1000)
    since_ms = until_ms - int(args.hours * HOUR_MS)
    if args.since and args.until:
        day = lambda d: int(dt.datetime.fromisoformat(d + "T00:00:00+00:00").timestamp() * 1000)
        since_ms, until_ms = day(args.since), day(args.until) + 24 * HOUR_MS
    try:
        print(json.dumps(collect(since_ms, until_ms, now), indent=2, ensure_ascii=False))
    except PaidCheckError as e:
        raise SystemExit(f"paid prompt check failed: {e}")


if __name__ == "__main__":
    main()
