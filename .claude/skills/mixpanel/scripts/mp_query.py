#!/usr/bin/env python3
"""Reusable Mixpanel JQL query runner for conf-app analytics.

Usage:
    python3 mp_query.py --script "function main() { ... }"
    python3 mp_query.py --file query.js
    python3 mp_query.py --script "..." --output results.json

Auth, first match wins:
  1. Service account: MIXPANEL_SA_USER + MIXPANEL_SA_SECRET, from the environment or from
     .env.mixpanel. The request then carries project_id.
  2. Project API secret: MIXPANEL_API_SECRET in the environment or API_Secret in .env.mixpanel.
     Mixpanel refuses this for project 3373228 since 2026-12-02
     (401 query_api.request.api_secret_auth_blocked), so it is a fallback only.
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


def _file_value(key):
    """First KEY=value line across the .env.mixpanel candidates, or None."""
    for path in env_file_paths():
        if not os.path.exists(path):
            continue
        with open(path) as f:
            for line in f:
                if line.startswith(key + "="):
                    return line.strip().split("=", 1)[1].strip().strip('"').strip("'")
    return None


def _value(env_key, file_key=None):
    return os.environ.get(env_key) or _file_value(file_key or env_key)


def service_account():
    """(user, secret) of the Mixpanel service account, or None when none is configured."""
    user, secret = _value("MIXPANEL_SA_USER"), _value("MIXPANEL_SA_SECRET")
    if user and secret:
        return user, secret
    if user or secret:
        # Half a service account is a configuration mistake, not a cue to fall back to the API secret.
        missing = "MIXPANEL_SA_USER" if not user else "MIXPANEL_SA_SECRET"
        raise RuntimeError(f"{missing} is not set (the other half of the Mixpanel service account is).")
    return None


def load_api_secret():
    """The project API secret, or "" when a service account is configured instead."""
    secret = _value("MIXPANEL_API_SECRET", "API_Secret")
    if secret:
        return secret
    if service_account():
        return ""
    raise FileNotFoundError(f"Cannot find Mixpanel credentials. {SA_HINT}")


def request_auth(api_secret=None):
    """(Authorization header value, extra request parameters) for a Mixpanel query API call.

    A service account wins over api_secret and needs project_id on every request.
    """
    account = service_account()
    if account:
        token, extra = f"{account[0]}:{account[1]}", {"project_id": PROJECT_ID}
    else:
        token, extra = f"{api_secret or load_api_secret()}:", {}
    return "Basic " + base64.b64encode(token.encode()).decode(), extra


def run_jql(script, api_secret=None, retries=5, pace=10):
    """Execute a JQL script against Mixpanel API with retry logic."""
    header, extra = request_auth(api_secret)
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
                if "api_secret_auth_blocked" in body:
                    hint = f"{SA_HINT} "
                elif "jql_identity_not_allowed" in body:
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

    api_secret = load_api_secret()

    if args.file:
        with open(args.file) as f:
            script = f.read()
    else:
        script = args.script

    result = run_jql(script, api_secret, pace=args.pace)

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
