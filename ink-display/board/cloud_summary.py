#!/usr/bin/env python3
"""Summarise the last 24 hours of cloud_render.py runs from .cloud-out/runs.jsonl. Standard library only.

    python3 ink-display/board/cloud_summary.py [hours]
"""
from __future__ import annotations

import collections
import json
import sys
from datetime import datetime, timedelta
from pathlib import Path

LOG = Path(__file__).resolve().parents[1] / ".cloud-out/runs.jsonl"
GAP = timedelta(minutes=11)  # two missed 5-minute triggers


def main() -> None:
    hours = float(sys.argv[1]) if len(sys.argv) > 1 else 24
    now = datetime.now().astimezone()
    runs = []
    for line in LOG.read_text().splitlines() if LOG.exists() else []:
        try:
            run = json.loads(line)
            at = datetime.fromisoformat(run["at"])
        except (ValueError, KeyError):
            continue
        if now - at <= timedelta(hours=hours):
            runs.append((at, run))
    if not runs:
        print(f"no runs in the last {hours:g} h ({LOG})")
        return
    stamp = lambda t: t.astimezone().strftime("%d %b %H:%M %Z")
    print(f"window {hours:g} h: {len(runs)} runs, {stamp(runs[0][0])} to {stamp(runs[-1][0])}")
    for outcome, n in collections.Counter(r["outcome"] for _, r in runs).most_common():
        print(f"  {n:4} {outcome}")
    gaps = [(a, b) for (a, _), (b, _) in zip(runs, runs[1:] + [(now, None)]) if b - a > GAP]
    print("gaps over 11 min:", ", ".join(f"{stamp(a)} to {stamp(b)}" for a, b in gaps) or "none")

    sections: dict = collections.defaultdict(collections.Counter)
    last_ok: dict = {}
    calls: collections.Counter = collections.Counter()
    for at, run in runs:
        for name, result in run.get("sections", {}).items():
            sections[name][result] += 1
            if result in ("ok", "partial"):
                last_ok[name] = at
        calls.update(run.get("calls", {}))
    print("\nsection     results (cached = not due yet)")
    for name, results in sections.items():
        detail = ", ".join(f"{k} {v}" for k, v in results.most_common())
        print(f"{name:10}  {detail} | last read {stamp(last_ok[name]) if name in last_ok else 'never'}")
    print("\nexternal calls")
    for label, n in sorted(calls.items()):
        print(f"{n:6}  {label}")
    spent = [(at, r.get("calls", {}).get("mixpanel (budgeted)", 0)) for at, r in runs]
    peak = max(sum(n for t, n in spent if timedelta(0) <= end - t < timedelta(hours=1)) for end, _ in spent)
    print(f"\nMixpanel peak in any hour: {peak} (limit 20)")


if __name__ == "__main__":
    main()
