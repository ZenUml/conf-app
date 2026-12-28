#!/usr/bin/env python3
"""Fetch the board's sections on a Linux host and render one PNG. No server, nothing sent.

Run from anywhere with a Python that has requirements.txt installed:
    ~/.local/share/ink-board-cloud/venv/bin/python ink-display/board/cloud_render.py

The Mac code is unchanged. This file only redirects it:
- every write goes to ink-display/.cloud-out/ (owner-only, ignored by Git); the board home is read only;
- tokens come from sources/tokens_cloud.py, revenue and sites from sources/atlassian_cloud.py;
- Mixpanel sections use this checkout's mp_query.py with the service account in MIXPANEL_ENV_FILE. Each run is a new
  process, so the hourly call budget, the event name list, whose turn it is (last try of each section, who still hits
  the quota) and a pause after a failed call (one hour, or a longer
  Retry-After) are kept on disk;
- AWS needs the `amp-runner` profile. Cost Explorer is billed per request and is read only with --cost-explorer, at most
  once per 6 h (kept on disk);
- GCP reads only the BigQuery billing export;
- CJK text uses Noto Sans CJK from ~/.local/share/ink-board-cloud/fonts.
A section that cannot be read is drawn empty. No value is filled in for it.

The Mac's free space (mac_disk.py) is drawn under the battery, marked STALE after 30 minutes, with its trend in
.cloud-out/mac-disk-trend.jsonl and notifications through config.json mac_disk_notify.

Missing and outdated data (health.py) is written to .cloud-out/health.json. To be told of findings that last, set
health_notify_command in the board home's config.json (DESIGN.md "Notification"); state is in
.cloud-out/health-notify.json.

Made for a scheduler that starts it every 5 minutes. One run at a time (file lock). Each section keeps the board's own
interval (store.INTERVALS); a failed section waits 15 minutes, doubling up to an hour, kept on disk. Every run appends
one line to .cloud-out/runs.jsonl: health findings, section results (a Mixpanel refusal
with its HTTP status or "budget") and external call counts, no error text. Read it with cloud_summary.py.
"""
from __future__ import annotations

import argparse
import collections
import fcntl
import http.client
import json
import os
import signal
import subprocess
import threading
import time
import traceback
from datetime import datetime
from pathlib import Path

os.environ["TZ"] = "Australia/Melbourne"  # the board draws local times
time.tzset()
os.environ["PATH"] = f"{Path.home()}/.local/bin{os.pathsep}{os.environ.get('PATH', '')}"
os.umask(0o077)

from PIL import ImageFont  # noqa: E402

import health  # noqa: E402
import layout  # noqa: E402
import mac_disk  # noqa: E402
import notify  # noqa: E402
from sources import atlassian_cloud, aws, diagramly, figmamcp, gcp, mixpanel, mpapi, tokens_cloud, waiting  # noqa: E402
from store import INTERVALS, Store  # noqa: E402

BOARD_HOME = Path.home() / ".local/share/remarkable-board"
FONTS = Path.home() / ".local/share/ink-board-cloud/fonts"
OUT = atlassian_cloud.OUT
_cjk: dict = {}
_inter = layout.font_for


def font_for(value, size: int, bold: bool = False):
    path = FONTS / f"NotoSansCJKsc-{'Bold' if bold else 'Regular'}.otf"
    if path.exists() and any(ord(ch) >= 0x2E80 for ch in str(value)):
        if (size, bold) not in _cjk:
            _cjk[size, bold] = ImageFont.truetype(str(path), size)
        return _cjk[size, bold]
    return _inter(value, size, bold)


CE_SECONDS = 6 * 3600  # one paid Cost Explorer read (usually 2 requests) per 6 h: at most about 8 requests a day
# The interval is counted in the scheduler's 5-minute slots. In exact seconds, a read billed some way into its run
# leaves the run 6 h later a few seconds early, so every read slipped by one run.
SLOT_SECONDS = 300


CALLS: collections.Counter = collections.Counter()
_calls_lock = threading.Lock()


def count(label: str) -> None:
    with _calls_lock:
        CALLS[label] += 1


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


def fetch_aws(cost_explorer: bool) -> dict:
    ledger = OUT / "aws-ce-requests.json"
    allowed = None

    def runner(*args):
        nonlocal allowed
        if args[0] != "ce":
            return aws.run(*args)
        if not cost_explorer:
            raise subprocess.SubprocessError("Cost Explorer not enabled for this run")
        try:
            sent = json.loads(ledger.read_text())
        except (OSError, ValueError):
            sent = []  # first run
        if allowed is None:  # decided once per run, so the pages of one read go together
            allowed = not sent or time.time() // SLOT_SECONDS - sent[-1] // SLOT_SECONDS >= CE_SECONDS // SLOT_SECONDS
        if not allowed:
            raise subprocess.SubprocessError("Cost Explorer was asked within the last 6 h")
        write_atomic(ledger, json.dumps((sent + [time.time()])[-200:]))  # before the call: a failure counts too
        count("aws cost explorer (billed)")
        return aws.run(*args)

    # aws.py times its cache from the start of a fetch: expire it half a slot early, the ledger above decides.
    aws.COST_SECONDS = CE_SECONDS - SLOT_SECONDS // 2

    home = OUT / "aws-home"
    home.mkdir(parents=True, exist_ok=True)
    try:  # without the hand-written daily costs: stale days would show this month as $0.00
        billing = json.loads((BOARD_HOME / "aws-billing.json").read_text())
        billing.pop("costs", None)
        (home / "aws-billing.json").write_text(json.dumps(billing))
    except (OSError, ValueError):
        pass
    return aws.fetch(runner=runner, home=home)


MIXPANEL_ENV = os.environ.get("MIXPANEL_ENV_FILE", str(Path.home() / "team-projects/conf-app/.env.mixpanel"))
MIXPANEL_STATE = OUT / "mixpanel-state.json"
MIXPANEL_SECTIONS = ("figmamcp", "diagramly", "mixpanel")
MIXPANEL_PAUSE = 3600


def use_mixpanel_account() -> None:
    """Give mp_query the service account only while it builds the header, so no child process inherits it."""
    original = mpapi._auth

    def auth():
        values = {}
        if Path(MIXPANEL_ENV).exists():
            for line in Path(MIXPANEL_ENV).read_text().splitlines():
                key, _, value = line.strip().removeprefix("export ").partition("=")
                if key in ("MIXPANEL_SA_USER", "MIXPANEL_SA_SECRET"):
                    values[key] = value.strip().strip("'\"")
        before = {key: os.environ.get(key) for key in values}
        os.environ.update(values)
        try:
            return original()
        finally:
            for key, value in before.items():
                os.environ.pop(key) if value is None else os.environ.__setitem__(key, value)

    mpapi._auth = auth


def write_atomic(path: Path, data: str | bytes) -> None:
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_bytes(data.encode() if isinstance(data, str) else data)
    os.replace(tmp, path)


def load_mixpanel_state() -> dict:
    try:
        state = json.loads(MIXPANEL_STATE.read_text())
    except (OSError, ValueError):
        state = {}
    mpapi._calls[:] = state.get("calls", [])
    if state.get("names"):
        mpapi._names_cache["general"] = tuple(state["names"])
    return state


def save_mixpanel_state(store: Store, blocked_until: float) -> None:
    write_atomic(MIXPANEL_STATE, json.dumps({"calls": mpapi._calls, "names": mpapi._names_cache.get("general"),
                                             "blocked_until": blocked_until, **store.turns()}))


def keep_mixpanel_budget(store: Store, blocked_until: float) -> None:
    """Write each call to disk before it leaves, so a killed run still counts it."""
    spend = mpapi._spend

    def spend_and_save():
        spend()
        count("mixpanel (budgeted)")
        save_mixpanel_state(store, blocked_until)

    mpapi._spend = spend_and_save


FETCH_STATE = OUT / "fetch-state.json"
BACKOFF_MIN, BACKOFF_MAX = 900, 3600


REFUSALS: dict = {}  # section -> mpapi.refusal_detail of this run, for the run log


def mixpanel_pause() -> float:
    """Seconds every Mixpanel section waits after a failed call: an hour, or a longer Retry-After of this run."""
    return max([MIXPANEL_PAUSE] + [detail.get("retry_after") or 0 for detail in REFUSALS.values()])


def guarded(name: str, fetch, state: dict, started: float, results: dict):
    """Record the attempt as failed before it starts; only a return clears it."""
    def run():
        failures = state.get(name, {}).get("failures", 0) + 1
        wait = min(BACKOFF_MAX, max(INTERVALS[name], BACKOFF_MIN) * 2 ** min(failures - 1, 4))
        state[name] = {"failures": failures, "next": started + wait}
        write_atomic(FETCH_STATE, json.dumps(state))
        try:
            data = fetch()
        except BaseException as error:
            status = getattr(error, "status", None) if isinstance(error, mpapi.MixpanelUnavailable) else None
            results[name] = f"failed:{type(error).__name__}" + (f":{status}" if status else "")
            if isinstance(error, mpapi.MixpanelUnavailable) and error.detail:
                REFUSALS[name] = error.detail
            raise
        del state[name]
        write_atomic(FETCH_STATE, json.dumps(state))
        results[name] = "partial" if isinstance(data, dict) and data.get("partial") else "ok"
        return data
    return run


def fetchers(cost_explorer: bool) -> dict:
    return {"tokens": tokens_cloud.fetch, "waiting": waiting.fetch, "revenue": atlassian_cloud.fetch_revenue,
            "sites": atlassian_cloud.fetch_sites, "aws": lambda: fetch_aws(cost_explorer),
            "gcp": lambda: gcp.fetch(gcloud=None),  # the billing account may not list servers; none are drawn
            "figmamcp": figmamcp.fetch, "diagramly": diagramly.fetch,
            "mixpanel": lambda: mixpanel.fetch(out_path=OUT / "cache/mixpanel-burn.json")}


def log_run(record: dict) -> None:
    if REFUSALS:
        record = {**record, "mixpanel_refusal": REFUSALS}
    with (OUT / "runs.jsonl").open("a") as log:
        log.write(json.dumps(record) + "\n")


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
        findings = health.evaluate(store, names, now, providers=2 + tokens_cloud.CURSOR_AUTH.exists())
        for change in health.update(OUT / "health.json", findings, now):
            print(f"board health {change}")
        command = notify_command()
        if command:
            notifier = notify.Notifier(OUT / "health-notify.json", command)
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


def render(cost_explorer: bool, started: datetime, results: dict) -> list[str]:
    """Fetch, draw and check; return the health findings as section.field:kind."""
    atlassian_cloud.configure()
    mpapi.MP_QUERY = str(atlassian_cloud.REPO / ".claude/skills/mixpanel/scripts/mp_query.py")
    layout.font_for = font_for
    store = Store(OUT / "cache")
    use_mixpanel_account()
    state = load_mixpanel_state()
    blocked_until = state.get("blocked_until", 0)
    store.restore_turns(state)
    keep_mixpanel_budget(store, blocked_until)
    try:
        backoff = json.loads(FETCH_STATE.read_text())
    except (OSError, ValueError):
        backoff = {}
    wanted, known = {}, fetchers(cost_explorer)
    for name, fetch in known.items():
        results[name] = "cached"  # not due: the guard below overwrites this when the source is read
        if name in MIXPANEL_SECTIONS and time.time() < blocked_until:
            results[name] = "paused"
        elif started.timestamp() < backoff.get(name, {}).get("next", 0):
            results[name] = "backoff"
        else:
            wanted[name] = guarded(name, fetch, backoff, started.timestamp(), results)
    last_call = max(mpapi._calls, default=0)
    try:
        store.refresh_due(wanted, started)
    finally:
        failed = any(name in store.errors for name in MIXPANEL_SECTIONS)
        if failed and max(mpapi._calls, default=0) > last_call:  # a call went out and something failed
            blocked_until = time.time() + mixpanel_pause()
        save_mixpanel_state(store, blocked_until)
    sections = {name: store.load(name) for name in INTERVALS}
    sections = {name: data for name, data in sections.items() if data is not None}
    stale = {name for name in sections if store.stale(name, datetime.now())}
    png = OUT / "board.png"
    disk = mac_disk.read(BOARD_HOME / "inbox/mac-disk.json")  # the Mac's reading, never this host's disk
    # no battery: the publisher draws the tablet's
    write_atomic(png, layout.render_page(
        sections, None, datetime.now(), stale, disk_free_gb=disk and mac_disk.gigabytes(disk["free_bytes"]),
        disk_stale=bool(disk) and mac_disk.is_stale(disk, time.time())))
    for name, result in results.items():
        note = "" if name in sections else " (empty)"
        if name in store.errors:
            note += f" ({store.errors[name].split(chr(10))[0][:110]})"
        print(f"{name:10} {result}{note}")
    print(png)
    return check_health(store, known) + check_mac_disk(disk)


def stop(signum, frame):
    raise SystemExit(f"signal {signum}")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cost-explorer", action="store_true", help="allow billed AWS Cost Explorer requests")
    args = parser.parse_args()
    OUT.mkdir(mode=0o700, exist_ok=True)
    clock = time.time()
    # Whole minutes: a run 5 minutes after the last one must find a 5-minute section due.
    started = datetime.now().replace(second=0, microsecond=0)
    record = {"at": datetime.now().astimezone().isoformat(timespec="seconds")}
    lock = (OUT / "run.lock").open("w")
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        log_run({**record, "outcome": "skipped: already running"})
        print("another run holds the lock")
        return
    signal.signal(signal.SIGTERM, stop)
    count_external_calls()
    results: dict = {}
    outcome = "ok"
    findings = None
    try:
        findings = render(args.cost_explorer, started, results)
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
