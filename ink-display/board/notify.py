"""Run the configured command for findings that last (config.json `health_notify_command`).

A finding, identified by section and field, is sent once it has been observed without a break for SUSTAIN,
and not again within REPEAT, also if it clears and comes back. Recovery sends nothing. The command is an argv
list run without a shell; it gets the ALERT lines on stdin. A failed or timed-out run is logged and tried
again after RETRY. The state file keeps all of this across restarts.

A token sample that only got old overnight is normal: from QUIET_FROM to QUIET_UNTIL (local time) that finding
is not sent, and its SUSTAIN starts when the quiet hours end. A gap that goes on into the day is sent.
"""
from __future__ import annotations

import json
import os
import subprocess
import threading
from datetime import datetime, timedelta
from pathlib import Path

import health

SUSTAIN = timedelta(minutes=30)
REPEAT = timedelta(hours=24)
RETRY = timedelta(minutes=30)
GAP = timedelta(minutes=10)  # not observed for longer (Mac asleep, server stopped): SUSTAIN starts again
TIMEOUT_SECONDS = 60
QUIET_FROM, QUIET_UNTIL = 22, 9  # local hours


def run_command(argv: list[str], text: str, timeout: float = TIMEOUT_SECONDS) -> None:
    # Output is dropped: it could hold the command's own secrets, and no pipe can outlive the timeout.
    subprocess.run(argv, input=text, text=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                   timeout=timeout, check=True)


def valid_command(command) -> bool:
    return isinstance(command, list) and bool(command) and all(isinstance(a, str) and a for a in command)


def _quiet(finding: dict, now: datetime) -> bool:
    """Only an old token sample is expected at night; every other finding counts around the clock."""
    return ((finding["section"], finding["field"], finding["kind"]) == ("tokens", "samples", "stale")
            and (now.hour >= QUIET_FROM or now.hour < QUIET_UNTIL))


def _when(value) -> datetime | None:
    try:
        return datetime.fromisoformat(value)
    except (TypeError, ValueError):
        return None


class Notifier:
    def __init__(self, path: Path, command: list[str], run=run_command, gap: timedelta = GAP):
        self.path, self.command, self.run, self.gap = Path(path), command, run, gap
        self._lock = threading.Lock()
        self._thread: threading.Thread | None = None

    def _load(self) -> dict:
        try:
            state = json.loads(self.path.read_text())
            if all(isinstance(v, dict) for v in state["findings"].values()):
                return state
        except (OSError, ValueError, KeyError, TypeError, AttributeError):
            pass
        return {"findings": {}}

    def _save(self, state: dict) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.path.with_suffix(".tmp")
        tmp.write_text(json.dumps(state))
        os.replace(tmp, self.path)

    def observe(self, findings: list[dict], now: datetime) -> None:
        """Note what is wrong now and start the command when something is due. Never waits for the command."""
        with self._lock:
            state = self._load()
            old, entries, due = state["findings"], {}, {}
            for finding in findings:
                key = f"{finding['section']}.{finding['field']}"
                entry = old.get(key, {})
                last, first = _when(entry.get("last_seen")), _when(entry.get("first_seen"))
                if first is None or last is None or now - last > self.gap or _quiet(finding, now):
                    first = now
                sent = _when(entry.get("notified_at"))
                entries[key] = {"first_seen": first.isoformat(), "last_seen": now.isoformat(),
                                "notified_at": entry.get("notified_at")}
                if now - first >= SUSTAIN and (sent is None or now - sent >= REPEAT):
                    due[key] = health.line(finding)
            for key, entry in old.items():  # a cleared finding is kept only to hold back a repeat
                sent = _when(entry.get("notified_at"))
                if key not in entries and sent and now - sent < REPEAT:
                    entries[key] = {"notified_at": entry["notified_at"]}
            state["findings"] = entries
            self._save(state)
            failed = _when(state.get("failed_at"))
            busy = self._thread is not None and self._thread.is_alive()
            if not due or busy or (failed and now - failed < RETRY):
                return
            self._thread = threading.Thread(target=self._send, args=(due, now), daemon=True)
            self._thread.start()

    def _send(self, due: dict, now: datetime) -> None:
        try:
            self.run(self.command, "".join(f"{line}\n" for line in due.values()))
            error = None
        except Exception as caught:  # the type only: the message can repeat the argv and its secrets
            error = type(caught).__name__
        try:
            with self._lock:
                state = self._load()
                if error:
                    state["failed_at"] = now.isoformat()
                else:
                    state.pop("failed_at", None)
                    for key in due:
                        state["findings"].setdefault(key, {})["notified_at"] = now.isoformat()
                self._save(state)
        finally:
            print(f"board health notify failed: {error}" if error else
                  f"board health notify sent: {', '.join(due)}", flush=True)

    def join(self) -> None:
        if self._thread is not None:
            self._thread.join()
