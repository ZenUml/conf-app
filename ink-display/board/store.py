"""Section cache: one JSON file per section, {"fetched_at": iso, "data": {...}}.

A failed fetch keeps the last good file and records the error.

Sections that share one rate-limited API form a cooldown group. An error whose `cooldown_group` names that
group (for example sources.mpapi.MixpanelUnavailable on a Mixpanel 429 or 403) stops every section of the
group for COOLDOWN_SECONDS, doubling up to COOLDOWN_MAX_SECONDS, instead of the per-section 60 s retry.
The backoff resets on a success once no section of the group is still failing that way. Due sections are
tried least recently tried first, so one that keeps failing cannot starve the rest of its group.
"""
from __future__ import annotations

import json
import os
from datetime import datetime, timedelta
from pathlib import Path

INTERVALS = {"tokens": 300, "revenue": 3600, "gcp": 300, "aws": 300, "waiting": 300, "figmamcp": 3600, "diagramly": 900, "customers": 43200, "sites": 3600, "credits": 300, "fullscreen": 300, "mixpanel": 3600}
STALE_FACTOR = 3
PARTIAL_RETRY_SECONDS = 3600  # data saved with "partial": true (a source got only part) is fetched again sooner
RETRY_SECONDS = 60  # a failing fetcher is not retried more often than this
COOLDOWN_GROUPS = {"figmamcp": "mixpanel", "diagramly": "mixpanel", "mixpanel": "mixpanel"}
COOLDOWN_SECONDS = 15 * 60
COOLDOWN_MAX_SECONDS = 60 * 60
DEFAULT_DIR = Path.home() / ".local/share/remarkable-board/cache"


class Store:
    def __init__(self, directory: Path | str = DEFAULT_DIR):
        self.dir = Path(directory)
        self.errors: dict[str, str] = {}
        self._attempts: dict[str, datetime] = {}
        self._cooldowns: dict[str, tuple[datetime, int]] = {}  # group -> (until, last backoff seconds)
        self._limited: set[str] = set()  # sections whose last try raised their group's cooldown error

    def _path(self, name: str) -> Path:
        return self.dir / f"{name}.json"

    def _read(self, name: str):
        try:
            record = json.loads(self._path(name).read_text())
            fetched = datetime.fromisoformat(record["fetched_at"])
            if fetched.tzinfo is not None:  # compare in naive local time, like datetime.now()
                fetched = fetched.astimezone().replace(tzinfo=None)
            return fetched, record["data"]
        except (OSError, ValueError, KeyError, TypeError):
            return None

    def load(self, name: str):
        record = self._read(name)
        if record is None:
            return None
        data = record[1]
        if name != "sites" or not isinstance(data, dict) or data.get("forge_marketplace_only"):
            return data
        # A pre-upgrade cache may contain activity from a past Mixpanel read.
        funnel = data.get("funnel") or {}
        cohorts = data.get("cohorts") or {}
        verified = {}
        for window in ("now", "before"):
            legacy = funnel.get(window) or [None]
            metrics = cohorts.get(window) or {}
            installed = metrics.get("installed", legacy[0]) if not data.get("install_error") else None
            verified[window] = [installed, None, None, None, metrics.get("commercial")]
        rows = []
        for row in data.get("rows") or []:
            kind = row.get("kind")
            site = row.get("name", "")
            licence_event = kind in ("trial", "paid") or site.endswith((" trial", " paid"))
            rows.append({**row, "name": f"{site} {kind}" if kind in ("trial", "paid") else site,
                         "steps": [None if licence_event else True, None, None, None, None]})
        return {**data, "funnel": verified, "rows": rows}

    def record(self, name: str):
        """(fetched_at, data) of the cached section, or None."""
        return self._read(name)

    def save(self, name: str, data, now: datetime) -> None:
        self.dir.mkdir(parents=True, exist_ok=True)
        tmp = self._path(name).with_suffix(".tmp")
        tmp.write_text(json.dumps({"fetched_at": now.isoformat(), "data": data}))
        os.replace(tmp, self._path(name))

    def _age(self, name: str, now: datetime):
        record = self._read(name)
        return None if record is None else (now - record[0]).total_seconds()

    def due(self, name: str, now: datetime) -> bool:
        record = self._read(name)
        if record is None:
            return True
        if (name == "sites" and isinstance(record[1], dict)
                and ("funnel" in record[1] or "cohorts" in record[1]) and not record[1].get("activity_feed_checked")):
            return True  # replace the retired cache schema on the first refresh
        age = (now - record[0]).total_seconds()
        partial = isinstance(record[1], dict) and record[1].get("partial")
        return age >= (min(INTERVALS[name], PARTIAL_RETRY_SECONDS) if partial else INTERVALS[name])

    def stale(self, name: str, now: datetime) -> bool:
        age = self._age(name, now)
        return age is None or age > STALE_FACTOR * INTERVALS[name]

    def turns(self) -> dict:
        """Who was tried when and who still hits a quota, for a caller that starts a new process each run."""
        return {"attempts": {name: at.isoformat() for name, at in self._attempts.items()},
                "limited": sorted(self._limited)}

    def restore_turns(self, saved: dict) -> None:
        self._attempts = {name: datetime.fromisoformat(at) for name, at in (saved.get("attempts") or {}).items()}
        self._limited = set(saved.get("limited") or [])

    def cooldown_until(self, group: str) -> datetime | None:
        cooldown = self._cooldowns.get(group)
        return cooldown[0] if cooldown else None

    def _cooling(self, name: str, now: datetime) -> bool:
        until = self.cooldown_until(COOLDOWN_GROUPS.get(name, ""))
        return until is not None and now < until

    def _start_cooldown(self, group: str, now: datetime) -> None:
        previous = self._cooldowns.get(group)
        seconds = min(previous[1] * 2, COOLDOWN_MAX_SECONDS) if previous else COOLDOWN_SECONDS
        self._cooldowns[group] = (now + timedelta(seconds=seconds), seconds)

    def refresh_due(self, fetchers: dict, now: datetime) -> set[str]:
        """Call each due fetcher; return the names whose data changed."""
        changed = set()
        # Least recently tried first: a section that keeps hitting the quota cannot hold its group's only
        # request after each cooldown.
        for name, fetch in sorted(fetchers.items(), key=lambda item: self._attempts.get(item[0], datetime.min)):
            if name not in INTERVALS or not self.due(name, now):
                continue
            last = self._attempts.get(name)
            if name in self.errors and last and (now - last).total_seconds() < RETRY_SECONDS:
                continue
            if self._cooling(name, now):
                continue
            self._attempts[name] = now
            before = self.load(name)
            try:
                data = fetch()
            except Exception as error:  # keep the last good file
                self._limited.discard(name)
                self.errors[name] = f"{type(error).__name__}: {error}"
                group = getattr(error, "cooldown_group", None)
                if group and COOLDOWN_GROUPS.get(name) == group:
                    self._limited.add(name)
                    self._start_cooldown(group, now)
                continue
            self.errors.pop(name, None)
            self._limited.discard(name)
            group = COOLDOWN_GROUPS.get(name, "")
            if not any(COOLDOWN_GROUPS[other] == group for other in self._limited):
                self._cooldowns.pop(group, None)
            self.save(name, data, now)
            if data != before:
                changed.add(name)
        return changed
