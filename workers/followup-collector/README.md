# conf-followup-collector

Step 1 of the follow-up collector: an hourly credential self-check. It holds no tenant or customer data.

Every hour (cron `0 * * * *`) the Worker runs one probe per credential in `credentials.manifest.json`, records the result in its own D1 database (`conf-followup-ops`), and emails `REPORT_TO` through Gmail when a credential breaks. It has no HTTP route.

## Statuses

| Status | Meaning | Alert |
|---|---|---|
| `ok` | Secrets present, probe passed, expiry more than 30 days away or unknown | never |
| `failed` | Probe failed (HTTP error, bad GraphQL response, timeout) | on change of status, and daily at 22:00 UTC |
| `expiring` | Probe passed (or none exists) and `expires_on` is within 30 days or past | on change of status, and daily at 22:00 UTC |
| `missing` | A listed secret is not set; no probe runs | only when the previous status was `ok` |

A Worker with no secrets set is therefore quiet: read the status table (below) after setting secrets. The alert needs a working `gmail` credential; otherwise the Worker logs `followup_collector_alert_unsent`.

## Credentials

| Name | Secrets | Probe | Stored in |
|---|---|---|---|
| `atlassian_forge` | `FORGE_EMAIL`, `FORGE_API_TOKEN` | Forge GraphQL, list one production installation | Worker secret |
| `marketplace` | `MARKETPLACE_EMAIL`, `MARKETPLACE_TOKEN` | Licence export status (body not read) | Worker secret |
| `jsm` | `JSM_EMAIL`, `JSM_API_TOKEN` | `/rest/api/3/myself` on `ATLASSIAN_SITE` | Worker secret |
| `mixpanel` | `MIXPANEL_SA_USER`, `MIXPANEL_SA_SECRET` | `mixpanel.com/api/app/me` (not yet verified from a Worker) | Worker secret |
| `gmail` | `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET`, `GMAIL_REFRESH_TOKEN` | Refresh-token exchange, then mailbox profile | Worker secret |
| `airtable` | `AIRTABLE_PAT` | `/v0/meta/whoami` | Worker secret |
| `cloudflare_ci_deploy` | none (GitHub secret `CLOUDFLARE_API_TOKEN`) | none; tracked for its expiry date only | GitHub secret |

Set `expires_on` in the manifest when a credential's expiry is known.

## Add or rotate a secret

Cloudflare dashboard, Workers & Pages, `conf-followup-collector`, Settings, Variables and Secrets. Add or replace the secret by the name in the table. No `wrangler login` is needed. The next hourly run picks it up.

## Read the latest status

```sql
SELECT name,status,http_status,detail,checked_at FROM credential_health WHERE run_id=(SELECT run_id FROM collector_run ORDER BY started_at DESC LIMIT 1)
```

Rows older than 90 days are deleted on each run. `detail` holds only `HTTP <status>` and at most 120 characters of an error body or message, never a header, token or successful response.

## Deploy

CI deploys on merge to `main` (`.github/workflows/followup-collector-deploy.yml`): tests, D1 migrations, then `wrangler deploy`. Pull requests do not deploy.
