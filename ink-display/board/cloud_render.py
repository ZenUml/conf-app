#!/usr/bin/env python3
"""Fetch the board's sections on a Linux host and render one PNG. No server, nothing sent.

Run from anywhere with a Python that has requirements.txt installed:
    ~/.local/share/ink-board-cloud/venv/bin/python ink-display/board/cloud_render.py

The Mac code is unchanged. This file only redirects it:
- every write goes to ink-display/.cloud-out/ (owner-only, ignored by Git); the board home is read only;
- tokens come from sources/tokens_cloud.py, revenue and sites from sources/atlassian_cloud.py;
- Mixpanel sections use this checkout's mp_query.py with the service account in MIXPANEL_ENV_FILE. Each run is a new
  process, so the hourly call budget, the event name list and a one-hour pause after a failed call are kept on disk;
- AWS needs the `amp-runner` profile. Cost Explorer is billed per request and is read only with --cost-explorer, at most
  once per 6 h (kept on disk);
- GCP reads only the BigQuery billing export;
- CJK text uses Noto Sans CJK from ~/.local/share/ink-board-cloud/fonts.
A section that cannot be read is drawn empty. No value is filled in for it.

Right of the providers, under the battery: the host's free root disk, from the capacity job's
~/.local/share/cloud-capacity/latest.json, and the Mac's (mac_disk.py), each marked STALE after 30 minutes (disks.py).
The cloud level is kept in .cloud-out/cloud-disk-state.json; the Mac's trend is in .cloud-out/mac-disk-trend.jsonl, with
notifications through config.json mac_disk_notify.

Missing and outdated data (health.py) is written to .cloud-out/health.json. To be told of findings that last, set
health_notify_command in the board home's config.json (DESIGN.md "Notification"); state is in
.cloud-out/health-notify.json.

Made for a scheduler that starts it every 5 minutes. One run at a time (file lock). Each section keeps the board's own
interval (store.INTERVALS); a failed section waits 15 minutes, doubling up to an hour, kept on disk. Every run appends
one line to .cloud-out/runs.jsonl: health findings, section results (a Mixpanel
refusal with its HTTP status or "budget") and external call counts, no error text. Read it with cloud_summary.py.
This log and publish.jsonl keep only their newest lines past 2 MB (runlog.py). The health checks run before drawing.
"""
from __future__ import annotations

import argparse
import http.client
import json
import signal
import subprocess
import time
import traceback
from datetime import datetime, timedelta
from pathlib import Path

from PIL import ImageFont

from section_runner import (BOARD_HOME, CALLS, OUT, REFUSALS, count, fetchers, refresh, run_lock,  # sets TZ first
                            this_minute, write_atomic)
import disks
import health
import layout
import mac_disk
import notify
import runlog
from sources import tokens_cloud
from store import INTERVALS, Store

FONTS = Path.home() / ".local/share/ink-board-cloud/fonts"
# Runs start every 5 minutes: up to two missed ones do not restart notify.SUSTAIN (the Mac server's GAP is shorter).
NOTIFY_GAP = timedelta(minutes=16)
_cjk: dict = {}
_inter = layout.font_for


def font_for(value, size: int, bold: bool = False):
    path = FONTS / f"NotoSansCJKsc-{'Bold' if bold else 'Regular'}.otf"
    if path.exists() and any(ord(ch) >= 0x2E80 for ch in str(value)):
        if (size, bold) not in _cjk:
            _cjk[size, bold] = ImageFont.truetype(str(path), size)
        return _cjk[size, bold]
    return _inter(value, size, bold)


def count_external_calls() -> None:
    """In-process HTTP requests by host, and commands by name (one command may make several requests of its own)."""
    send, run = http.client.HTTPConnection.request, subprocess.run

    def request(self, *args, **kwargs):
        count(f"http {self.host}")
        return send(self, *args, **kwargs)

    def command(args, *rest, **kwargs):
        count(f"cmd {Path(str(args[0])).name}")
        return run(args, *rest, **kwargs)

    http.client.HTTPConnection.request, subprocess.run = request, command


def log_run(record: dict) -> None:
    if REFUSALS:
        record = {**record, "mixpanel_refusal": REFUSALS}
    runlog.append_line(OUT / "runs.jsonl", json.dumps(record))


def notify_command():
    """health_notify_command of the board's config.json, the key the Mac server reads. Absent: nothing is run."""
    try:
        command = json.loads((BOARD_HOME / "config.json").read_text()).get("health_notify_command")
    except (OSError, ValueError, AttributeError):
        return None
    if command is not None and not notify.valid_command(command):
        print("health_notify_command ignored: it must be a non-empty list of strings")
        return None
    return command


def check_health(store: Store, names) -> list[str]:
    """Write .cloud-out/health.json and run the notify command when due. A failure here never fails the run."""
    try:
        now = datetime.now()
        # Claude and Codex, and Cursor only where its CLI is logged in (tokens_cloud gives no cell without).
        findings = health.evaluate(store, names, now,
                                   providers=2 + tokens_cloud.cursor_login(tokens_cloud.CURSOR_AUTH))
        for change in health.update(OUT / "health.json", findings, now):
            print(f"board health {change}")
        command = notify_command()
        if command:
            notifier = notify.Notifier(OUT / "health-notify.json", command, gap=NOTIFY_GAP)
            notifier.observe(findings, now)
            notifier.join()  # the command runs in a daemon thread, which would die with this process
    except Exception as error:
        print(f"board health check failed: {type(error).__name__}: {error}")
        return [f"check:failed:{type(error).__name__}"]
    return [f"{f['section']}.{f['field']}:{f['kind']}" for f in findings]


def mac_disk_commands() -> dict:
    """mac_disk_notify of the board's config.json: recipient -> argv."""
    try:
        commands = json.loads((BOARD_HOME / "config.json").read_text()).get("mac_disk_notify")
    except (OSError, ValueError, AttributeError):
        return {}
    return commands if isinstance(commands, dict) else {}


def check_mac_disk(reading: dict | None) -> list[str]:
    """Trend and notifications for the Mac's free space. A failure here never fails the run."""
    try:
        return [f"mac-disk:{item}" for item in mac_disk.check(reading, OUT, time.time(), mac_disk_commands())]
    except Exception as error:
        print(f"mac disk check failed: {type(error).__name__}")
        return [f"mac-disk:failed:{type(error).__name__}"]


def disk_rows() -> tuple[dict | None, dict, dict]:
    """The Mac's reading, then the CLOUD and MAC rows. A source that cannot be read leaves its own row empty."""
    now = time.time()
    reading, cloud, mac = None, dict(disks.NO_DATA), dict(disks.NO_DATA)
    try:
        cloud = disks.cloud_row(disks.CLOUD_FILE, OUT / "cloud-disk-state.json", now)
    except Exception as error:
        print(f"cloud disk not read: {type(error).__name__}")
    try:
        reading = mac_disk.read(BOARD_HOME / "inbox/mac-disk.json", now)  # the Mac's reading, never this host's
        mac = disks.mac_row(reading, now)
    except Exception as error:
        print(f"mac disk not read: {type(error).__name__}")
    return reading, cloud, mac


def render(cost_explorer: bool, started: datetime, results: dict, found: list | None = None) -> list[str]:
    """Fetch, check and draw; return the health findings as section.field:kind.

    The checks come first and add to found, so a drawing error loses neither a notification nor the run log's findings.
    """
    found = [] if found is None else found
    layout.font_for = font_for
    known = fetchers(cost_explorer, OUT)
    store = refresh(known, OUT, started, results)
    sections = {name: store.load(name) for name in INTERVALS}
    sections = {name: data for name, data in sections.items() if data is not None}
    stale = {name for name in sections if store.stale(name, datetime.now())}
    png = OUT / "board.png"
    reading, cloud, mac = disk_rows()
    found += check_health(store, known) + check_mac_disk(reading)
    # no battery: the publisher draws the tablet's
    write_atomic(png, layout.render_page(
        sections, None, datetime.now(), stale, cloud_disk=cloud, mac_disk=mac))
    for name, result in results.items():
        note = "" if name in sections else " (empty)"
        if name in store.errors:
            note += f" ({store.errors[name].split(chr(10))[0][:110]})"
        print(f"{name:10} {result}{note}")
    print(png)
    return found


def stop(signum, frame):
    raise SystemExit(f"signal {signum}")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cost-explorer", action="store_true", help="allow billed AWS Cost Explorer requests")
    args = parser.parse_args()
    clock = time.time()
    started = this_minute()
    record = {"at": datetime.now().astimezone().isoformat(timespec="seconds")}
    with run_lock(OUT) as held:
        if not held:
            log_run({**record, "outcome": "skipped: already running"})
            print("another run holds the lock")
            return
        signal.signal(signal.SIGTERM, stop)
        count_external_calls()
        results: dict = {}
        outcome = "ok"
        findings: list = []
        try:
            render(args.cost_explorer, started, results, findings)
        except BaseException as error:
            where = traceback.extract_tb(error.__traceback__)[-1]
            outcome = f"error: {type(error).__name__} at {Path(where.filename).name}:{where.lineno}"
            raise
        finally:
            log_run({**record, "outcome": outcome, "seconds": round(time.time() - clock, 1),
                     "sections": results, "calls": dict(CALLS),
                     **({"health": findings} if findings else {})})


if __name__ == "__main__":
    main()
