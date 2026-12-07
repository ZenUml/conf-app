# conf-followup-collector

Step 1 of the follow-up collector: an hourly credential self-check, plus (slice 1) a daily feedback snapshot. The credential check holds no tenant or customer data; the feedback snapshot is described below.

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
| `jsm` | `JSM_EMAIL`, `JSM_API_TOKEN` | one-issue queue search (`/rest/api/3/search/jql`, project ZEN) on `ATLASSIAN_SITE` | Worker secret |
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

## Feedback snapshot (slice 1)

A job (daily cron `15 22 * * *`, or forced with `job=feedback`) lists customer-feedback records from three sources into the same D1, fully paginated, so a skill can read a snapshot instead of querying live. It fetches deterministically: no classification, no relevance judgement. The hourly cron (`0 * * * *`) still runs the credential check only.

Window: the last 35 days ending today, as UTC dates (`window_from`, `window_to`). Each run re-reads the whole window; upserts make that idempotent (`first_seen_at` is kept, `last_seen_at`, `kind`, `text`, `meta` are refreshed). `occurred_at` on a rerun: JSM takes the issue's latest `updated`; Gmail moves to the current run when the thread's `historyId` changed (a new message or a label change), so a reply on an older thread shows up; Marketplace keeps its date. Each source runs in its own try/catch, has a 15 s timeout per request and a cap of 30 pages per run.

| Source | Secrets | Request | Stored | Deliberately not stored |
|---|---|---|---|---|
| `marketplace_feedback` | `MARKETPLACE_EMAIL`, `MARKETPLACE_TOKEN` | One call to the feedback `details/export` endpoint for the window | `source_id` (SHA-256 of `addonKey\|date\|appEntitlementNumber\|feedbackType\|reasonKey`), `occurred_at` = date, `product` = addonKey, `cloud_id`, `kind` = feedbackType, `text` = the customer's message, `meta` = `{reasonKey, reason, appEntitlementNumber}` | nothing else is returned |
| `jsm_zen` | `JSM_EMAIL`, `JSM_API_TOKEN` | `/rest/api/3/search/jql` on the ZEN project, `updated >= window_from`, 100 per page, `nextPageToken` until `isLast` | `source_id` = issue key, `occurred_at` = updated, `kind` = status name, `meta` = `{created, issuetype}` | summary, description, reporter, comments (never requested) |
| `gmail_support` | `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET`, `GMAIL_REFRESH_TOKEN` | `users/me/threads` list for the window, 100 per page, `nextPageToken` to the end; `threads.get` is never called | `source_id` = thread id, `occurred_at` = run of first sight or of the last `historyId` change (the list gives no thread date), `meta` = `{historyId}`; `source_status.detail` holds the first page's `resultSizeEstimate` (an estimate only) | snippet, subject, sender, body |

`text` is NULL for JSM and Gmail. Gmail `occurred_at` is the run that first saw the thread or saw its `historyId` change, not a message date; the first backfill (2026-12-06) stamped every thread with its own time. The `customer-feedback` skill reads this snapshot through `.claude/skills/customer-feedback/scripts/snapshot.mjs`.

`source_status` has one row per source per run. `status` values:

| Status | Meaning |
|---|---|
| `ok` | Last page read, at least one record |
| `empty` | Last page read, no records |
| `partial` | Page cap hit, or a page failed after earlier pages succeeded; records read so far are stored, `complete = 0` |
| `failed` | The first request failed; `detail` holds `HTTP <status>` and at most 120 characters of the error body |
| `missing` | A needed secret is absent; no request was made |

Latest status per source:

```sql
SELECT source,status,record_count,pages_read,complete,newest_record_at,detail,window_from,window_to,checked_at FROM source_status WHERE (source,checked_at) IN (SELECT source,MAX(checked_at) FROM source_status GROUP BY source)
```

Items for a window:

```sql
SELECT source,source_id,occurred_at,product,cloud_id,kind,text,meta FROM feedback_item WHERE occurred_at >= '2026-11-02' AND occurred_at < '2026-12-08' ORDER BY occurred_at
```

`source_status` rows older than 90 days are deleted on each daily run; `feedback_item` rows are kept.

Not collected yet:

| Source | Why |
|---|---|
| Mixpanel | The Mixpanel endpoint is not verified from a Worker (the credential probe itself is still unverified) |
| D1 `FeedbackReport` | Needs a decision on giving this Worker read access to the production database |
| Fullscreen recovery | Its operator token can also send mail and record outcomes, so it is not given to this Worker |

## Deploy

CI deploys on merge to `main` (`.github/workflows/followup-collector-deploy.yml`): tests, D1 migrations, then `wrangler deploy`. Pull requests do not deploy.

## Force a run now

The cron is not the only way to run it. `POST /run?job=credentials|feedback` on the Worker's `workers.dev`
address runs the same code at once and returns the result. It needs the run token; every other request gets 404.

| How | Command |
|---|---|
| From a terminal | `gh workflow run followup-collector-run.yml -f job=credentials` then `gh run watch` |
| From a browser or phone | GitHub → Actions → "Follow-up collector, run now" → Run workflow |
| After every deploy | The deploy workflow runs the credential check once by itself |

**The post-deploy check waits for its own version.** `wrangler deploy` and `wrangler secret bulk` each create a
Worker version. On 2026-12-06 a check sent one second after the sync was answered by the first one (new code, old
secrets) and reported the just-replaced Mixpanel account as 401; two minutes later the same secrets gave 200. The
deploy job now syncs `DEPLOY_NONCE` (`<run id>-<attempt>`) with the secrets, and `run-now.mjs` sends
`POST /run?job=ping` (runs nothing, returns `deployNonce`) until the Worker answers with that nonce, then runs the check.

The result table (name, status, HTTP code) is in the run summary. The Actions log of this repository is public,
so error details and record counts are not printed there; read them from the database with the queries above.

The run token is derived, not stored: HMAC-SHA256 of a fixed label keyed with the CI deploy token
(`ci/run-token.mjs`). The deploy workflow sets it as the Worker secret `RUN_TOKEN`. Rotating the CI deploy token
rotates the run token at the next deploy.

## Which secrets CI sets

The deploy workflow copies the secrets GitHub already holds into the Worker (`ci/sync-secrets.mjs`): the Atlassian
token (used for both `atlassian_forge` and `marketplace`), the JSM token and the Mixpanel service account.
Gmail and Airtable are not in GitHub: a person sets those in the Cloudflare dashboard, and CI leaves them alone.

**Where to rotate.** For the CI-synced secrets, GitHub is the source: change the GitHub secret (or variable), then
run the deploy workflow. A value pasted in the Cloudflare dashboard for one of them is overwritten at the next deploy.
For Gmail and Airtable the Cloudflare dashboard is the source.

The identities GitHub holds are the CI ones, which can differ from the accounts used on a laptop. A `failed` probe
right after a deploy can mean "this account has no access to that API", not "the token expired"; read `detail`.

**The feedback snapshot runs daily at 22:15 UTC** since 2026-12-07. The first forced snapshot matched a live query for the same window (Marketplace 0 = 0, JSM 8 = 8); Gmail was not compared because its secrets were not set.
