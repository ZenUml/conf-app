"""Read-only EC2 inventory and Spot quotes, with separately dated billing observations.

The amp-runner profile owns this board's AWS account and may read Cost Explorer
(ce:GetCostAndUsage only). Absent billing observations are unknown, never zero. Console credits
live outside Git, with their original observation timestamp.

Credit left is an estimate: that console snapshot less the credits Cost Explorer shows applied from the
snapshot's UTC date on, and less what the day before it posted after the console was read (see
late_credits). The snapshot alone is never shown.
The method cannot see a new or an expired grant; only a new console snapshot corrects that. On-Demand prices come from the public files
behind the AWS EC2 pricing page: the profile may not call the Pricing API.
Only CI runners (a conf-ci-pool or diagramly-ci-pool tag key) are listed; running ones show uptime from LaunchTime.
Up to MAX_SERVERS runners are returned, running first; the footer counts shown of total.
"""
from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
import gzip
import json
from pathlib import Path
import shutil
import subprocess
import urllib.parse
import urllib.request
from zoneinfo import ZoneInfo

from .gcp import duration, money, money_total

HOME = Path.home() / ".local/share/remarkable-board"
PROFILE = "amp-runner"
MELBOURNE = ZoneInfo("Australia/Melbourne")
COST_SECONDS = 3600
PRICE_HOST = "https://b0.p.awsstatic.com"
LOCATIONS = "/locations/1.0/aws/current/locations.json"
ON_DEMAND = "/pricing/2.0/meteredUnitMaps/ec2/USD/current/ec2-ondemand-without-sec-sel/{}/Linux/index.json"
CREDIT_LOOKBACK = timedelta(days=90)  # credits before the snapshot, to find what it had not yet counted
PRICE_SECONDS = 86400
PRICE_KEEP_SECONDS = 7 * 86400  # when reads fail, an older price is unknown
POOL_TAGS = {"conf-ci-pool", "diagramly-ci-pool"}  # CI runners; other instances stay off the board
MAX_SERVERS = 10  # rows the board draws (layout.MAX_SERVER_ROWS); running runners sort first


def run(*args):
    result = subprocess.run([shutil.which("aws") or "/opt/homebrew/bin/aws", "--profile", PROFILE,
                             *args, "--output", "json", "--no-cli-pager"],
                            capture_output=True, text=True, check=True, timeout=60)
    return json.loads(result.stdout)


def snapshot(path):
    try:
        data = json.loads(path.read_text())
        # Reject undated snapshots rather than claiming a fresh observation on every poll.
        if datetime.fromisoformat(data["checked_at"]).tzinfo is None:
            return {}
        return data
    except (OSError, ValueError, KeyError, TypeError):
        return {}


def get_json(path):
    with urllib.request.urlopen(PRICE_HOST + path, timeout=10) as response:
        body = response.read()  # gzip even when the request does not ask for it
    return json.loads(gzip.decompress(body) if body[:2] == b"\x1f\x8b" else body)


def on_demand_rates(get, home, region, now):
    """{instance type: USD per hour} for shared Linux On-Demand servers in one region, read once a day.

    One file (about 60 KB) lists every type in the region, so a new type needs no new read."""
    path = home / f"cache/aws-on-demand-{region}.json"
    cached = snapshot(path)
    age = (now - datetime.fromisoformat(cached["checked_at"])).total_seconds() if cached else -1
    if 0 <= age < PRICE_SECONDS:
        return cached["rates"]
    try:
        name = next(n for n, v in get(LOCATIONS).items() if v["code"] == region and v["type"] == "AWS Region")
        prices = get(ON_DEMAND.format(urllib.parse.quote(name)))
        if prices["manifest"]["currencyCode"] != "USD":
            raise ValueError("price file is not in USD")
        rates = {p["Instance Type"]: float(p["price"]) for p in prices["regions"][name].values()
                 if p["Operating System"] == "Linux" and p["Pre Installed S/W"] == "NA" and float(p["price"]) > 0}
        if not rates:
            raise ValueError("price file is empty")
    except Exception:  # an undocumented file: no failure of it may hide the inventory
        return cached["rates"] if 0 <= age < PRICE_KEEP_SECONDS else {}
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps({"checked_at": now.isoformat(), "rates": rates}))
    return rates


def cost_pages(runner, start, end, granularity, *scope):
    """ResultsByTime rows of one Cost Explorer read. Follows NextPageToken; a period can span two pages."""
    args = ["ce", "get-cost-and-usage", "--region", "us-east-1", "--time-period", f"Start={start},End={end}",
            "--granularity", granularity, "--metrics", "UnblendedCost", *scope]
    token = None
    while True:
        result = runner(*args, *(["--next-page-token", token] if token else []))
        yield from result["ResultsByTime"]
        token = result.get("NextPageToken")
        if not token:
            return


def hourly_rows(runner, start, end):
    """Unblended USD before credits, {hour start: amount}."""
    not_credit = json.dumps({"Not": {"Dimensions": {"Key": "RECORD_TYPE", "Values": ["Credit"]}}})
    return {r["TimePeriod"]["Start"]: float(r["Total"]["UnblendedCost"]["Amount"])
            for r in cost_pages(runner, start, end, "HOURLY", "--filter", not_credit)}


def daily_rows(runner, start, end):
    """UTC days from one read grouped by record type: (USD before credits, USD of credits applied).

    One grouped read gives both, so the credit estimate costs no extra request."""
    cost, credit = {}, {}
    for row in cost_pages(runner, start, end, "DAILY", "--group-by", "Type=DIMENSION,Key=RECORD_TYPE"):
        day = row["TimePeriod"]["Start"]
        cost.setdefault(day, 0.0)
        credit.setdefault(day, 0.0)
        for group in row["Groups"]:
            amount = float(group["Metrics"]["UnblendedCost"]["Amount"])
            if group["Keys"] == ["Credit"]:
                credit[day] -= amount  # Cost Explorer reports credits as negative amounts
            else:
                cost[day] += amount
    return cost, credit


def late_credits(applied, counted):
    """Credits of the day before the snapshot that were posted after the console was read.

    `counted` is what the snapshot shows as used (total less remaining). Cost Explorer can show more for the
    days before the snapshot; up to that last day's amount, the difference arrived late. A larger difference
    comes from credits the snapshot does not list, so nothing is taken."""
    excess = applied["before"] - counted
    return excess if 0 < excess <= applied["last_day"] else 0.0


def melbourne_costs(hours, utc_days, now, window):
    """Melbourne days from hourly data, which Cost Explorer keeps for 14 days only (opt-in feature).

    Returns None until the hourly data matches the last complete UTC day: right after the opt-in,
    Cost Explorer answers every hour with 0. A day counts only when its whole Melbourne span is inside
    the window. When the month started before the window, its first hours come from UTC days."""
    check = (now.astimezone(timezone.utc) - timedelta(days=1)).date()
    hourly_check = sum(v for t, v in hours.items() if t.date() == check)
    if abs(hourly_check - utc_days.get(check.isoformat(), 0.0)) > max(0.05, 0.02 * hourly_check):
        return None
    days = {}
    for t, v in hours.items():
        local = t.astimezone(MELBOURNE).date()
        if datetime.combine(local, datetime.min.time(), MELBOURNE) >= window:
            days[local.isoformat()] = days.get(local.isoformat(), 0.0) + v
    month_start = datetime.combine(now.astimezone(MELBOURNE).date().replace(day=1), datetime.min.time(), MELBOURNE)
    approx = month_start < window
    if approx:  # UTC days from the 1st up to a UTC midnight inside the window, then hourly data
        join = (window + timedelta(days=1)).replace(hour=0)
        month = (sum(v for d, v in utc_days.items() if month_start.date().isoformat() <= d < join.date().isoformat())
                 + sum(v for t, v in hours.items() if t >= join))
    else:
        month = sum(v for t, v in hours.items() if t >= month_start)
    return {"checked_at": now.isoformat(), "basis": "melbourne", "daily": days, "month": month,
            "month_approx": approx}


def live_costs(runner, now, since=None):
    """Live Cost Explorer read, or None when the read is denied or empty. Two paid requests ($0.01 each).

    Needs only ce:GetCostAndUsage. Hourly data gives Melbourne days; until it is available the read falls
    back to UTC days, which is all daily granularity offers. A failure leaves the dated snapshot in place.
    With `since` (a date), the read also sums the credits applied from that UTC day on and before it."""
    stamp = lambda t: t.strftime("%Y-%m-%dT%H:%M:%SZ")
    now_utc = now.astimezone(timezone.utc)
    end = now_utc.replace(minute=0, second=0, microsecond=0) + timedelta(hours=1)
    window = end - timedelta(days=14) + timedelta(hours=1)  # stay inside the 14-day limit
    first = min(now.astimezone(MELBOURNE).date().replace(day=1), now_utc.date() - timedelta(days=14))
    try:
        utc_days, credit_days = daily_rows(runner, min(first, since - CREDIT_LOOKBACK if since else first),
                                         now_utc.date() + timedelta(days=1))
    except (subprocess.SubprocessError, KeyError, ValueError, TypeError):
        return None
    if not utc_days:
        return None
    applied = {}
    if since:
        cut = since.isoformat()
        applied = {"credits_applied": {
            "since": cut, "amount": sum(v for d, v in credit_days.items() if d >= cut),
            "before": sum(v for d, v in credit_days.items() if d < cut),
            "last_day": credit_days.get((since - timedelta(days=1)).isoformat(), 0.0)}}
    try:
        hours = {datetime.fromisoformat(k.replace("Z", "+00:00")): v
                 for k, v in hourly_rows(runner, stamp(window), stamp(end)).items()}
        hourly = melbourne_costs(hours, utc_days, now, window) if hours else None
        if hourly:
            return {**hourly, **applied}
    except (subprocess.SubprocessError, KeyError, ValueError, TypeError):
        pass  # hourly granularity not enabled
    return {"checked_at": now.isoformat(), "basis": "utc", "daily": utc_days, **applied}


def cached_costs(runner, home, now, since=None):
    """Reuse a live read for an hour: each request costs $0.01 and Cost Explorer updates a few times a day.

    A read made for another credit start date is not reused. A failed read returns the last one, marked stale."""
    path = home / "cache/aws-costs.json"
    cached = snapshot(path)
    covers = not since or (cached.get("credits_applied") or {}).get("since") == since.isoformat()
    if cached and covers and 0 <= (now - datetime.fromisoformat(cached["checked_at"])).total_seconds() < COST_SECONDS:
        return cached
    live = live_costs(runner, now, since)
    if live:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(live))
        return live
    return {**cached, "stale": True} if cached else None


def fetch(runner=run, home=HOME, now=None, get=get_json):
    now = now or datetime.now().astimezone()
    regions = runner("ec2", "describe-regions", "--region", "us-east-1")["Regions"]

    def inventory(region):
        region = region["RegionName"]
        result = runner("ec2", "describe-instances", "--region", region,
                        "--filters", "Name=instance-state-name,Values=pending,running,stopping,stopped")
        instances = [i for r in result["Reservations"] for i in r["Instances"]
                     if POOL_TAGS & {t["Key"] for t in i.get("Tags", [])}]
        if not instances:
            return []
        volumes = runner("ec2", "describe-volumes", "--region", region)["Volumes"]
        sizes = {v["VolumeId"]: v["Size"] for v in volumes}
        rows, on_demand = [], None
        for item in instances:
            state = item["State"]["Name"]
            lifecycle = item.get("InstanceLifecycle")  # absent for On-Demand
            spot = lifecycle == "spot"
            rate = None
            if item.get("PlatformDetails") != "Linux/UNIX" or item["Placement"].get("Tenancy") != "default":
                pass  # both price sources below are for shared Linux servers
            elif spot:
                try:
                    history = runner("ec2", "describe-spot-price-history", "--region", region,
                                     "--instance-types", item["InstanceType"], "--product-descriptions", "Linux/UNIX",
                                     "--availability-zone", item["Placement"]["AvailabilityZone"],
                                     "--start-time", now.astimezone(timezone.utc).isoformat())
                    points = sorted(history["SpotPriceHistory"], key=lambda p: p["Timestamp"], reverse=True)
                    if points:
                        rate = float(points[0]["SpotPrice"])
                except subprocess.SubprocessError:
                    pass  # inventory is still useful without a quote
            elif lifecycle is None:
                if on_demand is None:
                    on_demand = on_demand_rates(get, home, region, now)
                rate = on_demand.get(item["InstanceType"])
            disks = [m["Ebs"]["VolumeId"] for m in item.get("BlockDeviceMappings", []) if "Ebs" in m]
            disk = f"{sum(sizes[v] for v in disks)} GB" if disks and all(v in sizes for v in disks) else "—"
            name = next((t["Value"] for t in item.get("Tags", []) if t["Key"] == "Name"), item["InstanceId"])
            status = state
            if state == "running" and item.get("LaunchTime"):
                status += " " + duration(datetime.fromisoformat(item["LaunchTime"]), now)  # uptime
            rows.append({"name": name, "machine": item["InstanceType"], "disk": disk,
                         "status": status + (", spot" if spot else ""), "up": state == "running",
                         "rate": f"{rate:.4f}" if rate is not None else "—"})
        return rows

    with ThreadPoolExecutor(max_workers=6) as pool:
        rows = [row for group in pool.map(inventory, regions) for row in group]
    rows.sort(key=lambda r: (not r["up"], r["name"]))
    billing = snapshot(home / "aws-billing.json")
    if billing and datetime.fromisoformat(billing["checked_at"]) > now:
        billing = {}
    credits = billing.get("credits")
    checked = billing.get("checked_at")
    since = datetime.fromisoformat(checked).astimezone(timezone.utc).date() if credits else None
    live = cached_costs(runner, home, now, since)
    if live:  # a successful Cost Explorer read supersedes the hand-written snapshot
        billing = {**billing, "costs": live}
    # Sum every credit type, not Activate alone.
    total = sum(c["total"] for c in credits) if credits else None
    remaining = None
    applied = (live or {}).get("credits_applied") or {}
    if since and applied.get("since") == since.isoformat():
        base = sum(c["remaining"] for c in credits)
        left = base - applied["amount"] - late_credits(applied, total - base)
        remaining = left if left >= 0 else None  # below zero: a grant the snapshot does not hold
    fresh = remaining is not None and not live.get("stale")
    credit_label = "EST CREDIT LEFT" if fresh else "EST CREDIT STALE"
    observed = datetime.fromisoformat(checked).astimezone().strftime("%d %b %H:%M") if checked else "—"
    # Unblended USD before credits, per Melbourne day when hourly data exists, else per UTC day.
    # Missing days stay unknown.
    costs = billing.get("costs") or {}
    by_day = {d: float(v) for d, v in (costs.get("daily") or {}).items()}
    cost_at = costs.get("checked_at")
    cost_stale = bool(cost_at) and (now - datetime.fromisoformat(cost_at)).total_seconds() > 86400
    melbourne = costs.get("basis") == "melbourne"
    today = now.astimezone(MELBOURNE if melbourne else timezone.utc).date()
    cost_days = [today - timedelta(days=n) for n in range(14, 0, -1)]
    daily = [{"day": f"{d.day}", "cost": round(by_day[d.isoformat()], 2) if d.isoformat() in by_day else None}
             for d in cost_days] if by_day else []
    month_prefix = today.strftime("%Y-%m")
    month = costs.get("month")
    if month is None and by_day:
        month = sum(v for k, v in by_day.items() if k.startswith(month_prefix))
    yesterday = by_day.get((today - timedelta(days=1)).isoformat())
    cost_label = datetime.fromisoformat(cost_at).astimezone().strftime("%d %b %H:%M") if cost_at else None
    footer = f"EC2 {now:%d %b %H:%M} / credit est {observed} less applied / {min(MAX_SERVERS, len(rows))} of {len(rows)} VMs / USD, VM quotes only"
    if cost_label:
        footer = (f"{'STALE ' if cost_stale else ''}cost read {cost_label} / {'Melbourne days' if melbourne else 'UTC days'}{', month start UTC' if costs.get('month_approx') else ''} / before credits / credit est {observed} less applied / "
                  f"{min(MAX_SERVERS, len(rows))} of {len(rows)} VMs")
    return {"today": money(by_day.get(today.isoformat())), "yesterday": money(yesterday), "month": money(month),
            "month_label": now.strftime("%b").upper(),
            "credit": money(remaining), "credit_total": money_total(total) if total is not None else "—",
            "credit_label": credit_label, "daily": daily, "billing_status": "COST DATA UNAVAILABLE",
            "billing_detail": "Awaiting billing report / access", "cost_stale": cost_stale, "servers": rows[:MAX_SERVERS], "footer": footer}
