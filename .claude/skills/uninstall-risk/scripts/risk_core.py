"""Pure logic for uninstall-risk: no network, no filesystem, no clock.

risk.py does the I/O (Forge snapshot, Marketplace SQLite, Mixpanel export, state file)
and passes plain data in here, so every rule below is testable offline.
"""
import datetime as dt
import hashlib
import json
import re

LITE_ADDON = "com.zenuml.confluence-addon-lite"
UNINSTALL_AFTER_DAYS = 60          # inferred from snapshots, see SKILL.md
TIERS = (21, 14, 7)                # report the first run a site is within each
FOLLOW_UP_SEATS = 100              # seats > this
FOLLOW_UP_VIEWERS_30D = 10         # or 30-day viewers >= this
USAGE_EVENTS = ("macro_viewed", "view_macro")


# ---------------------------------------------------------------- licence join

def parse_date(value):
    """'2026-10-14' or an ISO timestamp -> date; None/'' -> None."""
    if not value:
        return None
    return dt.date.fromisoformat(str(value)[:10])


def parse_seats(tier):
    """'931 Users' -> 931; 'Unlimited Users', None or junk -> None."""
    m = re.match(r"\s*(\d+)", str(tier or ""))
    return int(m.group(1)) if m else None


def installed_production_sites(rows):
    """Hostnames (lower case) of production installations in a Forge install-list array."""
    return {r["site"].strip().lower() for r in rows if r.get("environment") == "production"}


def group_licences(licences, addon=LITE_ADDON):
    by_host = {}
    for r in licences:
        if r.get("addonKey") != addon:
            continue
        host = (r.get("cloudSiteHostname") or "").strip().lower()
        if host:
            by_host.setdefault(host, []).append(r)
    return by_host


def classify(installed, licences, today):
    """Join installed production sites with Lite licence rows.

    Returns (at_risk, unknown, active):
      at_risk  - installed, licence rows exist, none active; dates from the row with the
                 latest maintenanceEndDate (a row without an end date sorts first and, if it is
                 the only one, gives end/predicted/days_left = None, never a crash or a drop)
      unknown  - installed, no Lite licence row at all
      active   - installed with at least one active row (hostnames only, for state diffs)
    """
    by_host = group_licences(licences)
    at_risk, unknown, active = [], [], set()
    for host in sorted(installed):
        rows = by_host.get(host)
        if not rows:
            unknown.append({"site": host, "licence": "unknown"})
            continue
        if any(r.get("status") == "active" for r in rows):
            active.add(host)
            continue
        latest = max(rows, key=lambda r: r.get("maintenanceEndDate") or "")
        end = parse_date(latest.get("maintenanceEndDate"))
        predicted = end + dt.timedelta(days=UNINSTALL_AFTER_DAYS) if end else None
        at_risk.append({
            "site": host,
            "licence": latest.get("status"),
            "seats": parse_seats(latest.get("tier")),
            "licence_end": end.isoformat() if end else None,
            "predicted_uninstall": predicted.isoformat() if predicted else None,
            "days_left": (predicted - today).days if predicted else None,
            "cloud_id": latest.get("cloudId"),
            "licence_rows": len(rows),
        })
    return at_risk, unknown, active


# ---------------------------------------------------------------- Mixpanel usage

def subdomain(host):
    """'example-acme.atlassian.net' -> 'example-acme' (the value Mixpanel stores in client_domain)."""
    return host.split(".")[0]


def export_where(hosts):
    return " or ".join(f'properties["client_domain"] == {json.dumps(subdomain(h), ensure_ascii=False)}' for h in hosts)


def dedupe(events):
    """Drop repeated export lines. Key: $insert_id; without one, a hash of the whole event."""
    seen = {}
    for e in events:
        p = e.get("properties") or {}
        key = p.get("$insert_id")
        if not key:
            key = "sha1:" + hashlib.sha1(json.dumps(e, sort_keys=True).encode()).hexdigest()
        seen.setdefault(key, e)
    return list(seen.values())


def parse_export(body):
    """Raw Export NDJSON -> list of events. Any undecodable line raises ValueError:
    a truncated body is an unknown result, not a smaller count."""
    events = []
    for n, line in enumerate(body.splitlines(), 1):
        if not line.strip():
            continue
        try:
            e = json.loads(line)
        except json.JSONDecodeError as exc:
            raise ValueError(f"export line {n} is not JSON") from exc
        if not isinstance(e, dict) or not isinstance(e.get("properties"), dict):
            raise ValueError(f"export line {n} has no properties")
        events.append(e)
    return events


def _viewer(p):
    u = p.get("user_account_id") or p.get("distinct_id")
    return u if u and not str(u).startswith("unknown") else None


def _diagram(p):
    return p.get("custom_content_id") or p.get("macro_uuid")


def summarize_usage(events, today):
    """Counts from already-parsed export events. A Lite site's client_domain can also carry
    Full events; events whose product_type says another product are excluded (an event
    without product_type is kept, as older Lite events lack it)."""
    raw = len(events)
    events = dedupe(events)
    ev = [e["properties"] for e in events if e["properties"].get("product_type") in ("lite", None)]

    def day(p):
        return dt.datetime.fromtimestamp(p["time"], dt.timezone.utc).date()

    recent = [p for p in ev if (today - day(p)).days <= 30]
    return {
        "status": "ok",
        "viewers_30d": len({_viewer(p) for p in recent} - {None}),
        "viewers_all": len({_viewer(p) for p in ev} - {None}),
        "diagrams": len({_diagram(p) for p in ev} - {None}),
        "spaces": len({p.get("confluence_space") for p in ev} - {None, "unknown_space"}),
        "last_view": max(day(p) for p in ev).isoformat() if ev else None,
        "events_raw": raw,
        "events_unique": len(events),
    }


def usage_by_site(events, hosts, today):
    """Split one export of many sites, then summarize each as its own export. A row of no
    requested site raises ValueError: the response is not the one asked for."""
    rows = {subdomain(h): [] for h in hosts}
    for e in events:
        sub = e["properties"].get("client_domain")
        if sub not in rows:
            raise ValueError("export has a row for a site that was not requested")
        rows[sub].append(e)
    return {h: summarize_usage(rows[subdomain(h)], today) for h in hosts}


def unknown_usage(reason):
    return {"status": "unknown", "reason": reason}


# ---------------------------------------------------------------- output rules

def follow_up(site):
    """'yes' / 'no' / 'unknown'. Seats alone can say yes; 'no' needs known usage."""
    seats = site.get("seats")
    usage = site.get("usage") or {}
    if seats is not None and seats > FOLLOW_UP_SEATS:
        return "yes"
    if usage.get("status") == "ok":
        return "yes" if usage["viewers_30d"] >= FOLLOW_UP_VIEWERS_30D else "no"
    return "unknown"


def sort_key(site):
    usage = site.get("usage") or {}
    v30 = usage.get("viewers_30d") if usage.get("status") == "ok" else -1
    return (site.get("predicted_uninstall") or "9999-12-31", -v30, site["site"])


# ---------------------------------------------------------------- state diff

def crossed_tiers(days_left):
    return sorted(t for t in TIERS if days_left is not None and days_left <= t)


def diff_state(prev, at_risk, unknown, active, installed, today):
    """Compare this run with the stored state.

    prev: {"sites": {host: {...}}} or {} on the first run.
    Returns (changes, new_state_sites). A site's tiers are reported once: when a run first
    finds it within several tiers at once, only the tightest is reported and all are marked.
    Removed and back-to-active sites are reported once and then dropped from state.
    """
    old = (prev or {}).get("sites", {})
    today_s = today.isoformat()
    changes = {"newly_at_risk": [], "tier": [], "removed": [], "back_to_active": [], "licence_known": []}
    sites = {}

    for s in at_risk + unknown:
        host = s["site"]
        rec = dict(old.get(host) or {})
        is_new = host not in old
        kind = "at_risk" if "licence_end" in s else "unknown"
        if is_new:
            rec["first_seen"] = today_s
        elif rec.get("kind") == "unknown" and kind == "at_risk":
            changes["licence_known"].append(host)
        alerted = set(rec.get("alerted_tiers", []))
        now_within = set(crossed_tiers(s.get("days_left")))
        fresh = now_within - alerted
        if is_new:
            changes["newly_at_risk"].append({"site": host, "kind": kind,
                                             "tier": min(fresh) if fresh else None})
        elif fresh:
            changes["tier"].append({"site": host, "tier": min(fresh), "days_left": s["days_left"]})
        # Keep only tiers still applicable, so an extended licence can alert again later.
        rec["alerted_tiers"] = sorted((alerted & now_within) | fresh, reverse=True)
        rec.update(kind=kind, licence_end=s.get("licence_end"), seats=s.get("seats"),
                   predicted_uninstall=s.get("predicted_uninstall"), last_seen=today_s)
        sites[host] = rec

    for host, rec in sorted(old.items()):
        if host in sites:
            continue
        if host not in installed:
            changes["removed"].append({"site": host, "licence_end": rec.get("licence_end"),
                                       "predicted_uninstall": rec.get("predicted_uninstall"),
                                       "first_seen": rec.get("first_seen")})
        elif host in active:
            changes["back_to_active"].append({"site": host, "licence_end": rec.get("licence_end")})
        else:
            sites[host] = rec   # neither listed nor gone: cannot happen with consistent inputs
    return changes, sites


def has_changes(changes):
    return any(changes[k] for k in changes)
