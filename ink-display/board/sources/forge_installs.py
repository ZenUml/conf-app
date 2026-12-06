"""Production installs of the four product apps, read with `forge install list --json`, and when each pair was seen.

The CLI list has no install date (fields: id, environment, site, product, majorVersion, appVersion, status), so
the board keeps a private ledger of every (site, app) pair it has seen in production, per app:

- The first successful read of an app is its BASELINE: those pairs are history (first seen = None), not new.
- A later read that shows a pair absent from every earlier successful read makes it NEW, first seen at this read
  and installed some time after the previous successful read ("after").
- Pairs are never removed, so an uninstall and reinstall of the same app is not new again. A failed read changes
  nothing for that app (a failed read never becomes a removal or an addition).

App ids come from the customer-data registry (.claude/skills/customer-data/products.json) and records are
validated by the forge-installs skill's parser. The CLI is addressed by absolute path because launchd's PATH has
no volta, and it runs from the app root because it refuses to run without manifest.yml in the working directory.
"""
from __future__ import annotations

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
BOARD_PRODUCT = {"lite": "LITE", "full": "FULL", "diagramly": "DIAGRAMLY", "asyncapi": "ASYNCAPI"}
TIMEOUT = 60  # per app; the board has one refresh loop (Lite, the largest, read in 19 s on 2026-12-06)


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


def _time(value: str | None) -> dt.datetime | None:
    return dt.datetime.fromisoformat(value) if value else None


def observe(run=None, now: dt.datetime | None = None, path: Path = LEDGER_PATH) -> dict:
    """Read every app, update the ledger, and return
    {"installs": [{"site", "product", "first_seen", "after"}] (new pairs only),
     "tracked_since": the latest baseline time over the apps, None while any app has no successful read,
     "errors": {app key: message}}. Raises RuntimeError when every read fails."""
    run = run or run_forge
    now = now or dt.datetime.now(dt.timezone.utc)
    ledger = _load(path)
    errors, chosen = {}, products()
    for product in chosen:
        key = product["key"]
        try:
            seen = production_sites(run(product))
        except (OSError, ValueError, RuntimeError, subprocess.TimeoutExpired) as failure:
            errors[key] = f"{type(failure).__name__}: {failure}"[:200]
            continue
        app = ledger["apps"].get(key)
        if app is None:
            ledger["apps"][key] = {"baseline_at": now.isoformat(), "last_ok_at": now.isoformat(),
                                   "sites": {site: None for site in sorted(seen)}}
            continue
        for site in sorted(seen - set(app["sites"])):
            app["sites"][site] = {"first_seen": now.isoformat(), "after": app["last_ok_at"]}
        app["last_ok_at"] = now.isoformat()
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
    return {"installs": installs, "tracked_since": None if None in baselines else max(baselines), "errors": errors}
