#!/bin/bash
# Install under /opt as root on the dedicated host. No event bodies or identifiers.
set -euo pipefail
umask 077
dir=$(cd "$(dirname "$0")" && pwd)
cd /opt/op-v2
{
  date -u
  python3 "$dir/health.py"
  docker compose stats --no-stream --format '{{.Name}} {{.CPUPerc}} {{.MemUsage}}'
  start=$(cat data/window)
  if [[ $start =~ ^[0-9]{13}$ ]]; then
    end=$(($(date +%s)*1000))
    if (( end > start+1209600000 )); then end=$((start+1209600000)); fi
    if (( end > start )); then
      time "$dir/read.sh" reconcile "$start" "$end" 0
      time "$dir/read.sh" report "$start" "$end" 0
    fi
  fi
} >> /opt/op-v2/metrics.log 2>&1
