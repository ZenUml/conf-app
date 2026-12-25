#!/usr/bin/env python3
"""Adaptive Last-hours watch. Called every 8 h by an Orca automation.
State (<data dir>/state.json, untracked): interval_h in {8,16,24}, last_check (UTC ISO), last_spiking (signatures already reported).
- Not due yet (now - last_check < interval_h - 0.5 h): print {"status":"skip"}.
- Due: run check.py over the hours since last_check (min 8), then
    finding = any new_unknown, or a known_spiking signature not reported last time,
              or a new paid_prompts.py item (paid/trial Full site saw a Lite prompt, or the
              exemption list is stale or incomplete)
    finding -> interval_h = 8 ; none -> interval 8->16->24 (cap 24).
Prints one JSON object: status (skip|ok|finding), interval_h before/after, window_hours, new_unknown, new_spiking, check (full output).
"""
import json, os, subprocess, sys, datetime as dt
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from check import data_dir  # noqa: E402  same resolver as check.py (private/ or LAST_HOURS_WATCH_DATA)
import paid_prompts  # noqa: E402
STATE = os.path.join(data_dir(), "state.json")
now = dt.datetime.now(dt.timezone.utc)
st = {"interval_h": 8, "last_check": None, "last_spiking": []}
if os.path.exists(STATE):
    st.update(json.load(open(STATE)))
if "--force" not in sys.argv and st["last_check"]:
    last = dt.datetime.fromisoformat(st["last_check"].replace("Z", "+00:00"))
    if (now - last).total_seconds() / 3600 < st["interval_h"] - 0.5:
        print(json.dumps({"status": "skip", "interval_h": st["interval_h"], "last_check": st["last_check"]}))
        sys.exit(0)
    window = max(8.0, round((now - last).total_seconds() / 3600, 1))
else:
    window = float(st["interval_h"])
out = subprocess.run([sys.executable, os.path.join(HERE, "check.py"), "--hours", str(window)], capture_output=True, text=True)
if out.returncode != 0:
    print(json.dumps({"status": "error", "stderr": out.stderr[-2000:]})); sys.exit(1)
res = json.loads(out.stdout)
sig = lambda x: x.get("signature") if isinstance(x, dict) else x
spiking = [sig(x) for x in res.get("known_spiking", [])]
new_spiking = [s for s in spiking if s not in st.get("last_spiking", [])]
new_unknown = res.get("new_unknown", [])
# Paid and trial Full sites must not see Lite prompts (paid_prompts.py).
paid, paid_new = paid_prompts.scheduled_step(st, window, now)
finding = bool(new_unknown or new_spiking or paid_new)
before = st["interval_h"]
st["interval_h"] = 8 if finding else {8: 16, 16: 24}.get(before, 24)
st["last_check"] = now.strftime("%Y-%m-%dT%H:%M:%SZ")
st["last_spiking"] = spiking
tmp = STATE + ".tmp"; json.dump(st, open(tmp, "w"), indent=1); os.replace(tmp, STATE)
print(json.dumps({"status": "finding" if finding else "ok", "interval_before": before, "interval_after": st["interval_h"],
                  "window_hours": window, "new_unknown": new_unknown, "new_spiking": new_spiking,
                  "paid_new": paid_new, "paid": paid, "check": res}, ensure_ascii=False))
