# New Customers macro events

The Forge Remote POST to `/forge-user-behavior` accepts
`eventType: "macro_dashboard_batch"` and an `events` list of 1–50 entries.
Each entry carries one of `macro_viewed`, `macro_create_succeeded` and
`macro_save_succeeded`, plus a UUID v4 `idempotencyKey` and the original UTC
`occurredAt` timestamp with milliseconds. The server uses the verified FIT
for cloud ID, product, account and the site name observed at ingest.
It rejects batches with any receipt more than 48 hours older than server
receive time and caps future timestamps at receive time. Anonymous accounts
are NULL, and the dashboard feed omits account fields for every row.

Only this FIT route inserts into `MacroDashboardEvent`. The D1 statement
inserts the batch atomically and deduplicates event IDs. The analytics
cron applies its existing 45-day retention to the new table. Capture stays
independent of Mixpanel and R2. Set `MACRO_DASHBOARD_CAPTURE_DISABLED=true`
on the receiving Pages environment and redeploy Pages to stop dashboard
writes. Authenticated batches then receive HTTP 204. The other Forge
behavior events and the reader have their own controls.

## Read API

Use `GET /api/macro-dashboard` with `Authorization: Bearer <token>`.
Provision a dedicated `MACRO_DASHBOARD_READ_TOKEN` Pages secret for each
environment that serves the board. The secret grants read access across
sites in that environment. Keep it in the board's server environment.

Both kinds take the same arguments. Send `kind=events` for raw events and
`kind=coverage` for verified site intervals and product watermarks.
`product` is one of `lite`, `full`, `diagramly` or `asyncapi`.
`start` and `end` are UTC ISO 8601 with a trailing `Z`, and the half-open
window `[start, end)` can span at most seven days. `limit` defaults to 100
and accepts 1–500. URL-encode `nextCursor` when sending it as `cursor` on
the next request. Keep the other arguments fixed when paging. A null
cursor ends the page sequence.

Event rows are ordered by ascending UTC occurrence time and row ID. Rows at the end
boundary are excluded. Convert `eventTime` to `Australia/Sydney` on the
board and deduplicate by site, local date and event. `siteName` comes from
the verified FIT at receive time and uses the analytics client-domain
format. It is null if the FIT lacked a usable HTTPS site URL. Historical
labels stay attached to the event across a site rename.

```json
{
  "rows": [
    {
      "event": "macro_viewed",
      "eventTime": "2026-12-20T13:02:41.000Z",
      "product": "lite",
      "cloudId": "example-site-id",
      "siteName": "example-sandbox",
      "eventId": "opaque-event-id"
    }
  ],
  "nextCursor": null
}
```

Coverage rows return whole intervals that overlap the request. The enclosing
product is the requested product. Each row has one of these scopes.

| `scope` | `cloudId` | Meaning |
| --- | --- | --- |
| `product` | `null` | Covers every site while it had this product installed during the interval. |
| `site` | Site ID | Covers one site independently of the product-wide declaration. |
| `site_exclusion` | Site ID | Leaves the time unknown for one site, overriding either positive scope. |

```json
{
  "rows": [
    {
      "scope": "product",
      "cloudId": null,
      "start": "2026-12-21T11:34:30.187Z",
      "end": "2026-12-22T00:00:00.000Z"
    }
  ],
  "nextCursor": null,
  "firstVerifiedIngestAt": "2026-12-21T11:34:30.187Z",
  "lastCompleteAt": "2026-12-22T00:00:00.000Z"
}
```

## Coverage and gaps

Product coverage describes availability of the collection path. The board
intersects a `product` row with the site's installation interval for that
product, unions any positive `site` rows, then subtracts any
`site_exclusion` rows. A site with zero events can therefore display zero
if this union covers the full requested time within event retention.
Unverified installation periods, coverage gaps and times outside retention
are unknown. A Sydney civil day can span 23, 24 or 25 hours in UTC.

The first committed event records the first verified ingest time in
`MacroDashboardFirstIngest`. It survives event retention. The initial eligible
start is the later of that product's first verified ingest and the
capture-enabled production rollout recorded in the Cron Worker. The initial
eligible starts with the observed production watermarks are:

| Product | Start (UTC) |
| --- | --- |
| Diagramly | `2026-12-21T11:16:59.271Z` |
| Lite | `2026-12-21T11:34:30.187Z` |
| Full | `2026-12-21T23:27:13.687Z` |

AsyncAPI needs a capture-enabled release timestamp in the worker and a
verified first ingest before it is eligible for automatic coverage.

The Cron Worker runs daily at 02:00 UTC. Its target end is its scheduled
time minus 48 hours, matching the oldest receipt the server can accept.
It can catch up at most seven UTC days per run, within event retention.
It writes half-open product intervals in `MacroDashboardCoverageInterval`,
splitting at UTC midnight and at gaps. Rows are bounded by the database's
seven-day maximum. The worker records its checked-through cursor atomically
with each product's writes, including windows that ended in a gap. The
read-only API's `lastCompleteAt` is the maximum end across positive rows
for the product. It can be null. Use the rows themselves to detect gaps
or exclusions.

### Hourly health checks

The worker evaluates each product and UTC hour. It leaves the hour
uncovered if any of these checks trips:

- At least five authenticated dashboard batch requests returned 5xx, their
  weighted error rate was at least 5%, and that rate was greater than 2.5
  times the median for the same product and UTC hour over the preceding
  14 days of the same day type (weekday or weekend). A missing baseline
  uses zero. The five-event floor and 2.5× multiplier follow the error
  radar's noise-floor and spike conventions, adapted to hourly rate data. [Error radar](../../.claude/skills/error-radar/scripts/radar.py)
- A full eligible hour had zero D1 receipts by server receive time but
  at least five raw Mixpanel `macro_viewed` events with the same
  `product_type`, bucketed by event timestamp. [Mixpanel Raw Export](https://docs.mixpanel.com/reference/raw-event-export)
- The write handler reported capture disabled during the hour (HTTP 204).

The production Cron Worker stores its report in Workers Logs. Filter for
`macro_dashboard_coverage` to find the product, UTC hour, reasons and
counts for every skipped hour. It also lists hours
without authenticated route samples. The 5xx check can only evaluate
requests with a recorded product and status. That signal begins when the
instrumented Pages backend reaches production and does not include edge
failures before the handler can verify a product. Earlier backfill and
hours without route samples use the D1 and Mixpanel comparison where
available. An unavailable, malformed or truncated health query stops
advancement for retry. The published watermarks and logs do not measure
the fraction of browser events successfully collected.

### Rollout

Apply D1 migration `0052_macro_dashboard_product_coverage.sql` before
deploying the Pages reader and writer, then deploy the Cron Worker. The
production release workflow runs Pages migrations before its deploy
and starts the Cron Worker deploy after the release job succeeds.
Provision the Cron Worker's `MACRO_DASHBOARD_ANALYTICS_READ_TOKEN`
(account-scoped Analytics Read) and `MIXPANEL_SA_USER` /
`MIXPANEL_SA_SECRET` (project 3373228 read access) before the first
enabled run. The Pages binding writes only product, 5xx and disabled
status to `macro_dashboard_route_prod`. [Cloudflare Analytics Engine](https://developers.cloudflare.com/pages/functions/bindings/#analytics-engine)
Confirm both Pages projects
serving capture and the first Cron report after rollout. Credentials are
Worker secrets, never Pages variables or repository config.

The migration preserves existing site rows. Add or edit a site exception
with restricted D1 SQL, using the verified product and site and UTC
bounds with milliseconds. Set `isComplete = 0` for an exclusion or 1
for a positive interval. Coverage cannot start before first verified
ingest. If a published product interval includes an interruption, split
or trim it and leave the interruption uncovered. The read token has no
write access.

The browser claims one view per site, macro instance and Sydney day under
an origin-scoped Web Lock. Iframes in the same browser storage partition
share a debounced queue scoped to site, page and account. Each drain sends
chunks of at most 50; a page with a second wave of lazy renders can drain
again. A hidden page attempts an immediate flush. An editor success queues
its receipt and starts a flush immediately. Receipts stay queued until
acknowledged and can be picked up on a later render on the same page.
Retries reuse the original timestamp and UUID.

A failed POST sets a 10-minute cooldown for all frames on that site in
the same storage partition. There is no retry timer for the cooldown.
The next eligible render or hide sends at most one batch. Other already
mounted frames skip delivery after that probe, and later loads can resume
normal delivery after a successful probe.

A queued event expires when the Sydney day after it occurred ends, or
when it reaches the server's 48-hour age limit. Expired receipts are
discarded when the queue is accessed. Counts on the board are a lower
bound, including for verified coverage. Outages, closed pages, browser
storage limits and expired receipts can reduce the observed count.
