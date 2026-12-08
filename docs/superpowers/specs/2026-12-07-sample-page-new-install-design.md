# Sample page for newly installed sites — findings and design note (first slice)

**Date:** 2026-12-07 · **Item:** 212 · **Status:** owner decisions recorded 2026-12-07 (section "Decisions"); implemented in this PR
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
   3. any of our sample pages (label, or any variant's title in any status)? ── yes ─► skipped existing_sample_page
      diagrams of ANY of our three apps (content types, then macros)? ── yes ─► skipped existing_usage
   4. choose space (below) ── none eligible ─► marker skipped_no_space (terminal)
   5. draft → custom content ×N → publish → page property `sample-diagrams`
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
   - `GET /wiki/api/v2/spaces/{id}/permissions`: require a broad reader with read on the space: a **group** principal, or the **access class** `ALL_LICENSED_USERS` (how current sites grant team-space read; `ALL_PRODUCT_ADMINS` alone does not count). A space readable only by named users is treated as restricted.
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
| `sample_page_skipped` | same | reason (`existing_usage`, `no_space`, `failed`); for `existing_usage`: `existing_product` (`lite`, `full`, `diagramly`, `full_or_diagramly`) and `existing_via` (`content_type`, `macro`) |
| `sample_page_viewed` | frontend, when a macro renders on a page whose property `sample-diagrams` is set, once per user per page | page_id, variant |
| `sample_page_removed` | best-effort: page trashed/archived trigger (`avi:confluence:trashed:page`, `archived:page`) filtered by page id | page_id, status |
| "diagram created after the sample page" | no new event: funnel `sample_page_created` → `macro_create_succeeded` grouped by cloud_id | — |

`macro_viewed` cannot measure distinct viewers: it keeps a 10% user cohort in December 2026 (`src/lib/decemberEmergencySampling.js`). The new events get no entry in `EVENT_SAMPLE_RATES`, so they keep rate 1. Items 214 and 215 have no open PR yet (checked 2026-12-07); names will be aligned once they exist.

## Could not verify

- Whether `installed` fires on Connect→Forge migration (guarded, not proven).
- CQL/search fields for last modifier and the space permission shape (next step: OpenAPI + staging run).
- That `@forge/kvs` and `@forge/feature-flags` add no egress (next step: `forgex lint`).
- End-to-end fresh-install evidence needs an uninstall and reinstall on a throwaway site, not a shared staging site.

## Decisions (owner, 2026-12-07) and what the implementation does

| Topic | Decision | Implementation |
|---|---|---|
| Hard stop 2 | Passed without D1, with a second guard | Before creating: CQL for this variant's diagram content, then CQL `label = "sample-diagrams"`. Either hit gives a terminal `skipped` marker. The page gets that label (searchable) and the `sample-diagrams` property |
| Remaining gap | Accepted: a site that deleted every diagram and the sample page, then reinstalled, is treated as new | — |
| Footer | "we will not recreate it", not an absolute promise | "It is created once per site. If you delete it, we will not recreate it." |
| Lite flag | Not touched; Diagramly first | `sample-page-enabled` is read on every variant; it is created on Diagramly first. Lite inventory sent to the owner separately |
| Flag off at install | No backfill, no scheduled trigger | Event-only trigger; `sample_page_skipped` reason `flag_off`, no marker |
| Control group | 50/50 holdout among new sites | Forge percentage rules bucket by installContext, but a false `checkFlag` cannot be told apart from "flag off" (`getFlag` reasons: override, rule_match, default, disabled). So the split is a stable SHA-256 of installContext in code (`HOLDOUT_SHARE = 0.5`), applied after the guards so both arms are genuinely new sites; holdout writes a terminal marker and `sample_page_skipped` reason `holdout` |
| Events | `sample_page_created`, `_skipped` (reasons flag_off, existing_usage, existing_sample_page, holdout, no_space, failed), `_viewed`, `_removed` | All rate 1 (`OCTOBER_RETAINED_EVENTS`) |

## Evidence: installs on sites that already used the app (D1, 2026-10-22 to 2026-12-07)

27 `installed` events (Lite 17, Full 8, Diagramly 2). 5 hit a site that already had ZenUML diagrams:

| Install | Prior diagrams on site | Reading | Guard result |
|---|---|---|---|
| Lite, 2026-11-02 | 7 Lite since 2026-09-17 | Lite reinstall | existing_usage |
| Lite, 2026-11-12 | 211 Lite since 2026-01-23 | Lite reinstall | existing_usage |
| Full, 2026-11-03 | 211 Lite, 0 Full | Lite site adding Full | **not caught** (Full content only) |
| Full, 2026-11-05 | 90 Lite, 0 Full | Lite site adding Full | **not caught** |
| Full, 2026-12-01 | 314 Lite since 2023, 0 Full | Lite site adding Full | **not caught** |

No install event looked like a Connect→Forge migration that the guard would miss: every event on a site with history matches either a reinstall (caught) or a Lite site adding Full. Migration itself is not proven either way. **Recommendation: keep the flag off on Full**: 3 of its 8 recent installs were existing Lite sites, which are not new sites.

## Verified API shapes (Confluence OpenAPI v2, fetched 2026-12-07)

- `GET /pages`: `sort=-modified-date`, `limit` max 250; `PageBulk` has `spaceId` and `version.authorId` / `version.createdAt`.
- `GET /spaces`: `ids` comma-separated, max 250; `SpaceType` = global, collaboration, knowledge_base, personal, system, onboarding, xflow_sample_space; `SpaceStatus` = current, archived, trashed. Only the first three types are used.
- `GET /spaces/{id}/permissions`: `principal.type` user | group | role in the spec; live sites also return `access-class` (ids seen: `ALL_LICENSED_USERS`, `ALL_PRODUCT_ADMINS`); `operation.key` includes `read`, `targetType` space.
- `@forge/kvs` 2.1.4: `set(key, value, { keyPolicy: 'FAIL_IF_EXISTS' })`.
- Forge lint (`forgex lint -e staging --verbose`) on this manifest: "This deployment triggers a minor version upgrade"; no scope or egress change.

## Removal tracking cost

`sample-page-removed-trigger` subscribes to trashed/archived/deleted page events. Each invocation reads one KVS key and returns unless the page is the sample page. Two cost limits (owner, 2026-12-07, round 2):

- **Diagramly build only.** `scripts/forge-wizard.mjs` strips the removal trigger and function from Lite; Full and AsyncAPI get neither sample-page trigger. Decide on Lite after one week of Diagramly invocation counts.
- **Title filter before invocation.** The trigger has `filter.expression` comparing `event.content?.title` with the three fixed sample titles. Confluence page events carry `content.title`; a false filter drops the event before the function runs. Known gap: a renamed sample page no longer matches, so its removal is not tracked (no other effect; the KVS marker still blocks recreation). Labels are not in the event payload, so the filter cannot use the label.

## Decisions, round 2 (owner, 2026-12-07)

| Topic | Decision | Implementation |
|---|---|---|
| Holdout split | Code-side SHA-256 accepted | `HOLDOUT_SALT = 'zenuml-sample-page-holdout-2026-12'`; holdout when `sha256(salt + ":" + installContext)[0] < 128`. Changing the salt reshuffles every site |
| Group property | Both arms carry `group` | `sample_page_created` / `_removed`: `group: treatment`; `sample_page_skipped` reason holdout: `group: holdout` |
| Full | Not enabled in this slice | Full build strips both triggers and functions (not a flag-off) |
| Removal tracking | Keep, Diagramly only, cheaper | See "Removal tracking cost" |
| Flag slots | Diagramly: retire `plantuml-local-renderer-enabled`; Lite: retire `ai-chat-repair-enabled` | Neither is read by code on main. Rules copied into the PR body before deletion. Lite `sample-page-enabled` is created only after Diagramly is verified |

## End-to-end run on the owner's dev site (Diagramly development environment, 2026-12-07)

Two editors (admin and member) each last-edited one page in a team space; the onboarding space, which had 1000+ recent automated pages, is excluded by type. `SAMPLE_PAGE_HOLDOUT=off` was set on the development environment because the site hashes into the holdout arm.

| # | Scenario | Result (Forge logs) |
|---|---|---|
| 1 | First install | `sample_page_created`, group treatment, space OVNT, editors_30d 2; page by the app, label + property, 4 macros render for the member |
| 2 | Uninstall + reinstall while the page exists | `sample_page_skipped` reason `existing_usage`; no second page (since 2026-12-08 the sample-page check runs first, so this reads `existing_sample_page`) |
| 3 | Trash the sample page / trash an unrelated page | sample page: `sample_page_removed` (trashed, days 0); unrelated page: no invocation (title filter) |
| 4 | Uninstall + reinstall after the page is in the trash | first build: page **recreated** (CQL skips trashed content). Fixed: exact-title lookup on v2 pages with status current, archived, trashed. Rerun: `sample_page_skipped` reason `existing_sample_page` |

Two defects found only on the live site and fixed test-first:

- Team-space read is granted through the `access-class` principal `ALL_LICENSED_USERS`, not a group, on 7 of 8 spaces; the group-only check would have skipped every such site with `no_space`.
- Trashed sample pages were invisible to the guard (row 4). A purged page, or a renamed one, is still not seen; that remains the accepted gap.

Payload facts: the install event carries `id, context, installerAccountId, app, environment, eventType, selfGenerated, permissions`; the context carries `principal, installContext, installation, workspaceId`. The trigger ran ~100 s after `forge install` returned.

## Sites that already use another of our apps (2026-12-08)

Rule (owner): a site that already has diagrams from any of our three Confluence apps (Full, Lite, Diagramly), or a sample page from any of them in any status, is not a new site and gets no page. The first build searched only the installing app's own content types and its own sample-page title, so a Diagramly install on a site full of Lite diagrams created a page (lite-dev, page 148176906).

Probe, Diagramly development via tunnel on lite-dev, `asApp`, positive control `type = page` 4,067:

| Query | Lite (installed, has diagrams) | Full (not installed) | Diagramly (self, none) |
|---|---|---|---|
| CQL `type = "ac:…"` | 200, 1,202 sequence / 32 graph | 400 `Unsupported value for type` | 200, 0 |
| v2 `custom-content?type=` | 200, results | 400 `Invalid content type` | 200, 0 |
| CQL `macro = "…"` | 200, 1,805 / 1,141 / 628 | 200, 0 | 200, 0 |

So one app can search another app's custom content, a type list that names an uninstalled app fails as a whole, and macro search works for any key. All our diagram types are Connect-migrated (`migratedFromConnect: true`), so there is no separate Forge-native type to search.

Guard, in order (`findExistingUsage` in `src/sample-page.js`, data in `USAGE_PRODUCTS`):

1. Sample page: label `sample-diagrams`, then the exact title of every variant's page with status current, archived, trashed. Runs first, so another app's sample page reports `existing_sample_page`, not usage.
2. Content types per product (Lite, Full, Diagramly), one CQL each; a 400 means that app is not installed and is not an error.
3. Macros per product by distinctive key (`-lite` keys, `zenuml-sequence-macro`, `gpt-diagram-macro`), which also finds diagrams of an app that was uninstalled; then the keys Full and Diagramly share (`zenuml-graph-macro`, `zenuml-embed-macro`) as `full_or_diagramly`. The unsuffixed `zenuml-openapi-macro` is not searched: the AsyncAPI app declares it too.

The skip event carries `existing_product` and `existing_via`, so these sites can be counted.

The holdout hashes `installContext`. Its value is the site ARI, `ari:cloud:confluence::site/<cloudId>`, with no app part (Diagramly development on lite-dev logged that value), and Forge documents it as "the ARI identifying the cloud or Atlassian app context of this component installation"; the installation itself has a separate id (`installation.ari.installationId`, the event `id`). The value names the site, not the app, so every app on one site hashes to the same arm. Not yet compared: a Lite log line from the same site.

