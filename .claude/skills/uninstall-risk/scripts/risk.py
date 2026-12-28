#!/usr/bin/env python3
"""Lite sites whose licence is no longer active but the app is still installed.

Atlassian uninstalls such a site about 60 days after the licence end date
(maintenanceEndDate); see ../SKILL.md for the evidence and its limits.

    python3 .claude/skills/uninstall-risk/scripts/risk.py [--json] [--state PATH] [--no-usage]

Sources, all read-only:
  Forge     - a fresh `forge-installs/scripts/check.py lite` run (or --snapshot FILE)
  licences  - the marketplace skill's SQLite snapshot (run `mp_report.py sync` first)
  usage     - one Mixpanel Raw Export of macro_viewed + view_macro for all listed sites (skip with --no-usage)
  state     - private/operations/uninstall-risk/state.json in this checkout (names tenants;
              never in the public repo). UNINSTALL_RISK_STATE or --state overrides.

Exit codes: 0 ok, 2 a required source failed (nothing written).
"""
import argparse
import datetime as dt
import http.client
import json
import os
import sqlite3
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
SKILLS = HERE.parents[1]
REPO_ROOT = HERE.parents[3]
sys.path.insert(0, str(HERE))
import risk_core as core  # noqa: E402

CHECK_PY = SKILLS / "forge-installs/scripts/check.py"
MP_REPORT_DIR = SKILLS / "marketplace/scripts"
MP_QUERY_DIR = SKILLS / "mixpanel/scripts"
EXPORT_URL = "https://data.mixpanel.com/api/2.0/export"
USAGE_SINCE = "2026-04-18"          # macro_viewed/view_macro naming starts here
STATE_ENV = "UNINSTALL_RISK_STATE"


class SourceError(Exception):
    """A required source failed; the run stops without writing state."""


# ---------------------------------------------------------------- Forge

def _load_mod(name, directory):
    sys.path.insert(0, str(directory))
    try:
        return __import__(name)
    finally:
        sys.path.remove(str(directory))


def load_snapshot_file(path):
    """A forge-installs snapshot ({queried_at, rows}) or a bare install-list array."""
    check = _load_mod("check", CHECK_PY.parent)
    data = json.loads(Path(path).read_text())
    if isinstance(data, dict):
        if data.get("read_status") != "ok" or data.get("product") not in (None, "lite"):
            raise SourceError(f"{path}: not a successful Lite snapshot")
    else:
        data = {"rows": data}
    try:
        rows = check.parse_installations(json.dumps(data.get("rows")))
    except ValueError as exc:
        raise SourceError(f"{path}: {exc}") from exc
    return {"rows": rows, "queried_at": data.get("queried_at"), "path": str(path), "fresh": False,
            "count_checked": check.count_checked(data)}


def fresh_snapshot():
    """Run forge-installs for Lite now. Never falls back to an older cached snapshot."""
    try:
        res = subprocess.run([sys.executable, str(CHECK_PY), "lite"], capture_output=True,
                             text=True, timeout=600)
        result = json.loads(res.stdout)["results"][0]
    except (OSError, subprocess.TimeoutExpired, ValueError, KeyError, IndexError) as exc:
        raise SourceError(f"forge-installs check.py lite did not run: {exc}") from exc
    if res.returncode or result.get("read_status") not in ("ok", "empty"):
        last = result.get("last_snapshot")
        hint = f" Last snapshot: {last['queried_at']}{'' if last['count_checked'] else ', not count-checked'}, " \
               f"{last['source_ref']} (pass it with --snapshot only if a stale install list is acceptable)." if last else ""
        raise SourceError(f"Forge install read failed. {result.get('reason', res.stderr[-300:])}.{hint}")
    snap = load_snapshot_file(result["source_ref"])
    snap["fresh"] = True
    return snap


# ---------------------------------------------------------------- Marketplace

def default_db():
    return MP_REPORT_DIR / "marketplace.db"


def load_licences(db_path):
    """All licence rows + sync time from the marketplace snapshot. Missing or incomplete
    snapshot is a SourceError (sqlite3.connect would silently create an empty file)."""
    db_path = Path(db_path)
    if not db_path.is_file():
        raise SourceError(f"no Marketplace snapshot at {db_path}; run "
                          ".claude/skills/marketplace/scripts/mp_report.py sync (or pass --db)")
    con = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
    try:
        try:
            synced_at = con.execute("SELECT synced_at FROM sync_meta ORDER BY synced_at DESC "
                                    "LIMIT 1").fetchone()
        except sqlite3.DatabaseError as exc:
            raise SourceError(f"{db_path}: incomplete snapshot ({exc}); run mp_report.py sync") from exc
        if not synced_at:
            raise SourceError(f"{db_path}: incomplete snapshot; run mp_report.py sync")
        rows = [json.loads(r[0]) for r in
                con.execute("SELECT raw FROM licenses WHERE addonKey = ?", (core.LITE_ADDON,))]
    finally:
        con.close()
    return rows, synced_at[0]


# ---------------------------------------------------------------- Mixpanel

def fetch_export(hosts, since, until, auth, opener=urllib.request.urlopen, sleep=time.sleep,
                 retries=4, backoff=60):
    """One Raw Export body for all the sites. Retries 429 with linear back-off; anything else
    raises, as does a response that cannot show where it ends (a cut one would look complete)."""
    header, extra = auth
    params = {"from_date": since, "to_date": until, "where": core.export_where(hosts),
              "event": json.dumps(list(core.USAGE_EVENTS)), **extra}
    req = urllib.request.Request(EXPORT_URL + "?" + urllib.parse.urlencode(params),
                                 headers={"Authorization": header, "Accept": "text/plain"})
    for attempt in range(retries):
        try:
            with opener(req, timeout=600) as resp:
                if not resp.chunked and resp.length is None:
                    raise ValueError("response has no Content-Length and is not chunked")
                return resp.read().decode()
        except urllib.error.HTTPError as exc:
            if exc.code == 429 and attempt < retries - 1:
                sleep(backoff * (attempt + 1))
                continue
            raise
    raise RuntimeError("unreachable")


def fetch_usage(hosts, since, today, auth, opener=urllib.request.urlopen, sleep=time.sleep):
    """{host: usage counts} from one export, or an 'unknown' record for every host.
    Never a zero for a failed read."""
    if not hosts:
        return {}
    if auth is None:
        return {h: core.unknown_usage("no Mixpanel credentials") for h in hosts}
    sent = 0

    def counted(req, timeout):
        nonlocal sent
        sent += 1
        return opener(req, timeout=timeout)

    try:
        body = fetch_export(hosts, since, today.isoformat(), auth, opener=counted, sleep=sleep)
        usage, outcome = core.usage_by_site(core.parse_export(body), hosts, today), "ok"
    except (urllib.error.URLError, http.client.HTTPException, OSError, ValueError, KeyError, TypeError,
            OverflowError) as exc:
        outcome = f"HTTP {exc.code}" if isinstance(exc, urllib.error.HTTPError) \
            else f"{type(exc).__name__}: {exc}"[:200]
        usage = {h: core.unknown_usage(outcome) for h in hosts}
    print(f"uninstall-risk: Mixpanel usage: {sent} export request{'' if sent == 1 else 's'}, {outcome}",
          file=sys.stderr, flush=True)
    return usage


def mixpanel_auth():
    """(header, extra) via the mixpanel skill, or (None, reason)."""
    try:
        return _load_mod("mp_query", MP_QUERY_DIR).request_auth(), None
    except (RuntimeError, FileNotFoundError, OSError) as exc:
        return None, str(exc)


# ---------------------------------------------------------------- state

def default_state_path():
    if os.environ.get(STATE_ENV):
        return Path(os.environ[STATE_ENV])
    return REPO_ROOT / "private/operations/uninstall-risk/state.json"


def read_state(path):
    if not path.exists():
        return {}
    return json.loads(path.read_text())


def write_state(path, state):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(state, indent=1, sort_keys=True) + "\n")
    tmp.replace(path)


# ---------------------------------------------------------------- report

def build_report(snapshot, licences, synced_at, today, prev_state, usage_for=None):
    installed = core.installed_production_sites(snapshot["rows"])
    at_risk, unknown, active = core.classify(installed, licences, today)
    if usage_for:
        usage = usage_for([s["site"] for s in at_risk + unknown])
        for s in at_risk + unknown:
            s["usage"] = usage[s["site"]]
    for s in at_risk:
        s["follow_up"] = core.follow_up(s)
    at_risk.sort(key=core.sort_key)
    unknown.sort(key=core.sort_key)
    changes, sites = core.diff_state(prev_state, at_risk, unknown, active, installed, today)
    report = {
        "today": today.isoformat(),
        "sources": {"forge_snapshot": snapshot["path"], "forge_queried_at": snapshot["queried_at"],
                    "forge_fresh": snapshot["fresh"], "forge_count_checked": snapshot["count_checked"],
                    "marketplace_synced_at": synced_at,
                    "usage": "skipped" if not usage_for else f"Mixpanel Raw Export {USAGE_SINCE}..{today}"},
        "counts": {"installed_production": len(installed), "active": len(active),
                   "at_risk": len(at_risk), "licence_unknown": len(unknown),
                   "follow_up": sum(s["follow_up"] == "yes" for s in at_risk)},
        "rule": f"predicted uninstall = licence end + {core.UNINSTALL_AFTER_DAYS} days (inferred)",
        "at_risk": at_risk,
        "licence_unknown": unknown,
        "changes": changes,
        "first_run": not prev_state,
    }
    state = {"updated": today.isoformat(), "forge_queried_at": snapshot["queried_at"], "sites": sites}
    return report, state


def _u(site, key):
    usage = site.get("usage")
    if not usage:
        return "-"
    if usage.get("status") != "ok":
        return "unknown"
    v = usage.get(key)
    return "none" if v is None else str(v)


def render_text(r):
    out = []
    s = r["sources"]
    out.append(f"# Lite uninstall risk ({r['today']})")
    out.append(f"Forge snapshot {s['forge_queried_at']}{'' if s['forge_fresh'] else ' (given file, not refreshed)'}"
               f"{'' if s['forge_count_checked'] else ' (not count-checked: it may miss installed sites)'}; "
               f"Marketplace sync {s['marketplace_synced_at']}; usage: {s['usage']}.")
    out.append(f"Rule: {r['rule']}.")
    c = r["counts"]
    out.append(f"Installed (production) {c['installed_production']}; active {c['active']}; "
               f"at risk {c['at_risk']}; licence unknown {c['licence_unknown']}; suggest follow-up {c['follow_up']}.")
    out.append("")
    out.append("| site | seats | licence end | predicted uninstall | days left | viewers 30d | viewers all "
               "| diagrams | spaces | last view | follow-up |")
    out.append("|---|---|---|---|---|---|---|---|---|---|---|")
    for x in r["at_risk"]:
        out.append(f"| {x['site']} | {x['seats'] if x['seats'] is not None else 'unknown'} "
                   f"| {x['licence_end'] or 'unknown'} | {x['predicted_uninstall'] or 'unknown'} "
                   f"| {x['days_left'] if x['days_left'] is not None else 'unknown'} "
                   f"| {_u(x, 'viewers_30d')} | {_u(x, 'viewers_all')} | {_u(x, 'diagrams')} "
                   f"| {_u(x, 'spaces')} | {_u(x, 'last_view')} | {x['follow_up']} |")
    out.append("")
    out.append(f"## Licence unknown (installed, no Lite licence row): {len(r['licence_unknown'])}")
    for x in r["licence_unknown"]:
        out.append(f"- {x['site']} (viewers 30d: {_u(x, 'viewers_30d')})")
    out.append("")
    ch = r["changes"]
    out.append("## Changes since last run" + (" (first run: every site is new)" if r["first_run"] else ""))
    if not core.has_changes(ch):
        out.append("none")
    for x in ch["newly_at_risk"]:
        out.append(f"- new: {x['site']} ({x['kind']}{', within ' + str(x['tier']) + ' days' if x['tier'] else ''})")
    for x in ch["tier"]:
        out.append(f"- within {x['tier']} days for the first time: {x['site']} ({x['days_left']} left)")
    for x in ch["removed"]:
        out.append(f"- removed (uninstalled): {x['site']} (licence end {x['licence_end']}, "
                   f"predicted {x['predicted_uninstall']})")
    for x in ch["back_to_active"]:
        out.append(f"- back to active: {x['site']}")
    for x in ch["licence_known"]:
        out.append(f"- licence row appeared: {x}")
    return "\n".join(out)


# ---------------------------------------------------------------- main

def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--json", action="store_true", help="machine-readable output")
    ap.add_argument("--state", type=Path, default=None, help="state file (default: private/operations/...)")
    ap.add_argument("--no-save", action="store_true", help="compare with state but do not update it")
    ap.add_argument("--no-usage", action="store_true", help="skip Mixpanel")
    ap.add_argument("--snapshot", type=Path, help="use this Forge snapshot instead of a fresh read")
    ap.add_argument("--db", type=Path, default=None, help="marketplace SQLite (default: marketplace skill)")
    ap.add_argument("--today", type=dt.date.fromisoformat, default=None, help="YYYY-MM-DD (default: UTC today)")
    ap.add_argument("--usage-since", default=USAGE_SINCE)
    args = ap.parse_args(argv)
    today = args.today or dt.datetime.now(dt.timezone.utc).date()
    state_path = args.state or default_state_path()

    try:
        if not args.no_save and not state_path.parent.parent.exists():
            raise SourceError(f"state directory parent {state_path.parent.parent} is missing (private submodule "
                              f"not checked out?). Run from the main checkout, set {STATE_ENV}, pass --state, "
                              "or use --no-save.")
        snapshot = load_snapshot_file(args.snapshot) if args.snapshot else fresh_snapshot()
        licences, synced_at = load_licences(args.db or default_db())
        prev = read_state(state_path)
        if prev.get("forge_queried_at") and snapshot["queried_at"] and \
                snapshot["queried_at"] < prev["forge_queried_at"]:
            raise SourceError(f"snapshot {snapshot['queried_at']} is older than the one the state was built "
                              f"from ({prev['forge_queried_at']}); refusing to diff against it")
    except SourceError as exc:
        print(f"uninstall-risk: {exc}", file=sys.stderr)
        return 2

    usage_for = None
    if not args.no_usage:
        auth, why = mixpanel_auth()
        if auth is None:
            print(f"uninstall-risk: Mixpanel usage unknown: {why}", file=sys.stderr)

        def usage_for(hosts):
            return fetch_usage(hosts, args.usage_since, today, auth)

    report, state = build_report(snapshot, licences, synced_at, today, prev, usage_for)
    report["sources"]["state"] = str(state_path)
    if not args.no_save:
        write_state(state_path, state)
    print(json.dumps(report, indent=1, ensure_ascii=False) if args.json else render_text(report))
    return 0


if __name__ == "__main__":
    sys.exit(main())
