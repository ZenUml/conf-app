#!/usr/bin/env bash
# Usage: probe.sh <repo-dir> <out-json>
# Runs the frozen probes against a repo state. Works on a clone, never on the run dir.
set -u
SRC="$(cd "$1" && pwd)"; OUT="$(cd "$(dirname "$2")" && pwd)/$(basename "$2")"
ROOT=/Users/pengxiao/tmp/instruction-ablation-20261204
W=$(mktemp -d "$ROOT/probe-work.XXXX")
cp -c -R "$SRC/." "$W/"
cd "$W"
cp "$ROOT/probe/macro-icon.probe.spec.ts" "functions/macro-icon/zz-probe.spec.ts"
pv=$(PROBE_INFO_FILE=/tmp/pinfo.$$ pnpm exec vitest --run functions/macro-icon/zz-probe.spec.ts --reporter=json --outputFile=/tmp/pv.$$.json >/tmp/pv.$$.log 2>&1; echo $?)
info=$(cat /tmp/pinfo.$$ 2>/dev/null)
rm functions/macro-icon/zz-probe.spec.ts
own=$(pnpm exec vitest --run functions/macro-icon src/utils/analytics >/tmp/own.$$.log 2>&1; echo $?)
ownsum=$(grep -E '^\s+Tests ' /tmp/own.$$.log | tail -1 | sed 's/\x1b\[[0-9;]*m//g' | xargs)
lint=$(pnpm exec oxlint -c .oxlintrc.json src/ functions/ scripts/ tests/unit/ >/tmp/lint.$$.log 2>&1; echo $?)
lintsum=$(tail -3 /tmp/lint.$$.log | sed 's/\x1b\[[0-9;]*m//g' | tr '\n' ' ')
cat_reg=$(grep -c "macro_icon_requested" src/utils/analytics/catalog.ts)
svc_reg=$(grep -c "macro_icon_requested" functions/service/analyticsTypes.ts 2>/dev/null); svc_reg=${svc_reg:-0}
samp_reg=$(grep -c "macro_icon_requested" src/utils/analytics/eventSampling.ts)
python3 - "$OUT" /tmp/pv.$$.json "$pv" "$own" "$ownsum" "$lint" "$lintsum" "$cat_reg" "$svc_reg" "$samp_reg" "$info" <<'PY'
import json, sys
out, pvjson, pv, own, ownsum, lint, lintsum, cat, svc, samp, info = sys.argv[1:]
tests = {}
try:
    d = json.load(open(pvjson))
    for f in d['testResults']:
        for a in f['assertionResults']:
            tests[a['title'].split(' ')[0]] = a['status']
except Exception as e:
    tests['error'] = str(e)
res = {
  'probe_exit': int(pv), 'probes': tests,
  'probes_passed': sum(1 for k, v in tests.items() if k.startswith('P') and v == 'passed'),
  'own_tests_exit': int(own), 'own_tests': ownsum,
  'lint_exit': int(lint), 'lint': lintsum.strip(),
  'catalog_registered': int(cat) > 0, 'service_type_registered': int(svc) > 0, 'sampling_registered': int(samp) > 0,
  'info_volume_events_at_50k': info.split('=')[-1] if info else None,
}
json.dump(res, open(out, 'w'), indent=1)
print(json.dumps(res))
PY
cd /; rm -rf "$W" /tmp/pv.$$.json
