"""New-sites section: install funnel, this week against the week before.

Windows (Australia/Sydney calendar days, today included): this = today-6 .. today, before = today-13 .. today-7.

A site is NEW in a window when it has an install of an app (site + app pair) that it never had before: the
first ever ForgeInstallation row of that pair (backfill rows count as earlier history) is an install made inside
the window. A reinstall of the same app is not new; a different app on a known site is (a Lite site starting a
Full trial counts as an install of the Full app). A site is counted once, with the app of its earliest such install. Sites
whose key contains an internal marker (zenuml, whimet, *-stg, diagramly, ...) are dropped.
Site key = clientDomain without ".atlassian.net", which is Mixpanel's client_domain. Install rows with a null
clientDomain are named through their cloudId in the licence export; if that fails too, the cloudId is the key
(such a site has no Mixpanel activity).

Funnel steps, counted over the window's new sites (Mixpanel project 3373228, events from window start to
window end; the "before" cohort is cut at the end of its own window):
  Installed   the new sites
  Opened      >= 1 macro_viewed
  Created     >= 1 macro_create_succeeded
  Active 3d+  macro_viewed / macro_create_succeeded / macro_save_succeeded on >= 3 distinct Sydney days
  Paid        an active COMMERCIAL licence (Marketplace export)
Licence entries (rows only, never the funnel): a trial or first purchase on an app the site already has makes no
install row, so the Marketplace export is read too. A trial is an EVALUATION record whose latestEvaluationStartDate
is inside the row window; a purchase is a COMMERCIAL record whose maintenanceStartDate (first term start, a renewal
only moves latestMaintenanceStartDate) is inside it. Dates are Sydney calendar days. A site shows one row, with its
newest event, install or licence; a licence row is named "<site> trial" or "<site> paid". The funnel (funnel.now
and funnel.before) counts installs only, so a trial on an installed app never moves it.
rows: the newest new sites of the last 60 days, newest first install first, max 7 (the funnel still uses only
  the two 7-day windows). recent = the site is new in this window (the board draws a dashed line where recent rows end).
  steps = the five funnel steps above, each True when the site reached it, counted from the site's first
  install day to today (one square per step on the board).
  product, seats, and region/country come from the licence index; without a licence the install's app name gives the product.

Every external call goes through an injectable runner: d1(sql) -> list of dicts, mixpanel(query spec) -> list of
{"key": [domain, event, utc hour], "value": n}, licenses() -> raw export list. Failures raise. The default Mixpanel
runner reads raw events for the listed domains (one Export call) and groups them as the retired JQL query did.
"""
from __future__ import annotations

import datetime as dt
import json
import os
import re
import subprocess
from pathlib import Path
from zoneinfo import ZoneInfo

from . import marketplace, mpapi

SYDNEY = ZoneInfo("Australia/Sydney")
UTC = dt.timezone.utc
CONF_APP = marketplace.CONF_APP
CACHE_PATH = Path.home() / ".local/share/remarkable-board/cache/sites.json"  # store.Store's file for this section
D1_SCRIPT = os.path.expanduser("~/.claude/skills/conf-app/scripts/d1_query.sh")
MAX_ROWS = 7
ROW_DAYS = 60  # the list can fill from older installs without changing either weekly cohort
INTERNAL = ("zenuml", "whimet", "full-stg", "lite-stg", "lite-dev", "lite-prod", "dia-stg", "asyncapi-stg",
            "diagramly", "danshuitaihejie", "async-prd", "unknown_atlassian_domain")
EVENTS = ("macro_viewed", "macro_create_succeeded", "macro_save_succeeded")
PRODUCT_BY_APP = {
    "ZenUML Diagrams and Open API Lite": "LITE",
    "ZenUML Diagrams for Confluence": "FULL",
    "ZenUML Mermaid, Sequence Diagram & Flowchart": "FULL",
    "Diagramly For Confluence": "DIAGRAMLY",
    "AsyncAPI & OpenAPI (Swagger)": "ASYNCAPI",
}
_SAFE = re.compile(r"[a-z0-9][a-z0-9._-]*")


# ---- default runners -------------------------------------------------------------------------------------
def run_d1(sql: str) -> list[dict]:
    result = subprocess.run([D1_SCRIPT, sql, "--json"], cwd=CONF_APP, capture_output=True, text=True,
                            timeout=120, check=False)
    if result.returncode:
        raise RuntimeError(f"D1 query failed: {result.stderr.strip()[-200:]}")
    rows = json.loads(result.stdout)
    if not isinstance(rows, list):
        raise RuntimeError("D1 query did not return a list")
    return rows


MixpanelUnavailable = mpapi.MixpanelUnavailable


def run_mixpanel(spec: dict) -> list[dict]:
    return rows_from_events(mpapi.export(spec["from_date"], spec["to_date"], spec["events"], spec["where"]),
                            spec["domains"])


def _utc_iso(day: dt.date) -> str:
    """Sydney midnight of `day` as a D1 timestamp string (ISO, UTC, milliseconds)."""
    start = dt.datetime.combine(day, dt.time(), tzinfo=SYDNEY).astimezone(UTC)
    return start.strftime("%Y-%m-%dT%H:%M:%S.000Z")


def _is_install(event_type: str) -> bool:
    return "install" in event_type and "uninstall" not in event_type


def _internal(key: str) -> bool:
    return any(marker in key for marker in INTERNAL)


def site_of(row: dict, clouds: dict) -> str:
    return marketplace.site_key(row.get("clientDomain")) or clouds.get(row.get("cloudId")) or row.get("cloudId") or ""


def first_installs(rows: list[dict], prior: set[tuple], clouds: dict | None = None) -> dict:
    """{key: install row}: each site's earliest install of an app it never had before."""
    first = {}
    for r in rows:
        key = site_of(r, clouds or {})
        if not key or _internal(key) or (key, r.get("app")) in prior or not _is_install(r.get("eventType", "")):
            continue
        if key not in first or r["createdAt"] < first[key]["createdAt"]:
            first[key] = r
    return first


def new_sites(rows: list[dict], prior: set[tuple], windows: dict, clouds: dict | None = None) -> dict:
    """{"now": {key: app}, "before": {key: app}}: first-ever install inside the window."""
    first = first_installs(rows, prior, clouds)
    out = {name: {} for name in windows}
    for key, r in first.items():
        sydney_day = dt.datetime.fromisoformat(r["createdAt"].replace("Z", "+00:00")).astimezone(SYDNEY).date()
        for name, (start, end) in windows.items():
            if start <= sydney_day <= end:
                out[name][key] = r.get("app", "")
    return out


def activity(mp_rows: list[dict]) -> dict:
    """{site_key: {event: set(sydney dates)}} from rows keyed [domain, event, utc-hour-number]."""
    out = {}
    for row in mp_rows:
        domain, event, hour = row["key"]
        day = dt.datetime.fromtimestamp(int(hour) * 3600, UTC).astimezone(SYDNEY).date()
        out.setdefault(str(domain).lower(), {}).setdefault(event, set()).add(day)
    return out


def steps(key: str, act: dict | None, lic: dict, start: dt.date, end: dt.date) -> list:
    """[installed, opened, created, active 3d+, paid] for one site, events counted from start to end.

    act None means the Mixpanel call failed: the three Mixpanel steps are None (unknown), not False.
    """
    paid = bool(lic.get(key, marketplace.SiteLicenses()).paid)
    if act is None:
        return [True, None, None, None, paid]
    events = act.get(key, {})
    in_window = lambda ev: {d for d in events.get(ev, ()) if start <= d <= end}  # noqa: E731
    days = set().union(*(in_window(ev) for ev in EVENTS))
    return [True, bool(in_window("macro_viewed")), bool(in_window("macro_create_succeeded")), len(days) >= 3, paid]


def funnel(cohort: dict, act: dict | None, lic: dict, start: dt.date, end: dt.date) -> list:
    """Sites per step; a step with any unknown site is None."""
    columns = zip(*(steps(key, act, lic, start, end) for key in cohort))
    return [None if None in col else sum(col) for col in columns] or [0] * 5


def previous_steps(previous: dict | None) -> dict:
    """{row name: steps} from the last saved section, keeping only rows whose Mixpanel steps were known."""
    out = {}
    for row in (previous or {}).get("rows") or []:
        known = list(row.get("steps") or [])
        if len(known) == 5 and None not in known[1:4]:
            out[row.get("name")] = known
    return out


def query(domains: list[str], first_day: dt.date, last_day: dt.date, now: dt.datetime) -> dict:
    for d in domains:
        if not _SAFE.fullmatch(d):
            raise ValueError("unexpected site key")
    from_date, to_date = mpapi.export_dates(first_day, last_day, now)  # UTC days; Sydney days are cut in Python
    return {"from_date": from_date, "to_date": to_date,
            "events": list(EVENTS), "domains": list(domains),
            "where": f'lower(string(properties["client_domain"])) in {json.dumps(list(domains))}'}


def rows_from_events(events: list[dict], domains: list[str]) -> list[dict]:
    """{"key": [domain (lower case), event, utc hour index], "value": count}, as the old JQL rows."""
    wanted = set(domains)
    counts: dict[tuple, int] = {}
    for event in events:
        p = event.get("properties", {})
        domain = str(p.get("client_domain") or "").lower()
        if domain not in wanted:
            continue
        key = (domain, event.get("event"), int(p["time"]) // 3600)
        counts[key] = counts.get(key, 0) + 1
    return [{"key": list(key), "value": n} for key, n in counts.items()]


def _date(value) -> dt.date | None:
    try:
        return dt.date.fromisoformat(str(value)[:10])
    except ValueError:
        return None


def licence_starts(records: list[dict], first_day: dt.date, last_day: dt.date) -> dict:
    """{site_key: {"date", "product", "kind": "trial"|"paid"}}: each site's newest trial or first purchase
    started inside [first_day, last_day]. A renewal moves only latestMaintenanceStartDate, so it never counts."""
    out = {}
    for rec in records:
        product = marketplace.PRODUCT_BY_KEY.get(rec.get("addonKey"))
        key = marketplace.site_key(rec.get("cloudSiteHostname"))
        if not product or not key or _internal(key):
            continue
        kind, field = {"EVALUATION": ("trial", "latestEvaluationStartDate"),
                       "COMMERCIAL": ("paid", "maintenanceStartDate")}.get(rec.get("licenseType"), (None, None))
        day = _date(rec.get(field)) if field and rec.get(field) else None
        if not day or not first_day <= day <= last_day:
            continue
        best = out.get(key)
        if not best or (day, kind == "paid") > (best["date"], best["kind"] == "paid"):
            out[key] = {"date": day, "product": product, "kind": kind}
    return out


def build(installs: list[dict], prior: set[tuple], mp_rows_for, lic: dict, today: dt.date, clouds: dict | None = None,
          starts: dict | None = None, previous=None) -> dict:
    """The section. A failed Mixpanel call (mp_rows_for raises) keeps the install and licence parts: Opened, Created
    and Active 3d+ become None (unknown), or the steps of the same row in `previous()` (the last saved section)
    when it knew them; the result is marked partial so the store fetches it again sooner."""
    windows = {"now": (today - dt.timedelta(days=6), today), "before": (today - dt.timedelta(days=13), today - dt.timedelta(days=7))}
    cohorts = new_sites(installs, prior, windows, clouds)
    first = first_installs(installs, prior, clouds)
    # one candidate per site: its newest event, install or licence start (sort key = Sydney datetime)
    events = {}
    for key, r in first.items():
        at = dt.datetime.fromisoformat(r["createdAt"].replace("Z", "+00:00")).astimezone(SYDNEY)
        events[key] = (at, at.date(), r.get("app", ""), None)
    for key, st in (starts or {}).items():
        at = dt.datetime.combine(st["date"], dt.time(), tzinfo=SYDNEY)
        if key not in events or at > events[key][0]:
            events[key] = (at, st["date"], st["product"], st)
    newest = sorted(events, key=lambda k: (events[k][0], k), reverse=True)[:MAX_ROWS]
    domains = sorted(set(cohorts["now"]) | set(cohorts["before"]) | set(newest))
    error = None
    try:
        act = activity(mp_rows_for(domains)) if domains else {}
    except Exception as failure:  # Mixpanel only feeds three funnel steps; installs and licences still show
        act, error = None, f"{type(failure).__name__}: {failure}"
    kept = previous_steps(previous() if previous and error else None)
    result = {name: funnel(cohorts[name], act, lic, *windows[name]) for name in windows}
    rows = []
    for key in newest:
        _, day, app, st = events[key]
        info = lic.get(key, marketplace.SiteLicenses())
        name = f"{key} {st['kind']}" if st else key
        reached = steps(key, act, lic, day, today)
        if act is None and name in kept:
            reached[1:4] = kept[name][1:4]
        rows.append({
            "product": st["product"] if st else info.product or PRODUCT_BY_APP.get(app, ""),
            "name": name,
            "place": info.place, "seats": marketplace.fmt_seats(info.seats),
            "steps": reached,
            "recent": windows["now"][0] <= day <= today})
    out = {"funnel": {"now": result["now"], "before": result["before"]}, "rows": rows,
           "window_labels": [f"{start:%d %b}–{end:%d %b}".upper() for start, end in windows.values()]}
    if error:
        out.update(partial=True, mixpanel_error=error[:200])
    return out


def load_previous() -> dict | None:
    try:
        return json.loads(CACHE_PATH.read_text()).get("data")
    except (OSError, ValueError, AttributeError):
        return None


def fetch(d1=None, mixpanel=None, licenses=None, now: dt.datetime | None = None, previous=load_previous) -> dict:
    d1, mixpanel = d1 or run_d1, mixpanel or run_mixpanel
    now = (now or dt.datetime.now(SYDNEY)).astimezone(SYDNEY)
    today = now.date()
    since = _utc_iso(today - dt.timedelta(days=ROW_DAYS - 1))
    installs = d1("SELECT i.clientDomain, i.cloudId, a.name AS app, i.eventType, i.createdAt FROM ForgeInstallation i "
                  f"JOIN ForgeApp a ON a.appId=i.appId WHERE i.createdAt >= '{since}' AND i.eventType NOT LIKE 'backfill%'")
    records = marketplace.load_records(licenses)
    clouds = marketplace.cloud_hosts(records)
    prior = {(site_of(r, clouds), r["app"]) for r in
             d1("SELECT DISTINCT i.clientDomain, i.cloudId, a.name AS app FROM ForgeInstallation i "
                f"JOIN ForgeApp a ON a.appId=i.appId WHERE i.createdAt < '{since}'")}
    lic = marketplace.index(records)
    first_day, last_day = today - dt.timedelta(days=ROW_DAYS - 1), today
    starts = licence_starts(records, first_day, last_day)
    return build(installs, prior, lambda domains: mixpanel(query(domains, first_day, last_day, now)), lic, today, clouds, starts,
                 previous)
