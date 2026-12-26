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

Made for a scheduler that starts it every 5 minutes. One run at a time (file lock). Each section keeps the board's own
interval (store.INTERVALS); a failed section waits 15 minutes, doubling up to an hour, kept on disk. Every run appends
one line to .cloud-out/runs.jsonl: section results and external call counts, no error text. Read it with cloud_summary.py.
"""
from __future__ import annotations

import argparse
import http.client
import json
import os
import signal
import subprocess
import time
import traceback
from datetime import datetime
from pathlib import Path

os.environ["TZ"] = "Australia/Melbourne"  # the board draws local times
time.tzset()
os.environ["PATH"] = f"{Path.home()}/.local/bin{os.pathsep}{os.environ.get('PATH', '')}"
os.umask(0o077)

from PIL import ImageFont  # noqa: E402

import layout  # noqa: E402
from section_runner import CALLS, OUT, count, fetchers, refresh, run_lock, this_minute, write_atomic  # noqa: E402
from store import INTERVALS  # noqa: E402

FONTS = Path.home() / ".local/share/ink-board-cloud/fonts"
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
    with (OUT / "runs.jsonl").open("a") as log:
        log.write(json.dumps(record) + "\n")


def render(cost_explorer: bool, started: datetime, results: dict) -> None:
    layout.font_for = font_for
    store = refresh(fetchers(cost_explorer), OUT, started, results)
    sections = {name: store.load(name) for name in INTERVALS}
    sections = {name: data for name, data in sections.items() if data is not None}
    stale = {name for name in sections if store.stale(name, datetime.now())}
    png = OUT / "board.png"
    # no battery, no Mac disk figure
    write_atomic(png, layout.render_page(sections, None, datetime.now(), stale))
    for name, result in results.items():
        note = "" if name in sections else " (empty)"
        if name in store.errors:
            note += f" ({store.errors[name].split(chr(10))[0][:110]})"
        print(f"{name:10} {result}{note}")
    print(png)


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
        try:
            render(args.cost_explorer, started, results)
        except BaseException as error:
            where = traceback.extract_tb(error.__traceback__)[-1]
            outcome = f"error: {type(error).__name__} at {Path(where.filename).name}:{where.lineno}"
            raise
        finally:
            log_run({**record, "outcome": outcome, "seconds": round(time.time() - clock, 1),
                     "sections": results, "calls": dict(CALLS)})


if __name__ == "__main__":
    main()
