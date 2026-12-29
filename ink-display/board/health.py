"""Find missing and outdated board data, so nobody has to read the image to notice it.

A finding is {"section", "field", "kind": "missing"|"stale", "detail"}. It is computed from the section cache
alone, so a finding disappears as soon as the data is back. A value of zero is a value: only an absent value,
a marker the board draws for "unknown" or "old", or an outdated record counts. Details never carry cached
values, names or error text.
"""
from __future__ import annotations

import json
import os
from datetime import datetime
from functools import partial
from pathlib import Path

from sources.waiting import inbox_stale

TOKEN_STALE_SECONDS = 30 * 60  # the same as layout.STALE_AFTER, without needing Pillow here
UNKNOWN = (None, "", "—", "--")


def _tokens(data, now, providers=3):
    cells = data.get("cells") or []
    if len(cells) < providers or any(cell.get("percent") in UNKNOWN for cell in cells):
        yield "cells", "missing", "a provider is missing or has no value"
        return
    if any(cell.get("sampled_at") is None for cell in cells):
        yield "samples", "missing", "a provider has no sample time"
    elif any(now.timestamp() - cell["sampled_at"] > TOKEN_STALE_SECONDS for cell in cells):
        yield "samples", "stale", "a provider sample is over 30 minutes old"


def _sites(data, now):
    funnel = data.get("funnel") or {}
    windows = [list(funnel.get(name) or []) for name in ("now", "before")]
    if any(len(w) < 5 or w[0] is None or w[4] is None for w in windows):
        yield "funnel", "missing", "installed or commercial count is unknown"
    if data.get("install_error"):
        yield "installs", "missing", "an install read is incomplete"
    current = windows[0]
    states = (data.get("funnel_status") or {}).get("now")
    unread = (all(s == "unknown" for s in states[1:4]) if states else
              all(v is None for v in current[1:4]))
    if data.get("activity_errors") or (len(current) >= 5 and current[0] and unread):
        yield "activity", "missing", "opened, created and active counts were not all read"


def _cloud(data, now):
    credit, stale = data.get("credit"), "STALE" in str(data.get("credit_label", ""))
    if credit in UNKNOWN:
        yield "credit", "missing", "credit left is unknown"
    elif stale:
        yield "credit", "stale", "credit left was not derived from a current read"
    # Today alone is often not billed yet, so only two unknown days count.
    if data.get("today") in UNKNOWN and data.get("yesterday") in UNKNOWN:
        yield "cost", "missing", "no cost for today or yesterday"
    elif data.get("cost_stale"):
        yield "cost", "stale", "the cost read is over a day old"


def _revenue(data, now):
    if any(data.get(key) in UNKNOWN for key in ("d30", "d90", "ytd")):
        yield "totals", "missing", "a revenue total is unknown"


def _waiting(data, now):
    if data.get("unavailable") or data.get("schema_version") != 2:
        yield "feed", "missing", "the owner-action feed is unreadable"
    elif data.get("evidence_expired") or inbox_stale(data.get("generated_at"), now):
        yield "feed", "stale", "the owner-action feed is outdated"
    elif data.get("read_errors"):
        yield "feed", "missing", "some feed sources were not read"


def _daily(data, now):
    if not data.get("daily"):
        yield "daily", "missing", "no daily points"


def _mixpanel(data, now):
    keys = ("month", "days_in_month", "quota", "used", "projected_month_end", "cumulative", "updated_at")
    if any(data.get(key) is None for key in keys):
        yield "events", "missing", "event usage is incomplete"


CHECKS = {"tokens": _tokens, "sites": _sites, "aws": _cloud, "gcp": _cloud, "revenue": _revenue,
          "waiting": _waiting, "figmamcp": _daily, "diagramly": _daily, "mixpanel": _mixpanel}


def evaluate(store, names, now: datetime, providers: int = 3) -> list[dict]:
    """Findings for the named sections of a Store, sorted by section and field.

    providers is the number of token cells this host has sources for (the Mac has three)."""
    checks = {**CHECKS, "tokens": partial(_tokens, providers=providers)}
    findings = []
    for name in sorted(names):
        data = store.load(name)
        if data is None:
            found = [("section", "missing", "never read, or the cache is unreadable")]
        else:
            try:
                found = list(checks[name](data, now)) if name in checks else []
            except (AttributeError, KeyError, TypeError, ValueError, OverflowError):
                found = [("section", "missing", "the cached data has an unexpected shape")]
            if store.stale(name, now):
                found.append(("section", "stale", "no successful read for three refresh intervals"))
        findings += [{"section": name, "field": field, "kind": kind, "detail": detail}
                     for field, kind, detail in found]
    return findings


def line(finding: dict) -> str:
    return f"ALERT {finding['section']}.{finding['field']}: {finding['kind']}, {finding['detail']}"


def update(path: Path, findings: list[dict], now: datetime) -> list[str]:
    """Write the report file and return one line for each finding that appeared, changed kind or cleared.

    "since" is kept from the previous report, also across a server restart."""
    try:
        previous = {(f["section"], f["field"]): f for f in json.loads(path.read_text())["findings"]}
    except (OSError, ValueError, KeyError, TypeError):
        previous = {}
    lines, rows = [], []
    for finding in findings:
        old = previous.pop((finding["section"], finding["field"]), None)
        same = old is not None and old.get("kind") == finding["kind"]
        rows.append({**finding, "since": old["since"] if same else now.isoformat()})
        if not same:
            lines.append(line(finding))
    lines += [f"RECOVERED {section}.{field}" for section, field in sorted(previous)]
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps({"checked_at": now.isoformat(), "ok": not rows, "findings": rows}))
    os.replace(tmp, path)
    return lines
