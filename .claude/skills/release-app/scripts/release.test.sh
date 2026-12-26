#!/usr/bin/env bash
# Offline test for release.sh --tag: the named draft goes through every later step.
# Run: bash .claude/skills/release-app/scripts/release.test.sh
set -uo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
export WORK="$work" RELEASE_DELTA_DIR="$work" RELEASE_PUBLISHER=test RELEASE_REPO=example/app

A=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
B=bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb
C=cccccccccccccccccccccccccccccccccccccccc

cat >"$work/releases" <<JSON
[
  {"id":8,"tag_name":"v8-diagramly","draft":true,"target_commitish":"$C","created_at":"2026-10-08T00:00:00Z","published_at":null,"body":""},
  {"id":7,"tag_name":"v7-diagramly","draft":true,"target_commitish":"$B","created_at":"2026-10-07T00:00:00Z","published_at":null,"body":""},
  {"id":17,"tag_name":"v7-lite","draft":true,"target_commitish":"$B","created_at":"2026-10-07T00:00:00Z","published_at":null,"body":""},
  {"id":6,"tag_name":"v6-diagramly","draft":false,"target_commitish":"$A","created_at":"2026-10-06T00:00:00Z","published_at":"2026-10-06T01:00:00Z","body":""}
]
JSON

# Only the source build of commit B and the release run of v7 exist; other queries fail.
mkdir "$work/bin"
cat >"$work/bin/gh" <<'STUB'
#!/usr/bin/env bash
case "$*" in
  *"-X PATCH"*) echo "$*" >>"$WORK/patched"; cat >/dev/null ;;
  *"actions/workflows/"*) echo '{"workflow_runs":[]}' ;;
  *"actions/variables/"*) echo 'HTTP 404' >&2; exit 1 ;;
  # The per-page history reader of PR #1744: response headers, then a count from the last page number.
  *"--include"*"per_page=1&"*) printf 'HTTP/2.0 200 OK\nLink: <https://x/?page=4>; rel="last"\n\n'; jq '.[:1]' "$WORK/releases" ;;
  *"--include"*) printf 'HTTP/2.0 200 OK\n\n'; cat "$WORK/releases" ;;
  *"/releases?"*) cat "$WORK/releases" ;;
  *"/commits/"*) sed 's|.*/commits/\([0-9a-f]*\).*|\1|' <<<"$*" ;;
  *"run list"*"--commit bbbb"*) echo '[{"databaseId":1,"status":"completed","conclusion":"success","url":"source-run"}]' ;;
  *"run list"*"--commit"*) echo '[]' ;;
  *"run list"*"release.yml"*) echo '[{"databaseId":2,"displayTitle":"v7-diagramly","createdAt":"2026-10-08T00:00:00Z"}]' ;;
  *"run view 1 "*) echo '[{"name":"Staging validation","conclusion":"success"},{"name":"Draft preparation","conclusion":"success"}]' ;;
  *"run view 2 "*"jobs"*) echo '[{"name":"v7-diagramly to production","status":"completed","conclusion":"success"},{"name":"Smoke Test","status":"completed","conclusion":"success"}]' ;;
  *"run view 2 "*) echo release-run ;;
  *) exit 1 ;;
esac
STUB
printf '#!/bin/sh\nexit 0\n' >"$work/bin/git"
chmod +x "$work/bin/gh" "$work/bin/git"
PATH="$work/bin:$PATH"
echo "Notes" >"$work/notes"

fail=0
check() { # name, expected exit status, expected output lines in order (one per line), release.sh arguments
  local name="$1" want="$2" lines="$3" out status seen
  shift 3
  : >"$work/patched"
  out="$(bash "$here/release.sh" "$@" 2>&1)" && status=0 || status=$?
  seen="$(grep -xF -- "$lines" <<<"$out")"
  if [[ "$status" != "$want" || "$seen" != "$lines" ]]; then
    printf 'FAIL %s: exit %s (want %s)\n%s\n' "$name" "$status" "$want" "$out"
    fail=1
  else
    printf 'ok   %s\n' "$name"
  fi
}
patched() { # name, expected release id ("" for none)
  if [[ "$(grep -o 'releases/[0-9]*' "$work/patched")" == "${2:+releases/$2}" ]]; then
    printf 'ok   %s\n' "$1"
  else
    printf 'FAIL %s\n%s\n' "$1" "$(cat "$work/patched")"
    fail=1
  fi
}

skip="SKIP: v8-diagramly $C — newer than the requested v7-diagramly"

check "prepare reports the named draft" 0 "READY
draft: v7-diagramly
sha: $B
$skip" diagramly --tag v7-diagramly
patched "prepare writes nothing" ""

check "publish shows the named draft before publishing it" 0 "PUBLISHING
draft: v7-diagramly
sha: $B
$skip
PUBLISHED v7-diagramly" diagramly --tag v7-diagramly --publish --notes-file "$work/notes"
patched "publish edits only the named draft" 7

check "a named draft that is not eligible stops the publish" 1 \
  "BLOCK: v6-diagramly is already published" diagramly --tag v6-diagramly --publish --notes-file "$work/notes"
patched "nothing is published" ""

check "named lite still needs a published Diagramly at its commit" 1 "BLOCK
gate: BLOCK: no published diagramly release targets commit $B" lite --tag v7-lite --publish --notes-file "$work/notes"
patched "lite is not published" ""

check "without --tag the newest draft is checked" 1 "BLOCK
draft: v8-diagramly" diagramly

check "--tag does not apply to a spot check" 1 "" diagramly --tag v7-diagramly --spot-check pass --note x
patched "no spot check is recorded" ""

exit "$fail"
