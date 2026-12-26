"""Claude week and Codex week for a host without the Mac's quota sender. Read-only, no new credentials.

Claude: the output of `claude -p /usage` (the CLI's own login). Codex: the newest rate_limits record in this
host's ~/.codex/sessions logs, so it is only as fresh as the last Codex run here (see sampled_at).
Both describe the accounts logged in on THIS host, which may differ from the accounts on the owner's Mac.
No history is kept, so the charts are empty. Cursor has no source here and gets no cell.
Not registered in FETCHERS. Run from ink-display/board: python3 -m sources.tokens_cloud
"""
from __future__ import annotations

import datetime as dt
import json
import os
import re
import subprocess
from pathlib import Path
from zoneinfo import ZoneInfo

LOCAL = ZoneInfo("Australia/Sydney")
SESSIONS = Path.home() / ".codex/sessions"
WEEK_MINUTES = 10080
CLAUDE_WEEK = re.compile(r"Current week \(all models\): (\d+)% used.*?resets (\w{3} \d+), (?:(\d{4}), )?(\d+(?::\d+)?[ap]m) \(UTC\)")


def run_claude() -> str:
    return subprocess.run(["claude", "-p", "/usage", "--no-session-persistence"], capture_output=True, text=True, timeout=60, check=True,
                          cwd=Path.home(), env={**os.environ, "TZ": "UTC"}).stdout  # reset times print as (UTC)


def parse_claude(text: str, now: dt.datetime) -> tuple[float, dt.datetime]:
    """(percent used, reset time). Raises ValueError when the CLI's wording changed."""
    match = CLAUDE_WEEK.search(text)
    if not match:
        raise ValueError("no weekly line in claude /usage output")
    used, day, year, clock = match.groups()
    clock = clock if ":" in clock else clock[:-2] + ":00" + clock[-2:]
    reset = dt.datetime.strptime(f"{year or now.year} {day} {clock}", "%Y %b %d %I:%M%p").replace(tzinfo=dt.timezone.utc)
    if not year and reset < now - dt.timedelta(days=1):  # a reset in January read in December
        reset = reset.replace(year=now.year + 1)
    return float(used), reset


def latest_codex(root: Path = SESSIONS) -> tuple[float, dt.datetime, dt.datetime]:
    """(percent used, reset time, record time) of the newest weekly limit in the session logs."""
    best = None
    for path in root.rglob("*.jsonl"):
        with path.open(encoding="utf-8", errors="replace") as lines:
            for line in lines:
                if '"rate_limits"' not in line:
                    continue
                try:
                    record = json.loads(line)
                    limits = record["payload"]["rate_limits"]
                    at = dt.datetime.fromisoformat(record["timestamp"].replace("Z", "+00:00"))
                    for window in (limits.get("primary"), limits.get("secondary")):
                        if window and window["window_minutes"] == WEEK_MINUTES and (best is None or at > best[2]):
                            best = (float(window["used_percent"]),
                                    dt.datetime.fromtimestamp(window["resets_at"], dt.timezone.utc), at)
                except (ValueError, KeyError, TypeError, AttributeError):
                    continue
    if best is None:
        raise ValueError(f"no weekly rate limit under {root}")
    return best


def cell(name: str, used: float, reset: dt.datetime, sampled: dt.datetime, now: dt.datetime) -> dict:
    if reset <= now:  # the window rolled over after the record: the old figure says nothing about the new week
        percent, countdown, label = "--", "--", "--"
    else:
        hours, minutes = divmod(int((reset - now).total_seconds() // 60), 60)
        percent = f"{max(0, 100 - used):.0f}%"  # the board shows what is left
        countdown = f"{hours // 24}d {hours % 24}h" if hours >= 24 else f"{hours}h {minutes}m"
        label = f"{reset.astimezone(LOCAL):%a %H:%M}"
    return {"name": name, "percent": percent, "countdown": countdown, "reset": label, "chart": [None] * 48,
            "max": 50, "sampled_at": sampled.timestamp()}


def fetch(claude=run_claude, sessions: Path = SESSIONS, now: dt.datetime | None = None) -> dict:
    now = now or dt.datetime.now(dt.timezone.utc)
    cells, errors = [], {}
    try:
        cells.append(cell("CLAUDE", *parse_claude(claude(), now), now, now))
    except (OSError, ValueError, subprocess.SubprocessError) as error:
        errors["claude"] = str(error)[:200]
    try:
        cells.append(cell("CODEX", *latest_codex(sessions), now))
    except (OSError, ValueError) as error:
        errors["codex"] = str(error)[:200]
    if not cells:
        raise RuntimeError(f"no quota source: {errors}")
    return {"cells": cells, **({"partial": True, "errors": errors} if errors else {})}


if __name__ == "__main__":
    out = fetch()
    print(json.dumps({**out, "cells": [{k: v for k, v in c.items() if k != "chart"} for c in out["cells"]]}, indent=1))
