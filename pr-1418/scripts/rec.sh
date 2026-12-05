#!/bin/bash
# rec.sh <name> <seconds> [actionAt:cmdfile ...]  capture ~1 fps screenshots of session cr404 at 1440x900
set -u
D=/private/tmp/claude-501/-Users-pengxiao-orca-workspaces-conf-app-viperfish/371b7312-6b18-4d5a-9602-10ba0a7da90a/scratchpad
NAME=$1; SECS=$2; shift 2
OUT=$D/rec/$NAME; rm -rf $OUT; mkdir -p $OUT
A(){ timeout 30 agent-browser --session cr404 --restore=stg "$@" 2>&1 | grep -v "restore:"; }
start=$(date +%s); i=0
declare -a ACTS=("$@")
while :; do
  now=$(date +%s); el=$((now-start)); [ $el -ge $SECS ] && break
  for k in "${!ACTS[@]}"; do a=${ACTS[$k]}; t=${a%%:*}; f=${a#*:}; if [ -n "$a" ] && [ $el -ge $t ]; then bash $f >> $OUT/actions.log 2>&1; echo "t=$el ran $f" >> $OUT/actions.log; ACTS[$k]=""; fi; done
  A frame main >/dev/null
  timeout 10 agent-browser --session cr404 --restore=stg screenshot $OUT/f$(printf %04d $i).png >/dev/null 2>&1; sleep 0.4
  i=$((i+1))
done
echo "frames=$i"
