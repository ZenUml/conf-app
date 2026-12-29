"""The Mac's free disk space on the cloud board: read what the Mac sent, keep the trend, tell who should know.

The reading is inbox/mac-disk.json in the board home, {"free_bytes": int, "sampled_at": unix seconds}, written by the
host's receiver. The host's own disk is never used instead. Messages go through the argv lists of config.json
`mac_disk_notify` ({"capacity": [...], "office": [...]}), with the text on stdin; without the key nothing is sent.

Each problem is told once per recipient and counts again after it has cleared:
low30 (below 30 GB, cleared from 35 GB), low10 (below 10 GB, cleared from 12 GB; also the office), drop (10 GB or more
lost within 3 h, cleared under 8 GB), slow (10 GB or more below the highest reading of the last 24 h, cleared within 7 GB
of it; the 24 h come from mac-disk-trend.jsonl, as far as it goes back), gap (2 h without a reading, counted only from
08:00 to 22:00 Melbourne).

A reading sampled more than 5 minutes ahead of this host's clock is ignored, also one already in the state file.
"""
from __future__ import annotations

import json
import math
import os
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

import notify

GB = 1_000_000_000
STALE_SECONDS = 30 * 60
FUTURE_SECONDS = 5 * 60  # how far the Mac's clock may run ahead
DROP_BYTES, DROP_SECONDS = 10 * GB, 3 * 3600
DROP_CLEAR_BYTES = 8 * GB
SLOW_BYTES, SLOW_SECONDS = 10 * GB, 24 * 3600
SLOW_CLEAR_BYTES = 7 * GB
HOUR_SECONDS = 3600
GAP_SECONDS = 2 * 3600
DAY_FROM, DAY_UNTIL = 8, 22  # local hours
MELBOURNE = ZoneInfo("Australia/Melbourne")
SEND_TIMEOUT = 30
LOW = {"low30": (30 * GB, 35 * GB), "low10": (10 * GB, 12 * GB)}  # told below, cleared from
RECIPIENTS = {"capacity": ("low10", "low30", "drop", "slow", "gap"), "office": ("low10",)}
ASKS = {"capacity": "请查明原因。", "office": "请协调处理。"}


def _valid(value, now: float) -> bool:
    return (isinstance(value, dict) and type(value.get("free_bytes")) is int and value["free_bytes"] >= 0
            and type(value.get("sampled_at")) in (int, float) and math.isfinite(value["sampled_at"])
            and 0 <= value["sampled_at"] <= now + FUTURE_SECONDS)


def read(path: Path, now: float) -> dict | None:
    try:
        value = json.loads(path.read_text())
        return {"free_bytes": value["free_bytes"], "sampled_at": value["sampled_at"]} if _valid(value, now) else None
    except (OSError, ValueError, OverflowError):
        return None


def gigabytes(free_bytes: int) -> int:
    return (free_bytes + GB // 2) // GB


def is_stale(reading: dict, now: float) -> bool:
    return now - reading["sampled_at"] > STALE_SECONDS


def _state(path: Path, now: float) -> dict:
    try:
        state = json.loads(path.read_text())
        if isinstance(state["sent"], dict):  # a bad reading is dropped alone, so nothing is told twice
            return {"recent": [r for r in state["recent"] if _valid(r, now)], "sent": state["sent"]}
    except (OSError, ValueError, KeyError, TypeError):
        pass
    return {"recent": [], "sent": {}}


def _trend(path: Path, now: float) -> list:
    """The readings of the trend file. A line that is not one is skipped; a file that cannot be read gives none."""
    readings = []
    try:
        with path.open(errors="replace") as lines:
            for line in lines:
                try:
                    value = json.loads(line)
                    if _valid(value, now):
                        readings.append(value)
                except (ValueError, OverflowError):
                    pass
    except OSError:
        pass
    return readings


def _clock(sampled_at: float, form: str = "%m-%d %H:%M") -> str:
    return f"{datetime.fromtimestamp(sampled_at, MELBOURNE):{form}}"


def _fastest_hour(fall: list) -> str:
    """The largest loss between two readings at most an hour apart; `fall` is in time order."""
    best, start = (0, None, None), 0
    for end, later in enumerate(fall):
        while later["sampled_at"] - fall[start]["sampled_at"] > HOUR_SECONDS:
            start += 1
        earlier = max(fall[start:end + 1], key=lambda r: r["free_bytes"])
        lost = earlier["free_bytes"] - later["free_bytes"]
        if lost > best[0]:
            best = (lost, earlier["sampled_at"], later["sampled_at"])
    lost, since, until = best
    if not lost:
        return "下降发生在超过 1 小时的读数空档里，算不出最快的一小时"
    return f"下降最快的一小时：{_clock(since)} 至 {_clock(until, '%H:%M')}，减少 {gigabytes(lost)} GB"


def _save(path: Path, state: dict) -> None:
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(json.dumps(state))
    os.replace(tmp, path)


def _conditions(recent: list, trend: list, now: float) -> dict:
    """rule -> (True: due, False: cleared, None: leave as it is; message text)."""
    last = recent[-1]
    free, sampled = last["free_bytes"], last["sampled_at"]
    have = f"Mac 可用空间 {gigabytes(free)} GB"
    when = f"（读数时间 {_clock(sampled)} 墨尔本）"
    lost = max(r["free_bytes"] for r in recent) - free
    # recent is added so that a lost trend file still leaves the last 3 h
    day = sorted((r for r in trend + recent if sampled - SLOW_SECONDS <= r["sampled_at"] <= sampled),
                 key=lambda r: r["sampled_at"])
    high = max(reversed(day), key=lambda r: r["free_bytes"])  # the latest of equal highs
    below_high = high["free_bytes"] - free
    slow = (f"{have}，24 小时内比最高读数 {gigabytes(high['free_bytes'])} GB（{_clock(high['sampled_at'])}）"
            f"减少 {gigabytes(below_high)} GB{when}；"
            f"{_fastest_hour([r for r in day if r['sampled_at'] >= high['sampled_at']])}")
    local = datetime.fromtimestamp(now, MELBOURNE)
    silent_since = max(sampled, local.replace(hour=DAY_FROM, minute=0, second=0, microsecond=0).timestamp())
    if now - sampled < GAP_SECONDS:
        gap = False
    else:
        gap = True if DAY_FROM <= local.hour < DAY_UNTIL and now - silent_since >= GAP_SECONDS else None
    low = {rule: (True if free < below else False if free >= clear else None,
                  f"{have}，低于 {gigabytes(below)} GB{when}") for rule, (below, clear) in LOW.items()}
    return {**low,
            "drop": (True if lost >= DROP_BYTES else False if lost < DROP_CLEAR_BYTES else None,
                     f"{have}，3 小时内减少 {gigabytes(lost)} GB{when}"),
            "slow": (True if below_high >= SLOW_BYTES else False if below_high <= SLOW_CLEAR_BYTES else None, slow),
            "gap": (gap, f"Mac 磁盘读数断更满 2 小时{when}")}


def check(reading: dict | None, out: Path, now: float, commands: dict, run=notify.run_command) -> list[str]:
    """Record a new reading and send what is due. Returns what was sent or failed, for the run log."""
    state_path = out / "mac-disk-state.json"
    state = _state(state_path, now)
    recent = state["recent"]
    if reading and (not recent or reading["sampled_at"] > recent[-1]["sampled_at"]):
        with (out / "mac-disk-trend.jsonl").open("a") as trend:
            trend.write(json.dumps(reading) + "\n")
        recent = [r for r in recent if r["sampled_at"] >= reading["sampled_at"] - DROP_SECONDS] + [reading]
        state["recent"] = recent
    if not recent:
        return []
    conditions = _conditions(recent, _trend(out / "mac-disk-trend.jsonl", now), now)
    result = []
    for name, rules in RECIPIENTS.items():
        sent = {rule for rule in state["sent"].get(name, [])
                if rule in conditions and conditions[rule][0] is not False}
        state["sent"][name] = sorted(sent)
        due = [rule for rule in rules if conditions[rule][0] and rule not in sent]
        command = commands.get(name)
        if not due or not notify.valid_command(command):
            continue
        try:
            text = "".join(f"{conditions[rule][1]}\n" for rule in due) + f"{ASKS[name]}\n"
            run(command, text, timeout=SEND_TIMEOUT)
        except Exception as error:  # the type only; tried again by the next run
            print(f"mac disk notify {name} failed: {type(error).__name__}")
            result.append(f"send_failed:{name}")
            continue
        state["sent"][name] = sorted(sent | set(due))
        _save(state_path, state)
        result.append(f"sent:{name}")
    _save(state_path, state)
    return result
