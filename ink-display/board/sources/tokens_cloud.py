"""Claude week and Codex week for a host without the Mac's quota sender. Read-only, no new credentials.

Claude: the output of `claude -p /usage` (the CLI's own login). Codex: the newest rate_limits record in this
host's ~/.codex/sessions logs, so it is only as fresh as the last Codex run here (see sampled_at).
Both describe the accounts logged in on THIS host, which may differ from the accounts on the owner's Mac.
Each reading is kept in .cloud-out/token-history.json ({name: [[epoch, percent left, reset epoch], ...]}) and drawn as
the current week's curve; Codex also takes every record in the session logs. Time before the first reading stays empty.
Cursor has no source here and gets no cell.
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


def chart(samples: list, reset: dt.datetime) -> list:
    """Percent left in POINTS slots from the start of the week to its reset; the newest reading in a slot wins."""
    end = reset.timestamp()
    slots = [None] * POINTS
    for at, left, its_reset in sorted(samples):
        elapsed = at - (end - WEEK_SECONDS)
        if abs(its_reset - end) < SAME_WINDOW and 0 <= elapsed <= WEEK_SECONDS:
            slots[round(elapsed / WEEK_SECONDS * (POINTS - 1))] = left * LEVELS / 100
    return slots


def cell(name: str, used: float, reset: dt.datetime, sampled: dt.datetime, now: dt.datetime, samples: list) -> dict:
    if reset <= now:  # the window rolled over after the record: the old figure says nothing about the new week
        percent, countdown, label, levels = "--", "--", "--", [None] * POINTS
    else:
        hours, minutes = divmod(int((reset - now).total_seconds() // 60), 60)
        percent = f"{max(0, 100 - used):.0f}%"  # the board shows what is left
        countdown = f"{hours // 24}d {hours % 24}h" if hours >= 24 else f"{hours}h {minutes}m"
        label = f"{reset.astimezone(LOCAL):%a %H:%M}"
        levels = chart(samples, reset)
    return {"name": name, "percent": percent, "countdown": countdown, "reset": label, "chart": levels,
            "max": LEVELS, "sampled_at": sampled.timestamp()}


def fetch(claude=run_claude, sessions: Path = SESSIONS, now: dt.datetime | None = None,
          history: Path = HISTORY) -> dict:
    now = now or dt.datetime.now(dt.timezone.utc)
    cells, errors = [], {}
    kept = read_history(history)

    def add(name, used, reset, sampled, logged=()):
        oldest = now.timestamp() - WEEK_SECONDS - SAME_WINDOW
        samples = {row[0]: row for row in kept.get(name, []) if row[0] >= oldest}
        samples[sampled.timestamp()] = sample(used, reset, sampled)
        kept[name] = sorted(samples.values())
        cells.append(cell(name, used, reset, sampled, now, kept[name] + [sample(*record) for record in logged]))

    try:
        add("CLAUDE", *parse_claude(claude(), now), now)
    except (OSError, ValueError, subprocess.SubprocessError) as error:
        errors["claude"] = str(error)[:200]
    try:
        records = codex_records(sessions)
        add("CODEX", *max(records, key=lambda record: record[2]), records)
    except (OSError, ValueError) as error:
        errors["codex"] = str(error)[:200]
    if not cells:
        raise RuntimeError(f"no quota source: {errors}")
    write_history(history, kept)
    return {"cells": cells, **({"partial": True, "errors": errors} if errors else {})}


if __name__ == "__main__":
    out = fetch()
    print(json.dumps({**out, "cells": [{k: v for k, v in c.items() if k != "chart"} for c in out["cells"]]}, indent=1))
