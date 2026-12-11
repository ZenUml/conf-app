# Sample page for existing installations that never started

**Date:** 2026-12-09 · **Item:** 212 · **Builds on:** [2026-12-07 sample page for new installs](2026-12-07-sample-page-new-install-design.md)

## Goal

An existing installation with no diagrams from any of our three apps (Lite, Full, Diagramly) and no sample page gets the same one page, through the same pipeline: same guards, same KVS marker, same holdout, same events. Sites that already have diagrams get nothing. Existing sites are switched on in batches.

## How many sites (read-only, 2026-12-09)

Production installs from `forge install list`; usage = the site's subdomain appears on `macro_viewed`, `view_macro`, `macro_create_succeeded`, `create_macro_end` or `edit_macro_end` in Mixpanel over 2025-12-01..2026-12-09, or has a D1 `CustomContent` row joined to `AtlassianInstance`.

| App | Production installs | No usage evidence | Share |
|---|---:|---:|---:|
| Lite | 868 | 290 | 33% |
| Full (report only, no backfill) | 132 | 50 | 38% |
| Diagramly | 46 | 35 | 76% |

These are upper bounds, not the number of pages: Mixpanel covers 12 months only; 60,733 of 91,727 D1 `CustomContent` rows have no `cloudId`, so D1 misses usage; internal sites are not excluded; recent Diagramly installs may already have a page. The real filter is the runtime CQL guard. Half of the sites that pass it fall in the holdout.

## Mechanism: one daily scheduled trigger, same pipeline

```
scheduledTrigger sample-page-backfill-daily (Lite, Diagramly; Full and AsyncAPI strip it)
  -> samplePageBackfillFn -> sample-page.backfillHandler (handleBackfill)
       1. kvs.get(sample-page:site)      done/skipped/failed -> stop (except legacy no_space below)
                                         fresh claimed/retry_pending  -> stop
       2. flag sample-page-enabled with attributes { installContext, trigger: 'backfill' }
          on only if the matched rule name contains "backfill"      -> else stop, no event
       3. runSamplePage({ trigger: 'backfill' })  (same code as the install trigger)
          claim (FAIL_IF_EXISTS) -> listing -> existing sample page -> existing usage
          -> fallback if needed (recent editors -> latest page edit -> key)
          -> holdout -> create -> marker done -> sample_page_created
```

Forge docs (scheduled trigger, fetched 2026-12-09): invocations are "distributed in batches evenly across the interval" and "Distribution is done by installations"; the handler gets `context.installContext` and `request.context.cloudId`; there is no event payload; a thrown error is not retried; the first run is about 5 minutes after deploy. The repo already relies on per-installation runs (`lite-macro-count-daily` reads `getAppContext().installationAri`). Apps may declare five scheduled triggers; the base manifest now has five, and each variant ships at most three.

Differences from the install trigger, all inside `runSamplePage`:

| Case | Install trigger | Backfill |
|---|---|---|
| App user sees no pages | Forge retry (up to 4), then `no_space` | Run the existing-sample and existing-usage guards, then look for a usable team space |
| No active space qualifies | `no_space` | Among current team spaces with broad read access and permission for the app to create pages, prefer the most distinct editors in the past 30 days (one qualifies). Then prefer the latest edit among pages already listed, regardless of age. Use space key order when no eligible space has a known edit, and to break exact ties. Write terminal `no_space` if no checked candidate qualifies. |
| Step fails | `InvocationError`, Forge retries | marker `retry_pending` with `attempts`; the next daily tick takes over; after `MAX_RETRIES` the marker is `failed` and `sample_page_skipped reason=failed` is sent |
| Marker `failed` | taken over by a later delivery | terminal |
| Flag off | `sample_page_skipped reason=flag_off` | nothing sent (it would be one event per site per day) |
| `distinct_id` | installer account | `installation:<installationId>` |
| Page footer | "created by the X app when it was installed on this site" | "created by the X app for this site" |

Events: `sample_page_created` and `sample_page_skipped` carry `trigger` = `installed` or `backfill`. No new event names.

## Pacing with the existing flag

`sample-page-enabled` is evaluated per site (`identifiers.installContext`). Backfill is on only when the rule that matched has "backfill" in its name (`BACKFILL_RULE_PATTERN`). So:

- The `Everyone` rule that turns the page on for new installs never starts a backfill. Deploying this code changes nothing until someone adds a backfill rule.
- One batch = one rule named e.g. `Backfill batch 1`, condition `installContext is any of` 20 site ARIs, placed **above** `Everyone`. The next batch appends 20 more ARIs (or adds `Backfill batch 2`).
- Sites to list: production installs with no usage evidence (table above), smallest risk first. Expected pages per batch of 20: about 10 (holdout), fewer if the CQL guard finds diagrams Mixpanel did not see.
- Watch between batches: `sample_page_created` / `sample_page_skipped` with `trigger=backfill`, `sample_page_removed`, and support tickets.

No new flag. Lite has no `sample-page-enabled` flag yet and is at the 10-flag limit, so turning on Lite (new installs or backfill) first needs one Lite flag freed; that is the owner's call and is not part of this change.

### Recover Diagramly batch 1

After the fixed version ships, the existing `Backfill batch 1` rule lets Diagramly's scheduled trigger reopen unversioned `no_space` markers once. The old markers do not record their trigger, so the rule limits recovery to that batch. The existing sample, usage, and holdout checks still apply. If a site still has no usable space, it receives a versioned terminal marker and a new `no_space` event. No flag edits, customer IDs in code, or manual KVS writes are needed.

## Cost

A site with a terminal marker: one KVS read per day, except for Diagramly's unversioned `no_space` markers, which also evaluate the flag. A site with no marker outside a backfill rule: one KVS read and one flag evaluation per day, no Confluence call, no event. A site in a batch runs the guards and space selection before writing a terminal marker.

Fallback reuses the existing page listing, including older pages in the last returned batch, without requesting more pages. It looks up at most 25 spaces from that activity by ID, then only if needed lists up to 50 current spaces by key. Across both lookups it checks permissions for at most five distinct team spaces.
