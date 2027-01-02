# OpenPanel pilot

One dedicated us-east-1 host. Only the server fanout posts to HTTPS /v1/events.
The adapter checks the v1 producer's exact allowlist before calling OpenPanel /track.
It maps user_key to profileId, event_name to name and occurred_at to __timestamp.
It retains the v1 properties for reconciliation and disables geo lookup.
No browser, Confluence, Mixpanel, replay or sampling changes.

## Verify before launch

Run with Node 24 and uv from this folder.

    node --test adapter.test.mjs
    uv run --python 3.12 test_sql.py

The first test uses local TLS, SQLite and a stub for OpenPanel. The second runs
the three SQL files on embedded ClickHouse. Neither proves production delivery.

Check AWS Billing credits for expiry and EC2, EBS and public IPv4 coverage.
A 336-hour budget at $0.0835/h for Linux t3.large, $0.005/h IPv4 and an assumed
$0.08/GB-month for 40 GB gp3 is about $31.23 before credits, transfer, setup,
retention and taxes. Use standard CPU credits. Check actual rates and record
Usage and Credit separately in Cost Explorer. Credits can apply account-wide.
Report the account-level credit separately when resource allocation is unavailable.
Do not attribute the entire account credit to the pilot.
[EC2](https://aws.amazon.com/ec2/instance-types/t3/) · [EBS](https://aws.amazon.com/ebs/pricing/) · [IPv4](https://aws.amazon.com/vpc/pricing/)

## Deployment

1. Set AWS_PROFILE, EXPECTED_ACCOUNT, ADMIN_IP (operator IPv4) and SSH_PUBLIC_KEY
   (dedicated public key path). Run ./launch.sh for a permission dry run.
   After checking the target and budget run ./launch.sh launch once. Record
   instance, security group and volume IDs. A transient timer stops the machine
   after 16 days unless rebooted. Check it after any restart. Stopped EBS still costs money.
2. Point an approved DNS A record at the new IP. Verify the SSH host fingerprint
   from AWS console output. Transfer this directory only. On the host as root,
   after cloud-init finishes, set HOST to that DNS name and run from this directory.

       scripts=$PWD
       git clone https://github.com/Openpanel-dev/openpanel /opt/op-source
       git -C /opt/op-source checkout --detach a8ac25a95beb2a8deab1e5c083ab0a081329d8df
       python3 prepare.py /opt/op-source /opt/op-pilot "$HOST"
       cd /opt/op-pilot
       docker compose config -q
       docker compose up -d --wait --wait-timeout 600
       docker compose images
       docker compose exec -T op-db psql -v ON_ERROR_STOP=1 -U postgres < seed.sql
       python3 "$scripts/smoke.py" "$HOST"

   Record image digests and healthy services. Upstream uses floating major tags.
   The dashboard, ClickHouse, write API and Postgres stay private. Only Caddy
   serves the authenticated receiver. Never print the generated configuration.
3. From the fanout checkout with tracing disabled and verified SSH, pipe only
   the dedicated token and URL to the existing worker. Confirm its name in
   wrangler.toml before binding. Do not use a persistent local secrets file.

       set -o pipefail
       ssh "$SSH_TARGET" "sudo sed -n 's/^TOKEN=//p' /opt/op-pilot/receiver.env" | pnpm exec wrangler secret put OPENPANEL_PILOT_TOKEN
       printf 'https://%s/v1/events' "$HOST" | pnpm exec wrangler secret put OPENPANEL_PILOT_URL

   Coordinate a synthetic fanout canary with the collector owner. Check ClickHouse
   for that ID before declaring acceptance. Keep production off until both sinks
   verify. Set data/window on the host to the same 13-digit UTC start_ms as D1
   before activation. Overwrite in place to retain permissions. It rejects
   production outside [start,start+1209600000) and rejects synthetic rows during
   production. Write off to disable immediately and disable the OpenPanel D1
   switch separately. Count undelivered rows at cutoff, including the last cron interval.

## Read-only measurement

On the host run read.sh report START_MS END_MS 0, read.sh reconcile START_MS END_MS 0
and read.sh ids START_MS END_MS 0 from the script directory. Use 1 for synthetic.
Use the earlier of current observation time and common stop for END_MS.
The client runs readonly=1 and returns JSON lines. Compare sorted event IDs
against distinct D1 payload event_id and Basin IDs inside the authorized environment.
Report missing and unexpected counts separately. Keep IDs out of reports.

For each Agent Link write, require equal tenant, author, diagram and nonempty
version. Windows include the upper bound and exclude incomplete follow-up.
Visible means the producer observed at least one second of visibility. Render,
visibility and click are separate signals. None establishes human acceptance.
Lag includes producer clock skew. Measure query wall time, CPU credits, memory,
disk usage, restarts, operator minutes and failures daily.

On the host, query data/ledger.db with SQLite in read-only mode.

    SELECT count(*),sum(retries),sum(ack_ms IS NULL),avg(ack_ms-first_ms) FROM receipts;

HTTP 204 means API acknowledgement or confirmed storage. An ambiguous send
remains pending until a retry sees the ID in ClickHouse. This avoids duplicate
writes at the cost of possible loss. Investigate pending receipts against the
outbox and ClickHouse before any manual replay. Never clear the ledger on restart.
The ledger holds IDs, hashes and timing only. For shutdown disable ingress and
fanout, capture final aggregates and cost evidence, stop services and instance.
Retain the encrypted volume until disposal is authorized. Remove dedicated DNS
and group after teardown. No customer storage rollback or backfill is needed.
