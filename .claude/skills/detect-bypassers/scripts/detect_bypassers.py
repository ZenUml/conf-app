#!/usr/bin/env python3
"""
detect_bypassers.py — #302 Lite paywall fail-open bypass detection.

A "bypasser" = a user who SAVED a macro on a genuinely over-limit, CSS-on,
unpaid Lite space where the paywall gate FAILED OPEN (paywall_gate_evaluated
with gate_fired=false and a failed macro-count read). Rolled up per tenant for
conversion targeting. Report-only; no outreach.

Pipeline:
  1. Pull failed gate evals (the bypass candidates).
  2. Link a save behind each, by (distinct_id, macro_uuid) within a window,
     with no continue-editing in between (that would be the legit grace path).
  3. Verify each space is GENUINELY over-limit via macro_viewed distinct
     content_id >= 100 (the empty-space guardrail: never trust the failed read).
  4. Roll up per tenant + a conservative Enterprise-Bundle revenue floor.

Events come from Raw Export (mixpanel/scripts/mp_export.py: deduplicated, project
days in Australia/Sydney), read in 14-day requests and linked here. Internal-domain
exclusion uses the canonical CONTAINS list: `is_internal_client_domain` exists only
in Run-Query/Insights, not in exported rows.

Usage:
  python3 detect_bypassers.py [--days N] [--domain X] [--json OUT.json]
Run from the conf-app repo root. Credentials: mp_events.required_credentials().
"""
import sys
import os
import json
import argparse
from datetime import date, timedelta
from collections import defaultdict

_MIX = os.path.join(os.path.dirname(__file__), "..", "..", "mixpanel", "scripts")
sys.path.insert(0, os.path.abspath(_MIX))
import mp_events  # noqa: E402
import mp_export  # noqa: E402
from sampling_boundary import boundary_note  # noqa: E402

LAUNCH = "2026-07-08"          # paywall_gate_evaluated went live (Lite prod)
INTERNAL = ["zenuml", "whimet", "full-stg", "lite-stg", "lite-dev", "lite-prod", "dia-stg", "diagramly", "danshuitaihejie"]
OVERLIMIT = 100               # per-space Lite macro limit
BUNDLE_PRICE = 299            # Enterprise Bundle USD/space/yr (docs/pricing-model.yml)
WINDOW_SEC = 600             # save must follow the failed gate eval within 10 min
SIZE_DAYS = 180              # macro_viewed window for true-size (lower bound)

SAVES = ("macro_create_succeeded", "macro_save_succeeded")


def _is_internal(domain):
    return not domain or any(marker in domain for marker in INTERNAL)


def _blind_gate(p):
    """The gate did not fire on a CSS-on unpaid space because the macro count read failed."""
    return (p.get("gate_fired") in (False, "false") and p.get("css_enabled") in (True, "true")
            and p.get("space_paid") in (False, "false")
            and p.get("macro_count_source") in ("undefined", "zero"))


def _record(row):
    p = row["properties"]
    return {"u": p.get("distinct_id"), "t": p["time"], "name": row["event"],
            "dom": p.get("client_domain") or "",
            "space": p.get("confluence_space") or p.get("space_key") or "",
            "muid": p.get("macro_uuid") or "", "src": p.get("macro_count_source") or "",
            "mc": p.get("macro_count"), "mtype": p.get("macro_type") or ""}


def _read(first, last, events, keep, where=None):
    """_record() of the exported rows that pass `keep`, 14 days a request."""
    def fold(rows):
        return [_record(r) for r in rows if keep(r)]
    return [rec for chunk in mp_export.fetch_chunks(first, last, fold, events=events, where=where)
            for rec in chunk]


def _events(first, last, domain):
    """Failed gate evaluations, then the saves and continue-editings of those users only."""
    def wanted(p):
        d = p.get("client_domain")
        return not _is_internal(d) and (not domain or d == domain)

    where = mp_events.equality("client_domain", domain) if domain else None
    gates = _read(first, last, ["paywall_gate_evaluated"],
                  lambda r: wanted(r["properties"]) and _blind_gate(r["properties"]), where)
    users = {g["u"] for g in gates}
    if not users:
        return []
    return gates + _read(first, last, [*SAVES, "paywall_continued_editing"],
                         lambda r: r["properties"].get("distinct_id") in users and wanted(r["properties"]), where)


def _link_bypasses(rows):
    """Attach a save to each failed gate eval by (user, macro_uuid) within the
    window, excluding cases with a continue-editing between mount and save."""
    gate = [r for r in rows if r["name"] == "paywall_gate_evaluated"]
    saves = [r for r in rows if r["name"] in ("macro_create_succeeded", "macro_save_succeeded")]
    conts = [r for r in rows if r["name"] == "paywall_continued_editing"]

    saves_by_uid_muid = defaultdict(list)
    saves_by_uid_space = defaultdict(list)
    for s in saves:
        saves_by_uid_muid[(s["u"], s["muid"])].append(s)
        saves_by_uid_space[(s["u"], s["space"])].append(s)
    conts_by_uid_space = defaultdict(list)
    for c in conts:
        conts_by_uid_space[(c["u"], c["space"])].append(c["t"])

    bypasses = []
    for g in gate:
        # Prefer a stable macro_uuid match; fall back to (user, space).
        cands = []
        if g["muid"] and g["muid"] != "unknown_macro_uuid":
            cands = saves_by_uid_muid.get((g["u"], g["muid"]), [])
        if not cands:
            cands = saves_by_uid_space.get((g["u"], g["space"]), [])
        window = [s for s in cands if g["t"] < s["t"] <= g["t"] + WINDOW_SEC * 1000]
        if not window:
            continue
        save = min(window, key=lambda s: s["t"])
        # Exclude if a continue-editing happened for this user+space in between
        # (that is the legitimate metered-grace path, not a fail-open bypass).
        if any(g["t"] < c <= save["t"] for c in conts_by_uid_space.get((g["u"], g["space"]), [])):
            continue
        bypasses.append({**g, "save_t": save["t"], "save_name": save["name"], "save_mtype": save["mtype"]})
    return bypasses


def _true_sizes(pairs, today):
    """{"domain|space": distinct content_id seen in macro_viewed over SIZE_DAYS}."""
    if not pairs:
        return {}
    where = " or ".join(mp_events.equality("client_domain", d) for d in sorted({p.split("|")[0] for p in pairs}))

    def fold(rows):
        out = defaultdict(set)
        for row in rows:
            p = row["properties"]
            key = f'{p.get("client_domain") or ""}|{p.get("confluence_space") or p.get("space_key") or ""}'
            if key in pairs and p.get("content_id"):
                out[key].add(str(p["content_id"]))
        return out

    distinct = defaultdict(set)
    for chunk in mp_export.fetch_chunks(today - timedelta(days=SIZE_DAYS), today, fold,
                                        events=["macro_viewed"], where=where):
        for key, ids in chunk.items():
            distinct[key] |= ids
    return {k: len(v) for k, v in distinct.items()}


def detect(days, domain, today=None):
    today = today or mp_export.project_today()
    launch = date.fromisoformat(LAUNCH)
    first = max(today - timedelta(days=days), launch) if days else launch
    bypasses = _link_bypasses(_events(first, today, domain))

    pairs = {f'{b["dom"]}|{b["space"]}' for b in bypasses}
    sizes = _true_sizes(pairs, today)

    for b in bypasses:
        b["true_macros"] = sizes.get(f'{b["dom"]}|{b["space"]}', 0)
        b["confirmed"] = b["true_macros"] >= OVERLIMIT

    return {"window": [first.isoformat(), today.isoformat()], "domain": domain, "bypasses": bypasses}


def rollup(result):
    tenants = defaultdict(lambda: {"users": set(), "saves": 0, "confirmed_spaces": set(),
                                   "unconfirmed_spaces": set(), "sources": defaultdict(int)})
    for b in result["bypasses"]:
        t = tenants[b["dom"]]
        t["users"].add(b["u"])
        t["saves"] += 1
        t["sources"][b["src"]] += 1
        (t["confirmed_spaces"] if b["confirmed"] else t["unconfirmed_spaces"]).add(b["space"])
    out = []
    for dom, t in tenants.items():
        out.append({
            "domain": dom,
            "bypassers": len(t["users"]),
            "bypass_saves": t["saves"],
            "confirmed_spaces": sorted(t["confirmed_spaces"]),
            "unconfirmed_spaces": sorted(t["unconfirmed_spaces"]),
            "recoverable_usd_yr": len(t["confirmed_spaces"]) * BUNDLE_PRICE,
            "sources": dict(t["sources"]),
        })
    out.sort(key=lambda x: (-x["recoverable_usd_yr"], -x["bypass_saves"]))
    return out


def render_md(result, tenants):
    w = result["window"]
    conf = [t for t in tenants if t["confirmed_spaces"]]
    tot_users = sum(t["bypassers"] for t in conf)
    tot_saves = sum(t["bypass_saves"] for t in tenants)
    tot_rev = sum(t["recoverable_usd_yr"] for t in tenants)
    L = []
    L.append(f"# Paywall bypassers (#302 fail-open) — {w[0]} → {w[1]}")
    L.append("")
    L.append(f"**Confirmed:** {tot_users} bypassers across {len(conf)} tenants; "
             f"{sum(len(t['confirmed_spaces']) for t in tenants)} over-limit spaces; "
             f"**${tot_rev:,}/yr recoverable** (Enterprise Bundle floor, ${BUNDLE_PRICE}/space).")
    L.append(f"_Total bypass-saves (incl. unconfirmed): {tot_saves}. Confirmed = space has ≥{OVERLIMIT} distinct macros viewed in {SIZE_DAYS}d._")
    L.append("")
    L.append("| Tenant | Bypassers | Saves | Confirmed over-limit spaces | $/yr | Read failure |")
    L.append("|---|---|---|---|---|---|")
    for t in tenants:
        if not t["confirmed_spaces"] and not t["unconfirmed_spaces"]:
            continue
        cs = ", ".join(t["confirmed_spaces"]) or "—"
        src = ", ".join(f"{k}:{v}" for k, v in sorted(t["sources"].items()))
        flag = "" if t["confirmed_spaces"] else " _(unconfirmed only)_"
        L.append(f"| {t['domain']}{flag} | {t['bypassers']} | {t['bypass_saves']} | {cs} | ${t['recoverable_usd_yr']:,} | {src} |")
    unconf = [s for t in tenants for s in t["unconfirmed_spaces"]]
    if unconf:
        L.append("")
        L.append(f"**Unconfirmed candidates** (read failed but <{OVERLIMIT} distinct macros viewed — verify true size with `scripts/site-proof/site_proof.py count-by-space` before acting; spaceId↔space_key join needed): "
                 + ", ".join(f"{t['domain']}/{s}" for t in tenants for s in t["unconfirmed_spaces"]))
    if not tenants:
        L.append("")
        L.append("_No bypassers detected in this window._")
    return "\n".join(L)


def main():
    ap = argparse.ArgumentParser(description="Detect #302 paywall fail-open bypassers.")
    ap.add_argument("--days", type=int, default=None, help="lookback days (default: since launch 2026-07-08)")
    ap.add_argument("--domain", default=None, help="restrict to one client_domain (bare subdomain, e.g. example-tenant)")
    ap.add_argument("--json", dest="json_out", default=None, help="write the full JSON result to this path")
    args = ap.parse_args()

    try:
        result = detect(args.days, args.domain)
    except mp_export.ToolError as error:
        sys.exit(f"error: {error}")
    tenants = rollup(result)
    print(render_md(result, tenants))
    today = mp_export.project_today()
    note = boundary_note(["macro_viewed"], today - timedelta(days=SIZE_DAYS), today)
    if note:
        # "Confirmed" counts distinct macros seen in macro_viewed: under the
        # December 2026 user cohort many macros are never seen, so a space
        # can drop below the threshold. Unconfirmed is not "not over limit".
        print("\n_" + note + " Confirmed-over-limit is a lower bound._")
    if args.json_out:
        with open(args.json_out, "w") as f:
            json.dump({"window": result["window"], "domain": result["domain"], "tenants": tenants,
                       "bypasses": result["bypasses"]}, f, indent=2, default=str)
        print(f"\n_JSON written to {args.json_out}_", file=sys.stderr)


if __name__ == "__main__":
    main()
