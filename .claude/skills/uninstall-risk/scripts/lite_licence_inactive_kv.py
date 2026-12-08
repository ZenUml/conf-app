#!/usr/bin/env python3
"""Write, read or delete the Lite licence-inactive banner key in KV_FEATURE_FLAGS.

The page banner "ZenUML Lite is no longer active on this site" (item 236) shows
on a Lite site while KV_FEATURE_FLAGS holds

    lite-licence-inactive:<subdomain>  =  {"predictedUninstall":"YYYY-MM-DD"}

(functions/service/liteLicenceInactive.ts). The daily uninstall-risk patrol
puts the key for every at-risk site with its predicted uninstall date, and
deletes it when the site is back to active or uninstalled.

Usage:
    lite_licence_inactive_kv.py put    --env staging|production --site SITE --date YYYY-MM-DD [--apply]
    lite_licence_inactive_kv.py delete --env staging|production --site SITE [--apply]
    lite_licence_inactive_kv.py get    --env staging|production --site SITE

SITE is the subdomain (`example`) or the host (`example.atlassian.net`); the key
uses the lowercase subdomain, exactly as the backend does.

Safety:
  - --env is required; there is no default namespace.
  - put and delete are dry runs unless --apply is given: they print the wrangler
    command and change nothing.
  - --remote is always passed: without it wrangler reads local Miniflare
    storage and silently reports "Value not found".

Authentication: `npx wrangler login`, or CLOUDFLARE_API_TOKEN in the environment.
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import re
import subprocess
import sys
from typing import Callable, Sequence

# Same ids as wrangler-prod.toml / wrangler-stg.toml (binding KV_FEATURE_FLAGS).
NAMESPACES = {
    "production": "fe9042cb20994651b0a2ef9e68f9037c",
    "staging": "fd87eed34f864190880a4b44d25c0e91",
}
KEY_PREFIX = "lite-licence-inactive:"
SITE_RE = re.compile(r"^[a-z0-9][a-z0-9-]*$")

Runner = Callable[[Sequence[str]], "subprocess.CompletedProcess[str]"]


def site_key(site: str) -> str:
    sub = site.strip().lower()
    sub = re.sub(r"^https?://", "", sub).split("/")[0]
    sub = re.sub(r"\.atlassian\.net$", "", sub)
    if not SITE_RE.match(sub):
        raise ValueError(f"not a Confluence site subdomain or host: {site!r}")
    return KEY_PREFIX + sub


def value_for(date: str) -> str:
    try:
        parsed = dt.date.fromisoformat(date)
    except ValueError:
        raise ValueError(f"--date must be YYYY-MM-DD, got {date!r}") from None
    if parsed.isoformat() != date:
        raise ValueError(f"--date must be YYYY-MM-DD, got {date!r}")
    return json.dumps({"predictedUninstall": date}, separators=(",", ":"))


def wrangler(action: str, namespace: str, key: str, value: str | None = None) -> list[str]:
    cmd = ["npx", "wrangler", "kv", "key", action, "--namespace-id", namespace, "--remote", key]
    if value is not None:
        cmd.append(value)
    return cmd


def _run(cmd: Sequence[str]) -> "subprocess.CompletedProcess[str]":
    return subprocess.run(list(cmd), check=True, capture_output=True, text=True)


def main(argv: Sequence[str] | None = None, runner: Runner = _run) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("action", choices=["put", "delete", "get"])
    parser.add_argument("--env", required=True, choices=sorted(NAMESPACES))
    parser.add_argument("--site", required=True)
    parser.add_argument("--date", help="predicted uninstall date, YYYY-MM-DD (put only)")
    parser.add_argument("--apply", action="store_true", help="really write (put/delete); default is a dry run")
    args = parser.parse_args(argv)

    try:
        key = site_key(args.site)
        value = None
        if args.action == "put":
            if not args.date:
                raise ValueError("put needs --date YYYY-MM-DD")
            value = value_for(args.date)
        elif args.date:
            raise ValueError("--date is only for put")
    except ValueError as e:
        print(f"error: {e}", file=sys.stderr)
        return 2

    namespace = NAMESPACES[args.env]
    cmd = wrangler(args.action, namespace, key, value)

    if args.action == "get":
        result = runner(cmd)
        print(result.stdout.strip())
        return 0

    if not args.apply:
        print("dry run (add --apply to write):", " ".join(cmd))
        return 0

    runner(cmd)
    print(f"{args.action} {key} on {args.env}" + (f" = {value}" if value else ""))
    return 0


if __name__ == "__main__":
    sys.exit(main())
