# New Customers macro events

The Forge Remote POST to `/forge-user-behavior` accepts
`eventType: "macro_dashboard_batch"` and an `events` list of 1–50 entries.
Each entry carries one of `macro_viewed`, `macro_create_succeeded` and
`macro_save_succeeded`, plus a UUID v4 `idempotencyKey`. The server uses the
verified FIT for cloud ID, product, account and the observed site name. Its
UTC receive time applies to every entry in the batch. Anonymous accounts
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

Event rows are ordered by ascending UTC receive time and row ID. Rows at the end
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

Coverage rows return whole verified intervals that overlap the request.
The enclosing product is the requested product. A site can have several
disjoint intervals. An interval can certify a site with zero events.

```json
{
  "rows": [
    {
      "cloudId": "example-site-id",
      "start": "2026-12-20T13:00:00.000Z",
      "end": "2026-12-21T13:00:00.000Z"
    }
  ],
  "nextCursor": null,
  "firstVerifiedIngestAt": "2026-12-20T12:44:00.000Z",
  "lastCompleteAt": "2026-12-21T13:00:00.000Z"
}
```

## Coverage and gaps

The first committed dashboard event records the first verified ingest time for
that product in the same D1 statement. It survives event retention.
`lastCompleteAt` is the greatest certified interval end for the product.
It can be null and does not imply that other sites or earlier times are
covered. An empty coverage response means unknown for the requested sites
and times. Treat a missing event as zero only if the site's verified
intervals cover the full requested time inside event retention. A Sydney
day can span 23, 24 or 25 hours in UTC.

Coverage starts unknown. During rollout, record a site's closed
`[completeFrom, completeUntil)` interval in
`MacroDashboardCoverageInterval` only after verifying that the site ran the
product version with capture enabled and verifying ingress and D1 health
for that interval. Store bounds as canonical UTC timestamps with
milliseconds. Store at most seven days per row and split longer verified periods at UTC boundaries. Use the verified product and cloud ID. Write another row
after an outage or rollout gap, leaving the gap uncovered. Intervals
cannot start before the product has a verified ingest. If an interval
turns out to include an interruption, correct its bounds or remove it.
The read token cannot change these records.

The browser claims one view per site, macro instance and Sydney day under
an origin-scoped Web Lock. Iframes in the same browser storage partition
share a debounced queue scoped to site, page and account. Each drain sends
chunks of at most 50; a page with a second wave of lazy renders can drain
again. A hidden page attempts an immediate flush. Unacknowledged view
receipts stay in the page queue and resume when a macro on that page
renders again, even if it already claimed today's view. Retries reuse the
original event UUID so D1 inserts it at most once. A save dispatches a
one-item batch before the editor can exit. Capture still depends on a
stable macro ID, browser storage and a live Forge iframe. Certification
describes the observed deployment and ingest window.
