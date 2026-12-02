#!/usr/bin/env python3
"""Read saved Mixpanel definitions that the MCP does not return. Read-only.

Usage:
    python3 mp_saved.py report <bookmark_id> [<bookmark_id> ...]
    python3 mp_saved.py custom-events [pattern]

report         Prints a saved report's stored query: events, filters, conversion window and
               date range. Get-Report returns metadata and results only, so use this to
               mirror a sibling report on the same board.
custom-events  Lists custom events as "id | name | member events". Use the id as
               "$custom_event:<id>" in Run-Query. An optional pattern filters by name.

Auth: the credentials mp_query.py reads (service account first). Nothing is written.
"""

import argparse
import json
import os
import sys
import urllib.error
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import mp_query  # noqa: E402

APP_API = "https://mixpanel.com/api/app/projects/" + mp_query.PROJECT_ID


def api_get(path):
    """GET one app-API path and return its `results` (or the whole body when there is none)."""
    header, _ = mp_query.request_auth()
    req = urllib.request.Request(APP_API + path, headers={"Authorization": header})
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            body = json.load(resp)
    except urllib.error.HTTPError as e:
        raise SystemExit(f"Mixpanel answered {e.code} for {path}")
    return body.get("results", body) if isinstance(body, dict) else body


def report_definition(result):
    """{name, type, params} of a saved report; params is parsed when stored as a JSON string."""
    params = result.get("params")
    if isinstance(params, str):
        params = json.loads(params)
    return {"name": result.get("name"), "type": result.get("type"), "params": params}


def custom_event_rows(results, pattern=None):
    """[(id, name, [member event names])], filtered by a case-insensitive name substring."""
    items = results if isinstance(results, list) else results.get("custom_events", [])
    rows = []
    for item in items:
        name = item.get("name") or ""
        if pattern and pattern.lower() not in name.lower():
            continue
        members = [a.get("event") for a in item.get("alternatives", [])]
        rows.append((item.get("id"), name, members))
    return rows


def main(argv=None):
    parser = argparse.ArgumentParser(description="Read saved Mixpanel report and custom event definitions")
    sub = parser.add_subparsers(dest="command", required=True)
    report = sub.add_parser("report", help="print a saved report's stored query")
    report.add_argument("bookmark_ids", nargs="+", type=int)
    events = sub.add_parser("custom-events", help="list custom events: id | name | members")
    events.add_argument("pattern", nargs="?")
    args = parser.parse_args(argv)

    if args.command == "report":
        for bookmark_id in args.bookmark_ids:
            definition = report_definition(api_get(f"/bookmarks/{bookmark_id}"))
            print(f"===== {bookmark_id} | {definition['name']} | {definition['type']}")
            print(json.dumps(definition["params"], ensure_ascii=False, indent=1))
    else:
        for event_id, name, members in custom_event_rows(api_get("/custom_events"), args.pattern):
            print(f"{event_id} | {name} | {' OR '.join(str(m) for m in members)}")


if __name__ == "__main__":
    main()
