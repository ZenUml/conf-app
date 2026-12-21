# Macro dashboard coverage local D1 probe

Main baseline: 8267c6e8f.
Candidate: 5398c3a9c4bea4400cf9cd6417eb5c2e29030761.

Run node with local-d1-probe.mjs from the candidate repository root after installing its pinned dependencies. The probe bundles the Pages handler and scheduled handler, runs both on local Miniflare D1, and makes authenticated HTTP requests against that runtime. The baseline bundles the equivalent files from the base commit. Cloudflare Analytics Engine and Mixpanel responses are synthetic and outbound network requests are blocked. No production credentials, databases or deployments are involved.

The probe seeds a fictional existing site interval and four first-ingest rows. It runs Cron at 2026-12-24 02:00 UTC and at 2026-12-25 02:00 UTC. The candidate applies migration 0052 before the first run. Lite has a 6/50 route 5xx spike at 13:00 UTC and five Mixpanel views with zero receipts at 14:00 UTC. The coverage responses leave those hours unregistered, split at midnight, advance by one day on the second run, retain the site interval, and omit AsyncAPI from product-level coverage.

- [Probe source](local-d1-probe.mjs)
- [Observed runtime and HTTP output](local-d1-output.txt)
- [Cron Worker configuration and bundle dry-run](worker-dry-run.txt)
