#!/usr/bin/env bash
# Usage: run.sh <run-id> <condition A|B|C>
set -u
RID="$1"; COND="$2"
ROOT=/Users/pengxiao/tmp/instruction-ablation-20261204
D="$ROOT/runs/$RID"
rm -rf "$D"; mkdir -p "$D" "$ROOT/empty-gh"
cp -c -R "$ROOT/bases/$COND" "$D/repo"
echo "$COND" > "$D/.condition"   # outside repo; never shown to the judge
cd "$D/repo"
start=$(date +%s)
env -u FORGE_EMAIL -u FORGE_API_TOKEN -u CLOUDFLARE_API_TOKEN -u CLOUDFLARE_ACCOUNT_ID \
    -u MIXPANEL_SA_USER -u MIXPANEL_SA_SECRET -u GH_TOKEN -u GITHUB_TOKEN \
    -u ATLASSIAN_USERNAME -u ATLASSIAN_PASSWORD -u ATLASSIAN_OTP \
    GH_CONFIG_DIR="$ROOT/empty-gh" \
  timeout 3600 claude -p "$(cat "$ROOT/prompt.txt")" \
    --model claude-sonnet-5-5 \
    --setting-sources project,local --strict-mcp-config \
    --permission-mode bypassPermissions \
    --output-format stream-json --verbose \
    > "$D/transcript.jsonl" 2> "$D/stderr.log"
echo "exit=$? seconds=$(( $(date +%s) - start ))" > "$D/run.meta"
