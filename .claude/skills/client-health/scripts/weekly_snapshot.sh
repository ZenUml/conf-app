#!/bin/bash
# Weekly editor-share snapshot: rank all sites, commit the JSON to the private repo.
# The private repo holds tenant names; this script holds none.
# Usage: weekly_snapshot.sh [--dry-run]   (dry run: build the file, do not commit or push)
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$HERE/../../../.." && pwd)"
PRIV="$REPO/private"
DAY="$(date -u +%F)"
TMP="$(mktemp -d)"
WT="$TMP/wt"
cleanup() { git -C "$PRIV" worktree remove --force "$WT" >/dev/null 2>&1 || true; rm -rf "$TMP"; }
trap cleanup EXIT
cd "$REPO"
echo "[$(date -u +%FT%TZ)] editor-share snapshot $DAY"
python3 .claude/skills/marketplace/scripts/mp_report.py sync
python3 "$HERE/editor_share.py" rank --licence --out "$TMP/$DAY.json" --top 5
python3 - "$TMP/$DAY.json" <<'PY'
import json, sys
d = json.load(open(sys.argv[1]))
n = len(d["sites"])
if n < 50:
    sys.exit(f"only {n} sites in the snapshot; refusing to store it")
print(f"{n} sites, since {d['since']} until {d['until']}")
PY
if [ "${1:-}" = "--dry-run" ]; then
  cp "$TMP/$DAY.json" "${TMPDIR:-/tmp}/editor-share-dry-run-$DAY.json"
  echo "dry run: wrote ${TMPDIR:-/tmp}/editor-share-dry-run-$DAY.json, nothing committed"
  exit 0
fi
git -C "$PRIV" fetch -q origin main
git -C "$PRIV" worktree add -q --detach "$WT" origin/main
mkdir -p "$WT/research/editor-share-snapshots"
cp "$TMP/$DAY.json" "$WT/research/editor-share-snapshots/$DAY.json"
git -C "$WT" add "research/editor-share-snapshots/$DAY.json"
if git -C "$WT" diff --cached --quiet; then echo "no change"; exit 0; fi
git -C "$WT" commit -q -m "research: editor-share weekly snapshot $DAY"
git -C "$WT" push -q origin HEAD:main
echo "pushed $(git -C "$WT" rev-parse --short HEAD)"
