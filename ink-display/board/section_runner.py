"""Read one board section under the shared limits. Used by cloud_render.py and by any other reader of the sources.

Everything that bounds the external sources lives here: one reader at a time (file lock), each section's own interval,
the backoff after a failure, the Mixpanel call budget, pause and turn order, and the Cost Explorer ledger, all kept on disk under `out`.
"""
from __future__ import annotations

import collections
import contextlib
import fcntl
import json
import os
import subprocess
import threading
import time
from datetime import datetime
from pathlib import Path

# for every reader of the sources: the board's local times in the cache, user-installed CLIs, owner-only files
os.environ["TZ"] = "Australia/Melbourne"
time.tzset()
os.environ["PATH"] = f"{Path.home()}/.local/bin{os.pathsep}{os.environ.get('PATH', '')}"
os.umask(0o077)

from sources import atlassian_cloud, aws, diagramly, figmamcp, gcp, mixpanel, mpapi, tokens_cloud, waiting  # noqa: E402
from store import INTERVALS, Store  # noqa: E402

BOARD_HOME = Path.home() / ".local/share/remarkable-board"
OUT = atlassian_cloud.OUT
_SPEND, _AUTH = mpapi._spend, mpapi._auth  # wrapped again by each call, never wrapped twice

CE_SECONDS = 6 * 3600  # one paid Cost Explorer read (usually 2 requests) per 6 h: at most about 8 requests a day
# The interval is counted in the scheduler's 5-minute slots. In exact seconds, a read billed some way into its run
# leaves the run 6 h later a few seconds early, so every read slipped by one run.
SLOT_SECONDS = 300


CALLS: collections.Counter = collections.Counter()
_calls_lock = threading.Lock()


def count(label: str) -> None:
    with _calls_lock:
        CALLS[label] += 1


def fetch_aws(cost_explorer: bool, out: Path = OUT) -> dict:
    ledger = out / "aws-ce-requests.json"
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

    home = out / "aws-home"
    home.mkdir(parents=True, exist_ok=True)
    try:  # without the hand-written daily costs: stale days would show this month as $0.00
        billing = json.loads((BOARD_HOME / "aws-billing.json").read_text())
        billing.pop("costs", None)
        (home / "aws-billing.json").write_text(json.dumps(billing))
    except (OSError, ValueError):
        pass
    return aws.fetch(runner=runner, home=home)


MIXPANEL_ENV = os.environ.get("MIXPANEL_ENV_FILE", str(Path.home() / "team-projects/conf-app/.env.mixpanel"))
MIXPANEL_SECTIONS = ("figmamcp", "diagramly", "mixpanel")
MIXPANEL_PAUSE = 3600


def use_mixpanel_account() -> None:
    """Give mp_query the service account only while it builds the header, so no child process inherits it."""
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
            return _AUTH()
        finally:
            for key, value in before.items():
                os.environ.pop(key) if value is None else os.environ.__setitem__(key, value)

    mpapi._auth = auth


def write_atomic(path: Path, data: str | bytes) -> None:
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_bytes(data.encode() if isinstance(data, str) else data)
    os.replace(tmp, path)


def load_mixpanel_state(out: Path) -> dict:
    try:
        state = json.loads((out / "mixpanel-state.json").read_text())
    except (OSError, ValueError):
        state = {}
    mpapi._calls[:] = state.get("calls", [])
    if state.get("names"):
        mpapi._names_cache["general"] = tuple(state["names"])
    return state


def save_mixpanel_state(out: Path, store: Store, blocked_until: float) -> None:
    write_atomic(out / "mixpanel-state.json", json.dumps({"calls": mpapi._calls, "names": mpapi._names_cache.get("general"),
                                             "blocked_until": blocked_until, **store.turns()}))


def keep_mixpanel_budget(out: Path, store: Store, blocked_until: float) -> None:
    """Write each call to disk before it leaves, so a killed run still counts it."""
    def spend_and_save():
        _SPEND()
        count("mixpanel (budgeted)")
        save_mixpanel_state(out, store, blocked_until)

    mpapi._spend = spend_and_save


BACKOFF_MIN, BACKOFF_MAX = 900, 3600


REFUSALS: dict = {}  # section -> mpapi.refusal_detail of this run, for the run log


def mixpanel_pause() -> float:
    """Seconds every Mixpanel section waits after a failed call: an hour, or a longer Retry-After of this run."""
    return max([MIXPANEL_PAUSE] + [detail.get("retry_after") or 0 for detail in REFUSALS.values()])


def guarded(name: str, fetch, out: Path, state: dict, started: float, results: dict):
    """Record the attempt as failed before it starts; only a return clears it."""
    def run():
        failures = state.get(name, {}).get("failures", 0) + 1
        wait = min(BACKOFF_MAX, max(INTERVALS[name], BACKOFF_MIN) * 2 ** min(failures - 1, 4))
        state[name] = {"failures": failures, "next": started + wait}
        write_atomic(out / "fetch-state.json", json.dumps(state))
        try:
            data = fetch()
        except BaseException as error:
            status = getattr(error, "status", None) if isinstance(error, mpapi.MixpanelUnavailable) else None
            results[name] = f"failed:{type(error).__name__}" + (f":{status}" if status else "")
            if isinstance(error, mpapi.MixpanelUnavailable) and error.detail:
                REFUSALS[name] = error.detail
            raise
        del state[name]
        write_atomic(out / "fetch-state.json", json.dumps(state))
        results[name] = "partial" if isinstance(data, dict) and data.get("partial") else "ok"
        return data
    return run


def fetchers(cost_explorer: bool, out: Path = OUT) -> dict:
    return {"tokens": tokens_cloud.fetch, "waiting": waiting.fetch, "revenue": atlassian_cloud.fetch_revenue,
            "sites": atlassian_cloud.fetch_sites, "aws": lambda: fetch_aws(cost_explorer, out),
            "gcp": lambda: gcp.fetch(gcloud=None),  # the billing account may not list servers; none are drawn
            "figmamcp": figmamcp.fetch, "diagramly": diagramly.fetch,
            "mixpanel": lambda: mixpanel.fetch(out_path=out / "cache/mixpanel-burn.json")}


@contextlib.contextmanager
def run_lock(out: Path = OUT):
    """Yields True while this process is the only one reading sources into `out`, else False."""
    out.mkdir(mode=0o700, parents=True, exist_ok=True)
    with (out / "run.lock").open("w") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            yield False
            return
        yield True


def refresh(wanted: dict, out: Path, started: datetime, results: dict) -> Store:
    """Read every section in `wanted` that is due and not held back. The caller holds run_lock(out).

    `results` gets one status per name: ok, partial, failed:<type>[:<Mixpanel status>], cached (not due),
    backoff or paused.
    """
    atlassian_cloud.configure()
    mpapi.MP_QUERY = str(atlassian_cloud.REPO / ".claude/skills/mixpanel/scripts/mp_query.py")
    store = Store(out / "cache")
    REFUSALS.clear()  # a long-lived caller must not carry an old Retry-After into this read
    use_mixpanel_account()
    state = load_mixpanel_state(out)
    blocked_until = state.get("blocked_until", 0)
    store.restore_turns(state)
    keep_mixpanel_budget(out, store, blocked_until)
    try:
        backoff = json.loads((out / "fetch-state.json").read_text())
    except (OSError, ValueError):
        backoff = {}
    due = {}
    for name, fetch in wanted.items():
        results[name] = "cached"  # not due: the guard below overwrites this when the source is read
        if name in MIXPANEL_SECTIONS and time.time() < blocked_until:
            results[name] = "paused"
        elif started.timestamp() < backoff.get(name, {}).get("next", 0):
            results[name] = "backoff"
        else:
            due[name] = guarded(name, fetch, out, backoff, started.timestamp(), results)
    last_call = max(mpapi._calls, default=0)
    try:
        store.refresh_due(due, started)
    finally:
        failed = any(name in store.errors for name in MIXPANEL_SECTIONS)
        if failed and max(mpapi._calls, default=0) > last_call:  # a call went out and something failed
            blocked_until = time.time() + mixpanel_pause()
        save_mixpanel_state(out, store, blocked_until)
    return store


def this_minute() -> datetime:
    """Whole minutes: a run 5 minutes after the last one must find a 5-minute section due."""
    return datetime.now().replace(second=0, microsecond=0)


def run_section(name: str, out: Path = OUT, fetch=None, cost_explorer: bool = False) -> str:
    """Read one section if it may be read now. Returns busy, not_due, backoff, paused, ok, partial or failed:<type>."""
    with run_lock(out) as held:
        if not held:
            return "busy"
        results: dict = {}
        refresh({name: fetch or fetchers(cost_explorer, out)[name]}, out, this_minute(), results)
        return "not_due" if results[name] == "cached" else results[name]
