"""DIAGRAMLY cell: guest sessions whose first generation request failed. Production PostgreSQL, read-only.

Table GuestDiagramTrial; status is RUNNING, COMPLETED or FAILED (packages/api/modules/guest-trial/storage.ts).
Only the first request of each sessionHash counts. finished = COMPLETED + FAILED; RUNNING is left out.
The connection must be a read-only role: DIAGRAMLY_READONLY_DATABASE_URL, or the file READONLY_URL_FILE.
An owner role is refused even though the query is wrapped in a read-only transaction.
"""
from __future__ import annotations

import csv
import datetime as dt
import io
import os
import subprocess
from pathlib import Path
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo

MEL = ZoneInfo("Australia/Melbourne")
READONLY_URL_FILE = Path.home() / ".config/diagramly/readonly-database-url"
DAYS = 7

SQL = """SELECT status, "createdAt" FROM (
  SELECT DISTINCT ON ("sessionHash") status, "createdAt" FROM "GuestDiagramTrial"
  ORDER BY "sessionHash", "createdAt"
) first_request WHERE "createdAt" >= now() - interval '8 days'"""

READ_ONLY_ARGS = ["-c", "BEGIN READ ONLY", "-c", SQL, "-c", "COMMIT"]


def build(rows: list[tuple[str, dt.datetime]], now: dt.datetime) -> dict:
    today = now.astimezone(MEL).date()
    since = now - dt.timedelta(hours=24)
    failed = finished = 0
    per_day: dict[dt.date, int] = {}
    for status, created in rows:
        if status not in ("COMPLETED", "FAILED"):
            continue
        if created > since:
            finished += 1
            failed += status == "FAILED"
        if status == "FAILED":
            day = created.astimezone(MEL).date()
            per_day[day] = per_day.get(day, 0) + 1
    days = [today - dt.timedelta(days=i) for i in range(DAYS - 1, -1, -1)]
    return {"failed_24h": failed, "finished_24h": finished, "window": "last 24 h",
            "daily": [{"day": f"{d:%m-%d}", "failed": per_day.get(d, 0)} for d in days],
            "checked_at": now.isoformat(timespec="minutes")}


def sample(now: dt.datetime) -> dict:
    """Plausible numbers for a design mockup; the cell prints SAMPLE."""
    out = build([], now)
    for point, value in zip(out["daily"], (2, 0, 3, 1, 4, 2, 3)):
        point["failed"] = value
    out.update(failed_24h=3, finished_24h=38, sample=True)
    return out


def _url(url: str | None) -> str:
    if url is None:
        url = os.environ.get("DIAGRAMLY_READONLY_DATABASE_URL", "")
        if not url and READONLY_URL_FILE.exists():
            url = READONLY_URL_FILE.read_text().strip()
    if not url:
        raise RuntimeError("no read-only Diagramly database URL configured")
    if "owner" in (urlsplit(url).username or ""):
        raise RuntimeError("refusing an owner role; configure a read-only role")
    return url


def fetch(url: str | None = None, now: dt.datetime | None = None) -> dict:
    url = _url(url)
    now = now or dt.datetime.now(MEL)
    env = {**os.environ, "PGOPTIONS": "-c default_transaction_read_only=on"}
    out = subprocess.run(["psql", url, "-X", "-q", "-v", "ON_ERROR_STOP=1", "--csv", *READ_ONLY_ARGS],
                         capture_output=True, text=True, timeout=60, check=True, env=env).stdout
    rows = [(r["status"], dt.datetime.fromisoformat(r["createdAt"]).replace(tzinfo=dt.timezone.utc))
            for r in csv.DictReader(io.StringIO(out)) if r.get("status")]
    return build(rows, now)
