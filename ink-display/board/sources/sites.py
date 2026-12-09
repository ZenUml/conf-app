"""New-sites section: install funnel, this week against the week before.

Windows (Australia/Sydney calendar days, today included): this = today-6 .. today, before = today-13 .. today-7.

Installs come from `forge install list --json` for the four product apps (sources/forge_installs.py), not from D1.
The CLI list has no install date, so a (site, app) pair is NEW when it is absent from every earlier successful
read of that app (a private ledger under the board home). The first successful read is the baseline: its sites
are history, not new. A reinstall of the same app is not new; a different app on a known site is. A site is
counted once, with the app of its earliest new pair. Sites whose key contains an internal marker (zenuml, whimet,
*-stg, diagramly, ...) are dropped. Site key = the Forge site host without ".atlassian.net" (Mixpanel's
client_domain).
Migration or reinstall (迁移/重装): when the earliest Marketplace licence start of the same site and app is more than
MIGRATION_DAYS (7) Sydney days before the day of the previous read (the earliest moment the install can have
appeared; the first-seen day when there is none), the pair is a Connect-to-Forge migration or a reinstall, not a new
customer. Measuring from the previous read, not from first seen, keeps an install whose licence started inside a
long gap between reads (the seeded snapshot history has gaps of weeks) a new customer. This is the second
safeguard: a site rename is caught first by the installation id in sources/forge_installs.py. It is dropped from the funnel (funnel.now and funnel.before) and from the rows. The
start is the minimum of maintenanceStartDate, latestEvaluationStartDate and latestMaintenanceStartDate over every
record of that site and app, active or not: FREE (Lite) records carry only the maintenance dates, and an expired
licence before a reinstall must still count. The earliest start is used because the question is "did this customer
exist before", so a fresh trial on top of an old licence does not hide it. Pairs without a licence, or with one
starting within 7 days, are dated and counted as below. A moved pair does not hide a genuinely new pair on the same
site: a different app on that site is still new.
Install date: the Marketplace trial or first-purchase start of that site and app when it falls between the
previous read and the read that first saw the pair, else the time of that read (the section is read hourly).
Baseline gap: a window that starts before the ledger's baseline has an unknown cohort, so its funnel is all None
(drawn as dashes), and "tracked_since" (e.g. "06 DEC") labels the row list until the ledger covers 60 days.

Funnel steps, counted over the window's new sites (Mixpanel project 3373228, events from window start to
window end; the "before" cohort is cut at the end of its own window):
  Installed   the new sites
  Opened      >= 1 macro_viewed
  Created     >= 1 macro_create_succeeded
  Active 3d+  macro_viewed / macro_create_succeeded / macro_save_succeeded on >= 3 distinct Sydney days
  Paid        an active COMMERCIAL licence (Marketplace export)
Mixpanel feeds only Opened, Created and Active 3d+. When it fails, those steps are None (unknown), or kept from the
last saved section for the same row, and the section is marked partial.
Licence entries (rows only, never the funnel): a trial or first purchase on an app the site already has makes no
new pair, so the Marketplace export is read too. A trial is an EVALUATION record whose latestEvaluationStartDate
is inside the row window; a purchase is a COMMERCIAL record whose maintenanceStartDate (first term start, a renewal
only moves latestMaintenanceStartDate) is inside it. Dates are Sydney calendar days. A site shows one row, with its
newest event, install or licence; a licence row is named "<site> trial" or "<site> paid". The funnel (funnel.now
and funnel.before) counts installs only, so a trial on an installed app never moves it.
rows: the newest new sites of the last 60 days, newest first, max 7 (the funnel still uses only the two 7-day
  windows). recent = the site is new in this window (the board draws a dashed line where recent rows end).
  steps = the five funnel steps above, each True when the site reached it, counted from the site's install day
  to today (one square per step on the board).
  product, seats, and region/country come from the licence index; without a licence the install's app gives the product.

Every external call goes through an injectable runner: forge() -> forge_installs.observe() result,
mixpanel(query spec) -> list of {"key": [domain, event, utc hour], "value": n}, licenses() -> raw export list.
Forge and licence failures raise (a single failed app read only marks the section partial). The default Mixpanel
runner reads raw events for the listed domains (one Export call) and groups them as the retired JQL query did.
"""
from __future__ import annotations

import datetime as dt
import json
import re
from pathlib import Path
from zoneinfo import ZoneInfo

from . import forge_installs, marketplace, mpapi

SYDNEY = ZoneInfo("Australia/Sydney")
UTC = dt.timezone.utc
CONF_APP = marketplace.CONF_APP
CACHE_PATH = Path.home() / ".local/share/remarkable-board/cache/sites.json"  # store.Store's file for this section
MAX_ROWS = 7
MIGRATION_DAYS = 7  # a licence older than this at the previous read means a migration or reinstall
ROW_DAYS = 60  # the list can fill from older installs without changing either weekly cohort
INTERNAL = ("zenuml", "whimet", "full-stg", "lite-stg", "lite-dev", "lite-prod", "dia-stg", "asyncapi-stg",
            "diagramly", "danshuitaihejie", "async-prd", "unknown_atlassian_domain")
EVENTS = ("macro_viewed", "macro_create_succeeded", "macro_save_succeeded")
_SAFE = re.compile(r"[a-z0-9][a-z0-9._-]*")


# ---- default runners -------------------------------------------------------------------------------------
MixpanelUnavailable = mpapi.MixpanelUnavailable


def run_mixpanel(spec: dict) -> list[dict]:
    return rows_from_events(mpapi.export(spec["from_date"], spec["to_date"], spec["events"], spec["where"]),
                            spec["domains"])


def _internal(key: str) -> bool:
    return any(marker in key for marker in INTERNAL)


def first_installs(installs: list[dict]) -> dict:
    """{key: install}: each site's earliest new (site, app) pair; internal sites and migrated pairs dropped."""
    first = {}
    for r in installs:
        key = r.get("site") or ""
        if not key or _internal(key) or r.get("migrated"):
            continue
        if key not in first or r["at"] < first[key]["at"]:
            first[key] = r
    return first


def new_sites(installs: list[dict], windows: dict) -> dict:
    """{"now": {key: product}, "before": {key: product}}: the site's first new pair falls inside the window."""
    out = {name: {} for name in windows}
    for key, r in first_installs(installs).items():
        day = r["at"].astimezone(SYDNEY).date()
        for name, (start, end) in windows.items():
            if start <= day <= end:
                out[name][key] = r["product"]
    return out


def install_dates(installs: list[dict], records: list[dict]) -> list[dict]:
    """Each new pair with "at": the Marketplace trial or first-purchase start of that site and app when it falls
    between the previous read and the read that first saw the pair (Sydney days), else the first-seen time.
    "since" is the earliest day it can have happened (that start, else the previous read's day): the row's steps
    count from there, so a macro opened on the install day before the read that saw it still counts.
    "migrated" is True when the earliest licence start of that site and app is more than MIGRATION_DAYS before the
    previous read's day (a migration or reinstall, not a new customer)."""
    starts, earliest = {}, {}
    for rec in records:
        key, product = marketplace.site_key(rec.get("cloudSiteHostname")), marketplace.PRODUCT_BY_KEY.get(rec.get("addonKey"))
        for field in ("latestEvaluationStartDate", "maintenanceStartDate"):
            day = _date(rec.get(field)) if rec.get(field) else None
            if key and product and day:
                starts.setdefault((key, product), set()).add(day)
        for field in ("maintenanceStartDate", "latestEvaluationStartDate", "latestMaintenanceStartDate"):
            day = _date(rec.get(field)) if rec.get(field) else None
            if key and product and day and day < earliest.get((key, product), dt.date.max):
                earliest[(key, product)] = day
    out = []
    for r in installs:
        seen = r["first_seen"].astimezone(SYDNEY)
        lo = r["after"].astimezone(SYDNEY).date() if r.get("after") else seen.date()
        days = sorted(d for d in starts.get((r["site"], r["product"]), ()) if lo <= d <= seen.date())
        at = dt.datetime.combine(days[-1], dt.time(), tzinfo=SYDNEY) if days and days[-1] < seen.date() else seen
        first = earliest.get((r["site"], r["product"]))
        migrated = first is not None and (lo - first).days > MIGRATION_DAYS  # lo: the previous read's day
        out.append({**r, "at": at, "since": days[-1] if days else lo, "migrated": migrated})  # earliest day the install can have happened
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


def covered(tracked_since: dt.datetime | None, first_day: dt.date) -> bool:
    """True when installs were tracked from the start of first_day (Sydney): every new pair since then is known."""
    return tracked_since is not None and tracked_since <= dt.datetime.combine(first_day, dt.time(), tzinfo=SYDNEY)


def build(installs: list[dict], mp_rows_for, lic: dict, today: dt.date, starts: dict | None = None, previous=None,
          tracked_since: dt.datetime | None = None) -> dict:
    """The section. installs = new (site, app) pairs with "at" and "product" (install_dates).

    A window that starts before tracked_since (the install ledger's baseline) has an unknown cohort: its funnel is
    all None, never a count that would read as "no new sites" or "every site is new". The rows show only what is
    known, and "tracked_since" labels the list while the ledger is younger than the 60-day row window.
    A failed Mixpanel call (mp_rows_for raises) keeps the install and licence parts: Opened, Created and Active 3d+
    become None (unknown), or the steps of the same row in `previous()` (the last saved section) when it knew them;
    the result is marked partial so the store fetches it again sooner."""
    windows = {"now": (today - dt.timedelta(days=6), today), "before": (today - dt.timedelta(days=13), today - dt.timedelta(days=7))}
    cohorts = new_sites(installs, windows)
    first = first_installs(installs)
    # one candidate per site: its newest event, install or licence start (sort key = Sydney datetime)
    events = {}
    for key, r in first.items():
        at = r["at"].astimezone(SYDNEY)
        events[key] = (at, at.date(), r["product"], None, r.get("since") or at.date())
    for key, st in (starts or {}).items():
        at = dt.datetime.combine(st["date"], dt.time(), tzinfo=SYDNEY)
        if key not in events or at > events[key][0]:
            events[key] = (at, st["date"], st["product"], st, st["date"])
    newest = sorted(events, key=lambda k: (events[k][0], k), reverse=True)[:MAX_ROWS]
    known = {name: covered(tracked_since, start) for name, (start, _) in windows.items()}
    domains = sorted(set(newest) | {k for name in windows if known[name] for k in cohorts[name]})
    error = None
    try:
        act = activity(mp_rows_for(domains)) if domains else {}
    except Exception as failure:  # Mixpanel only feeds three funnel steps; installs and licences still show
        act, error = None, f"{type(failure).__name__}: {failure}"
    kept = previous_steps(previous() if previous and error else None)
    result = {name: funnel(cohorts[name], act, lic, *windows[name]) if known[name] else [None] * 5 for name in windows}
    rows = []
    for key in newest:
        _, day, product, st, since = events[key]
        info = lic.get(key, marketplace.SiteLicenses())
        name = f"{key} {st['kind']}" if st else key
        reached = steps(key, act, lic, since, today)
        if act is None and name in kept:
            reached[1:4] = kept[name][1:4]
        rows.append({
            "product": st["product"] if st else info.product or product,
            "name": name,
            "place": info.place, "seats": marketplace.fmt_seats(info.seats),
            "steps": reached,
            "recent": windows["now"][0] <= day <= today})
    out = {"funnel": {"now": result["now"], "before": result["before"]}, "rows": rows,
           "window_labels": [f"{start:%d %b}–{end:%d %b}".upper() for start, end in windows.values()]}
    if not covered(tracked_since, today - dt.timedelta(days=ROW_DAYS - 1)):
        out["tracked_since"] = f"{tracked_since.astimezone(SYDNEY):%d %b}".upper() if tracked_since else "—"
    if error:
        out.update(partial=True, mixpanel_error=error[:200])
    return out


def load_previous() -> dict | None:
    try:
        return json.loads(CACHE_PATH.read_text()).get("data")
    except (OSError, ValueError, AttributeError):
        return None


def fetch(forge=None, mixpanel=None, licenses=None, now: dt.datetime | None = None, previous=load_previous) -> dict:
    """forge() -> forge_installs.observe() result; the default reads the Forge CLI and updates the private ledger."""
    forge, mixpanel = forge or forge_installs.observe, mixpanel or run_mixpanel
    now = (now or dt.datetime.now(SYDNEY)).astimezone(SYDNEY)
    today = now.date()
    seen = forge()
    records = marketplace.load_records(licenses)
    lic = marketplace.index(records)
    first_day, last_day = today - dt.timedelta(days=ROW_DAYS - 1), today
    starts = licence_starts(records, first_day, last_day)
    out = build(install_dates(seen["installs"], records), lambda domains: mixpanel(query(domains, first_day, last_day, now)),
                lic, today, starts, previous, seen["tracked_since"])
    if seen["errors"]:  # a failed app read keeps its ledger; fetch again sooner
        out.update(partial=True, install_error="; ".join(f"{k}: {v}" for k, v in sorted(seen["errors"].items()))[:200])
    return out
