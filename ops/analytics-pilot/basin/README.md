# Agent Link analytics pilot

Only headless Agent Link tools that added or updated a diagram are writes. The author is
the OAuth grant owner. A viewer is the verified FIT principal. Pages uses the same
PILOT_HMAC_KEY in conf-lite and conf-full. Domain-separated HMAC-SHA256 includes
the site for each key. Only the closed v1 fields enter D1, the private stream and HTTPS.
No third-party SDK or browser egress change. Render, foreground exposure (at least
half of the diagram for a continuous second) and first trusted click are separate.
None establishes intent, comprehension or approval. Large diagrams can miss the
threshold. Missing versions, anonymous users and incomplete windows cannot prove a match.

## Operations

Run from this directory with the existing Wrangler account. init.sql is idempotent.
The outbox is isolated from the app DB. No public Worker route. Each minute the
Worker leases up to 300 rows per destination, six concurrent HTTPS requests maximum.
Retry delay starts at two minutes and caps at one hour. A worker crash after acceptance
can repeat an event. Deduplicate by event_id. The sink rolls at 300 seconds or 100 MiB.
The D1 timestamps measure acceptance, not Iceberg commit or OpenPanel indexing.
Check backlog before enabling traffic. Sustained rates above 300/min need more capacity.
Browser delivery is best effort (three attempts, same nonce), and a closed iframe or
failed Pages write can lose an event before D1. Outbox reconciliation cannot see this.
An inactive server still receives a render probe. Remove this instrumentation after review.

1. Provision private stream conf_pilot_v1 with schema.json, HTTP disabled. Create
   conf_iceberg_v1 with the dashboard's managed Basin Catalog credentials, dedicated
   bucket conf-analytics-pilot-v1, namespace pilot, table events, inferred schema.
   Pipeline conf_ingest_v1 uses INSERT INTO conf_iceberg_v1 SELECT * FROM conf_pilot_v1.
2. Deploy the Worker with wrangler.toml. Set OPENPANEL_PILOT_URL and
   OPENPANEL_PILOT_TOKEN only as Worker secrets. The receiver must accept one JSON
   object per HTTPS POST, Bearer auth, 2xx on acceptance, no redirects.
3. Before starting, execute canary.sql against the dedicated D1. With start_ms NULL
   only synthetic rows can leave. Once the receiver is in synthetic mode, set
   openpanel=1 on control and verify all six receipts in both destinations.
   Never use a real tenant for this test. Check the application release and both
   production routes before setting the shared start. The Conf App division owns release.
4. Set the same future UTC epoch millisecond value on the receiver and in the D1
   statement below. Verify by reading control. Replace START_MS with an integer.

       UPDATE control SET start_ms=START_MS, basin=1, openpanel=1
       WHERE id=1 AND start_ms IS NULL AND START_MS>unixepoch()*1000
       AND (SELECT count(*) FROM events WHERE id LIKE 'synthetic-%' AND basin>0 AND openpanel>0)>=6;

5. Independent stops use UPDATE control SET basin=0 WHERE id=1 or the equivalent
   for openpanel. A leased batch can finish. New rows skip disabled destinations
   permanently (-1). Both stop claiming and collecting at start_ms + 1209600000.
   Count any undelivered tail as pending. Disable the cron after closing the comparison.
   Retain only aggregate results after the approved cleanup of the isolated resources.
   No existing data migration or backfill. Reverting the app leaves the isolated data intact.

## Read-only comparison

    pnpm exec wrangler d1 execute conf-pilot-outbox-v1 --remote --command 'SELECT *,start_ms+1209600000 AS stop_ms FROM control'
    pnpm exec wrangler d1 execute conf-pilot-outbox-v1 --remote --command "$(cat outbox.sql)"
    node query.mjs author 2027-01-02 2027-01-03 synthetic
    node query.mjs reconcile 2027-01-02 2027-01-03 synthetic

Replace dates with exact UTC timestamps and omit synthetic for customer aggregates.
Use ids over short intervals to compare event sets privately, checking result limits.
The script emits SQL for [Studio](https://dash.cloudflare.com/8d5fc7ce04adc5096f52485cce7d7b3d/data-catalog/conf-analytics-pilot-v1/query)
or executes with WRANGLER_BASIN_SQL_AUTH_TOKEN. Ordinary Wrangler OAuth failed
with 40013 once Parquet existed. Use Studio's managed token. Do not export it.

On 2027-01-02 the remote scheduled handler accepted six synthetic events in 2448 ms.
Studio read six unique events, five types (1.95 s, 13.04 KB scanned, four R2 requests).
Author query took 1.73 s, 24.39 KB, six requests. For the create, visible counts
were 1/1/1, click counts 0/0/1. For the update, all were zero despite a later
old-version exposure. Times are synthetic. No real observation period started.

For each billing month record actual transform and Iceberg GB, catalog operations,
compaction GB and objects, compressed SQL GB, R2 GB-month and class A/B calls.
[Basin rates](https://developers.cloudflare.com/basin/platform/pricing/) per unit in USD
are 0.04, 0.06, 9 per million, 0.005, 2 per million and 0.0025 respectively.
Included amounts are 50 GB, 50 GB shared, 1M, 10 GB, 1M and 10 GB respectively.
Multiply usage by rate for gross, then charge only usage above remaining account
allowance for incremental cost. Confirm against billing. Track [R2](https://developers.cloudflare.com/r2/pricing/),
[D1](https://developers.cloudflare.com/d1/platform/pricing/), Workers and Forge separately,
charging shared collection once. Log incident minutes, latency, retries, missing IDs
and availability of both queries, alongside receiver costs before and after credits.

The shared synthetic batch received six HTTPS acknowledgements at 06:39:03 UTC,
in 1259 ms, on the fifth attempt. The first four attempts failed before HTTP.
The pinned workerd rejected redirect mode error. Manual redirect handling leaves
3xx unacknowledged and never forwards the bearer. Check ClickHouse independently.
