#!/usr/bin/env python3
"""Reusable Mixpanel JQL query runner for conf-app analytics.

Usage:
    python3 mp_query.py --script "function main() { ... }"
    python3 mp_query.py --file query.js
    python3 mp_query.py --script "..." --output results.json

Auth: a Mixpanel service account, MIXPANEL_SA_USER + MIXPANEL_SA_SECRET, from the environment
or from .env.mixpanel. The request carries project_id. The Project Secret is not supported:
Mixpanel retires it on 2027-03-03.
Mixpanel also refuses JQL itself for our service accounts (403 jql_identity_not_allowed). New
scripts use `mp_query.py count` or `raw`; test_jql_dependents.py lists the ones still on JQL.

.env.mixpanel is looked up in the current directory, then the repo root, then the conf-app root.
"""

import urllib.error
import urllib.request
import urllib.parse
import json
import base64
import time
import argparse
import os
import sys

PROJECT_ID = "3373228"
JQL_URL = "https://mixpanel.com/api/2.0/jql"
JQL_REFUSED_HINT = "JQL is refused for this credential; use `mp_query.py count` or `mp_query.py raw`."
SA_HINT = "Set MIXPANEL_SA_USER and MIXPANEL_SA_SECRET (environment or .env.mixpanel)."


def env_file_paths():
    here = os.path.dirname(os.path.abspath(__file__))
    return [".env.mixpanel",
            os.path.join(here, "../../.env.mixpanel"),
            os.path.join(here, "../../../../.env.mixpanel"),  # repo or worktree root
            os.path.expanduser("~/workspaces/zenuml/conf-app/.env.mixpanel")]


SA_KEYS = ("MIXPANEL_SA_USER", "MIXPANEL_SA_SECRET")


def _file_pair(path):
    """The service account keys that one env file sets (first line of each)."""
    found = {}
    if os.path.exists(path):
        with open(path) as f:
            for line in f:
                key, sep, value = line.partition("=")
                if sep and key in SA_KEYS:
                    found.setdefault(key, value.strip().strip('"').strip("'"))
    return found


def service_account():
    """(user, secret, source) of the Mixpanel service account, or None when none is configured.

    A pair comes from one source: the environment first, then each .env.mixpanel candidate.
    A source that holds only one half is an error; halves of two sources are never combined.
    """
    sources = [("environment", {key: os.environ[key] for key in SA_KEYS if key in os.environ})]
    sources += [(".env.mixpanel", _file_pair(path)) for path in env_file_paths()]
    account = None
    for source, values in sources:
        pair = [values.get(key) for key in SA_KEYS]
        if all(pair):
            account = account or (*pair, source)
        elif any(pair):
            missing = SA_KEYS[0] if not pair[0] else SA_KEYS[1]
            raise RuntimeError(f"{missing} is not set in the {source} "
                               "(the other half of the Mixpanel service account is).")
    return account


def request_auth():
    """(Authorization header value, extra request parameters) for a Mixpanel query API call."""
    account = service_account()
    if not account:
        raise FileNotFoundError(f"Cannot find Mixpanel credentials. {SA_HINT}")
    token = f"{account[0]}:{account[1]}"
    return "Basic " + base64.b64encode(token.encode()).decode(), {"project_id": PROJECT_ID}


def run_jql(script, retries=5, pace=10):
    """Execute a JQL script against Mixpanel API with retry logic."""
    header, extra = request_auth()
    data = urllib.parse.urlencode({"script": script, **extra}).encode("utf-8")
    for attempt in range(retries):
        try:
            req = urllib.request.Request(JQL_URL, data=data, method="POST")
            req.add_header("Authorization", header)
            with urllib.request.urlopen(req, timeout=180) as resp:
                result = json.loads(resp.read().decode())
            time.sleep(pace)
            return result
        except Exception as e:
            if "429" in str(e) and attempt < retries - 1:
                wait = 90 * (attempt + 1)
                print(f"  Rate limited, waiting {wait}s...", file=sys.stderr)
                time.sleep(wait)
            elif isinstance(e, urllib.error.HTTPError) and e.code in (401, 403):
                # urllib's message is only "HTTP Error 403: Forbidden"; the body says why.
                # One line, hint first: callers keep only the start of the last stderr line.
                body = " ".join(e.read().decode(errors="replace").split())[:300]
                hint = ""
                if "jql_identity_not_allowed" in body:
                    hint = f"{JQL_REFUSED_HINT} "
                raise RuntimeError(f"Mixpanel JQL HTTP {e.code}: {hint}{body}") from None
            else:
                raise


def main():
    parser = argparse.ArgumentParser(description="Run Mixpanel JQL query")
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--script", help="JQL script string")
    group.add_argument("--file", help="Path to .js file containing JQL script")
    parser.add_argument("--output", "-o", help="Output file (default: stdout)")
    parser.add_argument("--pace", type=int, default=10, help="Seconds between requests (default: 10)")
    args = parser.parse_args()

    if args.file:
        with open(args.file) as f:
            script = f.read()
    else:
        script = args.script

    result = run_jql(script, pace=args.pace)

    output = json.dumps(result, indent=2)
    if args.output:
        with open(args.output, "w") as f:
            f.write(output)
        print(f"Wrote {len(result)} results to {args.output}", file=sys.stderr)
    else:
        print(output)


if __name__ == "__main__":
    # Keep the legacy flag-only JQL interface and imports unchanged.
    if sys.argv[1:2] and sys.argv[1] in {"raw", "count", "query", "audit", "auth-status"}:
        from mp_events import main as events_main
        sys.exit(events_main())
    main()
