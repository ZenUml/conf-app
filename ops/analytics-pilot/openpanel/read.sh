#!/usr/bin/env bash
set -euo pipefail
dir=$(cd "$(dirname "$0")" && pwd)
cd "${OP_HOME:-/opt/op-pilot}"
case "$1" in report|reconcile|ids) ;; *) exit 2;; esac
[[ $2 =~ ^[0-9]{13}$ && $3 =~ ^[0-9]{13}$ && $4 =~ ^[01]$ ]]
(( $2 < $3 && $3 - $2 <= 1209600000 && $3 <= $(date +%s)*1000 ))
docker compose exec -T op-ch clickhouse-client --readonly=1 --format JSONEachRow \
 --param_project="$(sed -n 's/^PROJECT_ID=//p' receiver.env)" \
 --param_start_ms="$2" --param_end_ms="$3" --param_synthetic="$4" < "$dir/$1.sql"
