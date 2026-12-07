#!/bin/bash
# usage: sbrun.sh <label> ; runs each MermaidInlineEdit story with a play fn, prints status, saves screenshots
LABEL=$1; S=$(dirname "$0"); OUT=$S/evidence-$LABEL; mkdir -p $OUT
STORIES="source-caret-messages source-caret-flowchart source-selection-hint rename-participant edit-message-with-line-break duplicate-name-invalid esc-cancels flowchart-read-only-mix flowchart-edit-node flowchart-edit-edge flowchart-bare-id-node flowchart-esc-cancels"
for s in $STORIES; do
  agent-browser --session sb1299 open "http://localhost:6016/?path=/story/editor-diagram-mermaidinlineedit--$s" >/dev/null 2>&1
  agent-browser --session sb1299 find text "Interactions" click >/dev/null 2>&1
  st=""
  for i in $(seq 1 40); do
    st=$(agent-browser --session sb1299 eval "(() => { const t = document.body.innerText; if (/\bFAIL\b/.test(t)) return 'FAIL'; if (/\bPASS\b/.test(t)) return 'PASS'; return 'RUNS' })()" 2>/dev/null | tr -d '"')
    [ "$st" = PASS ] || [ "$st" = FAIL ] && break
    sleep 1
  done
  agent-browser --session sb1299 screenshot $OUT/$s.png >/dev/null 2>&1
  echo "$LABEL $s $st"
done
