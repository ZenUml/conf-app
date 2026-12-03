"""Google Cloud section: servers, spend and credit for staging-zenuml-27954.

Servers: `gcloud compute instances list`; name without the `diagramly-` prefix; status `up 3h` or
`off 11m` (`, spot` for SPOT); up first, then most recently stopped; max 5.
Spend: BigQuery billing export, cost before credits, all projects on the account, days in Australia/Sydney.
Credit: ~/.local/share/kindle-quota/gcp_cost.json (credit_left, credit_total), written by the Kindle job.
Raises on failure of gcloud or bq. A missing credit file shows "--".
"""
from __future__ import annotations

import json
import shutil
import subprocess
from datetime import datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

PROJECT = "staging-zenuml-27954"
TABLE = f"{PROJECT}.billing_export.gcp_billing_export_v1_013CED_7C01D9_E7C0B6"
COST_FILE = Path.home() / ".local/share/kindle-quota/gcp_cost.json"
PRICE_FILE = Path.home() / ".local/share/remarkable-board/gcp-prices.json"
SYDNEY = ZoneInfo("Australia/Sydney")
UNKNOWN = "--"
MAX_SERVERS = 5
DAYS = 14

def _tool(name: str) -> str:
    return shutil.which(name) or f"/opt/homebrew/bin/{name}"


def run_gcloud() -> str:
    return subprocess.run([_tool("gcloud"), "compute", "instances", "list", "--project", PROJECT,
                           "--format=json"], capture_output=True, text=True, timeout=60, check=True).stdout


def run_bq(sql: str) -> str:
    return subprocess.run([_tool("bq"), "query", f"--project_id={PROJECT}", "--use_legacy_sql=false",
                           "--format=json", sql], capture_output=True, text=True, timeout=120, check=True).stdout


def money(value) -> str:
    if value is None:
        return UNKNOWN
    return f"${value:,.0f}" if value >= 1 else f"${value:.2f}"


def money_total(value) -> str:
    if value is None:
        return UNKNOWN
    return f"${value / 1000:.3g}K" if value >= 1000 else f"${value:,.0f}"


def duration(since: datetime, now: datetime) -> str:
    minutes = max(0, int((now - since).total_seconds() // 60))
    if minutes < 60:
        return f"{minutes}m"
    if minutes < 48 * 60:
        return f"{minutes // 60}h"
    return f"{minutes // 1440}d"


def servers(raw: str, now: datetime, rates=None) -> list:
    rows = []
    for item in json.loads(raw):
        up = item.get("status") == "RUNNING"
        stamp = item.get("lastStartTimestamp" if up else "lastStopTimestamp")
        when = datetime.fromisoformat(stamp) if stamp else None
        word = "up" if up else "off"
        status = f"{word} {duration(when, now)}" if when else word
        model = (item.get("scheduling") or {}).get("provisioningModel", "STANDARD")
        if model == "SPOT":
            status += ", spot"
        machine = item["machineType"].rsplit("/", 1)[-1]
        zone = item["machineType"].split("/zones/")[-1].split("/")[0]
        region = zone.rsplit("-", 1)[0]
        rate = (rates or {}).get(f"{region}/{machine}/{model}")
        rows.append((up, when, {
            "name": item["name"].removeprefix("diagramly-"),
            "machine": machine,
            "disk": f"{sum(int(d.get('diskSizeGb', 0)) for d in item.get('disks', []))} GB",
            "status": status,
            "rate": f"{rate:.4f}" if rate is not None else UNKNOWN,
            "up": up,
        }))
    epoch = datetime.fromtimestamp(0, SYDNEY)
    rows.sort(key=lambda r: (not r[0], -(r[1] or epoch).timestamp()))
    return [r[2] for r in rows[:MAX_SERVERS]]


def spend_sql(today) -> str:
    first = today - timedelta(days=DAYS - 1)
    return (f"SELECT FORMAT_DATE('%Y-%m-%d', DATE(usage_start_time, 'Australia/Sydney')) AS day, "
            f"invoice.month AS invoice_month, SUM(cost) AS cost, CAST(MAX(usage_start_time) AS STRING) AS usage_at, "
            f"CAST(MAX(export_time) AS STRING) AS export_at FROM `{TABLE}` "
            f"WHERE DATE(usage_start_time, 'Australia/Sydney') >= DATE '{first.replace(day=1).isoformat()}' "
            f"GROUP BY day, invoice_month")


def read_credit(path: Path) -> tuple:
    try:
        data = json.loads(path.read_text())
        return data.get("credit_left"), data.get("credit_total")
    except (OSError, ValueError, TypeError):
        return None, None


def fetch(gcloud=run_gcloud, bq=run_bq, cost_file: Path = COST_FILE, now: datetime | None = None,
          price_file: Path = PRICE_FILE) -> dict:
    now = (now or datetime.now(SYDNEY)).astimezone(SYDNEY)
    today = now.date()
    by_day, by_invoice = {}, {}
    billing = json.loads(bq(spend_sql(today)))
    for row in billing:
        cost = float(row["cost"] or 0)
        by_day[row["day"]] = by_day.get(row["day"], 0.0) + cost
        by_invoice[row["invoice_month"]] = by_invoice.get(row["invoice_month"], 0.0) + cost
    days = [today - timedelta(days=DAYS - 1 - i) for i in range(DAYS)]
    credit_left, credit_total = read_credit(cost_file)
    try:
        credit_data = json.loads(cost_file.read_text())
        observed = datetime.fromisoformat(credit_data["read_at"]).astimezone(SYDNEY)
        credit_stamp = observed.strftime("%d %b %H:%M")
        credit_stale = (now - observed).total_seconds() > 86400
    except (OSError, ValueError, KeyError, TypeError):
        credit_stamp, credit_stale = "—", True
    try:
        prices = json.loads(price_file.read_text())
        checked = datetime.fromisoformat(prices["checked_at"])
        rates = prices["rates"] if checked.tzinfo and 0 <= (now - checked).total_seconds() <= 86400 else {}
    except (OSError, ValueError, KeyError, TypeError):
        rates = {}
    raw_servers = gcloud()
    rows = servers(raw_servers, now, rates)
    usage = max((r.get("usage_at", "") for r in billing), default="")
    usage_label = usage[:16] + " UTC" if usage else "—"
    return {
        "today": money(by_day.get(today.isoformat())),
        "yesterday": money(by_day.get((today - timedelta(days=1)).isoformat())),
        "month_label": now.strftime("%b").upper(),
        "month": money(by_invoice.get(now.strftime("%Y%m"))),
        "credit": money(credit_left),
        "credit_label": "CREDIT STALE" if credit_stale else "CREDIT LEFT",
        "credit_total": money_total(credit_total),
        "daily": [{"day": f"{d.day}", "cost": round(by_day[d.isoformat()], 2) if d.isoformat() in by_day else None} for d in days] if billing else [],
        "servers": rows,
        "footer": f"VMs {now:%d %b %H:%M} / usage {usage_label} / credit {credit_stamp} / {len(rows)} of {len(json.loads(raw_servers))} / USD before credits",
    }
