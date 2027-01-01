"""Append to a JSON-lines run log and keep it small: past MAX_BYTES only its newest lines stay."""
from __future__ import annotations

import os
from pathlib import Path

MAX_BYTES = 2_000_000
KEEP_BYTES = 1_000_000  # about ten days of runs.jsonl; cloud_summary.py reads one day by default


def append_line(path: Path, line: str) -> None:
    with os.fdopen(os.open(path, os.O_WRONLY | os.O_APPEND | os.O_CREAT, 0o600), "a") as log:
        log.write(line + "\n")
        size = log.tell()
    if size <= MAX_BYTES:
        return
    newest = path.read_bytes()[-KEEP_BYTES - 1:]
    tmp = path.with_name(path.name + ".tmp")
    with os.fdopen(os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "wb") as out:
        out.write(newest[newest.find(b"\n") + 1:])  # from the first whole line
    os.replace(tmp, path)  # a reader sees the old log or the new one
