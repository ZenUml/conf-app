#!/usr/bin/env python3
"""Editor share: how embedded is the diagram app among a site's page editors.

Denominator: distinct accounts that edited a page in the window (D1
`page_updated`). Numerators: those same accounts' app events in Mixpanel.

    editor_share.py site <subdomain> [--days 7] [--until YYYY-MM-DD] [--licence] [--json]
    editor_share.py rank [--days 7] [--until ...] [--min-editors 20] [--licence]
                         [--out FILE] [--top 30] [--sort adopters|gap|adoption|editors]

D1 rule: always filter on eventDate; filter on clientDomain for one site;
never filter or join on cloudId (no index, heavy queries reset production).
Stdlib only. Fails loudly (non-zero exit with the command's error text).
"""
import argparse
import collections
import datetime as dt
import json
import os
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
DEFAULT_REPO = os.path.abspath(os.path.join(HERE, "..", "..", "..", ".."))
CHUNK = 4300
INTERNAL = {"zenuml", "zenuml-connect", "zenuml-stg", "full-stg", "lite-stg",
            "lite-dev", "lite-prod", "dia-stg", "danshuitaihejie", "d4c-forge",
            "diagramly"}


class ToolError(RuntimeError):
    pass


# ---------- pure functions ----------

def is_internal(subdomain):
    s = subdomain.split(".")[0]
    return s in INTERNAL or s.startswith("whimet")


def segment(adoption, exposure):
    if adoption >= 0.20 and exposure >= 0.60:
        return "A"
    if exposure >= 0.50:
        return "B"
    if adoption >= 0.10:
        return "C"
    return "D"


def d1_flag(win_savers, win_missing):
    return win_savers >= 5 and win_missing / win_savers > 0.3


def _mend(a):
    return str(a.get("mEnd") or "")[:10]


def effective_licences(whois):
    """One row per app: active beats inactive, then the latest maintenance end.
    whois `state` is not trusted: rows of one app on one cloudId share a
    transaction aggregate, so an active evaluation inherits a legacy licence's
    LAPSED state."""
    best = {}
    for a in (whois or {}).get("apps", []):
        k = (a.get("status") == "active", _mend(a))
        if a["app"] not in best or k > best[a["app"]][0]:
            best[a["app"]] = (k, a)
    return [best[n][1] for n in sorted(best)]


def licence_label(a, today):
    """Label from raw fields: Full:EVAL→2026-12-24, Full:EXPIRED 2026-10-14, Lite:FREE.
    None for an inactive licence without an end date (nothing to report)."""
    app, end = a["app"], _mend(a)
    lt = (a.get("licenseType") or "").upper()
    if a.get("status") != "active":
        return f"{app}:EXPIRED {end}" if end else None
    if lt == "EVALUATION":
        if end and end < today:
            return f"{app}:EVAL-ENDED {end}"
        return f"{app}:EVAL→{end}" if end else f"{app}:EVAL"
    if lt == "FREE":
        return f"{app}:FREE"
    return f"{app}:{a.get('state') or lt or '?'}"


def licence_summary(whois, max_apps=6, today=None):
    """Reduce a `whois --json` result to (seats, licence). More than
    max_apps active apps means an unknown slug matched the whole table.
    seats: largest user tier among active licences (None if unknown)."""
    today = today or dt.date.today().isoformat()
    rows = (whois or {}).get("apps", [])
    if sum(a.get("status") == "active" for a in rows) > max_apps:
        return None, "unmatched"
    if len({a.get("cloudId") for a in rows if a.get("cloudId")}) > 1:
        return None, "ambiguous"
    eff = effective_licences(whois)
    seats = max([a["users"] for a in eff if a.get("status") == "active" and a.get("users")], default=None)
    lic = ";".join(sorted(filter(None, (licence_label(a, today) for a in eff)))) or "none"
    return seats, lic


def aggregate_site(site, editors, flags, win_savers=frozenset()):
    """editors: set of accountIds (D1). flags: {accountId: set of tags} where tags are
    created/saved/viewed/other/created_w/saved_w. win_savers: accountIds that saved or
    created in the window per Mixpanel client_domain."""
    ed = set(editors)
    n = len(ed)
    f = {u: flags[u] for u in ed if u in flags}
    created = sum("created" in t for t in f.values())
    adopters = sum(bool(t & {"created", "saved"}) for t in f.values())
    loaded = sum(bool(t & {"created", "saved", "viewed"}) for t in f.values())
    anyc = len(f)
    active = sum(bool(t & {"created_w", "saved_w"}) for t in f.values())
    ws = set(win_savers)
    miss = len(ws - ed)
    adoption = adopters / n if n else 0.0
    exposure = loaded / n if n else 0.0
    return {
        "site": site, "editors": n, "created": created, "adopters": adopters,
        "loaded": loaded, "any": anyc, "none": n - anyc, "active": active,
        "gap": loaded - adopters,
        "adoption": round(adoption, 4), "exposure": round(exposure, 4),
        "active_share": round(active / n, 4) if n else 0.0,
        "segment": segment(adoption, exposure),
        "win_savers": len(ws), "win_missing": miss,
        "d1_flag": d1_flag(len(ws), miss),
    }


def fold_rows(rows):
    """Mixpanel groupByUser rows [{key:[user,cat,inWindow]}] -> {user: tags}."""
    flags = collections.defaultdict(set)
    for r in rows:
        u, cat, win = r["key"][0], r["key"][1], r["key"][2]
        tag = {"create": "created", "save": "saved", "view": "viewed"}.get(cat, "other")
        flags[u].add(tag)
        if win and tag in ("created", "saved"):
            flags[u].add(tag + "_w")
    return flags


def sort_sites(sites, key):
    kf = {"adopters": lambda o: -o["adopters"], "gap": lambda o: -o["gap"],
          "adoption": lambda o: -o["adoption"], "editors": lambda o: -o["editors"]}[key]
    return sorted(sites, key=lambda o: (o["segment"], kf(o)))


# ---------- I/O ----------

def run(cmd, cwd):
    p = subprocess.run(cmd, cwd=cwd, capture_output=True, text=True)
    if p.returncode != 0:
        raise ToolError(f"command failed ({p.returncode}): {' '.join(cmd[:4])} ...\n{p.stderr or p.stdout}")
    return p.stdout


def d1_editors(repo, since, site=None):
    """Return {clientDomain: set(accountId)}. Always filters on eventDate."""
    where = f"event='page_updated' AND eventDate >= '{since}' AND userAccountId IS NOT NULL"
    if site:
        if not all(c.isalnum() or c in "-." for c in site):
            raise ToolError(f"bad site name: {site!r}")
        where += f" AND clientDomain = '{site}.atlassian.net'"
    sql = f"SELECT DISTINCT clientDomain d, userAccountId u FROM AnalyticsEventFact WHERE {where}"
    out = run(["npx", "wrangler", "d1", "execute", "conf-zenuml-prod", "--config",
               "wrangler-prod.toml", "--remote", "--json", "--command", sql], repo)
    try:
        start = out.index("[")
        res = json.loads(out[start:])[0]["results"]
    except (ValueError, KeyError, IndexError, json.JSONDecodeError) as e:
        raise ToolError(f"cannot parse D1 output ({e}):\n{out[:500]}")
    if not res:
        raise ToolError("D1 returned no page_updated rows for the window (refusing to report zeros)")
    ed = collections.defaultdict(set)
    for r in res:
        ed[r["d"]].add(r["u"])
    return ed


def jql(repo, workdir, name, script):
    js = os.path.join(workdir, name + ".js")
    outp = os.path.join(workdir, name + ".json")
    with open(js, "w") as f:
        f.write(script)
    if os.path.exists(outp):
        os.remove(outp)
    run(["python3", ".claude/skills/mixpanel/scripts/mp_query.py", "--file", js,
         "--pace", "1", "-o", outp], repo)
    with open(outp) as f:
        return json.load(f)


def user_flags(repo, workdir, ids, ever_since, since, until):
    since_ms = int(dt.datetime.strptime(since, "%Y-%m-%d").replace(tzinfo=dt.timezone.utc).timestamp() * 1000)
    ids = sorted(ids)
    rows = []
    for i in range(0, len(ids), CHUNK):
        u = json.dumps({x: 1 for x in ids[i:i + CHUNK]})
        script = ("var U=" + u + ";\n"
                  "function main(){return Events({from_date:\"" + ever_since + "\",to_date:\"" + until + "\"})\n"
                  ".filter(function(e){return U[e.distinct_id] && e.properties.product_type})\n"
                  ".groupByUser([function(e){return /^(macro_create_succeeded|create_macro_end)$/.test(e.name)?\"create\":"
                  "/^(macro_save_succeeded|edit_macro_end)$/.test(e.name)?\"save\":"
                  "/^(macro_viewed|view_macro)$/.test(e.name)?\"view\":\"other\"},"
                  "function(e){return e.time>=" + str(since_ms) + "?1:0}],mixpanel.reducer.count());}")
        rows += jql(repo, workdir, f"flags{i // CHUNK}", script)
    if ids and not rows:
        raise ToolError("Mixpanel returned no events for any editor (refusing to report zeros)")
    return fold_rows(rows)


def window_savers(repo, workdir, since, until, site=None):
    flt = f".filter(function(e){{return e.properties.client_domain==={json.dumps(site)}}})" if site else ""
    script = ("function main(){return Events({from_date:\"" + since + "\",to_date:\"" + until + "\","
              "event_selectors:[{event:\"macro_create_succeeded\"},{event:\"macro_save_succeeded\"}]})" + flt +
              ".groupByUser([function(e){return e.properties.client_domain}],mixpanel.reducer.count());}")
    out = collections.defaultdict(set)
    for r in jql(repo, workdir, "winsavers", script):
        out[r["key"][1]].add(r["key"][0])
    return out


def licence_for(repo, site):
    try:
        out = run(["python3", ".claude/skills/marketplace/scripts/mp_report.py", "whois", site,
                   "--local", "--json", "--no-kv"], repo)
        return licence_summary(json.loads(out))
    except (ToolError, json.JSONDecodeError):
        return None, "unmatched"


def compute(args, site=None):
    until = args.until or dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%d")
    since = (dt.datetime.strptime(until, "%Y-%m-%d") - dt.timedelta(days=args.days)).strftime("%Y-%m-%d")
    workdir = args.workdir or tempfile.mkdtemp(prefix="editor-share-")
    os.makedirs(workdir, exist_ok=True)
    ed_all = d1_editors(args.repo, since, site)
    # Only full hostnames: a few rows carry a bare subdomain as clientDomain and would
    # otherwise overwrite the real site's editor set.
    ed = {d.split(".")[0]: us for d, us in ed_all.items()
          if d.endswith(".atlassian.net") and not is_internal(d)}
    if site:
        ed = {k: v for k, v in ed.items() if k == site}
        if not ed:
            raise ToolError(f"no page editors found for {site} since {since}")
    else:
        ed = {k: v for k, v in ed.items() if len(v) >= args.min_editors}
    ids = set().union(*ed.values())
    flags = user_flags(args.repo, workdir, ids, args.ever_since, since, until)
    ws = window_savers(args.repo, workdir, since, until, site)
    sites = []
    for s, us in ed.items():
        o = aggregate_site(s, us, flags, ws.get(s, set()))
        if args.licence:
            o["seats"], o["licence"] = licence_for(args.repo, s)
        sites.append(o)
    return sites, since, until


def pct(x):
    return f"{100 * x:5.1f}"


def print_table(sites, licence):
    hdr = "site                         edit  adop%  expo%  act%  gap  none seg flag" + ("  seats licence" if licence else "")
    print(hdr)
    for o in sites:
        line = (f"{o['site'][:28]:28} {o['editors']:5} {pct(o['adoption'])} {pct(o['exposure'])} "
                f"{pct(o['active_share'])} {o['gap']:4} {o['none']:5}  {o['segment']}  "
                f"{'D1?' if o['d1_flag'] else '   '}")
        if licence:
            line += f" {str(o.get('seats')):>6} {o.get('licence')}"
        print(line)


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = p.add_subparsers(dest="cmd", required=True)
    for name in ("site", "rank"):
        s = sub.add_parser(name)
        if name == "site":
            s.add_argument("subdomain")
        s.add_argument("--days", type=int, default=7)
        s.add_argument("--until")
        s.add_argument("--licence", action="store_true")
        s.add_argument("--repo", default=DEFAULT_REPO)
        s.add_argument("--workdir")
        s.add_argument("--ever-since", default="2025-06-01")
        if name == "site":
            s.add_argument("--json", action="store_true")
        else:
            s.add_argument("--min-editors", type=int, default=20)
            s.add_argument("--out")
            s.add_argument("--top", type=int, default=30)
            s.add_argument("--sort", choices=["adopters", "gap", "adoption", "editors"], default="adopters")
    args = p.parse_args(argv)
    try:
        if args.cmd == "site":
            sites, since, until = compute(args, args.subdomain.split(".")[0])
            if args.json:
                print(json.dumps({"since": since, "until": until, "days": args.days, "site": sites[0]}, indent=2))
            else:
                print(f"window {since} .. {until} ({args.days} days)")
                print_table(sites, args.licence)
        else:
            sites, since, until = compute(args)
            sites = sort_sites(sites, args.sort)
            if args.out:
                with open(args.out, "w") as f:
                    json.dump({"generated_at": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
                               "since": since, "until": until, "days": args.days,
                               "min_editors": args.min_editors, "sites": sites}, f, indent=2)
            print(f"window {since} .. {until} ({args.days} days), {len(sites)} sites with >= {args.min_editors} editors")
            print_table(sites[:args.top], args.licence)
            c = collections.Counter(o["segment"] for o in sites)
            print("segments: " + "  ".join(f"{k}={c.get(k, 0)}" for k in "ABCD"))
    except ToolError as e:
        print(f"error: {e}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
