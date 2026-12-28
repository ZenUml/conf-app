#!/usr/bin/env python3
"""Print missing or outdated board data from the section cache. Reads only; calls no service.

Exit 0 when every section on the screen is complete and current, 1 when there is a finding.
    python check_health.py [--cache-dir DIR] [--json]
"""
from __future__ import annotations

import argparse
import json
from datetime import datetime
from pathlib import Path

import health
from sources import FETCHERS
from store import DEFAULT_DIR, Store


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--cache-dir", type=Path, default=DEFAULT_DIR)
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args(argv)
    findings = health.evaluate(Store(args.cache_dir), FETCHERS, datetime.now())
    if args.json:
        print(json.dumps({"ok": not findings, "findings": findings}))
    elif findings:
        print("\n".join(health.line(f) for f in findings))
    else:
        print(f"OK: {len(FETCHERS)} sections checked")
    return 1 if findings else 0


if __name__ == "__main__":
    raise SystemExit(main())
