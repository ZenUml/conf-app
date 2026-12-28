#!/usr/bin/env python3
"""Find Graph macros hit by the "compressed body + content SWR cache" crash.

Bug: a legacy Graph body (`compressed: true`, LZUTF8 Base64 graphXml) renders on a
fresh fetch, but on a revisit the content-SWR cache mounts the RAW cached doc before
publishLoadedDiagram decompresses it, so GraphViewer sees Base64 and throws
"Not a diagram file" (viewer_load_failed, failure_stage=render_crash). Introduced
2026-07-29 (cc15fc846 / 07aef1335).

Deterministic, Mixpanel-only, no model needed. Events come from Raw Export
(mp_export.py: deduplicated, project days in Australia/Sydney). Two modes:

  find   -- list every case since --from (default 2026-07-29)
  check  -- after a release, re-read the case list and report per macro whether the
            crash still happens on app versions >= --fixed-version

Signals (per client_domain + custom_content_id):
  crash         viewer_load_failed, macro_type=graph, failure_reason="Not a diagram file"
  compressed    a `load` event with event_label compressed_field_viewer /
                compressed_content_viewer on one of the macro's macro_uuids
                (sampled 0.1 from 2026-11, so absence is weak evidence)
  in_load_recov a macro_viewed in the SAME iframe load as the crash
                (same distinct_id + analytics_init_ms): the crash-then-recover shape
  fetch_ok      a macro_viewed with content_source=fetch on the same content: the live
                body renders, so the crash is cache-only

Verdict:
  confirmed  crash + compressed
  likely     crash + (in_load_recov or fetch_ok), no compressed evidence
  other      crash with neither: probably a different cause (e.g. a plain SVG body)
  at_risk    compressed evidence, no crash yet (will crash on the first cached revisit)

Usage:
  python3 graph_compressed_swr_cases.py find --out cases.json
  python3 graph_compressed_swr_cases.py check --cases cases.json --fixed-version v2026.11.21xxxx

Output holds tenant names: write it under private/ or a scratch dir, never the public repo.
"""
import argparse
import collections
import datetime as dt
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import mp_events  # noqa: E402
import mp_export  # noqa: E402

REASON = "Not a diagram file"
LABELS = ("compressed_field_viewer", "compressed_content_viewer")


def today():
    return mp_export.project_today().isoformat()


def read_events(frm, to, event, pick, where=None):
    """pick(properties) of each exported row, dropping those it returns None for."""
    def fold(rows):
        return [v for v in (pick(r["properties"]) for r in rows) if v is not None]

    return [v for chunk in mp_export.fetch_chunks(dt.date.fromisoformat(frm), dt.date.fromisoformat(to), fold,
                                                  events=[event], where=where) for v in chunk]


def record(p, **extra):
    return {"t": p["time"], "u": p.get("distinct_id"), "d": p.get("client_domain"),
            "cc": p.get("custom_content_id") or p.get("content_id"), "m": p.get("macro_uuid"),
            "v": p.get("app_version"), "ai": p.get("analytics_init_ms"), **extra}


def fetch_crashes(frm, to):
    def pick(p):
        if p.get("failure_reason") == REASON and p.get("macro_type") == "graph":
            return record(p, pg=p.get("page_id"), pt=p.get("product_type"), os=p.get("$os"))

    return read_events(frm, to, "viewer_load_failed", pick, mp_events.equality("failure_reason", REASON))


def fetch_compressed(frm, to):
    def pick(p):
        if p.get("event_label") in LABELS and p.get("macro_uuid"):
            return p.get("client_domain"), p["macro_uuid"]

    where = " or ".join(mp_events.equality("event_label", label) for label in LABELS)
    counts = collections.Counter(read_events(frm, to, "load", pick, where))
    return [{"d": d, "m": m, "n": n} for (d, m), n in counts.items()]


def fetch_views(frm, to, ids):
    wanted = set(ids)

    def pick(p):
        cc = p.get("custom_content_id") or p.get("content_id")
        if p.get("macro_type") == "graph" and str(cc) in wanted:
            return record(p, src=p.get("content_source"), sr=p.get("sample_rate"))

    return read_events(frm, to, "macro_viewed", pick, mp_events.equality("macro_type", "graph"))


def iso(ms):
    return dt.datetime.fromtimestamp(ms / 1000, dt.timezone.utc).isoformat(timespec="seconds")


def find(args):
    to = args.to or today()
    crashes = fetch_crashes(args.frm, to)
    compressed = fetch_compressed(args.compressed_from, to)
    comp_keys = {(r["d"], r["m"]) for r in compressed}
    ids = sorted({str(c["cc"]) for c in crashes if c.get("cc")})
    views = fetch_views(args.frm, to, ids) if ids else []

    loads_with_view = {(v["u"], v["ai"]) for v in views if v.get("ai") is not None}
    by = collections.defaultdict(lambda: {"crashes": [], "views": []})
    for c in crashes:
        by[(c.get("d"), str(c.get("cc")))]["crashes"].append(c)
    for v in views:
        key = (v.get("d"), str(v.get("cc")))
        if key in by:
            by[key]["views"].append(v)

    cases = []
    seen_uuids = set()
    for (d, cc), g in by.items():
        cr, vw = g["crashes"], g["views"]
        uuids = sorted({c["m"] for c in cr if c.get("m")} | {v["m"] for v in vw if v.get("m")})
        seen_uuids |= {(d, u) for u in uuids}
        compressed_hit = any((d, u) in comp_keys for u in uuids)
        recov = sum(1 for c in cr if (c["u"], c.get("ai")) in loads_with_view)
        fetch_ok = sum(1 for v in vw if v.get("src") == "fetch")
        verdict = ("confirmed" if compressed_hit else
                   "likely" if (recov or fetch_ok) else "other")
        cases.append({
            "verdict": verdict, "client_domain": d, "custom_content_id": cc,
            "page_ids": sorted({str(c["pg"]) for c in cr if c.get("pg")}),
            "macro_uuids": uuids, "product_type": cr[0].get("pt"),
            "crashes": len(cr), "users": len({c["u"] for c in cr}),
            "first_crash": iso(min(c["t"] for c in cr)), "last_crash": iso(max(c["t"] for c in cr)),
            "crash_versions": sorted({c.get("v") for c in cr if c.get("v")}),
            "compressed_evidence": compressed_hit, "in_load_recoveries": recov,
            "fetch_ok_views": fetch_ok,
            "swr_views": sum(1 for v in vw if v.get("src") == "swr_cache"),
        })
    # Compressed macros never seen crashing: they will on their first cached revisit.
    for r in compressed:
        if (r["d"], r["m"]) not in seen_uuids:
            cases.append({"verdict": "at_risk", "client_domain": r["d"], "custom_content_id": None,
                          "macro_uuids": [r["m"]], "compressed_events": r["n"]})
    order = {"confirmed": 0, "likely": 1, "other": 2, "at_risk": 3}
    cases.sort(key=lambda c: (order[c["verdict"]], -(c.get("crashes") or 0)))
    out = {"generated": today(), "from": args.frm, "to": to, "reason": REASON, "cases": cases}
    with open(args.out, "w") as f:
        json.dump(out, f, indent=1)
    cnt = collections.Counter(c["verdict"] for c in cases)
    print(f"wrote {args.out}: {dict(cnt)}")
    for c in cases:
        if c["verdict"] != "at_risk":
            print(f'{c["verdict"]:9} {c["client_domain"]:28} cc={c["custom_content_id"]:>12} crashes={c["crashes"]:>3} '
                  f'users={c["users"]} compressed={int(c["compressed_evidence"])} recov={c["in_load_recoveries"]} '
                  f'fetch_ok={c["fetch_ok_views"]} last={c["last_crash"][:10]}')


def vkey(v):
    return v or ""


def check(args):
    data = json.load(open(args.cases))
    cases = [c for c in data["cases"] if c["verdict"] in args.verdicts.split(",")]
    frm, to = args.frm, args.to or today()
    crashes = fetch_crashes(frm, to)
    ids = sorted({c["custom_content_id"] for c in cases if c.get("custom_content_id")})
    views = fetch_views(frm, to, ids) if ids else []
    uuid_keys = {(c["client_domain"], u): c for c in cases for u in c["macro_uuids"]}
    fixed = lambda v: vkey(v) >= args.fixed_version  # app_version strings sort by build time

    rows = []
    for c in cases:
        key_cc = c.get("custom_content_id")
        mine = lambda e: e.get("d") == c["client_domain"] and (
            (key_cc and str(e.get("cc")) == key_cc) or e.get("m") in c["macro_uuids"])
        cr_new = [e for e in crashes if mine(e) and fixed(e.get("v"))]
        vw_new = [e for e in views if mine(e) and fixed(e.get("v"))]
        status = ("STILL_FAILING" if cr_new else
                  "fixed_seen" if vw_new else "not_viewed_since_fix")
        rows.append((status, c["verdict"], c["client_domain"], key_cc or "-", len(cr_new), len(vw_new)))
    rows.sort()
    print(f"fixed-version >= {args.fixed_version}, window {frm}..{to}")
    for r in rows:
        print("%-21s %-9s %-28s cc=%-12s crashes=%d views=%d" % r)
    print(dict(collections.Counter(r[0] for r in rows)))


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    f = sub.add_parser("find")
    f.add_argument("--from", dest="frm", default="2026-07-29")
    f.add_argument("--to")
    f.add_argument("--compressed-from", default="2026-06-01")
    f.add_argument("--out", required=True)
    c = sub.add_parser("check")
    c.add_argument("--cases", required=True)
    c.add_argument("--fixed-version", required=True, help="first app_version with the fix, e.g. v2026.11.211200-lite")
    c.add_argument("--from", dest="frm", required=True, help="release date, YYYY-MM-DD")
    c.add_argument("--to")
    c.add_argument("--verdicts", default="confirmed,likely,at_risk")
    a = ap.parse_args()
    find(a) if a.cmd == "find" else check(a)


if __name__ == "__main__":
    main()
