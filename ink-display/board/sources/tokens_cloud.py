"""Claude week, Codex week and Cursor billing cycle for a host without the Mac's quota sender. Read-only, no new credentials.

Claude: the output of `claude -p /usage` (the CLI's own login). Codex: the newest rate_limits record in this
host's ~/.codex/sessions logs, so it is only as fresh as the last Codex run here (see sampled_at).
Both describe the accounts logged in on THIS host, which may differ from the accounts on the owner's Mac.
Each reading is kept in .cloud-out/token-history.json ({name: [[epoch, percent left, reset epoch], ...]}) and drawn as
the current week's curve; Codex also takes every record in the session logs. Time before the first reading stays empty.
Cursor: the Cursor CLI's login (`agent login`, ~/.config/cursor/auth.json) asked for the current billing cycle, the
call the CLI itself makes. No login, no cell. Cursor counts by billing cycle, so its curve spans the cycle, not a week.
Not registered in FETCHERS. Run from ink-display/board: python3 -m sources.tokens_cloud
"""
from __future__ import annotations

import datetime as dt
import json
import os
import re
import subprocess
import urllib.request
from pathlib import Path
from zoneinfo import ZoneInfo

LOCAL = ZoneInfo("Australia/Sydney")
SESSIONS = Path.home() / ".codex/sessions"
CURSOR_AUTH = Path.home() / ".config/cursor/auth.json"
CURSOR_USAGE = "https://api2.cursor.sh/aiserver.v1.DashboardService/GetCurrentPeriodUsage"
WEEK_MINUTES = 10080
WEEK_SECONDS = WEEK_MINUTES * 60
HISTORY = Path(__file__).resolve().parents[2] / ".cloud-out/token-history.json"
POINTS, LEVELS = 48, 50  # chart slots over the week; level LEVELS is 100% left
SAME_WINDOW = 3600  # readings whose reset times differ by less belong to one week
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


def codex_records(root: Path = SESSIONS) -> list[tuple[float, dt.datetime, dt.datetime]]:
    """(percent used, reset time, record time) of every weekly limit in the session logs."""
    records = []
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
                        if window and window["window_minutes"] == WEEK_MINUTES:
                            records.append((float(window["used_percent"]),
                                            dt.datetime.fromtimestamp(window["resets_at"], dt.timezone.utc), at))
                except (ValueError, KeyError, TypeError, AttributeError):
                    continue
    if not records:
        raise ValueError(f"no weekly rate limit under {root}")
    return records


def cursor_login(auth: Path = CURSOR_AUTH) -> bool:
    """Whether a Cursor cell is expected. A login file that cannot be read counts, so that it gets reported."""
    if not auth.exists():
        return False
    try:
        return bool(json.loads(auth.read_text()).get("accessToken"))
    except (OSError, ValueError, AttributeError):
        return True


def read_cursor(auth: Path = CURSOR_AUTH) -> dict | None:
    """The current period usage reply, or None when this host has no Cursor login."""
    if not auth.exists():
        return None
    token = json.loads(auth.read_text()).get("accessToken")
    if not token:
        return None
    request = urllib.request.Request(CURSOR_USAGE, data=b"{}", headers={
        "Authorization": f"Bearer {token}", "Content-Type": "application/json", "Connect-Protocol-Version": "1"})
    with urllib.request.urlopen(request, timeout=30) as response:
        return json.load(response)


def parse_cursor(reply: dict) -> tuple[float, dt.datetime, float]:
    """(percent used, cycle end, cycle seconds). Raises ValueError on a reply without these."""
    try:
        start, end = (int(reply[key]) / 1000 for key in ("billingCycleStart", "billingCycleEnd"))
        plan = reply["planUsage"]
        used = plan.get("totalPercentUsed")
        if used is None:  # as the CLI does; a zero spend is left out of the reply
            used = plan.get("includedSpend", 0) / plan["limit"] * 100
    except (KeyError, TypeError, AttributeError, ZeroDivisionError) as error:
        raise ValueError(f"unexpected Cursor usage reply: {type(error).__name__}") from None
    if end <= start:
        raise ValueError("unexpected Cursor usage reply: empty billing cycle")
    return float(used), dt.datetime.fromtimestamp(end, dt.timezone.utc), end - start


def read_history(path: Path) -> dict:
    try:
        history = json.loads(path.read_text())
    except (OSError, ValueError):
        return {}
    return history if isinstance(history, dict) else {}


def write_history(path: Path, history: dict) -> None:
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_name(path.name + ".tmp")
        tmp.write_text(json.dumps(history))
        os.replace(tmp, path)
    except OSError:
        pass  # the current figures are still worth drawing


def sample(used: float, reset: dt.datetime, at: dt.datetime) -> list:
    return [at.timestamp(), max(0, 100 - used), reset.timestamp()]


def chart(samples: list, reset: dt.datetime, window: float = WEEK_SECONDS) -> list:
    """Percent left in POINTS slots from the start of the window to its reset; the newest reading in a slot wins."""
    end = reset.timestamp()
    slots = [None] * POINTS
    for at, left, its_reset in sorted(samples):
        elapsed = at - (end - window)
        if abs(its_reset - end) < SAME_WINDOW and 0 <= elapsed <= window:
            slots[round(elapsed / window * (POINTS - 1))] = left * LEVELS / 100
    return slots


def cell(name: str, used: float, reset: dt.datetime, sampled: dt.datetime, now: dt.datetime, samples: list,
         window: float = WEEK_SECONDS) -> dict:
    if reset <= now:  # the window rolled over after the record: the old figure says nothing about the new week
        percent, countdown, label, levels = "--", "--", "--", [None] * POINTS
    else:
        hours, minutes = divmod(int((reset - now).total_seconds() // 60), 60)
        percent = f"{max(0, 100 - used):.0f}%"  # the board shows what is left
        countdown = f"{hours // 24}d {hours % 24}h" if hours >= 24 else f"{hours}h {minutes}m"
        local = reset.astimezone(LOCAL)
        label = f"{local:%a %H:%M}" if hours < 7 * 24 else f"{local.day} {local:%b}"
        levels = chart(samples, reset, window)
    return {"name": name, "percent": percent, "countdown": countdown, "reset": label, "chart": levels,
            "max": LEVELS, "sampled_at": sampled.timestamp()}


def fetch(claude=run_claude, sessions: Path = SESSIONS, now: dt.datetime | None = None,
          history: Path = HISTORY, cursor=read_cursor) -> dict:
    now = now or dt.datetime.now(dt.timezone.utc)
    cells, errors = [], {}
    kept = read_history(history)

    def add(name, used, reset, sampled, logged=(), window=WEEK_SECONDS):
        oldest = now.timestamp() - window - SAME_WINDOW
        samples = {row[0]: row for row in kept.get(name, []) if row[0] >= oldest}
        samples[sampled.timestamp()] = sample(used, reset, sampled)
        kept[name] = sorted(samples.values())
        samples = kept[name] + [sample(*record) for record in logged]
        cells.append(cell(name, used, reset, sampled, now, samples, window))

    try:
        add("CLAUDE", *parse_claude(claude(), now), now)
    except (OSError, ValueError, subprocess.SubprocessError) as error:
        errors["claude"] = str(error)[:200]
    try:
        records = codex_records(sessions)
        add("CODEX", *max(records, key=lambda record: record[2]), records)
    except (OSError, ValueError) as error:
        errors["codex"] = str(error)[:200]
    try:
        reply = cursor()
        if reply is not None:
            used, reset, window = parse_cursor(reply)
            add("CURSOR", used, reset, now, window=window)
    except (OSError, ValueError) as error:
        errors["cursor"] = str(error)[:200]
    if not cells:
        raise RuntimeError(f"no quota source: {errors}")
    write_history(history, kept)
    return {"cells": cells, **({"partial": True, "errors": errors} if errors else {})}


if __name__ == "__main__":
    out = fetch()
    print(json.dumps({**out, "cells": [{k: v for k, v in c.items() if k != "chart"} for c in out["cells"]]}, indent=1))
