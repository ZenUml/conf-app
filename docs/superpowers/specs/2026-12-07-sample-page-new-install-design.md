# Sample page for newly installed sites — findings and design note (first slice)

**Date:** 2026-12-07 · **Item:** 212 · **Status:** design note, awaiting owner answers before feature code
**Builds on:** [2026-05-18 Diagramly demo pages](2026-05-18-diagramly-demo-pages-design.md) (`src/createDemoPage.js`, `src/demoPageContent.js`)

## Goal

A site that newly installs the app gets exactly one sample page, created `asApp`, in its most active space, so people other than the installer meet a working diagram they can copy.

## What exists today

| Piece | Where | Shipped in |
|---|---|---|
| `processDemoPageForSpace`: draft page, one custom-content per macro, publish ADF, page property tag, KV marker (`creating` then `done`, terminal) | `src/createDemoPage.js` | Diagramly only |
| Static content (4 macros, Diagramly content type and macro keys hardcoded) | `src/demoPageContent.js` | Diagramly only |
| Admin button + resolver `createDemoPage` (site-admin gated, per-space enrollment) | `src/components/Admin/CreateDemoPage.vue`, manifest `diagramly-admin-create-demo-page` | Diagramly only |
| Hourly `diagramly-demo-page-pipeline` (enrollment scan) | manifest `scheduledTrigger` | Diagramly only; Lite and Full strip it (`scripts/forge-wizard.mjs` lines 99–101, 201) |
| Install event | `remote-installed-trigger` → Cloudflare `functions/forge-installed.ts` (D1 upsert, `app_installed` Mixpanel event) | All variants |

Reuse: the page-building steps of `processDemoPageForSpace` (draft, custom content, publish, tag) and the content builder, made variant-aware. Not reused: per-space enrollment, the admin button, the hourly scan.

## Hard stop 1 — scopes: **no new scope needed**

The scope block (`manifest.yml` lines 74–155) is the same for every variant, no build strips scopes, and its last content change was 2026-05-03 (later commits touched comments only). Lite and Full production releases (latest `v2026.12.061816-*`) therefore already hold every scope below.

| Call | Scope used | Present |
|---|---|---|
| CQL search (`/wiki/rest/api/search`) | `search:confluence` / `read:content-details:confluence` | yes |
| `GET /wiki/api/v2/spaces`, `/spaces/{id}/permissions` | `read:space:confluence` | yes |
| Draft, custom content, publish | `write:page:confluence`, `write:custom-content:confluence` | yes |
| Page property tag | `write:content.property:confluence` | yes |
| KV marker | `storage:app` | yes |

Still to confirm at build time: adding `@forge/kvs` and `@forge/feature-flags` must not add egress or permissions. Gate: `./scripts/forgex lint -e staging --verbose` before the PR leaves draft.

## Hard stop 2 — install signal: **upgrade is distinguishable; reinstall and Connect migration are not proven**

From the Forge lifecycle docs (fetched 2026-12-07):

| Event | Fires when (doc text) | Installer field |
|---|---|---|
| `avi:forge:installed:app` | "sent when an app has been installed on a site" | `installerAccountId?` (optional) |
| `avi:forge:upgraded:app` | "upgraded to a new major version. This event is not sent for minor or patch version upgrades" | `upgraderAccountId?` |

- Upgrade vs install: separate event names, so an upgrade never reaches the installed handler. `functions/service/appInstalledAnalytics.ts` already relies on this.
- **Reinstall:** the hosted-storage page says "If an app is reinstalled, it is treated as a new installation", and KV data "from the previous installation is not automatically restored". So a reinstall fires `installed` with an empty KV: a KV marker alone would allow a second page.
- **Connect→Forge migration:** the docs do not say whether `installed` fires. Our production apps are Forge-only already, but this is unverified.
- The docs also warn the installed event "may be sent before the app is granted the permissions needed to call certain APIs using `.asApp()`", and show a handler retry of "up to 4 times" via `InvocationError`.

**Guard that closes both gaps (proposed):** before creating, one `asApp` CQL search for any existing custom content of this variant's diagram type on the site (`limit=1`). Any hit means the site already used the app (reinstall, migration, or a sample page that survived), so the installation gets a terminal `skipped_existing_usage` marker and no page. Remaining gap: a site that deleted every diagram and the sample page, then reinstalled, would get one new page.

## Proposed flow

```
avi:forge:installed:app ──► samplePageInstalledFn (Forge function trigger, new; Lite/Full/Diagramly)
   1. flag `sample-page-enabled` for installContext? ── off ─► return (no marker)
   2. kvs.set('sample-page:site', {state:'claimed', attempt, at}, {keyPolicy:'FAIL_IF_EXISTS'})
        └─ exists ─► read it: done / skipped_* ─► return; claimed+fresh ─► return
   3. existing app custom content on site? ── yes ─► marker skipped_existing_usage (terminal)
   4. choose space (below) ── none eligible ─► marker skipped_no_space (terminal)
   5. draft → custom content ×N → publish → page property `zenuml-sample-page`
   6. marker done {pageId, spaceKey, createdAt} (terminal) + server event
   on 401/403/429/5xx: delete the claim, throw InvocationError(retryAfter) ─► Forge retries ≤4
   after the last retry: marker failed {attempts} (NOT terminal; nothing re-runs it automatically)
```

- **One per site, concurrent triggers:** `@forge/kvs` `set(..., { keyPolicy: 'FAIL_IF_EXISTS' })` is an atomic claim (checked in `@forge/kvs` 2.1.4 typings). The existing `createDemoPage.js` uses `storage.get` then `set`, which has no CAS; the new path does not.
- **Deleted or archived page:** the marker stays `done`; the handler never checks the page, so nothing is recreated.
- **Idle cost: zero.** No scheduled trigger is added. Retries are Forge's own (≤4).
- **Cost per new install:** 1 flag evaluation, 2–3 KV writes, 0–1 KV reads, about 4–8 read calls (CQL usage check, up to 4 activity search pages, 1–3 space and permission lookups) and 7 write calls (draft, 4 custom content, publish, property). Lite new installs ran ~1.6 a week in Nov 2026.

## Most active space

Proposal (cheapest reliable `asApp` method):

1. CQL `type in (page, blogpost) and lastmodified >= "<today-30d>"` via `/wiki/rest/api/search`, up to 4 pages of 250, newest first.
2. Count distinct last-modifier accountIds per space key.
3. Walk candidates by count (ties: more pages), at most 3:
   - `GET /wiki/api/v2/spaces?keys=K`: require `type` global (or onboarding/collaboration if that is what new sites have) and `status=current`; skip `personal`.
   - `GET /wiki/api/v2/spaces/{id}/permissions`: require at least one **group** principal with read on the space. A space readable only by named users is treated as restricted.
   - Require ≥2 distinct editors.
4. No candidate passes: no page, terminal `skipped_no_space`.

Limits (to state in the PR): counts the last modifier per page, not every editor; samples at most 1,000 recent pages; sees only content the app user can see; "group has read" does not prove the group is the site's default users group.

Not verified yet (docs pages render client-side; next step is the OpenAPI JSON plus a live `asApp` run on staging): whether search results expose the last modifier (`expand=content.version` with `version.by`), the exact `lastmodified` date syntax, the v2 space `type` values, and the permissions response shape.

## Content and variants

| Variant | Stripped today | Change |
|---|---|---|
| Diagramly | nothing (keeps demo modules) | add `samplePageInstalledFn` + trigger; reuse content as-is |
| Lite | `createDemoPage*`, admin page, hourly pipeline | keep those stripped; ship the new function + trigger |
| Full | same as Lite | same as Lite |
| AsyncAPI | all functions/triggers of this kind | strip the new modules too |

`demoPageContent.js` hardcodes Diagramly's content type (`ac:gptdock-confluence:gpt-custom-content-key`) and macro keys. Build env is not in the function runtime, so the variant is resolved at runtime from `getAppContext().appAri.appId` (same app-ID map the backend uses in `productTypeForAppId`), giving per-variant content type (`ac:com.zenuml.confluence-addon[-lite]:zenuml-content-sequence`…) and macro keys (`…-lite` suffix on Lite). Each macro must exist in that variant's manifest; checked by a unit test.

Footer text (static): "This sample page was created by the <app> app when it was installed on this site, so your team can see a working diagram and copy it. It is created once. If you delete it, it will not be created again."

Release order: Diagramly first, then Lite, then Full, per the release procedure; the flag stays off in production until the owner turns it on.

## Rollout gate

Forge feature flag `sample-page-enabled`, ID type `installContext`, default false, production off; per-site allowlist by `installContext is any of`.

- **Lite is at 10/10 flags** (memory, Console read 2026-11-29). Creating this flag on Lite needs one retirement first; I will not pick which one.
- With an event-only trigger, a site that installs while the flag is off never gets a page. The allowlist is useful for test sites only.

## Analytics (proposed names; owner confirms, then Adaline is told)

| Event | Emitted by | Key properties |
|---|---|---|
| `sample_page_created` | Forge function → remote → Mixpanel (server) | cloud_id, space_key, variant, page_id, editors_30d |
| `sample_page_skipped` | same | reason (`existing_usage`, `no_space`, `failed`) |
| `sample_page_viewed` | frontend, when a macro renders on a page whose property `zenuml-sample-page` is set, once per user per page | page_id, variant |
| `sample_page_removed` | best-effort: page trashed/archived trigger (`avi:confluence:trashed:page`, `archived:page`) filtered by page id | page_id, status |
| "diagram created after the sample page" | no new event: funnel `sample_page_created` → `macro_create_succeeded` grouped by cloud_id | — |

`macro_viewed` cannot measure distinct viewers: it keeps a 10% user cohort in December 2026 (`src/lib/decemberEmergencySampling.js`). The new events get no entry in `EVENT_SAMPLE_RATES`, so they keep rate 1. Items 214 and 215 have no open PR yet (checked 2026-12-07); names will be aligned once they exist.

## Could not verify

- Whether `installed` fires on Connect→Forge migration (guarded, not proven).
- CQL/search fields for last modifier and the space permission shape (next step: OpenAPI + staging run).
- That `@forge/kvs` and `@forge/feature-flags` add no egress (next step: `forgex lint`).
- End-to-end fresh-install evidence needs an uninstall and reinstall on a throwaway site, not a shared staging site.
