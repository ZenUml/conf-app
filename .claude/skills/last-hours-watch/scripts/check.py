#!/usr/bin/env python3
"""last-hours-watch: compare Conf App error signatures in a lookback window with known_errors.json.

Same events as the Mixpanel "Last hours" board (project 3373228, board 11235796):
its "Error Events (hourly)" report plus viewer_load_failed (the board's
"Viewer load failures" link). Internal sites and other products are excluded.

Usage:
    check.py                 # last 24 h
    check.py --hours 6
    check.py --hours 168 --all        # also print every signature's stats
    check.py --save-raw raw.json      # keep the raw rows (names tenants; keep private)
    check.py --input raw.json --hours 24 --now 2026-12-04T12:00:00Z   # offline

Output (stdout, JSON):
    {generated_at, window_hours, window_from, totals, new_unknown, known_spiking, known_ok}

Online source: Mixpanel Raw Export API. Offline runs use rows supplied with --input.
Read-only. Auth: MIXPANEL_SA_USER + MIXPANEL_SA_SECRET from the environment,
else from ~/workspaces/zenuml/conf-app/.env.mixpanel.

Data (known_errors.json, state.json) names real tenants and lives in the private submodule:
<repo root>/private/operations/last-hours-watch, where the repo root is the checkout that holds
this script (not the cwd). LAST_HOURS_WATCH_DATA overrides the directory.
"""

import argparse
import base64
import datetime as dt
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import defaultdict

HERE = os.path.dirname(os.path.abspath(__file__))
# scripts -> last-hours-watch -> skills -> .claude -> repo root
REPO_ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(HERE))))
DATA_ENV = "LAST_HOURS_WATCH_DATA"
PROJECT_ID = 3373228
EXPORT_URL = "https://data.mixpanel.com/api/2.0/export"
ENV_FILES = [os.path.expanduser("~/workspaces/zenuml/conf-app/.env.mixpanel"), ".env.mixpanel"]

# The board's "Error Events (hourly)" report (bookmark 90479608) + viewer_load_failed.
EVENTS = [
    "save_failed", "update_custom_content_error", "save_existence_check_failed",
    "load_macro", "load_custom_content", "render_failed",
    "customcontent_orphan_observed", "load_custom_content_v2_missing",
    "attachment_upload_failed", "viewer_load_failed",
]
CONF_APP_PRODUCTS = {"lite", "full", "diagramly", "asyncapi"}
# Contains-match on client_domain (the task's list; `zenuml` also covers zenuml-stg/-connect).
INTERNAL = ["zenuml", "whimet", "full-stg", "lite-stg", "lite-dev", "dia-stg", "diagramly", "d4c-forge"]

SPIKE_RATIO = 3.0       # window rate > 3x catalog baseline
SPIKE_MIN_EVENTS = 5    # and at least this many (weighted) events in the window
SPIKE_MIN_RAW = 3       # and at least this many events actually received
NEW_MIN_RAW = 1         # any unknown signature is reported




def data_dir():
    """Directory holding known_errors.json and state.json. Exits with a clear message if absent."""
    d = os.environ.get(DATA_ENV) or os.path.join(REPO_ROOT, "private", "operations", "last-hours-watch")
    if not os.path.isfile(os.path.join(d, "known_errors.json")):
        raise SystemExit(
            f"last-hours-watch data not found: {os.path.join(d, 'known_errors.json')}\n"
            "It lives in the private submodule. Run `git submodule update --init private` in this checkout, "
            f"run the script from the main checkout, or set {DATA_ENV} to the data directory.")
    return d


# ---------------------------------------------------------------- signature

def _norm(s, limit=60):
    if s is None:
        return "-"
    s = str(s)
    s = re.sub(r"https?://\S+", "<url>", s)
    s = re.sub(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}", "<uuid>", s, flags=re.I)
    s = re.sub(r"\d+", "<n>", s)
    s = re.sub(r"\s+", " ", s).strip()
    return (s[:limit] or "-")


def _f(v):
    return "-" if v is None or v == "" else str(v)


def viewer_failure_kind(reason):
    r = str(reason or "")
    if not r:
        return "-"
    if r.startswith("Parse error") or "Syntax error" in r or r.startswith("Lexical error"):
        return "diagram_syntax_error"
    if "dynamically imported module" in r or "requested module" in r or "Importing a module script failed" in r:
        return "chunk_load_failed"
    # Raw browser text from older releases, and the fixed text from
    # src/utils/mermaid/moduleFailure.ts. The minified variable name changes per build.
    if "has no initialize()" in r or re.match(r"\w{1,3}\.initialize is not a function", r):
        return "mermaid_no_initialize"
    if "layout module has no render()" in r or re.match(r"\w{1,3}\.render is not a function", r):
        return "mermaid_layout_no_render"
    return _norm(r, 50)


def signature(name, p):
    """Event name + the fields that say which failure it is. Stable across ids and numbers."""
    if name == "attachment_upload_failed":
        return " | ".join([name, _f(p.get("error_name")), _f(p.get("http_status")), _f(p.get("confluence_error_class"))])
    if name == "load_custom_content_v2_missing":
        return " | ".join([name, _f(p.get("load_status")), _f(p.get("http_status"))])
    if name == "customcontent_orphan_observed":
        return " | ".join([name, _f(p.get("direct_fetch_status")), _f(p.get("recoverable"))])
    if name == "viewer_load_failed":
        return " | ".join([name, _f(p.get("macro_type")), _f(p.get("failure_stage")), viewer_failure_kind(p.get("failure_reason"))])
    if name == "save_failed":
        return " | ".join([name, _f(p.get("http_status")), _f(p.get("error_shape")) if p.get("error_shape") else _norm(p.get("error_message"), 40)])
    return " | ".join([name, _norm(p.get("event_label"), 60), _f(p.get("http_status"))])


def in_scope(p):
    cd = p.get("client_domain") or ""
    if any(x in cd for x in INTERNAL):
        return False
    pt = p.get("product_type")
    if pt:
        return pt in CONF_APP_PRODUCTS
    return not p.get("product")  # untagged conf-app backend events; other products set `product`


def weight(p):
    try:
        r = float(p.get("sample_rate"))
        return 1.0 / r if 0 < r <= 1 else 1.0
    except (TypeError, ValueError):
        return 1.0


# ---------------------------------------------------------------- Mixpanel

def _env(key):
    if os.environ.get(key):
        return os.environ[key]
    for path in ENV_FILES:
        if os.path.exists(path):
            with open(path) as f:
                for line in f:
                    if line.startswith(key + "="):
                        return line.strip().split("=", 1)[1].strip().strip('"').strip("'")
    return None


class SourceError(Exception):
    pass


def _auth():
    user, secret = _env("MIXPANEL_SA_USER"), _env("MIXPANEL_SA_SECRET")
    if not (user and secret):
        raise SystemExit("Mixpanel service account not found (MIXPANEL_SA_USER / MIXPANEL_SA_SECRET).")
    return "Basic " + base64.b64encode(f"{user}:{secret}".encode()).decode()


def fetch_export(since_ms, until_ms, retries=4, events=None):
    """Fetch rows directly from Mixpanel's Raw Export API."""
    day = lambda ms: dt.datetime.fromtimestamp(ms / 1000, dt.timezone.utc).strftime("%Y-%m-%d")
    to_date = day(until_ms + 86400000)
    for attempt in range(retries):
        q = urllib.parse.urlencode({"project_id": PROJECT_ID, "from_date": day(since_ms - 86400000),
                                    "to_date": to_date, "event": json.dumps(events or EVENTS)})
        req = urllib.request.Request(EXPORT_URL + "?" + q)
        req.add_header("Authorization", _auth())
        try:
            with urllib.request.urlopen(req, timeout=600) as resp:
                body = resp.read().decode()
            break
        except urllib.error.HTTPError as e:
            msg = e.read().decode(errors="replace")
            today = re.search(r"today=(\d{4}-\d{2}-\d{2})", msg)
            if e.code == 400 and today and attempt < retries - 1:
                to_date = today.group(1)  # padding ran past the project's "today"
                continue
            if e.code == 429 and attempt < retries - 1:
                time.sleep(30 * (attempt + 1))
                continue
            raise SourceError(f"Export HTTP {e.code}: {msg[:300]}")
    else:
        raise SourceError("Export retries exhausted")
    rows = []
    for line in body.splitlines():
        if not line.strip():
            continue
        e = json.loads(line)
        pr = e.get("properties") or {}
        t = int(pr.get("time", 0)) * 1000
        rows.append({"n": e.get("event"), "t": t, "d": pr.get("distinct_id"),
                     "p": {k: pr[k] for k in KEEP_PROPS if k in pr}})
    return rows


KEEP_PROPS = [
    "client_domain", "product_type", "product", "app_version", "sample_rate", "event_label", "error_name",
    "error_message", "http_status", "confluence_error_class", "load_status", "error_code", "direct_fetch_status",
    "recoverable", "macro_type", "failure_stage", "failure_reason", "error_shape", "reason", "$os", "$browser",
]

# Main platforms watched (owner 2026-12-06: ToB, watch Chrome/Edge/Safari/Firefox on each OS;
# niche browsers go to "other").
MAIN_BROWSERS = {"Chrome": "Chrome", "Microsoft Edge": "Edge", "Safari": "Safari", "Mobile Safari": "Safari",
                 "Firefox": "Firefox"}


def platform(p):
    b = MAIN_BROWSERS.get(p.get("$browser") or "")
    os_ = p.get("$os") or "?"
    return f"{os_} / {b}" if b else "other"


# ---------------------------------------------------------------- analysis

def aggregate(rows, since_ms, until_ms):
    agg = {}
    for r in rows:
        p = r.get("p") or {}
        if not (since_ms <= r["t"] < until_ms) or not in_scope(p):
            continue
        sig = signature(r["n"], p)
        a = agg.setdefault(sig, {"count": 0.0, "raw": 0, "users": set(), "sites": defaultdict(int),
                                 "versions": defaultdict(int), "platforms": defaultdict(int), "first": r["t"], "last": r["t"]})
        a["count"] += weight(p)
        a["raw"] += 1
        a["users"].add(r.get("d"))
        a["sites"][p.get("client_domain") or "(none)"] += 1
        a["versions"][p.get("app_version") or "(none)"] += 1
        a["platforms"][platform(p)] += 1
        a["first"] = min(a["first"], r["t"])
        a["last"] = max(a["last"], r["t"])
    return agg


def iso(ms):
    return dt.datetime.fromtimestamp(ms / 1000, dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def summarize(sig, a, hours, known=None):
    rate = a["count"] * 24.0 / hours
    out = {
        "signature": sig,
        "events": round(a["count"], 1),
        "events_received": a["raw"],
        "per_day": round(rate, 1),
        "users": len(a["users"]),
        "sites": len(a["sites"]),
        "top_sites": sorted(a["sites"].items(), key=lambda kv: -kv[1])[:3],
        "top_versions": sorted(a["versions"].items(), key=lambda kv: -kv[1])[:3],
        "platforms": sorted(a.get("platforms", {}).items(), key=lambda kv: -kv[1]),
        "first_in_window": iso(a["first"]),
        "last_in_window": iso(a["last"]),
    }
    if known is not None:
        base = known.get("baseline_per_day") or 0
        out.update({
            "class": known.get("class"),
            "baseline_per_day": base,
            "ratio": round(rate / base, 2) if base else None,
            "cause": known.get("cause"),
            "next_step": known.get("next_step"),
        })
    return out


def classify(agg, catalog, hours):
    known = {k["signature"]: k for k in catalog}
    res = {"new_unknown": [], "known_spiking": [], "known_ok": []}
    for sig, a in agg.items():
        k = known.get(sig)
        if k is None:
            if a["raw"] >= NEW_MIN_RAW:
                res["new_unknown"].append(summarize(sig, a, hours))
            continue
        s = summarize(sig, a, hours, k)
        base = k.get("baseline_per_day") or 0
        floor = base if base > 0 else 1.0 / 7  # a zero baseline means "under 1 a week"
        spiking = (s["per_day"] > SPIKE_RATIO * floor and a["count"] >= SPIKE_MIN_EVENTS
                   and a["raw"] >= SPIKE_MIN_RAW)
        res["known_spiking" if spiking else "known_ok"].append(s)
    for lst in res.values():
        lst.sort(key=lambda s: -s["events"])
    return res


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--hours", type=float, default=24)
    ap.add_argument("--catalog", help="default: <data dir>/known_errors.json")
    ap.add_argument("--input", help="raw rows saved with --save-raw (offline run)")
    ap.add_argument("--save-raw")
    ap.add_argument("--now", help="window end, ISO UTC (default: now)")
    # Kept for callers of the previous interface. Both values now use Raw Export directly.
    ap.add_argument("--source", choices=["auto", "export"], default="auto",
                    help="online source compatibility flag; both values use Raw Export API")
    ap.add_argument("--all", action="store_true", help="add every signature's stats under `all`")
    args = ap.parse_args()

    now = dt.datetime.now(dt.timezone.utc) if not args.now else \
        dt.datetime.fromisoformat(args.now.replace("Z", "+00:00"))
    until_ms = int(now.timestamp() * 1000)
    since_ms = until_ms - int(args.hours * 3600 * 1000)

    catalog_path = args.catalog or os.path.join(data_dir(), "known_errors.json")

    source = "input"
    if args.input:
        with open(args.input) as f:
            rows = json.load(f)
    else:
        rows, source = fetch_export(since_ms, until_ms), "export"
    if args.save_raw:
        with open(args.save_raw, "w") as f:
            json.dump(rows, f)

    with open(catalog_path) as f:
        catalog = json.load(f)["signatures"]

    agg = aggregate(rows, since_ms, until_ms)
    res = classify(agg, catalog, args.hours)
    out = {
        "generated_at": now.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "window_hours": args.hours,
        "window_from": iso(since_ms),
        "source": source,
        "totals": {"signatures": len(agg), "events": round(sum(a["count"] for a in agg.values()), 1),
                   "new_unknown": len(res["new_unknown"]), "known_spiking": len(res["known_spiking"]),
                   "known_ok": len(res["known_ok"])},
        **res,
    }
    if args.all:
        out["all"] = sorted((summarize(s, a, args.hours) for s, a in agg.items()), key=lambda s: -s["events"])
    json.dump(out, sys.stdout, indent=2, ensure_ascii=False)
    print()


if __name__ == "__main__":
    main()
