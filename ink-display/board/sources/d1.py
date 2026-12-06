"""D1 (Cloudflare) read helper for board sources, through the conf-app skill's d1_query.sh."""
from __future__ import annotations

import json
import os
import subprocess

from . import marketplace

D1_SCRIPT = os.path.expanduser("~/.claude/skills/conf-app/scripts/d1_query.sh")


def run_d1(sql: str) -> list[dict]:
    result = subprocess.run([D1_SCRIPT, sql, "--json"], cwd=marketplace.CONF_APP, capture_output=True, text=True,
                            timeout=120, check=False)
    if result.returncode:
        raise RuntimeError(f"D1 query failed: {result.stderr.strip()[-200:]}")
    rows = json.loads(result.stdout)
    if not isinstance(rows, list):
        raise RuntimeError("D1 query did not return a list")
    return rows
