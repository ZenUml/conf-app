#!/usr/bin/env python3
"""Mixpanel command line and service account for conf-app analytics.

Usage:
    python3 mp_query.py count|query|raw|audit|auth-status ...   (references/read-only-cli.md)

The commands are mp_events.py. This module also holds the service account lookup:
MIXPANEL_SA_USER + MIXPANEL_SA_SECRET, from the environment or from .env.mixpanel. The
Project Secret is not supported: Mixpanel retires it on 2027-03-03. JQL is not supported:
Mixpanel refuses it for our service accounts, and test_jql_dependents.py fails on a new use.

.env.mixpanel is looked up in the current directory, then the repo root, then the conf-app root.
"""

import base64
import os
import sys

PROJECT_ID = "3373228"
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


if __name__ == "__main__":
    from mp_events import main
    sys.exit(main())
