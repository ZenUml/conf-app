#!/bin/bash
# usage: live.sh <Type>:<example|blank>...   opens the PR build's panel and the editor, screenshots it.
E=$(cd "$(dirname "$0")" && pwd)
A(){ agent-browser --session pr1787 --restore=stg "$@" 2>&1 | grep -v "restore:"; }
ref(){ A snapshot -i | grep -F -- "$1" | grep -oE 'ref=e[0-9]+' | head -1 | cut -d= -f2; }
for spec in "$@"; do
  type=${spec%:*}; mode=${spec#*:}
  A open "https://whimet6.atlassian.net/wiki/spaces/WHIMET6/pages/279577070" >/dev/null; sleep 10
  r=$(ref 'pr-1787'); A click "@$r" >/dev/null; sleep 9
  r=$(ref "button \"$type\""); A click "@$r" >/dev/null; sleep 1
  label="Draw one like this"; [ "$mode" = blank ] && label="Start from scratch"
  r=$(ref "button \"$label\""); echo "$spec ref=$r"; A click "@$r" >/dev/null; sleep ${WAIT:-25}
  A screenshot "$E/live-$type-$mode.png" >/dev/null
done
