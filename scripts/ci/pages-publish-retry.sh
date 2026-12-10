#!/usr/bin/env bash
# Run a Cloudflare Pages publish command; retry it once on a temporary error.
#
# Usage: pages-publish-retry.sh <command> [args...]
#   e.g. pages-publish-retry.sh pnpm exec wrangler pages deploy dist --branch b --project-name=p
#
# Limit: 2 attempts, 20 seconds apart, like the Forge deploy retry in
# .github/workflows/staging-deploy.yml. Run 48298589759 failed with
# "Failed to publish your Function. Got error: Unknown internal error occurred."
# and the same commit published on the next run.
#
# Retried only when the output has a temporary marker (Cloudflare internal
# error, network failure, HTTP 5xx) and no authentication marker. Anything
# else (authentication, missing project, bad build directory, unknown
# errors) fails at once with the publisher's exit code.
# PAGES_PUBLISH_RETRY_DELAY_SECONDS overrides the delay (tests use 0).
set -uo pipefail

max_attempts=2
delay="${PAGES_PUBLISH_RETRY_DELAY_SECONDS:-20}"
temporary='Unknown internal error|fetch failed|ECONNRESET|ETIMEDOUT|EAI_AGAIN|socket hang up|Internal Server Error|Bad Gateway|Service Unavailable|Gateway Timeout'
never='Authentication error|code: 10000|(^|[^0-9])(401|403)([^0-9]|$)|Unauthorized|Forbidden'

log=$(mktemp)
trap 'rm -f "$log"' EXIT

attempt=1
while :; do
  "$@" 2>&1 | tee "$log"
  status=${PIPESTATUS[0]}
  [ "$status" = 0 ] && exit 0
  if [ "$attempt" -ge "$max_attempts" ] || grep -Eq "$never" "$log" || ! grep -Eq "$temporary" "$log"; then
    exit "$status"
  fi
  attempt=$((attempt + 1))
  echo "::warning::Cloudflare Pages publish failed with a temporary error (exit $status) — retrying in ${delay}s (attempt $attempt of $max_attempts)"
  sleep "$delay"
done
