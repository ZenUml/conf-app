"""New-sites section: observed installs and Marketplace licences, two Sydney weeks.

Windows (Australia/Sydney calendar days, today included): this = today-6 .. today, before = today-13 .. today-7.

Installs come from `forge install list --json` for the four product apps (sources/forge_installs.py), not from D1.
The CLI list has no install date, so a (site, app) pair is NEW when it is absent from every earlier successful
read of that app (a private ledger under the board home). The first successful read is the baseline: its sites
are history, not new. A reinstall of the same app is not new; a different app on a known site is. A site is
counted once, with the app of its earliest new pair. Sites whose key contains an internal marker (zenuml, whimet,
*-stg, diagramly, ...) are dropped. Site key = the Forge site host without ".atlassian.net".
Migration or reinstall (迁移/重装): when the earliest Marketplace licence start of the same site and app is more than
MIGRATION_DAYS (7) Sydney days before the day of the previous read (the earliest moment the install can have
appeared; the first-seen day when there is none), the pair is a Connect-to-Forge migration or a reinstall, not a new
customer. Measuring from the previous read, not from first seen, keeps an install whose licence started inside a
long gap between reads (the seeded snapshot history has gaps of weeks) a new customer. This is the second
safeguard: a site rename is caught first by the installation id in sources/forge_installs.py. It is excluded from both install cohorts and from the install rows. The
start is the minimum of maintenanceStartDate, latestEvaluationStartDate and latestMaintenanceStartDate over every
record of that site and app, active or not: FREE (Lite) records carry only the maintenance dates, and an expired
licence before a reinstall must still count. The earliest start is used because the question is "did this customer
exist before", so a fresh trial on top of an old licence does not hide it. Pairs without a licence, or with one
starting within 7 days, are dated and counted as below. A moved pair does not hide a genuinely new pair on the same
site: a different app on that site is still new.
Install date: the Marketplace trial or first-purchase start of that site and app when it falls between the
previous read and the read that first saw the pair, else the time of that read (the section is read hourly).
Baseline gap: a window that starts before the ledger's baseline has an unknown cohort, and "tracked_since" (e.g. "06 DEC") labels the row list until the ledger covers 60 days.

Installed counts the deduplicated sites in each install cohort. Commercial counts those sites with an
active COMMERCIAL licence for any tracked app in the current Marketplace export. Both cohorts use the same
licence snapshot. A separate private snapshot provides the original macro event evidence and coverage.

The latest observed site events include Forge installs, trial starts (EVALUATION latestEvaluationStartDate)
and first commercial terms (COMMERCIAL maintenanceStartDate, not the latest renewal). The newest event
per site wins. Licence-only events do not change the install cohorts.

Row badge: the app of the displayed event, or BOTH for a Lite or Full event when the last complete Lite read and the
last complete Full read both list the site. A failed or incomplete read keeps that answer; a complete read without the
site ends it. A BOTH row carries "confirmed_at" (the older of the two reads) and "kept" when this pass did not confirm
it, so the board can show its age. First-seen pairs and licences never prove a current install. BOTH changes only the
badge, not the events, counts or steps.
"""
from __future__ import annotations

import datetime as dt
from zoneinfo import ZoneInfo

from . import forge_installs, macro_activity, macro_feed, marketplace

SYDNEY = ZoneInfo("Australia/Sydney")
MAX_ROWS = 7
MIGRATION_DAYS = 7  # a licence older than this at the previous read means a migration or reinstall
ROW_DAYS = 60  # the list can fill from older installs without changing either weekly cohort
INTERNAL = ("zenuml", "whimet", "full-stg", "lite-stg", "lite-dev", "lite-prod", "dia-stg", "asyncapi-stg",
            "diagramly", "danshuitaihejie", "async-prd", "unknown_atlassian_domain")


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
        out.append({**r, "at": at, "since": days[-1] if days else lo, "migrated": migrated})
    return out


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


def latest_events(first, starts):
    events = {}
    for key, install in first.items():
        at = install["at"].astimezone(SYDNEY)
        events[key] = (at, install["product"], "install", install.get("since") or at.date())
    for key, st in (starts or {}).items():
        at = dt.datetime.combine(st["date"], dt.time(), tzinfo=SYDNEY)
        if key not in events or at > events[key][0]:
            events[key] = (at, st["product"], st["kind"], st["date"])

    newest = sorted(events, key=lambda k: (events[k][0], k), reverse=True)[:MAX_ROWS]
    return {key: events[key] for key in newest}


def build(installs: list[dict], lic: dict, today: dt.date, starts: dict | None = None,
          tracked_since: dt.datetime | None = None, *, installs_complete: bool = True,
          commercial_complete: bool = True, activity: macro_activity.Snapshot | macro_feed.Activity | None = None,
          licensed_products: dict[str, set[str]] | None = None,
          confirmed: dict[str, dict] | None = None) -> dict:
    windows = {
        "now": (today - dt.timedelta(days=6), today),
        "before": (today - dt.timedelta(days=13), today - dt.timedelta(days=7)),
    }
    cohorts = new_sites(installs, windows)
    observed_products = {key: set(products) for key, products in (licensed_products or {}).items()}
    for row in installs:
        observed_products.setdefault(row["site"], set()).add(row["product"].lower())
    for key, row in (starts or {}).items():
        observed_products.setdefault(key, set()).add(row["product"].lower())

    lower_bounds = isinstance(activity, macro_feed.Activity)

    def steps(key, start, end):
        if lower_bounds:
            return activity.steps(key, start, end, observed_products.get(key) or macro_feed.PRODUCTS)
        return activity.steps(key, start, end) if activity is not None else [None] * 3

    counts = {}
    for name, (start, end) in windows.items():
        known = installs_complete and covered(tracked_since, start)
        cohort = cohorts[name]
        behavior, statuses = [None] * 3, ["unknown"] * 3
        if known and activity is not None and not cohort:  # no site to observe: a true zero, not an absence of events
            behavior, statuses = [0] * 3, ["exact"] * 3
        elif known and activity is not None:
            columns = list(zip(*(steps(key, start, end) for key in cohort)))
            for index, column in enumerate(columns):
                positive = sum(value is True for value in column)
                if lower_bounds and positive:
                    behavior[index], statuses[index] = positive, "lower_bound"
                elif None not in column:
                    behavior[index] = None if lower_bounds else positive
                    statuses[index] = "not_observed"
        counts[name] = {
            "behavior": behavior,
            "statuses": statuses,
            "installed": len(cohort) if known else None,
            "commercial": sum(1 for key in cohort if key in lic and lic[key].paid)
            if known and (commercial_complete or not cohort) else None,
        }

    first = first_installs(installs)
    observed_apps = {(row["site"], row["product"]) for row in installs
                     if row.get("site") and not _internal(row["site"]) and not row.get("migrated")}
    events = latest_events(first, starts)
    pair = [side for side in map((confirmed or {}).get, ("LITE", "FULL")) if side]
    both = pair[0]["sites"] & pair[1]["sites"] if len(pair) == 2 else set()
    rows = []
    for key, (at, product, kind, since) in events.items():
        info = lic.get(key, marketplace.SiteLicenses())
        installed = True if (key, product) in observed_apps else None
        commercial = True if info.paid else False if commercial_complete else None
        behavior = steps(key, since, today)
        rows.append({
            "product": product,
            "name": key if kind == "install" else f"{key} {kind}",
            "place": info.place,
            "seats": marketplace.fmt_seats(info.seats),
            "steps": [installed, *behavior, commercial],
            "recent": windows["now"][0] <= at.date() <= today,
        })
        if product in ("LITE", "FULL") and key in both:
            rows[-1].update(product="BOTH", confirmed_at=min(s["at"] for s in pair).astimezone(SYDNEY).isoformat())
            if not all(s["fresh"] for s in pair):
                rows[-1]["kept"] = True
    funnel = {name: [metrics["installed"], *metrics["behavior"], metrics["commercial"]]
              for name, metrics in counts.items()}
    out = {"funnel": funnel, "rows": rows, "forge_marketplace_only": True, "activity_snapshot_checked": True,
           "window_labels": [f"{start:%d %b}–{end:%d %b}".upper() for start, end in windows.values()]}
    if not covered(tracked_since, today - dt.timedelta(days=ROW_DAYS - 1)):
        out["tracked_since"] = f"{tracked_since.astimezone(SYDNEY):%d %b}".upper() if tracked_since else "—"
    if not commercial_complete:
        out["commercial_incomplete"] = True
    if lower_bounds:
        out["funnel_status"] = {name: [None, *metrics["statuses"], None] for name, metrics in counts.items()}
    history = activity.history if isinstance(activity, macro_feed.Activity) else activity
    if history is not None:
        out["activity_observed_through"] = history.observed_through.isoformat()
    return out


def fetch(forge=None, licenses=None, now: dt.datetime | None = None, activity_loader=macro_activity.load,
          feed_loader=None) -> dict:
    """Read the install ledger, licence export and private macro activity snapshot."""
    if forge is None:
        forge = forge_installs.observe
        feed_loader = feed_loader or macro_feed.load
    now = (now or dt.datetime.now(SYDNEY)).astimezone(SYDNEY)
    today = now.date()
    activity = activity_loader()
    if activity is not None and activity.observed_through > now:
        activity = None
    seen = forge()
    records = marketplace.load_records(licenses)
    lic = marketplace.index(records)
    starts = licence_starts(records, today - dt.timedelta(days=ROW_DAYS - 1), today)
    missing_host = any(
        r.get("addonKey") in marketplace.PRODUCT_BY_KEY and r.get("status") == "active"
        and r.get("licenseType") == "COMMERCIAL" and not marketplace.site_key(r.get("cloudSiteHostname"))
        for r in records
    )
    installs = install_dates(seen["installs"], records)
    products, activity_errors, licensed_products = {}, {}, {}
    if feed_loader is not None:
        cohort_start = today - dt.timedelta(days=13)
        first = first_installs(installs)
        latest = latest_events(first, starts)
        keys = set(latest) | {key for key, row in first.items()
                              if cohort_start <= row["at"].astimezone(SYDNEY).date() <= today}
        clouds = {}
        for row in records:
            key = marketplace.site_key(row.get("cloudSiteHostname"))
            if key in keys:
                if row.get("cloudId"):
                    clouds.setdefault(key, set()).add(row["cloudId"])
                product = marketplace.PRODUCT_BY_KEY.get(row.get("addonKey"))
                if product:
                    licensed_products.setdefault(key, set()).add(product.lower())
        scope = {key: next(iter(clouds[key])) if key in clouds else None for key in sorted(keys)
                 if len(clouds.get(key, ())) <= 1}
        first_day = min([cohort_start, *(row[3] for row in latest.values())])
        if scope:
            activity, products, activity_errors = feed_loader(activity, now, first_day, scope)
        else:
            activity = macro_feed.Activity(activity, {}, {}, {}, now)

    out = build(installs, lic, today, starts, seen["tracked_since"], installs_complete=not seen["errors"],
                commercial_complete=not missing_host, activity=activity, licensed_products=licensed_products,
                confirmed=seen.get("confirmed"))
    out["activity_feed_checked"] = True
    if products:
        out["activity_feed"] = {key: {"read_through": value.get("queried_through")}
                                for key, value in products.items()}
    if activity_errors:
        out["activity_errors"] = activity_errors
    if seen["errors"]:
        out.update(partial=True, install_error="; ".join(f"{k}: {v}" for k, v in sorted(seen["errors"].items()))[:200])
    return out
