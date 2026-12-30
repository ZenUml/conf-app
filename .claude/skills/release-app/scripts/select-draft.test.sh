#!/usr/bin/env bash
# Offline test for select-draft.sh. Run: bash .claude/skills/release-app/scripts/select-draft.test.sh
set -uo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
fixture="$(mktemp)"
trap 'rm -f "$fixture"' EXIT

A=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
B=bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb
C=cccccccccccccccccccccccccccccccccccccccc

# Mimics the GitHub releases API order: ALL drafts first, then published releases —
# not chronological, so the script must sort by created_at itself.
# Commit A shipped Diagramly + Lite; a later test-only merge B produced newer drafts;
# drafts at C predate A (C's Diagramly was published, its Lite never was).
cat >"$fixture" <<JSON
[
  {"tag_name":"v3-full","draft":true,"target_commitish":"$B","created_at":"2026-10-02T09:00:00Z","published_at":null},
  {"tag_name":"v3-lite","draft":true,"target_commitish":"$B","created_at":"2026-10-02T09:00:00Z","published_at":null},
  {"tag_name":"v3-diagramly","draft":true,"target_commitish":"$B","created_at":"2026-10-02T09:00:00Z","published_at":null},
  {"tag_name":"v2-full","draft":true,"target_commitish":"$A","created_at":"2026-10-02T08:06:00Z","published_at":null},
  {"tag_name":"v1-full","draft":true,"target_commitish":"$C","created_at":"2026-09-28T00:00:00Z","published_at":null},
  {"tag_name":"v1-lite","draft":true,"target_commitish":"$C","created_at":"2026-09-28T00:00:00Z","published_at":null},
  {"tag_name":"v0-full","draft":true,"target_commitish":"main","created_at":"2026-07-01T00:00:00Z","published_at":null},
  {"tag_name":"v2-lite","draft":false,"target_commitish":"$A","created_at":"2026-10-02T08:02:00Z","published_at":"2026-10-02T08:20:38Z"},
  {"tag_name":"v2-diagramly","draft":false,"target_commitish":"$A","created_at":"2026-10-02T08:00:00Z","published_at":"2026-10-02T08:10:16Z"},
  {"tag_name":"v1-diagramly","draft":false,"target_commitish":"$C","created_at":"2026-09-28T00:00:00Z","published_at":"2026-09-28T01:00:00Z"},
  {"tag_name":"v0-lite","draft":false,"target_commitish":"main","created_at":"2026-07-01T00:00:00Z","published_at":"2026-07-01T01:00:00Z"}
]
JSON

fail=0
check() {
  local name="$1" expected_status="$3" expected_line="$4"
  local out status args
  read -ra args <<<"$2"
  out="$(RELEASES_JSON_FILE="$fixture" bash "$here/select-draft.sh" "${args[@]}" 2>&1)"
  status=$?
  if [[ "$status" != "$expected_status" ]] || ! grep -qF -- "$expected_line" <<<"$out"; then
    printf 'FAIL %s: exit %s (want %s)\n%s\n' "$name" "$status" "$expected_status" "$out"
    fail=1
  else
    printf 'ok   %s\n' "$name"
  fi
}

check "full picks the draft matching published Lite, not the newest" full 0 "SELECT: v2-full $A"
check "full reports the newer unmatched draft as skipped"          full 0 "SKIP: v3-full $B"
check "lite never selects a draft older than the published Lite"    lite 1 "NONE: no lite draft newer than published v2-lite"
check "diagramly takes the newest draft"                            diagramly 0 "SELECT: v3-diagramly $B"
check "unpinned legacy releases never match"                      full 0 "SKIP: v3-full $B"
check "dia alias works"                                             dia 0 "SELECT: v3-diagramly $B"

# A named draft. v5-v8 are Diagramly releases of a later fixture: v6 is live, and v5 was drafted after
# v6's created_at, which GitHub rewrites to the commit date on publish.
cat >"$fixture" <<JSON
[
  {"tag_name":"v8-diagramly","draft":true,"target_commitish":"$C","created_at":"2026-10-08T00:00:00Z","published_at":null},
  {"tag_name":"v7-diagramly","draft":true,"target_commitish":"$B","created_at":"2026-10-07T00:00:00Z","published_at":null},
  {"tag_name":"v7-lite","draft":true,"target_commitish":"$B","created_at":"2026-10-07T00:00:00Z","published_at":null},
  {"tag_name":"v9-diagramly","draft":true,"target_commitish":"main","created_at":"2026-10-09T00:00:00Z","published_at":null},
  {"tag_name":"v5-diagramly","draft":true,"target_commitish":"$C","created_at":"2026-10-06T12:00:00Z","published_at":null},
  {"tag_name":"v6-diagramly","draft":false,"target_commitish":"$A","created_at":"2026-10-06T00:00:00Z","published_at":"2026-10-06T13:00:00Z"}
]
JSON

check "named draft is selected over newer ones"       "diagramly v7-diagramly" 0 "SELECT: v7-diagramly $B"
check "named draft lists the newer draft passed over" "diagramly v7-diagramly" 0 "SKIP: v8-diagramly $C — newer than the requested v7-diagramly"
check "named draft older than the live release"       "diagramly v5-diagramly" 1 "BLOCK: v5-diagramly is not newer than published v6-diagramly"
check "named release already published"               "diagramly v6-diagramly" 1 "BLOCK: v6-diagramly is already published"
check "named draft of another variant"                "diagramly v7-lite" 1 "BLOCK: v7-lite is not a diagramly tag"
check "named draft not pinned to a commit"            "diagramly v9-diagramly" 1 "BLOCK: v9-diagramly targets 'main', not a full commit SHA"
check "named draft does not exist"                    "diagramly v4-diagramly" 1 "BLOCK: v4-diagramly not found"
check "without a name the newest pinned draft wins"   "diagramly" 0 "SELECT: v8-diagramly $C"

exit "$fail"
