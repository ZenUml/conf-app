"""The two disk rows of the header: the cloud host's root disk and the Mac's data volume.

Each row is {"gb": int|None, "level": None|"low"|"critical", "stale": str|None}; GB is 10^9 bytes. Each is made from
its own source only. A row without a usable reading has gb None and is drawn as NO DATA, never as 0.

The cloud reading is CLOUD_FILE, written about every 5 minutes by the host's capacity job; the board takes no sample of
its own. Its levels clear with a margin, so the level is kept between runs in a state file.
"""
from __future__ import annotations

import json
import math
from datetime import datetime
from pathlib import Path

import mac_disk

CLOUD_FILE = Path.home() / ".local/share/cloud-capacity/latest.json"
GB = mac_disk.GB
LIMIT = 10 ** 15  # 1 PB: more than this is a damaged reading
# level -> (entered below, left at or above), the worst first
CLOUD_LEVELS = {"critical": (10 * GB, 12 * GB), "low": (20 * GB, 23 * GB)}
NO_DATA = {"gb": None, "level": None, "stale": None}


def _stale(sampled_at: float, now: float) -> str | None:
    """None while current; else when it was sampled, by date once it is a day old."""
    if now - sampled_at <= mac_disk.STALE_SECONDS:
        return None
    return f"{datetime.fromtimestamp(sampled_at):{'%H:%M' if now - sampled_at < 86400 else '%m-%d'}}"


def _row(free: int, sampled_at: float, level: str | None, now: float) -> dict:
    return {"gb": mac_disk.gigabytes(free), "level": level, "stale": _stale(sampled_at, now)}


def read_cloud(path: Path, now: float) -> tuple[int, float] | None:
    """(root_avail_bytes, sampled_at), or None when the file is missing, damaged or ahead of this clock."""
    try:
        if not path.is_file():
            return None
        value = json.loads(path.read_text())
        free, sampled = value["root_avail_bytes"], value["sampled_at"]
        # the ranges first: math.isfinite overflows on a very long integer
        if (type(free) is int and 0 <= free < LIMIT and type(sampled) in (int, float)
                and 0 <= sampled <= now + mac_disk.FUTURE_SECONDS and math.isfinite(sampled)):
            return free, sampled
    except (OSError, ValueError, KeyError, TypeError, OverflowError, RecursionError):
        pass
    return None


def cloud_level(free: int, previous: str | None) -> str | None:
    worst_first = list(CLOUD_LEVELS)
    held = worst_first[worst_first.index(previous):] if previous in CLOUD_LEVELS else []
    for level, (below, clear) in CLOUD_LEVELS.items():
        if free < below or level in held and free < clear:
            return level
    return None


def cloud_row(path: Path, state: Path, now: float) -> dict:
    reading = read_cloud(path, now)
    if reading is None:  # the state is left as it is
        return dict(NO_DATA)
    free, sampled = reading
    try:
        previous = json.loads(state.read_text())["level"]
        if not isinstance(previous, str):
            previous = None
    except (OSError, ValueError, KeyError, TypeError, RecursionError):
        previous = None
    level = cloud_level(free, previous)
    try:
        tmp = state.with_name(state.name + ".tmp")
        tmp.write_text(json.dumps({"level": level}))
        tmp.replace(state)
    except OSError as error:  # the next run starts without the margin
        print(f"cloud disk state not saved: {type(error).__name__}")
    return _row(free, sampled, level, now)


def mac_row(reading: dict | None, now: float) -> dict:
    """From mac_disk.read(). Its levels are the ones its notifications enter at (mac_disk.LOW)."""
    if not reading or not 0 <= reading["free_bytes"] < LIMIT:
        return dict(NO_DATA)
    free = reading["free_bytes"]
    level = ("critical" if free < mac_disk.LOW["low10"][0] else
             "low" if free < mac_disk.LOW["low30"][0] else None)
    return _row(free, reading["sampled_at"], level, now)
