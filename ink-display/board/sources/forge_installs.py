"""Production installs of the four product apps, read with `forge install list --json`, and when each pair was seen.

The CLI list has no install date (fields: id, environment, site, product, majorVersion, appVersion, status), so
the board keeps a private ledger of every (site, app) pair it has seen in production, per app:

- With no ledger yet, the forge-installs skill's saved successful reads (~/.claude/cache/forge-installs, same
  validation) are replayed oldest first, then the live read is added, so the first pass already knows past weeks.
- The first successful read of an app is its BASELINE: those pairs are history (first seen = None), not new.
- A later read that shows a pair absent from every earlier successful read makes it NEW, first seen at this read
  and installed some time after the previous successful read ("after").
- Pairs are never removed, so an uninstall and reinstall of the same app is not new again. A failed read changes
  nothing for that app (a failed read never becomes a removal or an addition).

App ids come from the customer-data registry (.claude/skills/customer-data/products.json) and records are
validated by the forge-installs skill's parser. The four reads run at the same time (the board reads them hourly on its
one refresh loop), and the ledger is updated after all of them, in registry order. The CLI is addressed by absolute path because launchd's PATH has
no volta, and it runs from the app root because it refuses to run without manifest.yml in the working directory.
"""
from __future__ import annotations

import concurrent.futures
import datetime as dt
import importlib.util
import json
import os
import subprocess
from pathlib import Path

from . import marketplace

REGISTRY = Path(marketplace.CONF_APP) / ".claude/skills/customer-data/products.json"
CHECK = Path(marketplace.CONF_APP) / ".claude/skills/forge-installs/scripts/check.py"
FORGE = Path.home() / ".volta/bin/forge"
LEDGER_PATH = Path.home() / ".local/share/remarkable-board/forge-installs.json"
SNAPSHOT_DIR = Path.home() / ".claude/cache/forge-installs"  # the forge-installs skill's saved successful reads
BOARD_PRODUCT = {"lite": "LITE", "full": "FULL", "diagramly": "DIAGRAMLY", "asyncapi": "ASYNCAPI"}
TIMEOUT = 60  # per app; the four reads run at once, so a pass holds the board's one refresh loop at most this long
# measured 2026-12-07, three runs: 31 to 43 s one after another, 20 to 26 s at once (Lite, the largest, sets the pace)


def products() -> list[dict]:
    registry = json.loads(REGISTRY.read_text())["products"]
    return [p for p in registry if p["key"] in BOARD_PRODUCT and p.get("forge_app_id")]


def command() -> tuple[list[str], str]:
    return [str(FORGE), "install", "list", "--json"], marketplace.CONF_APP


def run_forge(product: dict) -> str:
    cmd, cwd = command()
    result = subprocess.run(cmd, cwd=cwd, env=dict(os.environ, APP_ID=product["forge_app_id"]),
                            capture_output=True, text=True, timeout=TIMEOUT, check=False)
    if result.returncode:
        raise RuntimeError(f"forge install list exited {result.returncode}: {result.stderr.strip()[-200:]}")
    return result.stdout


def _parser():
    spec = importlib.util.spec_from_file_location("forge_installs_check", CHECK)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod.parse_installations


def production_sites(raw: str) -> set[str]:
    """Site keys (host without .atlassian.net) of the production installs; a malformed read raises ValueError."""
    rows = _parser()(raw)
    return {marketplace.site_key(r["site"]) for r in rows if r["environment"] == "production"}


def _load(path: Path) -> dict:
    try:
        ledger = json.loads(path.read_text())
        if isinstance(ledger, dict) and ledger.get("schema_version") == 1 and isinstance(ledger.get("apps"), dict):
            return ledger
    except (OSError, ValueError):
        pass
    return {"schema_version": 1, "apps": {}}


def _save(path: Path, ledger: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_suffix(".tmp")
    temp.write_text(json.dumps(ledger, indent=1, sort_keys=True))
    os.chmod(temp, 0o600)
    temp.replace(path)


def _record(ledger: dict, key: str, seen: set[str], at: dt.datetime) -> None:
    """One successful read of an app: the first is its baseline, later ones add the pairs never seen before."""
    app = ledger["apps"].get(key)
    if app is None:
        ledger["apps"][key] = {"baseline_at": at.isoformat(), "last_ok_at": at.isoformat(),
                               "sites": {site: None for site in sorted(seen)}}
        return
    for site in sorted(seen - set(app["sites"])):
        app["sites"][site] = {"first_seen": at.isoformat(), "after": app["last_ok_at"]}
    app["last_ok_at"] = at.isoformat()


def snapshot_reads(product: dict, directory: Path) -> list[tuple[dt.datetime, set[str]]]:
    """(queried_at, production site keys) of the skill's valid snapshots of this app, oldest first. A snapshot of
    another schema, app or scope, a failed read, or rows the parser rejects is skipped."""
    reads = []
    for path in sorted(directory.glob(product["key"] + "-*.json")) if directory.is_dir() else []:
        try:
            snap = json.loads(path.read_text())
            if (snap.get("schema_version"), snap.get("app_id"), snap.get("scope"), snap.get("read_status")) != (
                    1, product["forge_app_id"], "all environments", "ok"):
                continue
            reads.append((dt.datetime.fromisoformat(snap["queried_at"]), production_sites(json.dumps(snap["rows"]))))
        except (OSError, ValueError, KeyError, TypeError, AttributeError):
            continue
    return sorted(reads, key=lambda read: read[0])


def seed(ledger: dict, chosen: list[dict], directory: Path, before: dt.datetime) -> None:
    """Replay the skill's saved reads into an empty ledger, so the first board pass is not a 7 to 14 day blank."""
    for product in chosen:
        reads = [read for read in snapshot_reads(product, directory) if read[0] < before]
        for at, seen in reads:
            _record(ledger, product["key"], seen, at)
        if reads:
            ledger.setdefault("seeded_from", {})[product["key"]] = [reads[0][0].date().isoformat(),
                                                                     reads[-1][0].date().isoformat()]


def _time(value: str | None) -> dt.datetime | None:
    return dt.datetime.fromisoformat(value) if value else None


def observe(run=None, now: dt.datetime | None = None, path: Path = LEDGER_PATH, snapshots: Path | None = None) -> dict:
    """Read every app, update the ledger, and return
    {"installs": [{"site", "product", "first_seen", "after"}] (new pairs only),
     "tracked_since": the latest baseline time over the apps, None while any app has no successful read,
     "errors": {app key: message}, "seeded_from": {app key: [first, last snapshot date]}}.
    With no ledger yet, the skill's saved snapshots seed it first (see seed). Raises RuntimeError when every
    live read fails."""
    run = run or run_forge
    now = now or dt.datetime.now(dt.timezone.utc)
    ledger = _load(path)
    errors, chosen = {}, products()
    if not ledger["apps"]:
        seed(ledger, chosen, SNAPSHOT_DIR if snapshots is None else snapshots, now)
    with concurrent.futures.ThreadPoolExecutor(max_workers=len(chosen) or 1) as pool:  # only the CLI runs in parallel
        reads = [(product["key"], pool.submit(run, product)) for product in chosen]
    for key, read in reads:  # parse and record on this thread, in registry order
        try:
            seen = production_sites(read.result())
        except (OSError, ValueError, RuntimeError, subprocess.TimeoutExpired) as failure:
            errors[key] = f"{type(failure).__name__}: {failure}"[:200]
            continue
        _record(ledger, key, seen, now)
    if len(errors) == len(chosen):
        raise RuntimeError("every forge install list read failed: " + "; ".join(errors.values()))
    _save(path, ledger)
    installs = []
    for product in chosen:
        for site, entry in (ledger["apps"].get(product["key"]) or {}).get("sites", {}).items():
            if entry:
                installs.append({"site": site, "product": BOARD_PRODUCT[product["key"]],
                                 "first_seen": _time(entry["first_seen"]), "after": _time(entry["after"])})
    baselines = [_time((ledger["apps"].get(p["key"]) or {}).get("baseline_at")) for p in chosen]
    return {"installs": installs, "tracked_since": None if None in baselines else max(baselines), "errors": errors,
            "seeded_from": ledger.get("seeded_from", {})}
