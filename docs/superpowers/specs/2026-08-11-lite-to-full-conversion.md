# Lite → Full macro conversion — phase 1 (vendor-operated queue)

**Date:** 2026-08-11 · **Branch:** `feat/lite-to-full-conversion`

## Problem

Lite and Full are separate Forge apps with distinct macro keys (`zenuml-*-macro-lite` vs
`zenuml-*-macro`) and app-namespaced custom-content types. Installing Full next to Lite migrates
nothing: every existing page keeps rendering through Lite, so a Full evaluation on a Lite-heavy
site runs to expiry without the customer ever seeing Full render their content. First observed
live on a 152-seat tenant whose Full evaluation had zero renders 20h after install while their
191 Lite macros stayed Lite (2026-08-11 investigation; see the per-tenant Usage Mixpanel board 11447488).

Eleven active tenants hold Full + Lite on the same site today; every future Lite→Full conversion
walks through this same gap.

## Decision

Build the conversion as a **vendor-operated queue** first (phase 1, this branch). A per-macro
"Convert to Full" button (phase 2) and a space-level self-serve batch page (phase 3) reuse the
same conversion core; phase 1 ships no customer-visible UI.

**Boundary: a job is only enqueued for a migration the customer explicitly requested** (email
reply, JSM ticket). The enqueue script requires `--request-source`. Vendor-initiated page edits
without a customer request are out, both on Partner-Agreement grounds (§8.4(b) "necessary for
providing the functionality") and on trust grounds (app-attributed bulk edits in a tenant's page
history must never be a surprise).

## Architecture

```
tools/lite2full/enqueue.py            vendor admin, local. wrangler d1 insert -> ConversionJob
        │
        ▼
ConversionJob (D1, migration 0016)    queued → claimed → done | failed
        ▲ claim/report
        │
functions/conversion/{claim,report}.ts          FIT-authed (middleware), Full-app-only allowlist
        ▲ invokeRemote (FIT carries install identity)
        │
src/lite-full-conversion.ts           Full app scheduledTrigger (hourly)
        │ api.asApp().requestConfluence()
        ▼
Confluence: read page ADF → create Full custom content → rewrite extension nodes → PUT page
```

Token model: same as `macro-count-snapshot.ts` — the scheduled function holds `api.asApp()` for
Confluence and `invokeRemote` for our backend; the backend never mints tokens and identifies the
tenant from the FIT, never from the request body.

Diagram bodies are read from Confluence by the Full app, at their current version (changed
2026-12-23; before, they came from the D1 mirror). An app can read another app's custom content on
the same site: measured `asApp` for the list endpoint
([probe, 2026-12-08](2026-12-07-sample-page-new-install-design.md)), and by id as the signed-in user
from inside a Full iframe on 2026-12-23. By id with `asApp` is not measured yet. The mirror is best
effort, so it could be missing or behind.

## ADF rewrite (verified against a live capture)

Captured 2026-08-11 from lite-stg page 99876891 (`scratchpad/lite-page-adf.json` of the session;
reproduced in the unit-test fixture). A Forge macro is:

```json
{ "type": "extension",
  "attrs": {
    "extensionType": "com.atlassian.ecosystem",
    "extensionKey": "<appId>/<envId>/static/<macroKey>",
    "text": "<macro title>",
    "parameters": {
      "guestParams": { "customContentId": "99745817", "updatedAt": "…" },
      "forgeEnvironment": "STAGING",
      "localId": "<uuid>",
      "extensionId": "ari:cloud:ecosystem::extension/<appId>/<envId>/static/<macroKey>",
      "extensionTitle": "<macro title>" },
    "localId": "<uuid>" } }
```

Rewrite per node, everything else byte-preserved:

| Field | New value |
|---|---|
| `extensionKey` / `parameters.extensionId` | own `getAppContext()` appId + environmentId, macro key with `-lite` stripped |
| `parameters.guestParams.customContentId` | the freshly created Full custom content id |
| `text` / `parameters.extensionTitle` | Full macro title |
| `parameters.forgeEnvironment` | own environment |
| `localId` (both) | **preserved** (survives page copy; treat as identity) |
| `embeddedMacroContext` | preserved as-is |

Macro-key mapping is suffix-strip only (`zenuml-sequence-macro-lite` → `zenuml-sequence-macro`,
same for openapi/graph/embed). Custom-content types:
`ac:com.zenuml.confluence-addon-lite:zenuml-content-{sequence,graph}` →
`ac:com.zenuml.confluence-addon:…`.

**v1 scope:** sequence, mermaid, plantuml (all under `zenuml-content-sequence`), openapi, graph.
**Skipped in v1:** embed macros (they reference other diagrams' ids and need an old→new mapping
table built AFTER all referenced content is converted) and unknown keys. Skips are counted and
emitted (`macro_convert_macro_skipped` with `convert_skip_reason`) — that count is the phase-2
demand signal. Graph DrawIO preview attachments are page-scoped and survive the key swap
(assert in staging spot-check, not re-verified in code).

## Safety properties

- Page update goes through the normal version mechanism: one version bump per page, rollback =
  restore previous version.
- The job keeps one record per page in `ConversionJob.pageResults`: page id, outcome, version before
  and version after; no title or content. `enqueue.py pages --job <id>` prints it. A `pagesFailed`
  page can still have been published when the answer got lost: compare its version with the record.
- `dryRun` jobs make the same plan as a real job, stop before the first write, and report the same
  counts.
- A space job lists its pages on the first tick and stores that list on the job. Every later tick
  takes the next slice, so each page is processed and counted once. Pages created after that are not
  included; run the job again for them. The list holds only what search returns to the
  app; content it cannot see is not counted.
- A job with a failed page in any batch ends as `failed` (`pages_failed`). Running it again converts
  only what is left.
- Idempotence: a page whose ZenUML extension nodes are already Full-keyed contributes zero
  rewrites. Each copy stores `liteSource: { contentId, version }` in its body, and a retry reuses a
  copy on the page whose body is identical, so a failed attempt is not duplicated.
- Unpublished edits: a page whose draft differs from the published page in title or parsed body (JSON
  key order is ignored, and so is one empty paragraph added at the end of the draft) is skipped and counted, checked before the first write and again just before
  publishing. The gap between that last check and the publish cannot be closed; agree a no-edit window
  with the customer.
- Archived or deleted pages: a page that is not `current` is skipped and counted, checked when its
  turn comes and again just before publishing. Measured 2026-12-23 as a signed-in user: an archived
  page reads as 200 `archived` and refuses the update with 404; a deleted page answers 404 to both.
  A page the app may not read also answers 404 and lands in the same count.
- Pages that leave the space: a space job lists its pages once and works for one hour per 25 pages. A
  listed page that is in another space when its turn comes, or just before publishing, is skipped and
  counted. Each tick looks the space id up from the job's space key.
- The claim endpoint only hands a job to the Full app (`appId` allowlist from the verified FIT)
  and only for the FIT's own `cloudId`.
- Lite custom content is left untouched (no deletes in v1) — orphaned Lite rows are cleanup for
  a later phase, after conversions are proven stable.

## Who made a converted diagram

Confluence files every copy under the Full app. The custom content create API takes no author or
creation date: measured 2026-12-29 on the internal site, both fields are accepted and ignored. So the
copy's `liteSource` also records the Lite original's `authorId`, `createdAt`, `versionAuthorId` and
`versionCreatedAt`, and the viewer's author line reads them. A diagram created from a converted one
drops `liteSource`. An edit, a rename or a version restore on Full keeps it, so the line then reads
"Created by <Lite maker> · Last updated by <Full editor>".

| Case | What happens |
|---|---|
| An attempt before this record existed made a copy, then failed before publishing; the job runs again | The old copy has no author, so its body does not match and one new copy is made. The page shows the new one; the old one stays unused. Reusing it would show the app as the author. Later retries reuse the new copy |
| A converted page is copied in Confluence | The copied page shows the same diagram, so the same Lite maker. Editing it there makes a new diagram, credited to that editor |

Still showing the app: the first row of version history (a note under it names the maker), and anything that reads the author from
Confluence, including the backend's view counting. Copies made before this have no record.

Not taken: Forge user impersonation (`api.asUser(accountId)`) would make the person the real author,
but needs new impersonation scopes, admin consent, and an author who still has access.

## Tell the customer before migrating

Get the customer's agreement to these before a job is queued; the report cannot show them.

| After the migration | Example |
|---|---|
| An embedded diagram keeps showing the old picture | Page A's diagram moves to Full; page B embeds it with the Lite Embed macro. Someone edits it on page A. A shows the new picture, B keeps the old one, with no warning |
| One diagram used on several pages becomes one copy per page | Pages A and B use the same Lite diagram. Each gets its own Full copy. An edit on A no longer reaches B |

The job report counts Embed macros (`macrosSkippedEmbed`) on the pages it visits; it does not say which
diagrams they show.

## Verification plan

Unit: ADF walk/rewrite pure functions against the captured fixture (`src/lite-full-conversion.spec.ts`).
Staging: enqueue a dry-run for a lite-stg-authored page copied to a dual-app test site, then a
real run; spot-check renders + page history + graph attachment. The `asApp` page-PUT and the
custom-content POST shape are the two remaining live-unverified steps and gate any production job.

## Events

Registered first (commit 1): `macro_convert_job_enqueued / job_claimed / page_succeeded /
page_failed / macro_skipped / job_completed`, properties `convert_*` in
`src/utils/analytics/types.ts`. Emitted by the backend report/claim handlers, not the browser.
