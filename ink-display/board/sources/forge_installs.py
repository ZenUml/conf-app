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
- Each app also keeps the installation id of every pair ("ids": {id: site key}). A site rename keeps the id, so a
  pair whose id is known under another name is a RENAME, not new: its entry moves to the new name (keeping the older
  of the two entries when both exist; a baseline entry is older than any first_seen), the old name is dropped once no
  id uses it, and the rename is logged under "renames". A pair is known when its id OR its site is known, so a
  reinstall (new id, same site) is not new either.
- A ledger written before ids were kept has no "ids" for an app. On that app's first successful read its ids are
  backfilled from the skill's saved reads (oldest first) and every rename they show is applied, which turns a
  rename that was recorded as a new site back into a known one; the file is copied to "<ledger>.pre-ids" first.
  The schema version stays 1 so an older board can still read the file.

A read is COMPLETE only when its unique installation ids equal the API's totalCount taken before and after the list.
Forge pages can shift during a read: one row comes twice and another is skipped (seen 2026-12-23: 889 rows, 888 ids,
one installation missing), or a row is skipped with no duplicate. Identical rows are merged, then the count decides.
A failed or incomplete read is tried again (READ_ATTEMPTS, none started after RETRY_WINDOW). If it still fails, it
changes nothing. "confirmed" in the ledger keeps the sites of each app's last complete read and its time: that is the
answer to "installed now", with its age. Only a later complete read replaces it, so only that can show a removal.

App ids come from the customer-data registry (.claude/skills/customer-data/products.json) and records are
validated by the forge-installs skill's parser. The four reads run at the same time (the board reads them hourly on its
one refresh loop), and the ledger is updated after all of them, in registry order.

The CLI is the board's own pinned copy in TOOL_DIR (installed by board/forge-cli/install.sh), run as
`TOOL_DIR/node TOOL_DIR/node_modules/@forge/cli/out/bin/cli.js`. It does not use conf-app's node_modules: the Volta
`forge` shim resolves to conf-app's node_modules/.bin/forge, and a disk clean that deleted that folder stopped this
section twice (2026-12-09 and 2026-12-12). It still runs from the conf-app root, read-only, because it refuses to run
without manifest.yml in the working directory. FORGE_EMAIL and FORGE_API_TOKEN are read from conf-app's
.env.forge.local into the child's environment only (launchd cannot reach a keychain login); they are never logged.
The pinned node's folder leads the child's PATH because the CLI starts worker processes by the name `node`.
"""
from __future__ import annotations

import base64
import concurrent.futures
import datetime as dt
import http.client
import importlib.util
import json
import os
import subprocess
import time
import urllib.request
from pathlib import Path

from . import marketplace

REGISTRY = Path(marketplace.CONF_APP) / ".claude/skills/customer-data/products.json"
CHECK = Path(marketplace.CONF_APP) / ".claude/skills/forge-installs/scripts/check.py"
TOOL_DIR = Path.home() / ".local/share/remarkable-board/forge-cli"  # the board's own pinned Forge CLI
INSTALL_HINT = "ink-display/board/forge-cli/install.sh"
CREDENTIALS = ("FORGE_EMAIL", "FORGE_API_TOKEN")
LEDGER_PATH = Path.home() / ".local/share/remarkable-board/forge-installs.json"
SNAPSHOT_DIR = Path.home() / ".claude/cache/forge-installs"  # the forge-installs skill's saved successful reads
BOARD_PRODUCT = {"lite": "LITE", "full": "FULL", "diagramly": "DIAGRAMLY", "asyncapi": "ASYNCAPI"}
TIMEOUT = 60  # per list; the four apps are read at once
READ_ATTEMPTS = 3  # per app and pass, for a failed or incomplete read
RETRY_WINDOW = 60  # seconds: no new attempt starts later, so a pass holds the board's one refresh loop at most this
# long plus one list and its two counts
COUNT_TIMEOUT = 10
GRAPHQL = "https://api.atlassian.com/graphql"  # the endpoint the Forge CLI reads
COUNT_QUERY = """query installCount($filter: AppInstallationsByAppFilter!) {
  ecosystem { appInstallationsByApp(filter: $filter, first: 1) { totalCount } } }"""
# measured 2026-12-07, three runs: 31 to 43 s one after another, 20 to 26 s at once (Lite, the largest, sets the pace)


def products() -> list[dict]:
    registry = json.loads(REGISTRY.read_text())["products"]
    return [p for p in registry if p["key"] in BOARD_PRODUCT and p.get("forge_app_id")]


def command() -> tuple[list[str], str]:
    return [str(TOOL_DIR / "node"), str(TOOL_DIR / "node_modules/@forge/cli/out/bin/cli.js"), "install", "list",
            "--json"], marketplace.CONF_APP


# what a read that may be tried again raises
READ_ERRORS = (OSError, ValueError, RuntimeError, subprocess.TimeoutExpired, http.client.HTTPException)


class SetupError(RuntimeError):
    """The CLI or its credentials are missing: another attempt cannot help."""


def credentials(path: str) -> dict[str, str]:
    """FORGE_EMAIL and FORGE_API_TOKEN from a dotenv file; nothing else from it reaches the CLI."""
    found = {}
    try:
        lines = Path(path).read_text().splitlines()
    except OSError as failure:
        raise SetupError(f"Forge credentials unreadable: {path} ({type(failure).__name__})") from None
    for line in lines:
        key, sep, value = line.strip().removeprefix("export ").partition("=")
        if sep and key.strip() in CREDENTIALS:
            found[key.strip()] = value.strip().strip("'\"")
    missing = [key for key in CREDENTIALS if not found.get(key)]
    if missing:
        raise SetupError(f"Forge credentials missing in {path}: {', '.join(missing)}")
    return found


def run_forge(product: dict) -> str:
    cmd, cwd = command()
    missing = [part for part in cmd[:2] if not Path(part).exists()]
    if missing:
        raise SetupError(f"board Forge CLI not installed: {missing[0]} is missing; run {INSTALL_HINT} "
                         f"(installs the pinned CLI into {TOOL_DIR})")
    creds = credentials(marketplace.ENV_FILE)
    node_dir = str(Path(cmd[0]).resolve().parent)
    env = dict(os.environ, APP_ID=product["forge_app_id"], **creds)
    env["PATH"] = node_dir + os.pathsep + env.get("PATH", "")
    result = subprocess.run(cmd, cwd=cwd, env=env, capture_output=True, text=True, timeout=TIMEOUT, check=False)
    if result.returncode:
        detail = result.stderr.strip()
        for secret in creds.values():
            detail = detail.replace(secret, "[redacted]")
        raise RuntimeError(f"forge install list exited {result.returncode}: {detail[-200:]}")
    return result.stdout


def total_installs(product: dict) -> int:
    """The API's own count of the app's installations in all environments (read-only, the CLI's credentials)."""
    creds = credentials(marketplace.ENV_FILE)
    auth = base64.b64encode(f"{creds['FORGE_EMAIL']}:{creds['FORGE_API_TOKEN']}".encode()).decode()
    body = json.dumps({"query": COUNT_QUERY, "variables": {"filter": {"apps": {
        "ids": [f"ari:cloud:ecosystem::app/{product['forge_app_id']}"]}}}}).encode()
    request = urllib.request.Request(GRAPHQL, body, {"Authorization": f"Basic {auth}", "User-Agent": "forge-install-count",
                                                     "Content-Type": "application/json"})
    with urllib.request.urlopen(request, timeout=COUNT_TIMEOUT) as response:
        answer = json.load(response)
    try:
        total = answer["data"]["ecosystem"]["appInstallationsByApp"]["totalCount"]
    except (KeyError, TypeError):
        total = None
    if type(total) is not int:
        raise ValueError("Forge gave no installation count")
    return total


def _parser():
    spec = importlib.util.spec_from_file_location("forge_installs_check", CHECK)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod.parse_installations


def _production(rows: list[dict]) -> dict[str, str]:
    return {r["id"]: marketplace.site_key(r["site"]) for r in rows if r["environment"] == "production"}


def production_installs(raw: str) -> dict[str, str]:
    """{installation id: site key (host without .atlassian.net)} of the production installs; a malformed read
    raises ValueError."""
    return _production(_parser()(raw))


def _attempt(product: dict, run, count) -> dict[str, str]:
    """One read, as production_installs, or RuntimeError when it is not provably complete."""
    before = count(product)
    rows = json.loads(run(product))
    listed = len(rows) if isinstance(rows, list) else 0
    if isinstance(rows, list):  # merge identical rows only; the parser rejects one id with different fields
        rows = list({json.dumps(r, sort_keys=True): r for r in rows}.values())
    rows = _parser()(json.dumps(rows))
    after = count(product)
    if not len(rows) == before == after:
        raise RuntimeError(f"incomplete list: {len(rows)} installations in {listed} rows, "
                           f"Forge counts {before} before and {after} after")
    return _production(rows)


def complete_read(product: dict, run, count, clock=time.monotonic) -> dict[str, str]:
    """The first complete read within the attempt and time limits, else the last attempt's error."""
    start, attempt = clock(), 1
    while True:
        try:
            return _attempt(product, run, count)
        except SetupError:
            raise
        except READ_ERRORS:
            if attempt >= READ_ATTEMPTS or clock() - start > RETRY_WINDOW:
                raise
            attempt += 1


def production_sites(raw: str) -> set[str]:
    return set(production_installs(raw).values())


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


_MISSING = object()


def _older(a, b):
    """The older of two ledger entries: a baseline (None) beats any first_seen; _MISSING loses to both."""
    if a is _MISSING or b is _MISSING:
        return b if a is _MISSING else a
    if a is None or b is None:
        return None
    return a if a["first_seen"] <= b["first_seen"] else b


def _rename(app: dict, install_id: str, old: str, new: str, at: dt.datetime) -> None:
    """The installation's site was renamed: its entry moves to the new name; the old name goes once no id uses it."""
    app["ids"][install_id] = new
    keep = _older(app["sites"].get(old, _MISSING), app["sites"].get(new, _MISSING))
    if keep is not _MISSING:
        app["sites"][new] = keep
    if old not in app["ids"].values():
        app["sites"].pop(old, None)
    app.setdefault("renames", []).append({"id": install_id, "from": old, "to": new, "at": at.isoformat()})


def _record(ledger: dict, key: str, seen: dict[str, str], at: dt.datetime) -> None:
    """One successful read of an app ({installation id: site key}): the first is its baseline, later ones add the
    pairs never seen before, by id or by site; a known id under a new name is a rename."""
    app = ledger["apps"].get(key)
    if app is None:
        ledger["apps"][key] = {"baseline_at": at.isoformat(), "last_ok_at": at.isoformat(),
                               "sites": {site: None for site in sorted(set(seen.values()))}, "ids": dict(seen)}
        return
    ids = app.setdefault("ids", {})
    for install_id, site in sorted(seen.items(), key=lambda item: (item[1], item[0])):
        old = ids.get(install_id)
        if old is not None and old != site:
            _rename(app, install_id, old, site, at)
        elif site not in app["sites"]:
            app["sites"][site] = {"first_seen": at.isoformat(), "after": app["last_ok_at"]}
        ids[install_id] = site
    app["last_ok_at"] = at.isoformat()


def backfill_ids(app: dict, reads: list[tuple[dt.datetime, dict[str, str]]]) -> None:
    """Give an app from a ledger without ids its ids from earlier reads (oldest first), applying their renames."""
    app["ids"] = {}
    for at, seen in reads:
        for install_id, site in sorted(seen.items(), key=lambda item: (item[1], item[0])):
            old = app["ids"].get(install_id)
            if old is not None and old != site:
                _rename(app, install_id, old, site, at)
            app["ids"][install_id] = site


def snapshot_reads(product: dict, directory: Path) -> list[tuple[dt.datetime, dict[str, str]]]:
    """(queried_at, {installation id: production site key}) of the skill's valid snapshots of this app, oldest first. A snapshot of
    another schema, app or scope, a failed read, or rows the parser rejects is skipped."""
    reads = []
    for path in sorted(directory.glob(product["key"] + "-*.json")) if directory.is_dir() else []:
        try:
            snap = json.loads(path.read_text())
            if (snap.get("schema_version"), snap.get("app_id"), snap.get("scope"), snap.get("read_status")) != (
                    1, product["forge_app_id"], "all environments", "ok"):
                continue
            reads.append((dt.datetime.fromisoformat(snap["queried_at"]), production_installs(json.dumps(snap["rows"]))))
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


def observe(run=None, now: dt.datetime | None = None, path: Path = LEDGER_PATH, snapshots: Path | None = None,
            count=None) -> dict:
    """Read every app, update the ledger, and return
    {"installs": [{"site", "product", "first_seen", "after"}] (new pairs only),
     "tracked_since": the latest baseline time over the apps, None while any app has no successful read,
     "confirmed": {board product: {"at", "sites", "fresh"}}: the production sites of the app's last complete read and
     its time; fresh is False when this pass could not read the app. An app never read completely is absent,
     "errors": {app key: message}, "seeded_from": {app key: [first, last snapshot date]}}.
    With no ledger yet, the skill's saved snapshots seed it first (see seed). Raises RuntimeError when every
    live read fails."""
    run, count = run or run_forge, count or total_installs
    now = now or dt.datetime.now(dt.timezone.utc)
    snapshots = SNAPSHOT_DIR if snapshots is None else snapshots
    ledger = _load(path)
    errors, chosen = {}, products()
    if not ledger["apps"]:
        seed(ledger, chosen, snapshots, now)
    original = path.read_text() if path.exists() else None
    with concurrent.futures.ThreadPoolExecutor(max_workers=len(chosen) or 1) as pool:  # only the reads run in parallel
        reads = [(product["key"], pool.submit(complete_read, product, run, count)) for product in chosen]
    migrated = False
    by_key = {product["key"]: product for product in chosen}
    for key, read in reads:  # parse and record on this thread, in registry order
        try:
            seen = read.result()
        except READ_ERRORS as failure:
            errors[key] = f"{type(failure).__name__}: {failure}"[:200]
            continue
        app = ledger["apps"].get(key)
        if app is not None and "ids" not in app:  # a ledger from before ids were kept
            backfill_ids(app, [r for r in snapshot_reads(by_key[key], snapshots) if r[0] < now])
            migrated = True
        _record(ledger, key, seen, now)
        ledger["apps"][key]["confirmed"] = {"at": now.isoformat(), "sites": sorted(set(seen.values()))}
    if len(errors) == len(chosen):
        causes = {}
        for key, message in errors.items():  # one line per distinct cause, naming its apps
            causes.setdefault(message, []).append(key)
        raise RuntimeError("every forge install list read failed: " + "; ".join(
            f"{message} ({', '.join(keys)})" for message, keys in causes.items()))
    backup = path.with_name(path.name + ".pre-ids")
    if migrated and original is not None and not backup.exists():
        with os.fdopen(os.open(backup, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w") as out:
            out.write(original)
    _save(path, ledger)
    installs = []
    for product in chosen:
        for site, entry in (ledger["apps"].get(product["key"]) or {}).get("sites", {}).items():
            if entry:
                installs.append({"site": site, "product": BOARD_PRODUCT[product["key"]],
                                 "first_seen": _time(entry["first_seen"]), "after": _time(entry["after"])})
    confirmed = {}
    for product in chosen:
        last = (ledger["apps"].get(product["key"]) or {}).get("confirmed")
        if last:
            confirmed[BOARD_PRODUCT[product["key"]]] = {"at": _time(last["at"]), "sites": set(last["sites"]),
                                                        "fresh": product["key"] not in errors}
    baselines = [_time((ledger["apps"].get(p["key"]) or {}).get("baseline_at")) for p in chosen]
    return {"installs": installs, "tracked_since": None if None in baselines else max(baselines), "errors": errors,
            "confirmed": confirmed,
            "seeded_from": ledger.get("seeded_from", {})}
