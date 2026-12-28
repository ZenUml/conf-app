set -u
cd <repo>
pnpm exec wrangler pages dev <tmp>/after-lite --port 8811 --ip 127.0.0.1 --inspector-port 0 --compatibility-flags=nodejs_compat --compatibility-date=2024-11-11 > <tmp>/logs/dev.log 2>&1 &
P=$!
for i in $(seq 90); do curl -s -o /dev/null http://127.0.0.1:8811/ && break; kill -0 $P 2>/dev/null || break; sleep 1; done
req() { echo "\$ curl $*"; curl -sS -o <tmp>/r.txt -w 'HTTP %{http_code} %{size_download}B %{content_type}\n' "$@"; head -c 200 <tmp>/r.txt; echo; }
B=http://127.0.0.1:8811
req $B/
req $B/api/space-status
req -X POST $B/uninstalled -H 'content-type: application/json' -d '{}'
req -X POST $B/track -H 'content-type: application/json' -d '{"event":"x"}'
req $B/api/plan-usage
req $B/d/abc
kill $P; wait $P 2>/dev/null
