#!/bin/bash
# Run as root on the dedicated host with the named tunnel credential on stdin.
set -euo pipefail
umask 077
cd /opt/op-v2
install -d -m700 tunnel
cat > tunnel/credentials.json
id=$(python3 -c 'import json,uuid;print(uuid.UUID(json.load(open("tunnel/credentials.json"))["TunnelID"]))')
cat > tunnel/config.yml <<CONFIG
tunnel: $id
credentials-file: /run/op/credentials.json
ingress:
  - hostname: op-pilot.zenuml.com
    path: ^/v1/events$
    service: http://receiver:8080
  - service: http_status:404
CONFIG
chown -R 65532:65532 tunnel
docker run -d --name op-pilot-tunnel --network op-v2_default --restart unless-stopped \
  --cap-drop ALL --read-only --security-opt no-new-privileges:true \
  --log-opt max-size=5m --log-opt max-file=2 \
  -v /opt/op-v2/tunnel:/run/op:ro \
  cloudflare/cloudflared@sha256:1984c699f48667554b8249e4f4953bf3d217ec20a9f6974a3770fb79712087e4 \
  tunnel --no-autoupdate --config /run/op/config.yml run
