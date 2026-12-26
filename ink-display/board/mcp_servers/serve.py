#!/usr/bin/env python3
"""A stdio MCP server for one section of the board, with one read-only tool: get_<section>.

    <venv>/bin/python ink-display/board/mcp_servers/serve.py <section>

It answers from the cache that cloud_render.py writes (ink-display/.cloud-out of this checkout, or INK_BOARD_OUT).
It never reads a source or a credential. An answer goes into the calling model's context: see payload.py for what
is removed from the sections that hold customer data. Needs the SDK in requirements.txt next to this file.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import time
from datetime import datetime
from pathlib import Path

os.environ["TZ"] = "Australia/Melbourne"  # the cache holds the board's local times
time.tzset()
BOARD = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BOARD))

from mcp.server.mcpserver import MCPServer  # noqa: E402

from mcp_servers import payload  # noqa: E402

ABOUT = {
    "tokens": "Weekly Claude and Codex quota left and when each resets.",
    "waiting": "Customers waiting for the owner: counts, kinds, sources and days waited. Names are replaced.",
    "figmamcp": "FigmaMCP active users, 7 days and daily.",
    "diagramly": "Diagramly daily users who generated a diagram.",
    "sites": "New Confluence sites: two-week funnel and latest installs, trials and purchases. Names are replaced.",
    "revenue": "Marketplace revenue totals and latest sales. Customer names are replaced.",
    "aws": "AWS spend, estimated credit left and CI runners.",
    "gcp": "Google Cloud spend and estimated credit left.",
    "mixpanel": "Mixpanel events used this month and the projection against the quota.",
}


def build(name: str, out: Path) -> MCPServer:
    server = MCPServer(f"board-{name}", log_level="WARNING")

    @server.tool(name=f"get_{name}", structured_output=False,
                 description=f"{ABOUT[name]} Cached board data with fetched_at, stale and last_result; "
                             "does not read the source.")
    def get() -> str:
        return json.dumps(payload.get(name, out, datetime.now()), ensure_ascii=False)

    return server


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("section", choices=payload.SECTIONS)
    name = parser.parse_args().section
    build(name, Path(os.environ.get("INK_BOARD_OUT") or BOARD.parent / ".cloud-out")).run("stdio")


if __name__ == "__main__":
    main()
