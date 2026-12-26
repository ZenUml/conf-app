#!/usr/bin/env python3
"""Editor share: how embedded is the diagram app among a site's page editors.

Denominator: distinct accounts that edited a page in the window (D1
`page_updated`). Numerators: those same accounts' app events in Mixpanel.

    editor_share.py site <subdomain> [--days 7] [--until YYYY-MM-DD] [--licence] [--json]
    editor_share.py rank [--days 7] [--until ...] [--min-editors 20] [--licence]
                         [--out FILE] [--top 30] [--sort adopters|gap|adoption|editors]
    editor_share.py activity <subdomain> [--days 30] [--until ...] [--json]

`activity` reports one site's app activity for any product (Full, Lite, ...):
distinct creators / savers / publishers / viewers and licence-notice events in
the window and the prior window of the same length, a weekly trend, the editor
share of the site and its Marketplace licences.

Mixpanel is read through Raw Export only (JQL answers 403
jql_identity_not_allowed for our Service Accounts), authenticated by the
Keychain Service Account `SA_Local_Query`; run with /opt/homebrew/bin/python3.
Each user's app events before the window are cached per day under --cache-dir,
so the first run downloads the whole history (from --ever-since) and later runs
only the new days.

D1 rule: always filter on eventDate; filter on clientDomain for one site;
never filter or join on cloudId (no index, heavy queries reset production).
Stdlib only. Fails loudly (non-zero exit with the command's error text).
"""
import argparse
import collections
import concurrent.futures
import datetime as dt
import gzip
import http.client
import json
import os
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "mixpanel", "scripts"))
import mp_events  # noqa: E402
from sampling_boundary import boundary_note  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
DEFAULT_REPO = os.path.abspath(os.path.join(HERE, "..", "..", "..", ".."))
EXPORT_URL = "https://data.mixpanel.com/api/2.0/export"
CHUNK_DAYS = 14          # one Raw Export request; the API allows 60 an hour
WORKERS = 4
CACHE_AFTER_DAYS = 7     # younger days may still receive late events
RETRY_WAITS = (60, 120, 240)                        # seconds, broken stream or 5xx
LIMIT_WAITS = (60, 120, 240, 480, 900, 900, 900)    # 429: outlast the hourly limit
DEFAULT_CACHE = os.path.expanduser("~/.claude/cache/editor-share/mp-history")
HAS_PRODUCT = 'defined(properties["product_type"])'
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
    if lt == "LEGACY_FREE":  # ended paid subscription, app still installed (docs/marketplace/legacy-free.md)
        return f"{app}:LAPSED-LEGACY_FREE"
    return f"{app}:{a.get('state') or lt or '?'}"


def licence_summary(whois, max_apps=6, today=None, site=None):
    """Reduce a `whois --json` result to (seats, licence). More than
    max_apps active apps means an unknown slug matched the whole table.
    seats: largest user tier among active licences (None if unknown).
    site: keep only rows whose `host` is exactly <site>.atlassian.net (whois
    matches the slug as text, so it also returns <site>-sandbox rows)."""
    today = today or dt.date.today().isoformat()
    rows = (whois or {}).get("apps", [])
    if site:
        host = site.split(".")[0] + ".atlassian.net"
        rows = [a for a in rows if (a.get("host") or host).lower() == host]
        whois = {**whois, "apps": rows}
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
    created in the window per Mixpanel client_domain. Editors = D1 editors plus window
    savers, since D1 page_updated can miss authors; win_missing counts those added."""
    d1 = set(editors)
    ws = set(win_savers)
    miss = len(ws - d1)
    # A window author edited a page even when D1 page_updated missed them.
    ed = d1 | ws
    n = len(ed)
    f = {u: set(flags.get(u, ())) | ({"saved", "saved_w"} if u in ws else set())
         for u in ed if u in flags or u in ws}
    created = sum("created" in t for t in f.values())
    adopters = sum(bool(t & {"created", "saved"}) for t in f.values())
    loaded = sum(bool(t & {"created", "saved", "viewed"}) for t in f.values())
    anyc = len(f)
    active = sum(bool(t & {"created_w", "saved_w"}) for t in f.values())
    adoption = adopters / n if n else 0.0
    exposure = loaded / n if n else 0.0
    return {
        "site": site, "editors": n, "d1_editors": len(d1), "created": created, "adopters": adopters,
        "loaded": loaded, "any": anyc, "none": n - anyc, "active": active,
        "gap": loaded - adopters,
        "adoption": round(adoption, 4), "exposure": round(exposure, 4),
        "active_share": round(active / n, 4) if n else 0.0,
        "segment": segment(adoption, exposure),
        "win_savers": len(ws), "win_missing": miss,
        "d1_flag": d1_flag(len(ws), miss),
    }


def event_tag(event):
    if event in ("macro_create_succeeded", "create_macro_end"):
        return "created"
    if event in ("macro_save_succeeded", "edit_macro_end"):
        return "saved"
    if event in ("macro_viewed", "view_macro"):
        return "viewed"
    return "other"


def date_chunks(days, size):
    """Group sorted ISO dates into (first, last) runs of consecutive days, at
    most `size` days long."""
    out = []
    for day in days:
        d = dt.date.fromisoformat(day)
        if out:
            first, last = out[-1]
            if (d - dt.date.fromisoformat(last)).days == 1 and (d - dt.date.fromisoformat(first)).days < size:
                out[-1] = (first, day)
                continue
        out.append((day, day))
    return out


def day_range(first, last):
    d, end = dt.date.fromisoformat(first), dt.date.fromisoformat(last)
    while d <= end:
        yield d.isoformat()
        d += dt.timedelta(days=1)


def fold_rows(rows):
    """Rows {key:[user,cat,inWindow]} -> {user: tags}."""
    flags = collections.defaultdict(set)
    for r in rows:
        u, cat, win = r["key"][0], r["key"][1], r["key"][2]
        tag = {"create": "created", "save": "saved", "view": "viewed"}.get(cat, "other")
        flags[u].add(tag)
        if win and tag in ("created", "saved"):
            flags[u].add(tag + "_w")
    return flags


ACTIVITY_EVENTS = [  # (label, Mixpanel event)
    ("creators", "macro_create_succeeded"),
    ("savers", "macro_save_succeeded"),
    ("publishers", "macro_publish_completed"),
    ("viewers", "macro_viewed"),
    ("notice_shown", "license_notice_shown"),
    ("upgrade_clicked", "license_notice_upgrade_clicked"),
]
PLACEHOLDER_IDS = {"unknown_user_account_id", "unknown", "anonymous", "null", "undefined", ""}


def activity_windows(until, days):
    """(prev_since, since, until) as ISO dates: current = since..until, prior =
    prev_since..since-1, both `days` calendar days, until inclusive."""
    u = dt.date.fromisoformat(until)
    since = u - dt.timedelta(days=days - 1)
    return (since - dt.timedelta(days=days)).isoformat(), since.isoformat(), until


def week_start(day):
    d = dt.date.fromisoformat(day)
    return (d - dt.timedelta(days=d.weekday())).isoformat()


def fold_activity(rows, prev_since, since, until):
    """rows: from site_activity_rows, key [event, product, period, week, user], value
    [raw count, weighted count]. Weighted = sum of 1/sample_rate (estimated
    occurrences of sampled events). Placeholder users are dropped.
    Returns {"periods": {period: {label: {product|"all": {users, events, est}}}},
             "weeks": [{week, partial, label: {users, est}}]}."""
    names = {e: l for l, e in ACTIVITY_EVENTS}
    users = collections.defaultdict(set)          # (period, label, product) -> users
    raw = collections.Counter()
    est = collections.Counter()
    wusers = collections.defaultdict(set)         # (week, label) -> users
    west = collections.Counter()
    for r in rows:
        ev, prod, period, week, u = r["key"]
        if str(u).strip().lower() in PLACEHOLDER_IDS or ev not in names:
            continue
        lab = names[ev]
        n, w = (r["value"] if isinstance(r["value"], list) else (r["value"], r["value"]))
        for pr in (prod or "unknown", "all"):
            users[(period, lab, pr)].add(u)
            raw[(period, lab, pr)] += n
            est[(period, lab, pr)] += w
        wusers[(week, lab)].add(u)
        west[(week, lab)] += w
    periods = {}
    for (period, lab, pr), us in users.items():
        periods.setdefault(period, {}).setdefault(lab, {})[pr] = {
            "users": len(us), "events": raw[(period, lab, pr)], "est": round(est[(period, lab, pr)])}
    weeks = []
    w = dt.date.fromisoformat(week_start(prev_since))
    end = dt.date.fromisoformat(until)
    while w <= end:
        k = w.isoformat()
        row = {"week": k, "partial": k < prev_since or (w + dt.timedelta(days=6)) > end}
        for lab, _ in ACTIVITY_EVENTS:
            row[lab] = {"users": len(wusers[(k, lab)]), "est": round(west[(k, lab)])}
        weeks.append(row)
        w += dt.timedelta(days=7)
    return {"periods": periods, "weeks": weeks}


def trend(cur, prev):
    if not prev:
        return "new" if cur else "-"
    return f"{100 * (cur - prev) / prev:+.0f}%"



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


def d1_editors(repo, since, until, site=None):
    """Return {clientDomain: set(accountId)}. Always filters on eventDate."""
    where = (f"event='page_updated' AND eventDate >= '{since}' AND eventDate <= '{until}' "
             "AND userAccountId IS NOT NULL")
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


def export_rows(params):
    """Stream one Raw Export response (gzip) as event dicts."""
    url = EXPORT_URL + "?" + urllib.parse.urlencode(
        {"project_id": mp_events.PROJECT, "time_in_ms": "true", **params})
    req = urllib.request.Request(url, headers={"Authorization": mp_events.auth_header(),
                                               "Accept-Encoding": "gzip"})
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), mp_events.NoRedirect())
    with opener.open(req, timeout=180) as resp:
        stream = gzip.GzipFile(fileobj=resp) if resp.headers.get("Content-Encoding") == "gzip" else resp
        for line in stream:
            if line.strip():
                yield json.loads(line)
        if getattr(resp, "length", None):
            raise http.client.IncompleteRead(b"", resp.length)


def fetch(params, fold):
    """fold(rows) of one export request. A failed or truncated stream restarts the
    whole request, so a partial result is never returned."""
    span = f"{params['from_date']}..{params['to_date']}"
    failures = limited = 0
    while True:
        try:
            return fold(export_rows(params))
        except urllib.error.HTTPError as e:
            error = f"Mixpanel Raw Export HTTP {e.code} for {span}"
            if e.code == 429 and limited < len(LIMIT_WAITS):
                wait, limited = LIMIT_WAITS[limited], limited + 1
            elif e.code >= 500 and failures < len(RETRY_WAITS):
                wait, failures = RETRY_WAITS[failures], failures + 1
            else:
                raise ToolError(error) from None
        except (OSError, EOFError, ValueError, http.client.HTTPException) as e:
            error = f"Mixpanel Raw Export failed ({type(e).__name__}) for {span}"
            if failures == len(RETRY_WAITS):
                raise ToolError(error) from None
            wait, failures = RETRY_WAITS[failures], failures + 1
        except RuntimeError as e:  # Keychain
            raise ToolError(str(e)) from None
        print(f"{error}; retrying in {wait}s", file=sys.stderr, flush=True)
        time.sleep(wait)


def _day_tags(first, last):
    def fold(rows):
        days = {d: collections.defaultdict(set) for d in day_range(first, last)}
        for r in rows:
            p = r["properties"]
            if not p.get("product_type") or not p.get("distinct_id"):
                continue
            day = dt.datetime.fromtimestamp(p["time"] / 1000, dt.timezone.utc).date().isoformat()
            days[min(max(day, first), last)][p["distinct_id"]].add(event_tag(r["event"]))
        return days
    return fetch({"from_date": first, "to_date": last, "where": HAS_PRODUCT}, fold)


def _store_day(path, users):
    with open(path + ".tmp", "w") as f:
        json.dump({u: sorted(t) for u, t in users.items()}, f)
    os.replace(path + ".tmp", path)


def history_tags(cache_dir, ids, first, last, today):
    """{user: tags} for `ids` from the app events of first..last (inclusive).
    Days older than CACHE_AFTER_DAYS are stored for every user and reused."""
    os.makedirs(cache_dir, mode=0o700, exist_ok=True)
    closed = (dt.date.fromisoformat(today) - dt.timedelta(days=CACHE_AFTER_DAYS)).isoformat()
    flags = collections.defaultdict(set)

    def add(users):
        for u, tags in users.items():
            if u in ids:
                flags[u].update(tags)

    missing = []
    for day in day_range(first, last):
        path = os.path.join(cache_dir, day + ".json")
        if os.path.exists(path):
            with open(path) as f:
                add(json.load(f))
        else:
            missing.append(day)
    chunks = date_chunks(missing, CHUNK_DAYS)

    def load(first_day, last_day):
        days = _day_tags(first_day, last_day)
        for day, users in days.items():  # stored here so a later failure loses nothing
            if day < closed:
                _store_day(os.path.join(cache_dir, day + ".json"), users)
        return days

    with concurrent.futures.ThreadPoolExecutor(WORKERS) as pool:
        futures = [pool.submit(load, a, b) for a, b in chunks]
        for i, fut in enumerate(concurrent.futures.as_completed(futures), 1):
            for users in fut.result().values():
                add(users)
            print(f"history export {i}/{len(chunks)}", file=sys.stderr, flush=True)
    return flags


def user_flags(cache_dir, ids, ever_since, since, until, today=None):
    since_ms = int(dt.datetime.strptime(since, "%Y-%m-%d").replace(tzinfo=dt.timezone.utc).timestamp() * 1000)
    ids = set(ids)
    today = today or dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%d")
    before = (dt.date.fromisoformat(since) - dt.timedelta(days=1)).isoformat()

    def window(rows):
        keys = set()
        for r in rows:
            p = r["properties"]
            u = p.get("distinct_id")
            if u in ids and p.get("product_type"):
                tag = event_tag(r["event"])
                cat = {"created": "create", "saved": "save", "viewed": "view"}.get(tag, "other")
                keys.add((u, cat, 1 if p["time"] >= since_ms else 0))
        return keys

    keys = fetch({"from_date": since, "to_date": until, "where": HAS_PRODUCT}, window)
    flags = fold_rows([{"key": k} for k in sorted(keys)])
    for u, tags in history_tags(cache_dir, ids, ever_since, before, today).items():
        flags[u] |= tags
    if ids and not flags:
        raise ToolError("Mixpanel returned no events for any editor (refusing to report zeros)")
    return flags


def window_savers(since, until, site=None):
    params = {"from_date": since, "to_date": until,
              "event": json.dumps(["macro_create_succeeded", "macro_save_succeeded"])}
    if site:
        params["where"] = f'properties["client_domain"] == {json.dumps(site)}'

    def fold(rows):
        out = collections.defaultdict(set)
        for r in rows:
            p = r["properties"]
            domain, u = p.get("client_domain"), p.get("distinct_id")
            if domain and u and (not site or domain == site):
                out[domain].add(u)
        return out

    return fetch(params, fold)


MP_REPORT = os.path.abspath(os.path.join(HERE, "..", "..", "marketplace", "scripts", "mp_report.py"))


def whois_for(repo, site):
    """Raw `mp_report whois --local --json --no-kv` from the mp_report beside this
    script, on the snapshot in `repo` when it has one. Raises ToolError."""
    cmd = ["python3", MP_REPORT, "whois", site, "--local", "--json", "--no-kv"]
    db = os.path.join(repo, ".claude", "skills", "marketplace", "scripts", "marketplace.db")
    if os.path.exists(db):
        cmd += ["--db", db]
    out = run(cmd, repo)
    try:
        return json.loads(out[out.index("{"):])
    except (ValueError, json.JSONDecodeError) as e:
        raise ToolError(f"cannot parse whois output ({e}):\n{out[:300]}")


def licence_for(repo, site):
    try:
        return licence_summary(whois_for(repo, site), site=site)
    except ToolError:
        return None, "unmatched"


def compute(args, site=None):
    until = args.until or dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%d")
    since = (dt.datetime.strptime(until, "%Y-%m-%d") - dt.timedelta(days=args.days)).strftime("%Y-%m-%d")
    ed_all = d1_editors(args.repo, since, until, site)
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
    ws = window_savers(since, until, site)
    ids = set().union(*ed.values(), *(ws.get(s, set()) for s in ed))
    flags = user_flags(args.cache_dir, ids, args.ever_since, since, until)
    sites = []
    for s, us in ed.items():
        o = aggregate_site(s, us, flags, ws.get(s, set()))
        if args.licence:
            o["seats"], o["licence"] = licence_for(args.repo, s)
        sites.append(o)
    return sites, since, until


def site_activity_rows(site, prev_since, since, until):
    """[{key:[event, product, period, week, user], value:[count, weighted]}] for
    one site, repeats in the export removed by the four-key rule."""
    since_ms = int(dt.datetime.strptime(since, "%Y-%m-%d").replace(tzinfo=dt.timezone.utc).timestamp() * 1000)
    params = {"from_date": prev_since, "to_date": until,
              "event": json.dumps([e for _, e in ACTIVITY_EVENTS]),
              "where": f'properties["client_domain"] == {json.dumps(site)}'}

    def fold(rows):
        seen = set()
        out = collections.defaultdict(lambda: [0, 0.0])
        for r in rows:
            p = r["properties"]
            if p.get("client_domain") != site:
                continue
            key = mp_events.four_key(r)
            if key is not None:
                if key in seen:
                    continue
                seen.add(key)
            rate = p.get("sample_rate")
            day = dt.datetime.fromtimestamp(p["time"] / 1000, dt.timezone.utc).date().isoformat()
            row = out[(r["event"], p.get("product_type") or "unknown",
                       "cur" if p["time"] >= since_ms else "prev", week_start(day), p.get("distinct_id"))]
            row[0] += 1
            row[1] += 1 / rate if rate and rate > 0 else 1
        return out

    return [{"key": list(k), "value": v} for k, v in fetch(params, fold).items()]


def activity(args):
    site = args.subdomain.split(".")[0]
    if is_internal(site):
        raise ToolError(f"{site} is an internal site")
    until = args.until or dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%d")
    prev_since, since, until = activity_windows(until, args.days)
    rows = site_activity_rows(site, prev_since, since, until)
    if not rows:
        raise ToolError(f"Mixpanel has no app events for client_domain={site} from {prev_since} (wrong site key?)")
    out = {"site": site, "days": args.days, "since": since, "until": until, "prev_since": prev_since}
    out.update(fold_activity(rows, prev_since, since, until))
    try:
        w = whois_for(args.repo, site)
        host = site + ".atlassian.net"
        out["licences"] = [{k: a.get(k) for k in ("app", "status", "licenseType", "users", "mEnd", "cloudId", "host")}
                           for a in w.get("apps", []) if (a.get("host") or host).lower() == host]
        out["seats"], out["licence"] = licence_summary(w, site=site)
        out["licence_snapshot"] = (w.get("_snapshot") or {}).get("synced_at")
    except ToolError as e:
        out["licence_error"] = str(e).strip().splitlines()[-1]
    try:
        es_args = argparse.Namespace(**{**vars(args), "until": until, "min_editors": 0, "licence": False})
        sites, out["es_since"], _ = compute(es_args, site)
        out["editor_share"] = sites[0]
    except ToolError as e:
        out["editor_share_error"] = str(e).strip().splitlines()[0]
    return out


def print_activity(o):
    print(f"=== {o['site']}: {o['since']} .. {o['until']} ({o['days']} days) vs prior "
          f"{o['prev_since']} .. {(dt.date.fromisoformat(o['since']) - dt.timedelta(days=1)).isoformat()} ===")
    if "licence_error" in o:
        print(f"licences: unavailable ({o['licence_error']})")
    else:
        print(f"licences: {o['licence']}  seats {o['seats']}  (Marketplace snapshot {o['licence_snapshot']})")
        for a in o["licences"]:
            print(f"  {a['app']:6} {a['status'] or '?':8} {a['licenseType'] or '?':11} "
                  f"users {str(a['users']):>5}  ends {a['mEnd'] or '-'}")
    cur, prev = o["periods"].get("cur", {}), o["periods"].get("prev", {})
    prods = sorted({p for per in (cur, prev) for lab in per.values() for p in lab} - {"all"})
    print("\nwho                product   users  prior  trend   events(est)  prior")
    for lab, _ in ACTIVITY_EVENTS:
        shown = [pr for pr in prods if cur.get(lab, {}).get(pr) or prev.get(lab, {}).get(pr)]
        for i, pr in enumerate(shown + ["all"] if len(shown) > 1 else ["all"]):
            c = cur.get(lab, {}).get(pr, {"users": 0, "est": 0})
            p = prev.get(lab, {}).get(pr, {"users": 0, "est": 0})
            name = pr if pr != "all" or len(shown) > 1 else (shown[0] if shown else "-")
            print(f"{lab if i == 0 else '':18} {name:8} {c['users']:6} {p['users']:6} "
                  f"{trend(c['users'], p['users']):>6}   {c['est']:10} {p['est']:6}")
    print("\nweekly distinct users (week starts Monday, * = partial week)")
    print("week          " + " ".join(f"{lab:>15}" for lab, _ in ACTIVITY_EVENTS))
    for w in o["weeks"]:
        print(f"{w['week']}{'*' if w['partial'] else ' '}   " +
              " ".join(f"{w[lab]['users']:15}" for lab, _ in ACTIVITY_EVENTS))
    if "editor_share" in o:
        e = o["editor_share"]
        print(f"\neditor share (D1 page editors {o['es_since']} .. {o['until']}): editors {e['editors']}  "
              f"adoption {pct(e['adoption']).strip()}%  exposure {pct(e['exposure']).strip()}%  "
              f"active {pct(e['active_share']).strip()}%  gap {e['gap']}  none {e['none']}  "
              f"segment {e['segment']}{'  D1?' if e['d1_flag'] else ''}")
        print(f"  editors = {e['d1_editors']} D1 page editors + {e['win_missing']} window authors "
              f"missing from D1 (Mixpanel window authors: {e['win_savers']})")
    else:
        print(f"\neditor share: unavailable ({o['editor_share_error']})")
    print("events(est): sampled repeats weighted by 1/sample_rate. Users: Atlassian account ids, "
          "placeholders dropped.")
    note = boundary_note([e for _, e in ACTIVITY_EVENTS], o.get("prev_since") or o.get("since"), o.get("until"))
    if note:
        print(note)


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
    for name in ("site", "rank", "activity"):
        s = sub.add_parser(name)
        if name in ("site", "activity"):
            s.add_argument("subdomain")
        s.add_argument("--days", type=int, default=30 if name == "activity" else 7)
        s.add_argument("--until")
        s.add_argument("--licence", action="store_true")
        s.add_argument("--repo", default=DEFAULT_REPO)
        s.add_argument("--cache-dir", default=DEFAULT_CACHE)
        s.add_argument("--ever-since", default="2025-06-01")
        if name in ("site", "activity"):
            s.add_argument("--json", action="store_true")
        else:
            s.add_argument("--min-editors", type=int, default=20)
            s.add_argument("--out")
            s.add_argument("--top", type=int, default=30)
            s.add_argument("--sort", choices=["adopters", "gap", "adoption", "editors"], default="adopters")
    args = p.parse_args(argv)
    try:
        if args.cmd == "activity":
            o = activity(args)
            if args.json:
                print(json.dumps(o, indent=2))
            else:
                print_activity(o)
        elif args.cmd == "site":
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
