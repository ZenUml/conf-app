# ADR-0013 release 3 — Lite production, flag ON (rollout step 2)

- **Change:** Developer Console, app ZenUML Mermaid & Sequence Diagrams Lite (`8ad26115-…`), flag `local-first-sync-enabled`, rule `Everyone`: production chip ON, then Update. Account: support@zenuml.com (checked in the account menu before the change). Forge API history: `2026-12-09T07:15:12.399Z` UPDATED, "'Everyone' applied environments changed from development, staging to development, staging, production". After a reload all three chips show ✓. Screens: [console/](console/).
- **Owner decision:** 2026-12-09 ~07:10 UTC, open Lite for all sites now; overrides the 8-hour rule after `v2026.12.091207-lite` (published 2026-12-09 02:40 UTC).
- **Build in production:** `v2026.12.091207-lite` (`08077fc91`, contains `a2227ab` = #1496, sync events sent before the commit).
- **Site:** zenuml.atlassian.net (our internal site; Lite production install, also Full and Diagramly), space ZS, author support@zenuml.com, headless Playwright. The macro was picked by "Diagram (Mermaid, PlantUML & ZenUML) Lite".
- **Override:** `localStorage['zenuml.localFirstSync']` reads `"on"` in the macro iframes of this browser profile (left from earlier staging work). The code honours it only in development and staging (`src/apis/aiTitleFeatureFlag.ts`, `readLocalFirstSyncFlag`); on this production install it is ignored, so the real flag decided.
- **Forcing:** request override of `docs/adr/0013-assets/forced-failure-recording.md`, script [`../scripts/rec6.mjs`](../scripts/rec6.mjs) (`rec5.mjs` + `PROFILE_DIR`, `VIEW_WAIT_MS`, request logging).

| Run (UTC) | What happened | Evidence |
|---|---|---|
| 07:17–07:18 forced failure (page 1) | 4 create POSTs + probes answered 404; editor **closed** (07:18:26); cloud icon `not_synced`, tooltip "Not synced yet / This diagram is saved in this browser. Will retry later." in the page editor and the published view; config `{draftKey}` only | [MP4](prod-lite-forced-fail-close-icon.mp4), [log](logs/create-fail.log), `shots/fail-*` |
| 07:41–07:48 forced failure → background save, one browser process (page 2) | editor closed after the silent retries (07:42:14); icon `not_synced`; after the 5-minute window, forcing off: icon `Syncing…`, create POST passed (07:48:17), icon gone, local copy cleared | [MP4](prod-lite-forced-fail-close-sync.mp4) (the 5-minute wait is played at 40×), [log](logs/flow.log), `shots/flow-*` |
| 07:49 author view of page 1, no override | background create POST passed; icon gone | [log](logs/view-sync-first-page.log) |
| 07:51 cleanup | both pages trashed and purged, GET 404 after | [log](logs/cleanup.log) |

Confluence after sync: page 1 holds custom content `3218997289` (created 07:49:20), page 2 holds `3218997287` (created 07:48:18), both titled "Checkout sequence".

**Mixpanel** (Raw Export, `client_domain = zenuml`, deduplicated by `$insert_id`; 12 raw rows, 12 unique): [sync-events-zenuml-2026-12-09.tsv](mixpanel/sync-events-zenuml-2026-12-09.tsv). Both forced Publishes delivered `diagram_sync_deferred` (07:18:26, 07:42:14), and both ended with `diagram_sync_succeeded`, `sync_outcome = created` (07:48:18, 07:49:20).

**Harness note.** Between 07:24 and 07:40 three author views of page 1 neither showed the icon nor synced. Another agent's browser was running on the same `~/.agent-browser/profiles/atlassian` user-data-dir at that time (Chrome 156 process started 07:35 UTC; Mixpanel shows the same account viewing another page at 07:35–07:36). The page-2 run therefore used a private copy of the profile, and the first page's copy was found intact in that copy and synced at 07:49. The shared profile itself may still hold the copy `dk:b0bff576…` for the purged page 1; its sync attempts would fail with 404 and appear only as internal events.
