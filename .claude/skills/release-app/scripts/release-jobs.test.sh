#!/usr/bin/env bash
# Offline test for release-jobs.sh. Run: bash release-jobs.test.sh
set -uo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
fail=0

check() {
  local name="$1" expected="$2" json="$3" out status
  out="$(bash "$here/release-jobs.sh" <<<"$json" 2>&1)" || status=$?
  status="${status:-0}"
  if [[ "$status" != "$expected" ]] || ! grep -q '^deploy: ' <<<"$out" || ! grep -q '^smoke: ' <<<"$out"; then
    printf 'FAIL %s: exit %s (want %s)\n%s\n' "$name" "$status" "$expected" "$out"
    fail=1
  else
    printf 'ok %s\n' "$name"
  fi
}

check success 0 '[
  {"name":"v1-diagramly to production","status":"completed","conclusion":"success"},
  {"name":"Deploy Cron Worker to Production","status":"completed","conclusion":"success"},
  {"name":"Smoke Test (Prod) — diagramly / auth / auth bootstrap","status":"completed","conclusion":"success"},
  {"name":"Smoke Test (Prod) — diagramly / plan concrete tests","status":"completed","conclusion":"skipped"},
  {"name":"Smoke Test (Prod) — diagramly / shard 1/5","status":"completed","conclusion":"success"},
  {"name":"Smoke Test (Prod) — diagramly / aggregate concrete evidence","status":"completed","conclusion":"skipped"}
]'

check "smoke shard failed" 1 '[
  {"name":"v1-lite to production","status":"completed","conclusion":"success"},
  {"name":"Deploy Cron Worker to Production","status":"completed","conclusion":"success"},
  {"name":"Smoke Test (Prod) — lite / shard 3/5","status":"completed","conclusion":"failure"},
  {"name":"Smoke Test (Prod) — lite / shard 1/5","status":"completed","conclusion":"success"}
]'

check "held: deploy skipped" 1 '[
  {"name":"Release hold check","status":"completed","conclusion":"failure"},
  {"name":"v1-lite to production","status":"completed","conclusion":"skipped"},
  {"name":"Deploy Cron Worker to Production","status":"completed","conclusion":"skipped"},
  {"name":"Smoke Test (Prod) — lite","status":"completed","conclusion":"skipped"}
]'

check "hold check still running" 3 '[
  {"name":"Release hold check","status":"in_progress","conclusion":null},
  {"name":"v1-lite to production","status":"queued","conclusion":null}
]'

check "smoke still running" 3 '[
  {"name":"v1-diagramly to production","status":"completed","conclusion":"success"},
  {"name":"Deploy Cron Worker to Production","status":"completed","conclusion":"success"},
  {"name":"Smoke Test (Prod) — diagramly / shard 1/5","status":"in_progress","conclusion":null}
]'

check "asyncapi deploy only" 2 '[
  {"name":"v1-asyncapi to production","status":"completed","conclusion":"success"},
  {"name":"Deploy Cron Worker to Production","status":"completed","conclusion":"success"}
]'

check "deploy failed" 1 '[
  {"name":"v1-full to production","status":"completed","conclusion":"failure"},
  {"name":"Deploy Cron Worker to Production","status":"completed","conclusion":"success"}
]'

check "deploy still running" 3 '[
  {"name":"v1-diagramly to production","status":"in_progress","conclusion":null},
  {"name":"Deploy Cron Worker to Production","status":"completed","conclusion":"success"}
]'

check "deploy queued, smoke not created yet" 3 '[
  {"name":"v1-lite to production","status":"queued","conclusion":""},
  {"name":"Deploy Cron Worker to Production","status":"queued","conclusion":""}
]'

check "no jobs yet" 3 '[]'

check "deploy job missing, every job completed" 1 '[
  {"name":"Smoke Test (Prod) — lite / shard 1/5","status":"completed","conclusion":"success"}
]'

check "only hold check, still running: deploy jobs not created yet" 3 '[
  {"name":"Release hold check","status":"in_progress","conclusion":null}
]'

check "only hold check, queued: deploy jobs not created yet" 3 '[
  {"name":"Release hold check","status":"queued","conclusion":null}
]'

check "only hold check, completed success: deploy jobs appear next" 3 '[
  {"name":"Release hold check","status":"completed","conclusion":"success"}
]'

check "hold check done, another job still running, no deploy job" 3 '[
  {"name":"Release hold check","status":"completed","conclusion":"success"},
  {"name":"Prepare","status":"in_progress","conclusion":null}
]'

check "only hold check, completed failure: nothing will follow" 1 '[
  {"name":"Release hold check","status":"completed","conclusion":"failure"}
]'

exit "$fail"
