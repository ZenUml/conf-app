#!/usr/bin/env bash
# Read one `gh run view --json jobs` array from stdin and judge a production release.
#
# Prints `deploy: …` and `smoke: …`.
# Exit 0  deploy succeeded and every non-skipped smoke job succeeded
# Exit 2  deploy succeeded and the workflow has no smoke jobs (AsyncAPI today)
# Exit 3  no verdict yet: the run has no jobs yet, deploy is still queued or running,
#         the deploy jobs are not created yet (see below), or deploy succeeded and
#         smoke is still running
# Exit 1  deploy job missing for good, deploy failed or was skipped (the Release hold
#         check refused it), or smoke failed
#
# Deploy jobs appear after the run starts: right after a publish the run can hold only
# "Release hold check". With no deploy job, deploy is `pending` while the run could
# still create one: any present job is not completed (queued, in_progress, waiting), or
# "Release hold check" completed with success (the deploy jobs follow it). Otherwise
# every job is completed and no deploy job exists, so deploy is `missing` (exit 1).
# The input has job objects only, so a finished run whose only job is a successful hold
# check cannot be told from one about to create deploy jobs; it stays pending and the
# caller's own timeout ends the wait.
set -euo pipefail

jobs="$(cat)"

deploy="$(jq -r '
  . as $all
  | [.[] | select((.name | endswith(" to production")) or .name == "Deploy Cron Worker to Production")]
  | if length == 0 then
      (if ($all | length) == 0 then "pending"
       elif any($all[]; .status != "completed") then "pending"
       elif any($all[]; .name == "Release hold check" and .conclusion == "success") then "pending"
       else "missing" end)
    elif all(.conclusion == "success") then "success"
    elif any(.conclusion == "failure" or .conclusion == "cancelled" or .conclusion == "skipped") then "failure"
    else "pending"
    end
' <<<"$jobs")"

smoke="$(jq -r '
  [.[] | select(.name | startswith("Smoke Test")) | select(.conclusion != "skipped")]
  | if length == 0 then "absent"
    elif any(.conclusion == "failure" or .conclusion == "cancelled") then "failure"
    elif all(.conclusion == "success") then "success"
    else "pending"
    end
' <<<"$jobs")"

printf 'deploy: %s\nsmoke: %s\n' "$deploy" "$smoke"

if [[ "$deploy" == success && "$smoke" == success ]]; then
  exit 0
fi
if [[ "$deploy" == success && "$smoke" == absent ]]; then
  exit 2
fi
if [[ "$deploy" == success && "$smoke" == pending ]]; then
  exit 3
fi
if [[ "$deploy" == pending && "$smoke" != failure ]]; then
  exit 3
fi
exit 1
