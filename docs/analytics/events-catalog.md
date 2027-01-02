# Analytics Events Catalog

Complete reference for every Mixpanel event emitted by the conf-app frontend and backend. For storage locations, `clientDomain` format, and query patterns see [reference.md](reference.md).

---

## Common properties

All events are enriched automatically by `trackAnalyticsEvent.ts`. Call sites only need to pass the properties marked **required**.

| Property | Type | Source |
|---|---|---|
| `feature_area` | `"macro" \| "ai" \| "upgrade" \| "content" \| "confluence" \| "feedback" \| "system"` | **Required at call site** |
| `surface` | `"viewer" \| "editor" \| "modal" \| "page_banner" \| "dashboard" \| "route" \| "forge_trigger"` | **Required at call site** |
| `client_domain` | string | Auto: `getClientDomain()` (subdomain only, no `.atlassian.net`) |
| `user_account_id` | string | Auto: `window.globals.apWrapper.currentUser.atlassianAccountId` |
| `product_type` | `"lite" \| "full" \| "diagramly"` | Auto: build-time `PRODUCT_TYPE` env var |
| `environment_type` | string | Auto: `forgeGlobal.forgeContext.environmentType` |
| `confluence_space` | string | Auto: `getSpaceKey()` from Forge context URL params |
| `macro_uuid` | string | Auto: `forgeGlobal.forgeContext.localId` (Forge) or `apWrapper.getMacroData().uuid` (Connect legacy) |
| `page_id` | string | Auto: `forgeGlobal.forgeContext.extension.content.id` |
| `content_id` / `custom_content_id` | string | Auto: `extension.config.customContentId` or `extension.modal.customContentId` |
| `attachment_name` | string | Auto: derived as `zenuml-{customContentId}.png` |
| `app_version` | string | Auto: build-time `VITE_APP_VERSION` env var |
| `app_commit` | string | Auto: build-time `VITE_APP_COMMIT` env var |
| `is_demo_page` | boolean | Auto on `macro_*` events: Confluence page property `diagramly-demo-page` lookup (cached per page) |

## Published macro version history

These events run at full rate after a user opens **More → Version history** or follows a version link. The existing sampled `click` with `event_label=show_content_versions` measures entry clicks. Use `version_history_opened` as the denominator for actions inside the dialog.

| Event | When it fires |
|---|---|
| `version_history_opened` | Once per dialog when the current revision and first list page have loaded. Reloads after a successful open do not count again. |
| `version_history_selected` | A user-selected revision becomes the active preview, including a return to the current revision. Failed and superseded reads are excluded. |
| `version_history_mode_changed` | A user switches previews, toggles View changes or compares two selected revisions. `previous_version_history_mode` and `version_history_mode` show the transition. Automatic fallback to Code when no earlier revision exists is excluded. |
| `version_history_code_copied` | Copy code succeeds for the active preview. |
| `version_restore_succeeded` | Confluence confirms the new revision for Restore. |
| `version_restore_failed` | Restore or Undo fails. `failure_reason` is `changed`, `denied` or `unknown`. |
| `version_restore_undone` | Confluence confirms the new revision for Undo. |

`feature_area=macro`. The originating `surface` is `viewer` for the inline entry and `fullscreen` for the fullscreen entry. Both include `macro_type`, `custom_content_id`, the selected or target `version_number`, the latest saved `latest_version_number` and `is_historical`. The preview mode is `diagram`, `code` or `diff` and is omitted for Undo. In a code comparison, `comparison_from_version` is the earlier revision, `version_number` the later revision, and `version_comparison_type` is `previous` for View changes or `custom` for Compare versions. No diagram text, titles, restore comments, revision author details or exception messages are included in these properties.

For restore success rate, filter write outcomes to `restore_action=restore` and divide successes by successes plus failures. Use `restore_action=undo` for Undo outcomes. Successful writes carry `saved_version_number`. A subsequent viewer refresh failure does not change the write outcome.

## Document diff single-change restore

### `diff_change_undone` / `diff_change_reapplied` / `diff_change_restore_failed`

Undo and Redo each emit one event on success. Redo uses `diff_change_reapplied` and `diff_action=reapply` for continuity with existing reports. A failed restore emits one failure event. These are full-rate events. Hover and repeated clicks while an operation is pending emit no events.

| Property | Notes |
|---|---|
| `diff_review_type` | DSL/OpenAPI review type or `properties` |
| `diff_action` | `undo` or `reapply` |
| `diff_change_kind` | `addition` / `removal` / `replacement` / `property` |
| `diff_change_index` | 1-based position of the change in the review |
| `diff_change_count` | Total changes in the review |
| `diff_remaining_count` | Successful restore only; include when reliably known |
| `diff_failure_kind` | Failed restore only; reuse the registered restore failure classification |
| `diff_close_source` | `undo` when a successful undo closes review |

These events leave `diff_discarded` as the journey-level signal for successful bulk discard. Do not collect source text, titles, or property values. The [DiffViewer board](https://mixpanel.com/project/3373228/view/3879592/app/boards#id=11703749) separates external production usage from development checks.

---

## December 2026 emergency sampling

**Boundary:** from the production release of PR #1401 (on or after 2026-12-04; each send path takes effect when its own deploy goes live) to `2027-01-01T00:00Z`. Code: `src/lib/decemberEmergencySampling.js`, window `isDecemberEmergencyBudgetActive()` in `src/lib/octoberBudgetWindow.js`. No remote switch; after the window the earlier rates return without a deploy. Goal: the whole Mixpanel project at about 20k events a day.

Each rate multiplies the rate the event already had. Every kept event carries its final keep probability as `sample_rate`. Error and failure events are never sampled.

| Event | Selection | Final `sample_rate` | Send paths |
|---|---|---|---|
| `macro_viewed` | stable 10% user cohort, after the per-day dedupe, **only from the #1401 release until the release that removed it** (owner ruling 2026-12-04: macro_viewed takes no sampling beyond its per-day dedupe) | in that span: first view `0.1`, repeat `0.01`; after it: first view none, repeat `0.01` | browser (`trackRenderTime.ts`) |
| `page_editor_opened` | the same user cohort, after the 30-day dedupe | `0.1` | browser (`pageEditorOpened.ts`) |
| `title_draft_requested` | `pending` / `no_diagram` 1% (was 10%); `ready` unchanged | `0.01`; `ready` none | browser (`titleDraft/offer.ts`) |
| `agent_link_mcp_button_shown` | `toolbar` / `more_menu` 10% after the daily dedupe; promo placements unchanged | `0.1`; promo none | browser (`GenericViewer.vue`) |
| `macro_icon_requested` | 10% | `0.1` | Pages function (`functions/macro-icon/[name].ts`) |
| `png_export_state_changed` | 10% of current | browser `0.01`, Forge export `0.01`, Pages function `0.1` | browser (`model/Attachment.ts`), Forge function (`src/export.js`), Pages function (`functions/forge-upload-attachment.ts`) |
| `diagram_audience_registration_succeeded` (also `related_diagrams_lookup_succeeded` and `related_token_indicators_shown` until their removal on 2026-12-09) | 10% of current | `0.01` | browser |
| `license_notice_shown` | not sampled; once per user x site x UTC day (see its entry) | none; `coverage_unit: "user_site_utc_day"` | browser |

**Stable user cohort.** A user is in the cohort when `userSampleBucket(accountId) < 0.1` (FNV-1a plus murmur3 finalizer over the Atlassian account id). Only the account id enters the decision: the same user is in or out for every macro, event, site, day and experiment arm. A viewer with no account id is sampled per occurrence at 10%. Python port for analysis: `.claude/skills/mixpanel/scripts/user_cohort.py`, checked against the same golden vectors (`tests/unit/fixtures/user-cohort-vectors.json`).

**Rules for reports and scripts that span the boundary:**

- Totals: weight each event by `1 / sample_rate` (helper `sampling_boundary.weight()`). Raw row counts drop about 10x (or 100x for the 0.01 rows) at the boundary.
- Exact user counts and per-macro coverage after the boundary are **not comparable** with before. For `macro_viewed` and `page_editor_opened` only 10% of users report, so distinct users, distinct macros viewed, "first view" dates and per-site activity are lower bounds; a small site can show zero viewers. Multiply cohort user counts by 10 only as an estimate.
- Experiment arms (insert hint): both arms use the same cohort, so they share one denominator. Restrict any unsampled event joined with `page_editor_opened` or `macro_viewed` (for example `insert_hint_*`, `macro_create_succeeded`) to cohort users with `user_cohort.in_cohort(user_account_id)`.
- Tell new data from old by date plus `sample_rate` and `app_version`; `license_notice_shown` also carries `dedupe_version: 2`.

Scripts updated for this boundary: `client-health/health_score.py` (weighted volumes), `client-health/editor_share.py`, `paywall/paywall_queries.py` (`ab-metrics`), `detect-bypassers`, `macro-count` (boundary notes), `customer-timeline/timeline.py` (cohort flag). `mixpanel/mp_quota.py` counts received events (what is billed) and shows count / `sample_rate` only for `--event`.

---

## December 2026 event-volume cut (item 217)

**Boundary:** the production release of each product after this change (Diagramly, then Lite, then Full; see the PR for the version tags). Not dated in code: these rates stay until changed.

| Event | Before | After | `sample_rate` | Code |
|---|---|---|---|---|
| `searchDiagramsForge` (legacy `trackEvent`), category `info` (`found N diagrams`) | 100% | **0%** (stopped) | none | `EVENT_SAMPLE_RATES` in `eventSampling.ts` |
| `searchDiagramsForge`, category `error` | 100% | 100% | none | `window.ts` sends `error` before it reads the table |
| `paywall_gate_evaluated`, routine decision (see its entry) | 100% | 10% | `0.1` | `paywallGateEvaluatedSampleRate` in `eventSampling.ts`, applied in `mountPaywallGate.ts` |
| `paywall_gate_evaluated`, every other decision | 100% | 100% | none | same |

Measured before the change: `searchDiagramsForge` 333 info and 4 error in the 24 h to 2026-12-08. `paywall_gate_evaluated` averaged about 500 rows a day over 2026-11-23..12-07 (Export API, deduplicated on `$insert_id`), 70% routine; expected after: about 185 a day.

**Reports:** count `paywall_gate_evaluated` by `Sum of event_weight` (custom property, `1 / sample_rate`) or the weight above, never by Total Events. Ratios such as "read-failed share of css-on unpaid decisions" also need weighted numerator and denominator. Unique-user counts and per-user funnels anchored on this event cannot be corrected; anchor them on `macro_create_started` / `macro_edit_started` instead. `client-health` (paywall friction) and `detect-bypassers` never read a routine row, so their per-tenant results do not change.

---

## Macro lifecycle

### `macro_viewed`

**Trigger:** Every time a diagram macro finishes rendering — both viewer (display mode) and editor mode. Fired by `trackRenderTime()` in `src/utils/analytics/trackRenderTime.ts`.

**Rule (owner, 2026-12-04):** the per-day dedupe below, with repeats at `0.01`, is the only sampling `macro_viewed` may take. No budget window, user cohort, name-keyed rate or emergency factor may cut it further; cut another event instead. Enforced by `src/utils/analytics/macroViewedSamplingRule.spec.ts`. The one exception in history: the December 2026 user cohort, from the #1401 release (2026-12-04) until the release that removed it.

**Sampling (from 2026-11):** the first render of a macro on a surface per browser per UTC day is always sent with `view_of_day: "first"`. Later renders that day are sent at 10% with `view_of_day: "repeat"` and `sample_rate: 0.1` (`src/utils/analytics/macroViewOfDay.ts`); from the release of PR #1410 at 1% with `sample_rate: 0.01`. Count total renders as `sum(1 / sample_rate)`; count distinct viewers, macros and tenants from the events as before. Events without `view_of_day` (older builds, or a browser without storage) are unsampled. Timing percentiles (`duration_ms`, `cache_state`) read from a mix of all first views and a sample of repeats (10%, then 1%), so weight by `1 / sample_rate` when repeat renders matter.

**December 2026:** only a stable 10% user cohort sends this event; first views carry `sample_rate: 0.1`, repeats `0.01`. See [December 2026 emergency sampling](#december-2026-emergency-sampling) before counting viewers or macros.

| Property | Notes |
|---|---|
| `feature_area` | `"macro"` |
| `surface` | `"viewer"` or `"editor"` |
| `macro_type` | `sequence \| mermaid \| graph \| openapi \| embed \| plantuml \| none` |
| `render_mode` | `"live_render"` (diagram rendered from DSL) or `"cached_svg"` (served from stored SVG) |
| `cache_source` | Where the cached SVG came from: `"none"` for live render, `"cc_body"` for custom-content body |
| `duration_ms` | Total wall-clock time from `window.__macroLoadStart` (injected in `index.html`) to render complete |
| `cache_state` | `"cold"` / `"warm"` / `"unknown"` — derived from Resource Timing `transferSize` of same-origin JS bundles |
| `transfer_bytes` | Summed wire bytes of same-origin JS bundles (only when `cache_state` is not `"unknown"`) |
| `bootstrap_ms` | Time from `__macroLoadStart` to first app code (head scripts + bundle eval) |
| `context_ms` | Duration of `Forge.getContext()` call |
| `fetch_ms` | Duration of custom-content REST round trip |
| `render_ms` | Duration of viewer library load + diagram render |
| `measured_sum_ms` | Sum of the above four phases; `duration_ms − measured_sum_ms` is the unattributed remainder |
| `tab_hidden` | `true` when the browser tab was backgrounded during load; exclude from percentile calculations |
| `space_admin_count` | Count of space admins resolved for the current space (only on `macro_viewed`) |
| `license_active` | Full only. Forge `license.active` at render time. Absent on other variants, on staging and development (Forge returns no license there), and when Forge supplies no boolean. A Mixpanel breakdown groups absent values under `false`, so filter `product_type = full` and treat earlier Full events as unknown. Observed 2026-11-03..08 against the Marketplace license of 33 customer sites (a correlation, not a documented Forge rule): `true` = paid (21 sites), evaluation (2) or no Marketplace match (1), so `true` does not mean paid; `false` = an inactive commercial license (1); absent = an active `LEGACY_FREE` license (8) |
| `content_state` | Body classification at render time (#113), by `classifyContentState()` in `src/utils/analytics/contentState.ts`: `"default"` (body equals the bundled starter for the type), `"authored"` (anything else), `"empty"` (type-specific body field null, undefined or whitespace-only). A `custom_content_id` that was once `authored` and is now `empty` is a high-confidence wipe. **Where `empty` is observable:** every body-carrying type reports it, because the viewers' empty-body branches still send `macro_viewed` (with the verdict, once per mount, and without attempting a render): `sequence`, `openapi`, `asyncapi` on their normal path; `mermaid`, `graph` and `markdown` (empty string) from the empty branch; `plantuml` from its loaded body, including direct fetch, SWR cache and revalidation: the existing example fallback still renders, but runtime-only metadata preserves the original empty verdict. Whitespace-only bodies also report `empty`: Mermaid keeps its existing empty branch; PlantUML and Graph report before their existing validation/parsing, even when that path rejects the body; Markdown renders normally and reads `empty` on that path. The empty-branch event fires only for a document that loaded with an empty body of the viewer's own type (`isLoadedEmptyBody`); a never-loaded shell emits nothing. Absent when the load failed or the diagram never loaded (no verdict, never `empty`). `graph` `default` = a byte match of the empty-canvas seed (lzutf8 bodies are decompressed first); it is best-effort and rarely reached, because the editor saves DrawIO's own re-serialised `payload.xml`, not the seed string, so a blank canvas saved through the editor reads `authored`. `embed` has no body of its own: the referenced document's own type component classifies the referenced body |
| `initial_scale_ratio` | Rendered-to-natural scale at the first measurable layout of a non-empty inline Mermaid or Draw.io diagram, before any user zoom. `1` means natural size. Absent for other diagram types, Fullscreen, embedded views, editor previews, and unmeasurable layouts. No change to sampling. |
| `layout_wait_ms` | Mermaid only. Wall time the viewer waited for a measurable SVG text layout after `mermaid.render()` threw `svg element not in render tree` (collapsed or hidden macro). Absent when no wait happened. Included in `duration_ms`; exclude present values from render-time percentiles (#706) |

---

### `macro_create_started`

**Trigger:** Editor opens for a new macro (no `customContentId` in Forge context). Fired in `forgeIndex.ts`, `forge-graph-editor.ts`, `forge-embed-editor.ts`, `forge-swagger-editor.ts`.

| Property | Notes |
|---|---|
| `feature_area` | `"macro"` |
| `surface` | `"editor"` |
| `macro_type` | Diagram type of the new macro |
| `entry_point` | `"page_editor"` (inserted via slash menu / macro browser) |
| `creation_origin` | Surface that started the create: `page_editor` (default), `byline_view`, `byline_editor`, `dashboard`, `homepage` (reserved, no create path today), `unknown` (a carried value was not recognised). Separate from `entry_point`, which stays `page_editor` for every editor-hosted create |
| `creation_flow_id` | UUID generated once per editor iframe and shared by this iframe's start, success and cancel events — the join key for one creation |

---

### `macro_create_succeeded`

**Trigger:** First successful save of a new macro — `diagram.id` was falsy at save time. Fired in `Persistence.ts`, `forge-embed-editor.ts`.

| Property | Notes |
|---|---|
| `feature_area` | `"macro"` |
| `surface` | `"editor"` |
| `macro_type` | Diagram type saved |
| `operation_mode` | `"create"` |
| `content_id` / `custom_content_id` | The newly-created custom content ID returned by the server |
| `attachment_name` | `zenuml-{newId}.png` |
| `creation_origin` / `creation_flow_id` | Same values as on `macro_create_started` for this iframe |

---

### `macro_edit_started`

**Trigger:** Editor opens for an existing macro (`customContentId` is present). Fired in `forgeIndex.ts`, `forge-graph-editor.ts`, `forge-embed-editor.ts`, `forge-swagger-editor.ts`.

**History:** Replaced `macro_edit_opened` on 2026-08-18. Include both names when querying a date range that spans this change.

| Property | Notes |
|---|---|
| `feature_area` | `"macro"` |
| `surface` | `"editor"` |
| `macro_type` | Diagram type of the existing macro |
| `entry_point` | `"macro_toolbar"` (Edit button in viewer) or `"page_editor"` |

---

### `macro_create_cancelled` / `macro_edit_cancelled`

**Trigger:** The editor iframe closed without a successful save. Fired from
`src/utils/analytics/editorCloseOutcome.ts`, which every editor entry (sequence / mermaid /
plantuml / markdown, graph, openapi, asyncapi, embed) registers on mount. The trigger is
`view.onClose` — the Atlassian modal X, which is the only close control the Forge editors expose —
plus the explicit discard dialog where one still exists. `markEditorSaved()` is called by the
persistence layer at the moment a save is known to have succeeded, so a close that follows a save
never fires it. At most one event per iframe.

| Property | Notes |
|---|---|
| `macro_type` | Diagram type in the editor at close time |
| `operation_mode` | `"create"` / `"edit"` — picks the event name |
| `close_source` | `host_close` (modal X), `discard_dialog`, `exit_button` |
| `had_changes` | Content differed from what was loaded; omitted when unknown |
| `editor_open_duration_ms` | Mount → close |
| `creation_origin` / `creation_flow_id` | `macro_create_cancelled` only: same values as on `macro_create_started` for this iframe |
| mutation summary | On text-editor edits, the same `had_global_replace` / delta buckets as `macro_save_succeeded` |

**History:** Until 2026-09-11 `macro_edit_cancelled` fired only when a user confirmed **Discard** in
the text editors' close-without-saving dialog. That dialog is reached only from an exit button the
header no longer renders, so the event recorded 0 occurrences in the 12 weeks to 2026-09-11 while
the customer edit funnel (`macro_edit_started` → `macro_save_succeeded`, 1-hour window) lost ~17%
of sessions. `macro_create_cancelled` did not exist before this date. Sent with the `sendBeacon`
transport because the host destroys the iframe right after `view.onClose`.

---

### `macro_save_succeeded`

**Trigger:** Successful save of an existing macro (`diagram.id` was truthy at save time). Fired in `Persistence.ts`, `forge-embed-editor.ts`.

| Property | Notes |
|---|---|
| `feature_area` | `"macro"` |
| `surface` | `"editor"` |
| `macro_type` | Diagram type saved |
| `operation_mode` | `"edit"` |
| `content_id` / `custom_content_id` | Custom content ID of the saved record (may differ from the pre-save value on cross-page copy / orphan repair) |
| `attachment_name` | `zenuml-{savedId}.png` |
| `journey_id` / `session_id` | Text-editor journey and same-tab session identifiers |
| `global_replace_count` | Number of accepted user transactions covering at least 95% of the editable old document |
| `post_replace_local_edit_count` | User-local transactions after the first global replacement |
| `net_delta_from_open_bucket` | Final content delta from editor open: `none \| tiny \| small \| medium \| large` |
| `delta_from_last_replace_bucket` | Final content delta from the last global replacement; absent when no replacement occurred |
| `last_copy_id` / `last_copy_source` / `last_copy_job` | Most recent successful-copy marker actually observed by a global replacement |

---

### `macro_save_failed`

**Trigger:** `saveToPlatform` throws while saving an existing Sequence / Mermaid / PlantUML
diagram. The canonical event carries the same editor-session summary as `macro_edit_cancelled`, plus
a bounded, stable `failure_reason` (`legacy_load_blocked`, `invalid_saved_content_id`, `http_<status>`,
the JavaScript error class, or `unknown_error`). Existing legacy `trackEvent` diagnostics remain in
place. A later `view.submit` failure is not labelled as persistence failure because the custom
content save already succeeded.

### `editor_global_replace_observed`

**Trigger:** Every accepted CodeMirror transaction that has `Transaction.userEvent` and whose
changed ranges cover at least 95% of the **old editable document**. Sequence and Mermaid use the
whole document; PlantUML excludes the protected `@startuml` / `@enduml` lines. Creates are excluded.
Programmatic store, AI Repair, and Agent Link document syncs have no user-event annotation and do
not fire this event.

| Property | Notes |
|---|---|
| `journey_id` / `session_id` | Joins the operation to the editor lifecycle |
| `replace_index` | 1-based sequence; every qualifying transaction fires, with no debounce or dedupe |
| `replace_scope` | `full` at 100% coverage; `near_full` at 95–<100% |
| `replaced_coverage_ratio` | Union of changed old-document ranges intersected with the editable range, divided by editable old length |
| `editable_chars_before` / `inserted_chars` | Size-only operation context |
| `input_method` | `paste \| typing \| delete \| drop \| undo \| redo \| unknown` |
| `content_delta_ratio` / `content_delta_bucket` | Text difference, separate from operation coverage; character diff up to 50k combined chars, line-level degradation above it |
| `copy_id` / `copy_source` / `copy_job` / `ms_since_copy` | Present only when a successful same-tab copy marker for the same custom content is ≤60 minutes old |

This event proves an accepted replacement operation, not that AI generated the text and not that it
was saved. The strict outcome is a later `macro_save_succeeded` with the same `journey_id`.
Telemetry contains only IDs, lengths, ratios, buckets, and enums—never DSL, snippets, or hashes.

---

### `macro_export_requested` / `macro_export_succeeded` / `macro_export_failed`

**Trigger:** Backend events fired by the attachment/export service when a PNG export is requested. The frontend references these event names in comments (`Attachment.ts:569`, `forge-upload-attachment.ts:13`) but the events are emitted server-side, not by the client tracker.

### `attachment_upload_async_succeeded` / `_failed` / `_skipped`

**Trigger:** Terminal outcome of the **save-time (async) PNG backup write**, emitted server-side by `functions/forge-upload-attachment.ts` from inside `waitUntil` — after the editor iframe (and with it the browser tracker) is gone. Registered for #392.

The frontend's `attachment_upload_queued` is the denominator: every queued upload should produce exactly one of these three. Before them, the async path — ~34% of all upload attempts as of Jul 2026 — reported no outcome at all, so `attachment_upload_failed` measured only the synchronous path.

**Which of the three fires** mirrors the sync path's split, and hinges on `content_status` (read from the page GET the upload already performs):

| Outcome | Condition |
|---|---|
| `_succeeded` | write landed |
| `_skipped` (`page_not_published`) | 404 on the upload leg **and** the page is not `current` — benign, the async twin of `attachment_upload_skipped`; v1 has no published content to attach to yet and the view-time backfill is the net |
| `_failed` (`app_no_access`) | 404 **and** the page IS `current` — the app cannot see the page at all (#211) |
| `_failed` (`app_not_permitted`) | 403 on the upload leg with a Confluence `PermissionException`: the app account may not add or update attachments there (space permission or page restriction). `denied_operation` is `create` or `update` (`unknown` if the message names neither). Was `http_403` before the release that added this label (first Lite and Full release after 2026-12-31), so `http_403` drops by the same amount; sum the two to compare across it |
| `_failed` (`http_<status>`) | everything else, including a 404 with unknown page status (never assume benign without evidence) and any 401/403, which stays a failure because the caller is the page editor at save time |

| Property | Notes |
|---|---|
| `failure_stage` | non-success only: `read_check` \| `upload` \| `properties_put` \| `handler_error` |
| `http_status` | non-success only: status from the stage that failed |
| `failure_reason` | non-success only: the Confluence `message`, extracted from the error envelope (the raw envelope is ~180 chars and would consume the whole 200-char cap) |
| `content_status` | non-success only: `current` \| `draft` \| … \| `unknown` — the skip-vs-failure discriminator |
| `attachment_name` | `zenuml-{customContentId}.{png,json}` |
| `page_id`, `cloud_id`, `client_domain` | tenant/page attribution (`client_domain` resolved from D1 when available) |
| `content_type` | `image/png` (backup) or `application/json` (diagram-source snapshot) |
| `surface` | always `backend` |
| `denied_operation` | `_failed` `app_not_permitted` only: `create` \| `update` \| `unknown` |
| `recovered_from_state`, `recovered_after_ms`, `denied_operation` | `_succeeded` only, when the PNG state remembered an earlier 401/403 for this PNG: `upload_denied`, milliseconds since that refusal, and which write it refused (`unknown` for a refusal recorded before the field) |

**Sampling:** unsampled. Volume tracks saves, not views.

**Recovery after a refusal (both paths).** The PNG state page property (`src/lib/pngExportState.js`) keeps `lastDeniedAt` / `lastDeniedKind` from a 401/403 until a write lands. The write that lands reports it: `attachment_upload_async_succeeded` (save time, unsampled) or browser `attachment_upload_succeeded` (view time). The browser event is 1% in the budget window, but an occurrence carrying `recovered_from_state` is sent at rate 1 (`sampleRateOverrideFor` in `eventSampling.ts`), under 1,000 extra events a month at December 2026 volumes. Refusals recorded before the release count as `upload_denied` state with its `updatedAt` as the refusal time.

## Architecture Tokens (removed 2026-12-09)

The viewer's related-diagrams footer and its events (`related_diagrams_lookup_succeeded`,
`related_diagrams_lookup_failed`, `related_token_indicators_shown`, `related_diagram_popover_opened`,
`related_diagram_link_clicked`, `feature_area: "architecture_tokens"`) were removed. Data before the
removal release keeps these names; nothing emits them after it.

---

## AI title generation

Renamed 2026-09-08 from `ai_generation_*`; pre-release data carries the old names.

### `ai_title_label_used`

**Trigger:** a Graph has one short label and a title was requested (AI button or Publish). The label becomes the title without a model call, so no `ai_title_generation_*` or `ai_title_accepted` event fires. Fired in `useAutoTitle.ts`.

| Property | Notes |
|---|---|
| `feature_area` | `"ai"` |
| `surface` | `"editor"` |
| `macro_type` | `"graph"` |

### `ai_title_generation_requested`

**Trigger:** AI title generation call dispatched (user clicked the spark icon, or auto-title triggered on init). Fired in `useAutoTitle.ts` for Sequence/Mermaid/PlantUML, Graph and OpenAPI editors.

| Property | Notes |
|---|---|
| `feature_area` | `"ai"` |
| `surface` | `"editor"` |
| `macro_type` | Diagram type (`sequence`, `mermaid`, `plantuml`, `graph`, or `openapi`) |
| `generation_source` | `"init"` (auto on editor open), `"user"` (manual click), `"regenerate"` (user clicked a second time after auto-generate) |
| `prompt_length` | Character count of the diagram DSL sent to the AI |

---

### `ai_title_generation_succeeded`

**Trigger:** AI title API returned a non-empty title. Fired in `useAutoTitle.ts` after successful response parse.

Same properties as `ai_title_generation_requested`.

---

### `ai_title_generation_failed`

**Trigger:** AI title API returned a non-OK response or threw. Fired in `useAutoTitle.ts`.

| Property | Notes |
|---|---|
| (all from `ai_title_generation_requested`) | |
| `failure_reason` | Raw error text from the API response or the caught exception message |

---

### `ai_title_dismissed`

**Trigger:** User clicked the dismiss (×) button on the animated AI title suggestion. Fired in `useAutoTitle.ts`.

| Property | Notes |
|---|---|
| `feature_area` | `"ai"` |
| `surface` | `"editor"` |

---

### `ai_title_accepted`

**Trigger:** User saved the diagram and the saved title is exactly the latest AI-generated title. Fired at most once per generated title by `useAutoTitle.ts::notifyAiTitleSaved` from the Sequence, Graph and OpenAPI save paths. The event records the save attempt, so it can fire for a save that later fails.

| Case | `ai_title_accepted` | `ai_title_modified` |
|---|---|---|
| Generated "Order Checkout", saved "Order Checkout" | fires | no |
| Generated "Order Checkout", saved "Order Checkout EU" | no | fires |
| Generated "Order Checkout", edited, typed "Order Checkout" back, saved | fires | fires |
| Generated "Order Checkout", cleared, saved another or empty title | no | no |

| Property | Notes |
|---|---|
| `feature_area` | `"ai"` |
| `surface` | `"editor"` |
| `accepted_title` | The AI-generated title that was saved |
| `content_id` | Custom content ID at the time of save |

**Analysis break:** counts are not comparable across the first release of each variant that carries [PR #1054](https://github.com/ZenUml/conf-app/pull/1054), because older builds also fired this event when the user edited the generated title and saved. In those builds `accepted_title` can be the user's text, up to about 140 characters seen in Mixpanel, while the model title is capped at 80. Release dates: Diagramly pending, Lite pending, Full pending, AsyncAPI pending. Use the variant's release date, or split by `product_type` and `app_version`.

---

### `ai_title_modified`

**Trigger:** User manually edited the title field after the AI-generated title was displayed (typewriter animation done). Fired on the first keystroke that changes the title. Fired in `useAutoTitle.ts::markManualEdit`.

| Property | Notes |
|---|---|
| `feature_area` | `"ai"` |
| `surface` | `"editor"` |

---

## Upgrade / paywall

All upgrade events are routed through `trackUpgradeEvent` in `src/utils/upgradeTracking.ts`, which sets `feature_area: "upgrade"` and `surface: "modal"` as defaults (individual call sites may override `surface`).

### `paywall_triggered`

**Trigger:** A paywall gate fires and the macro is mounted under `PaywallGate`. Fired in `mountPaywallGate.ts` for both fullscreen-viewer and page-editor surfaces.

| Property | Notes |
|---|---|
| `feature_area` | `"upgrade"` |
| `surface` | `"modal"` (default) |
| `ui_component` | `"modal"` (fullscreen viewer) or `"viewer_notice"` (page editor) |
| `action_type` | `"fullscreen_viewer"`, `"page_editor"`, or `"page_editor_create"` |
| `macro_count` | Current macro count for the space (from `getUpgradeContext()`) |
| `space_key` | Space key |
| `client_domain` | Subdomain prefix |

---

### `paywall_gate_evaluated`

**Trigger:** Every Lite editor or Fullscreen gate decision, fired or not (`trackGateEvaluated` in `mountPaywallGate.ts`). Lite only.

| Property | Notes |
|---|---|
| `gate_fired` | Whether the gate blocked this mount |
| `action_type` | `page_editor`, `page_editor_create`, `byline_create`, `fullscreen_viewer` |
| `macro_count`, `macro_limit` | Space count and the Lite limit (100) |
| `macro_count_source` | `kv`, `collect`, `undefined`, `zero`, `mock` (see `MacroCountSource` in `catalog.ts`) |
| `css_enabled`, `paywall_policy_source` | Whether the paywall applies, and which policy decided it (`default_on`, `exemption`, `fail_open`) |
| `space_paid`, `space_paid_scope` | Paid status and its source |
| `sample_rate` | `0.1` on a kept routine decision; absent otherwise |

**Sampling (from the item 217 release):** a routine decision is sent at 10%. Routine means all of: `gate_fired === false`; `macro_count_source === "kv"`; `macro_count` and `macro_limit` are finite numbers; `paywall_policy_source !== "fail_open"`; and at least one of `space_paid === true`, CSS off by an explicit exemption (`css_enabled === false` with `paywall_policy_source === "exemption"`), or `macro_count < macro_limit`. Everything else is sent at 100%: fired gates, `undefined` / `zero` / `collect` / `mock` sources, `fail_open`, missing or non-numeric values, and over-limit enforced unpaid spaces (suspected bypass).

---

### `paywall_blocked_create`

**Trigger:** Page-editor paywall fires specifically because the space has hit the create limit (`!customContentId && shouldBlockActions`). Fired alongside `paywall_triggered` in `mountPaywallGate.ts`.

Same properties as `paywall_triggered` with `action_type: "page_editor_create"`.

---

### `upgrade_modal_shown`

**Trigger:** The upgrade/paywall modal becomes visible (`v-if` transition). Fired in `useUpgradeTracking.ts` on the `visible` watcher.

| Property | Notes |
|---|---|
| `action_type` | `"page_editor"`, `"page_editor_create"`, or `"fullscreen_viewer"` |
| `macro_count` | Current space macro count |

---

### `upgrade_modal_dismissed`

**Trigger:** User closes the upgrade modal without taking any action. Fired in `useUpgradeTracking.ts::handleClose`.

| Property | Notes |
|---|---|
| `action_type` | Surface that triggered the modal |
| `modal_open_duration_ms` | Milliseconds the modal was open. Replaced `time_spent` (seconds) from the release after 2026-12-05 |
| `macro_count` | Current space macro count |

---

### `paywall_continue_used`

**Trigger:** User clicks "Continue editing" in the paywall modal, decrementing the grace-window counter. Fired in `UpgradePrompt.vue`.

| Property | Notes |
|---|---|
| `feature_area` | `"upgrade"` |
| `surface` | `"modal"` |
| `remaining_attempts` | How many continue-editing clicks remain after this one |
| `macro_count` | Current space macro count |

---

### `paywall_attempts_exhausted`

**Trigger:** The grace-window counter reaches 0 — user has used all "Continue editing" attempts and is now locked out of the editor. Fired alongside `paywall_continue_used` in `UpgradePrompt.vue`.

Same properties as `paywall_continue_used` with `remaining_attempts: 0`.

---

### `paywall_banner_shown`

**Trigger:** The paywall warning banner (served from the `confluence:pageBanner` iframe) is committed to displaying. Fired in `PaywallWarningBanner.vue` on the first eligible mount per browser, site and space per UTC day (from 2026-11; before that, on every eligible mount). The banner itself still shows on every eligible load; only the event is daily. `show_count` keeps counting every display, so impressions between two events are the difference of their `show_count`; `hours_since_last_shown` is the gap to the previous display, not to the previous event.

| Property | Notes |
|---|---|
| `feature_area` | `"upgrade"` |
| `surface` | `"page_banner"` |
| `ui_component` | `"banner"` |
| `macro_count` | Current space macro count |
| `space_key` | Current space |

---

### `paywall_banner_dismissed`

**Historical event:** Previously fired when a user dismissed the paywall warning banner, with the same properties as `paywall_banner_shown`. The persistent banner has no dismissal control and no longer emits this event. Legacy `dismissedAt` values do not suppress it.

---

### `space_admin_active`

**Trigger:** The page-banner space-admin probe (`maybeProbeSpaceAdmin` in `spaceAdminProbe.ts`) determines the current user is a space admin. Fires at most once every 30 days per `domain:space`, only on Lite, only from the `confluence:pageBanner` module.

| Property | Notes |
|---|---|
| `feature_area` | `"upgrade"` |
| `surface` | `"page_banner"` |
| `is_space_admin` | Always `true` (event is only emitted for admins) |
| `space_admin_count` | Total number of space admins in the space |

---

### `advocacy_message_copied`

**Trigger:** User clicks "Copy" on the pre-drafted advocacy message in the paywall modal or the warning banner. Fired in `useUpgradeTracking.ts` (modal) and `PaywallWarningBanner.vue` (banner).

| Property | Notes |
|---|---|
| `feature_area` | `"upgrade"` |
| `surface` | `"modal"` or `"page_banner"` |
| `ui_component` | `"modal"` or `"banner"` |
| `action_type` | Which paywall surface opened the modal |
| `modal_open_duration_ms` | Milliseconds from modal shown to copy click. Replaced `time_to_decision` (seconds) |
| `macro_count` | Current space macro count |

---

### `advocacy_draft_preview_clicked`

**Trigger:** User expands or collapses the collapsible draft-message preview in the paywall modal. Fired in `useUpgradeTracking.ts`.

| Property | Notes |
|---|---|
| `feature_area` | `"upgrade"` |
| `surface` | `"modal"` |
| `ui_component` | `"modal"` |
| `expanded` | `true` when expanding, `false` when collapsing |
| `action_type` | Which paywall surface opened the modal |
| `modal_open_duration_ms` | Milliseconds from modal shown to toggle. Replaced `time_to_decision` (seconds) |

---

### `extension_request_clicked`

**Trigger:** User clicks the "Request extension" button in the paywall modal or warning banner. Fired in `useUpgradeTracking.ts` (modal) and `PaywallWarningBanner.vue` (banner).

| Property | Notes |
|---|---|
| `feature_area` | `"upgrade"` |
| `surface` | `"modal"` or `"page_banner"` |
| `ui_component` | `"modal"` or `"banner"` |
| `copied_request_details` | Whether the user also copied the request details at the same time |
| `request_url` | The admin request URL that was opened |
| `action_type` | Which paywall surface opened the modal |
| `modal_open_duration_ms` | Milliseconds from modal shown to click. Replaced `time_to_decision` (seconds) |

---

### `license_notice_shown`

**Trigger:** the "No active license" strip (Full) or the Lite site-policy strip and watermark mounts in a macro viewer. Fired by `LicenseNoticeStrip.vue` `onMounted`. Starts a forced session replay for 5% of browser x site x UTC days (`LICENSE_NOTICE_REPLAY_RATE`, at most one per day; builds before late December 2026 recorded every such day). The first notice of the day decides: `session_replay_start_call_outcome` is `returned` when it records and `skipped_sampled` when it does not; any later notice that day has `skipped_daily_cap`. The Lite licence-inactive notice (`license_notice_basis: "lite_licence_inactive"`) never starts one.

**Metric change, effective with the release of PR #1401 (2026-12):** the event is sent **once per user x site x UTC calendar day** (`licenseNoticeShownOfDay`, `src/features/licenseNotice/noticeOccurrence.ts`), carrying `dedupe_version: 2` and `view_of_day: "first"`. The notice still renders on every diagram; only the event is deduplicated. Count it as user-days or distinct users, **not** as times shown.

| `dedupe_version` | Rule | What one event means |
|---|---|---|
| `2` | first notice per user (`accountId`) x site x UTC day; later notices that day send nothing | one user-day of exposure |
| absent | earlier builds (2026-11-16 to the PR #1401 release): first per browser x macro x UTC day, repeats at 10% with `sample_rate: 0.1` | one diagram view (weight `1 / sample_rate`) |

Deduplicated events also carry `coverage_unit: "user_site_utc_day"`, a marker that the event is a coverage record, not a sample (no `sample_rate`). A browser that cannot store the record sends the event on every mount with `dedupe_version: 2`, no `view_of_day` and no `coverage_unit`. Known limits: the record lives in the browser's `localStorage`, so the same user on two browsers or devices sends one event per browser per day, and a viewer without an account id shares one record per browser and site. A window that spans the release drops about 16x in raw events with no change in exposure (2026-12-01..03: ~4,050 events/day over ~250 user-days/day); compare by users across the boundary.

| Property | Notes |
|---|---|
| `feature_area` | `"license_notice"` |
| `surface` | `"viewer"` / `"fullscreen"` |
| `license_notice_basis` | why the notice is shown, when known |
| `enforcement_stage`, `macro_count` | Lite site-policy notice only |
| `view_of_day` | `"first"`; absent when the browser cannot remember |
| `dedupe_version` | `2`; absent on events from earlier builds |

---

## Entry-point exposure

### `entry_point_exposed`

**Purpose:** onboarding funnel step "saw an entry point". It separates a tenant that never saw a way to insert our macros from one that saw it and did not act. Exposure, not a click. Not sampled; not in the December 2026 emergency list.

| `entry_point_surface` | Where | Sent by | Dedupe (`exposure_window`) | Identity |
|---|---|---|---|---|
| `insert_menu` | Confluence slash menu or macro browser listed our macro (it loaded our icon) | Pages function `functions/macro-icon/[name].ts` | first `MacroIconRequest` row per site x variant x UTC day (`site_variant_utc_day`); `$insert_id` `ep-` + 32 hex of SHA-256(site, variant, date) | `distinct_id` `site:<host>`; no user (the icon request carries none) |
| `homepage_feed` | Confluence Home "Create a diagram" card | browser, `src/routes/homepageFeed.ts` | once per account x site x surface x browser per 30 days (`account_site_30d`) | Atlassian account id |
| `admin_get_started` | Admin Get Started page (`confluence:globalSettings`) | browser, `src/routes/getStarted.ts` | same | same |
| `apps_page` | The app's page in the Apps menu (`confluence:globalPage`) | browser, `src/routes/getStarted.ts` | same | same |
| `space_page` | AsyncAPI "My API Documents" space page | browser, `src/routes/asyncApiDashboard.ts` | same | same |

Other properties: `feature_area: "entry_point"`, `surface` (`macro_icon`, `route`, `get_started`, `dashboard`), `client_domain`, `product_type`; browser events also carry `exposure_cycle_start` and the usual auto-injected properties; the backend event carries `event_source: "backend"`.

**Coverage:** `insert_menu` covers the variants that load macro icons from the backend: Lite and Diagramly (conf-lite) and Full (conf-full). AsyncAPI and the Embed macros keep bundled icons. The page byline items are not covered: Confluence renders them without our iframe until a click. Other entry points have their own exposure events: `insert_hint_shown`, `unplaced_banner_shown`, `page_editor_opened` (Lite).

**Volume:** about 200 `insert_menu` a day (D1 had 130-190 Lite sites and 1-7 Diagramly sites a weekday, 2026-11-30..12-07); browser surfaces at most ~9,000 a month (`homepage_feed_viewed` was 904 rows at 10% in 30 days, before the 30-day dedupe). Under ~15,000 a month in total.

**Full-fidelity source:** D1 `MacroIconRequest` keeps every insert-menu request (cap 20,000 rows a day) with site, variant, coarse browser and city.

## App page

The app's page in the Confluence Apps menu ("ZenUML Lite" on Lite, "ZenUML" on Full; `confluence:globalPage`, route `zenuml-dashboard`) and the admin Get Started page (`confluence:globalSettings`) render one component, `src/components/GetStarted/GetStarted.vue`. Diagramly and AsyncAPI do not ship the page. Helper: `src/utils/analytics/appPage.ts`. All three events are sent at full rate (`OCTOBER_RETAINED_EVENTS`): the page had 72 visits from 50 users in 30 days (2026-12), so the three together stay under 1,000 a month.

Shared properties on every `app_page_*` event:

| Property | Values | Source |
|---|---|---|
| `feature_area` | `app_page` | |
| `entry_point_surface` | `apps_page`, `admin_get_started` | Forge `extension.type` |
| `surface` | `dashboard` (Apps page), `get_started` (admin) | same vocabulary as `entry_point_exposed` |
| `app_page_layout` | `get_started` (the onboarding page), `workspace` (the usage-and-diagrams page behind its flag) | the component that rendered |
| `usage_state` | `over_limit`, `within_limit` (Lite), `no_limit` (Full), `unknown` (lookup failed or slower than 3 s) | `/api/plan-usage` |
| `over_limit_space_count`, `site_macro_count` | numbers, Lite only, omitted when unknown | `/api/plan-usage` |
| `is_site_admin` | boolean, omitted when unknown or anonymous | `/wiki/rest/api/user/memberof` as the user, group regex of `src/createDemoPage.js` |
| `has_own_diagrams` | boolean, omitted when unknown or anonymous | CQL `contributor = currentUser()` over the variant's diagram types, `limit=1` |
| `product_type` | `lite`, `full` | auto-injected; this is the variant |

| Event | When | Extra properties |
|---|---|---|
| `app_page_viewed` | once per mount, **at mount** (from 2026-12-20; before that it waited up to 3 s for the facts and lost visitors who left first). Carries no facts | none |
| `app_page_context_loaded` | once per mount, when the facts above load or 3 s pass; carries them (`usage_state` and, when known, the others). Its absence after a view means the visitor left within those seconds | none |
| `app_page_section_shown` | once per section per mount, the first time half of it (or its first 240 px) is on screen; sent at once (facts included once known) | `app_page_section`: `hero`, `features`, `tutorial`, `resources` |
| `app_page_action_clicked` | every control | `app_page_action`: `docs`, `video`, `community`, `report_issue`; `app_page_section` the control sits in |

**Redesigned page (`app_page_layout: workspace`).** Shown on the Apps-menu page of Lite and Full when the Forge flag `app-page-workspace-enabled` is on (off by default; the admin Get Started page never switches). Component `src/components/AppPage/AppPage.vue`.

| Event | Extra values |
|---|---|
| `app_page_section_shown` | `app_page_section`: `header`, `usage` (Lite), `recent`, `start`, `use_with_ai`, `getting_started`, `help`; `site_stats` when the admin-only last-7-days row renders |
| `app_page_action_clicked` | `app_page_action`: `create` (the "Create a diagram" button), `create_type` and `example` (carry `macro_type`), `create_dialog_tab`, `copy_example` (`macro_type`, `outcome`), `watch_video`, `create_dialog_closed` (`create_dialog_close_source`: `done`, `close_button`, `escape`, `overlay`), `recent_diagram` (`recent_tab`: `mine` / `site`, `macro_type`), `recent_tab`, `view_locations`, `open_plan_usage`, `unlock_space`, `request_full`, `marketplace`, `compare_plans`, `connect_ai`, `getting_started_toggle` / `help_toggle` (`is_expanded`), `docs`, `video`, `community`, `report_issue` |

Downstream events keep their own names: `paywall_bundle_cta_clicked` from the usage block carries `entry_point_surface: apps_page` (checkout surface stays `plan_usage`, same price); Request Full and "View all diagram locations" open Plan and usage, whose `plan_usage_viewed` (and `request_full_guide_shown`) then carry `entry_point_surface: apps_page`; "Use with AI" sends `agent_link_mcp_dialog_opened` / `_copied` / `_closed` with `mcp_button_placement: app_page`.

**A/B test (from 2026-12-19, owner decision).** Half of the sites see the redesigned page and half keep the old one, at the same time. Code: `src/utils/appPageExperiment.ts`, `src/utils/appPageArm.ts`.

- **Halves:** FNV-1a hash of `app-page-workspace-ab-v1:<cloudId>`, even = `new_page`, odd = `old_page`. A site is always in the same half, for every user, in Lite and in Full. Changing the salt reshuffles everyone; only for a new experiment.
- **Switch:** the Forge flag `app-page-workspace-enabled` (Lite and Full each have their own) only decides whether the test runs for a site. Off or absent: everyone sees the old page. Sites that take no experimental features are kept out by a rule on that flag that serves `false` to them (their names stay in the Developer Console, not in this public repo).
- **Properties:** `app_page_arm` (`new_page` / `old_page`) is stamped on **every** Lite and Full event that goes through `trackAnalyticsEvent`, and on `get_started_route_accessed`, `get_started_page_view` and `get_started_view_docs`, so downstream conversions (Bundle checkout, Plan and usage, MCP dialog, macro creates) split by half too. It is the assignment, present even while the test is off. `is_app_page_experiment_on` on the Apps-page `app_page_*` events says whether the test ran on that load (flag on for the site and no dev override). The page actually shown is `app_page_layout`.
- **Comparing:** filter `is_app_page_experiment_on = true` on the page events, then break down by `app_page_arm`. For conversions elsewhere, break down by `app_page_arm` and limit to sites that viewed the Apps page while the test ran (or to the test's date range), excluding the sites on the flag's exclusion rule by `client_domain`.
- **Denominator:** count visits with `get_started_route_accessed` (`entry_point_surface = apps_page`), broken down by `app_page_arm`. It is sent immediately in the route, before the page is chosen, by the same code in both halves. Before 2026-12-20 `app_page_viewed` waited up to 3 s for the facts (longer to load in `new_page`), so it missed visitors who left quickly, more of them in `new_page`; do not use it as the denominator for that period.
- **Delivery:** analytics on the Apps and Get Started pages waits at most 500 ms for the session-replay flag (`APP_PAGE_REPLAY_CONFIG_TIMEOUT_MS`; 3 s elsewhere), and the queued Mixpanel batch is sent with sendBeacon on every `pagehide` and when the iframe turns hidden (`trackAnalyticsEvent.ts`), so a Forge iframe that Confluence removes still sends its last events.
- **All back to the old page:** turn the flag off in the Developer Console (each app). No deploy needed.

**Title links hidden (Lite).** `byline_hidden_notice_shown` fires once per Apps page mount, in both designs, when the last line of the page says that "Diagrams Lite" and "View as diagram" are hidden on this site. It is not an `app_page_section`, so the A/B comparison is unchanged. Full rate, under 100 a month: only the sites [on our list](../ops/byline-links.md) can send it. On such a site `byline_opened`, `byline_create_clicked` and the other byline events drop to zero. That is the list, not a defect.

Older events on the same page: `get_started_route_accessed` (full rate; since 2026-12-18 also carries `entry_point_surface`, earlier rows cannot tell the two entries apart), `get_started_page_view` (reduced, duplicates the former), `get_started_view_docs` (sampled; the same click now also sends `app_page_action_clicked` with `app_page_action: docs`). The six `get_started_create_*` names were never sent (their methods had no binding) and were removed on 2026-12-18.

**Internal traffic:** filter on `is_internal_client_domain = "false"` like every other browser event; it is derived from `client_domain`, which these events carry.

## Tenant activity (D1 only)

### `page_updated`

Fired by `functions/forge-user-behavior.ts` from the `avi:confluence:updated:page` product-event trigger (mapped in `functions/service/forgeUserBehavior.ts`) and stored in D1 `AnalyticsEventFact`. **Not** forwarded to Mixpanel. This is a tenant-level activity signal, not a macro-view signal. See [reference.md](reference.md) for the distinction. The `avi:confluence:viewed:page` subscription (`page_viewed`) was removed from `manifest.yml` on 2026-06-06; rows with that name predate the removal.

---

## Feedback (CSAT)

### `csat_displayed`

**Trigger:** The CSAT banner is committed to displaying — after both the "fresh trigger" local gate and the "already suppressed" Confluence account check pass. This is the impression denominator for response rates. Fired in `CsatBanner.vue` on mount.

| Property | Notes |
|---|---|
| `feature_area` | `"feedback"` |
| `surface` | `"editor"` (the banner is hosted in the `confluence:pageBanner` iframe) |

---

### `csat_submitted`

**Trigger:** User clicks "Send" in the CSAT banner after selecting a score. With a comment, or a score of 2 or less, it fires only once the save succeeded. Fired in `CsatBanner.vue::submit`. The comment and email are never event properties; they are in D1 only.

| Property | Notes |
|---|---|
| `feature_area` | `"feedback"` |
| `surface` | `"editor"` |
| `feedback_score` | 1–5 face rating (undefined if the user submitted a comment without selecting a face) |

---

### `csat_dismissed`

**Trigger:** User clicks "Dismiss" in the CSAT banner. Fired in `CsatBanner.vue::dismiss`.

| Property | Notes |
|---|---|
| `feature_area` | `"feedback"` |
| `surface` | `"editor"` |
| `feedback_score` | Set if the user selected a face before dismissing; undefined if they dismissed outright |

---

### `csat_reply_displayed`

**Trigger:** The notice "The … team replied to your feedback" is mounted and the browser tab is visible. Sent once per mount. A notice that mounts in a background tab sends it when the tab becomes visible. Fired in `CsatBanner.vue::recordReplyShown`.

| Property | Notes |
|---|---|
| `feature_area` | `"feedback"` |
| `surface` | `"page_banner"` |
| `csat_reply_late` | `true` when the notice mounted more than 1.5 s after the lookup started |
| `csat_reply_wait_ms` | Milliseconds from the start of the lookup to the mounted notice. Time in a background tab after the mount is not included |

The event has no reply text, conversation reference or email address.

**Compare with `showCount`:** the same moment also asks the server to add 1 to `CsatConversation.showCount` in D1. They are two independent records. The event is sent even when that request fails, and the server stops counting at 3 per reply, so the event total can be higher.

**Volume:** about three per team reply; not sampled.

---

### `feedback_link_clicked`

Backend-declared event. Not currently emitted by client code.

---

## Placement picker (Add to page)

The page drawn from its ADF, with a selectable gap between each top-level block. `surface` is the surface that opened the picker (`byline` or `page_banner`). `diagram_added_to_page` carries the outcome, now with `placement_position`, `placement_block_count`, `placement_default_kept`, and a `page_changed` result when the chosen spot no longer exists.

**Sampling:** all three events are unsampled. Volume is low, and sampling would leave too few events to read the picker's uptake.

### `placement_picker_opened`

| Property | Values |
|---|---|
| `result` | `"loaded"`, `"load_failed"` (the page could not be read) or `"open_failed"` (the modal never opened, fired by the opening surface) |
| `placement_block_count` | Top-level blocks on the page, when `loaded` |

### `placement_picker_dismissed`

| Property | Values |
|---|---|
| `dwell_ms` | Time the picker was open before the user left without choosing |

---

## What's new (page banner)

The release-notes strip in the shared `confluence:pageBanner` host (`src/components/WhatsNew/WhatsNewBanner.vue`). Lowest priority in the host; shown only to browsers that rendered one of our macros on the site in the last 90 days, at most 3 times per release, inside the release's 30-day window (`src/utils/whatsNew/`). Every event carries `feature_area: "whats_new"`, `surface: "page_banner"` and `whats_new_release_id`.

### `whats_new_banner_evaluated`

**Trigger:** The banner component mounts — only on loads the host's synchronous gate admitted, never on ordinary page loads.

| Property | Notes |
|---|---|
| `result` | `"shown"`, `"yielded_unplaced"` (the page carries the unplaced-diagram property, or the read could not rule it out) or `"failed"` |

### `whats_new_banner_shown`

**Trigger:** The strip is committed to displaying. The impression; denominator for expand and dismiss rates.

| Property | Notes |
|---|---|
| `whats_new_show_count` | Which impression of this release this browser is on (1–3) |

### `whats_new_banner_expanded`

**Trigger:** The user clicks "See what's new" and the item list opens inline.

### `whats_new_banner_dismissed`

**Trigger:** The user dismisses the strip. Retires the release for this browser; the next release re-arms it.

| Property | Notes |
|---|---|
| `whats_new_expanded` | Whether the list was opened before dismissing |

### `whats_new_link_clicked`

**Trigger:** The user opens an item's "Learn more" link.

| Property | Notes |
|---|---|
| `whats_new_item_id` | The item's stable id within its release |

---

## Error / system

### `viewer_load_failed`

**Trigger:** The Vuex `error` store slot becomes truthy while the macro is in viewer/display mode (not editor mode — editor-context errors are excluded to avoid noise from syntax-validation failures). Fired by the `$store.state.error` watcher in `GenericViewer.vue`.

| Property | Notes |
|---|---|
| `feature_area` | `"macro"` |
| `surface` | `"viewer"` |
| `macro_type` | Diagram type that failed to render |
| `failure_reason` | Error message string. For a failed Mermaid module: a fixed text plus the module file name (see below) |
| `failure_stage` | `"render_crash"` when the renderer itself threw (`trackViewerRenderCrash`); absent for the store watcher |

**Failed Mermaid modules** (`utils/mermaid/moduleFailure.ts`). `failure_reason` is one of four fixed texts, then `: <file>` or `: unidentified`:
`Mermaid requested module lacks an export`, `Mermaid dynamically imported module failed to load`, `Mermaid module has no initialize()`, `Mermaid layout module has no render()`. The full URL and the browser's message are not sent. `last-hours-watch/scripts/check.py` groups by these texts.

| Property | Notes |
|---|---|
| `mermaid_module_file` | File name of the reported module. The message names it, except for `has no render()` and some Chromium load failures, where it is inferred from the timings. Without timings, a Chromium load failure can name the module that imported the broken one. Absent when `not_identified` |
| `mermaid_module_timing` | `not_identified`: no module could be named. `no_entry`: no timing entry for it (also possible when the browser's 250-entry buffer is full). `unreadable`: an entry exists, but its size is unsupported or hidden, for example after a redirect. `zero`: the decoded size is really 0. `nonzero`: something arrived |
| `mermaid_module_entry_count` | Timing entries for that file. The fields below describe the failed download, not the last one |
| `mermaid_module_latest_timing` | Only when the count is above 1: how the last download ended |
| `mermaid_module_protocol` | `http/1.0`, `http/1.1`, `h2`, `h3` or `other`; absent when the browser gives none |
| `mermaid_module_decoded_bytes` | Decoded size. Firefox gives the received bytes when a compressed file is cut off before anything is decompressed, so 1 to 99 also means incomplete |
| `mermaid_module_transfer_bytes` | Bytes on the network, headers included; 0 for a cached file |
| `mermaid_module_http_status` | HTTP status; absent when the browser gives none |

These fields show whether the module was empty, not why. A download cut off before its body and a file that is really empty give the same values, on HTTP/1.1 and on HTTP/2. `not_identified` with a layout module can also mean that something emptied the file after the download: the browser then records its full size.

---

### `customcontent_orphan_observed`

**Trigger:** A viewer/editor loaded a macro whose `customContentId` did not yield a document. Fired once per macro load by the owning entry (`forgeIndex.ts`, `forge-graph-*`, `forge-embed-viewer.ts`, `openDocument.ts`) via `reportOrphanObserved`.

| Property | Notes |
|---|---|
| `macro_type` | `sequence \| graph \| openapi \| embed` (canonical name, sent from the release after 2026-12-05) |
| `diagram_kind` | Same value as `macro_type`; dual-write until 2027-01-05, then removed |
| `recoverable` | Enum, not a boolean: probe verdict `true`/`false`/`probe_failed`, or `probe_skipped_no_page_id` / `probe_skipped_no_probe_result` when no probe ran |
| `probe_error_message` | Probe exception message (was `probe_error`) |
| `recovered_custom_content_id` | Custom content the orphan was recovered to (was `recovered_id`) |
| `recovery_used` | Whether a recovered sibling was used |
| `direct_fetch_status` | Outcome of the by-id fetch that preceded any probe: `ok \| not_found \| other_error` |
| `direct_fetch_http_status` | HTTP status from the first structured Confluence error (absent for thrown / malformed) |
| `direct_fetch_error_code` | API error code, e.g. `NOT_FOUND`, `FORBIDDEN` (absent for thrown / malformed) |
| `direct_fetch_error_class` | `thrown \| structured \| malformed`; absent when the fetch succeeded or not_found came from an invalid id |

With `recoverable = probe_skipped_no_probe_result` the direct fetch failed for a reason other than a strict 404, so these fields say which one (403 vs 5xx vs thrown vs malformed). Added for #148.

---

### `viewer_render_deferred`

**Trigger:** A Mermaid macro has been waiting more than 10 s for a measurable SVG text layout (`mermaid.render()` threw `svg element not in render tree`: collapsed expand, background tab, `display:none` ancestor). Fired once per wait, by `Mermaid.vue`. The wait itself is unchanged (no forced retry, no blank diagram); this event only makes a hidden macro distinguishable from a silently broken one (#706).

| Property | Notes |
|---|---|
| `feature_area` | `"macro"` |
| `surface` | `"viewer"` or `"editor"` |
| `macro_type` | `"mermaid"` |
| `reason` | `"no_layout"` |
| `waited_ms` | Time waited when the event was emitted (about 10 000) |
| `render_gate`, `visible_at_boot` | Viewport-gate outcome and "on screen at boot" flag, when the gate recorded them; absent otherwise |

The terminal outcome is one of: `macro_viewed` with `layout_wait_ms` (the layout appeared and the render succeeded), `viewer_render_abandoned`, or `viewer_load_failed` with `failure_stage = render_crash` (the post-wait retry failed).

---

### `viewer_render_abandoned`

**Trigger:** The layout wait described above was cancelled before it resolved: the component unmounted, or the diagram was cleared or replaced (#706). Sent with `sendBeacon` (`trackAnalyticsEventBeforeUnload`), since the cancel usually coincides with iframe teardown. Emitted for any cancelled wait, so it can occur without a preceding `viewer_render_deferred` (wait shorter than 10 s).

| Property | Notes |
|---|---|
| `feature_area` | `"macro"` |
| `surface` | `"viewer"` or `"editor"` |
| `macro_type` | `"mermaid"` |
| `reason` | `"no_layout"` |
| `waited_ms` | Total time waited before the cancel |
| `render_gate`, `visible_at_boot` | As on `viewer_render_deferred` |

---

### `load_failed_shown`

**Trigger:** The load-failed recovery panel appears. Fired once per viewer in `GenericViewer.vue`'s `viewerLoadState` watcher. Unsampled; `event_label` is `load_failed_generic`.

| Property | Notes |
|---|---|
| `state` | `"with_id"` or `"no_id"` |
| `content_id` | Custom content ID the viewer could not load |
| `surface` | `"viewer"` (on the page), `"fullscreen"`, or `"modal"` (a dialog, including the byline one) |
| `snapshot_lookup` | Page snapshot fallback: `"none"` (no usable snapshot), `"read_failed"`, or `"not_applicable"` (no fallback ran: Graph, OpenAPI, Embed, no content or page id) |
| `probe_outcome` | Same-page sibling lookup after a 404: `"no_sibling"` (also a remembered miss), `"lookup_failed"`, `"lookup_truncated"`, `"multiple_siblings"`, `"sibling_unreadable"`, or `"not_run"` |
| `had_cached_copy` | This browser held a cached copy of the content ID when the panel appeared |
| `instance_nonce` | Random per-iframe ID, also on `load_custom_content_v2_missing` and `macro_viewed`; join on it |
| `direct_fetch_status`, `error_class`, `http_status`, `error_name`, `error_message` | The load error, when there is one |

---

### `load_failed_retry_clicked`

**Trigger:** User clicks "Try again" on the load-failed recovery panel (primary on a temporary failure, secondary on a 404). Fired in `GenericViewer.vue::retry`, before the reload it triggers.

**Transport:** `sendBeacon`, via `trackAnalyticsEventBeforeUnload`. The retry is a `location.reload()`, which aborts an in-flight XHR — production recorded 1 `load_failed_retry_resolved` and **0** of this event on 2026-08-23 with the default transport. The reload also waits for the send, because the enrichment step is itself async.

| Property | Notes |
|---|---|
| `feature_area` | `"macro"` |
| `surface` | Where the panel is, as on `load_failed_shown`: `"viewer"`, `"fullscreen"` or `"modal"` |
| `macro_type` | Diagram type that failed to load |
| `content_id` | Custom content ID the viewer could not load |
| `retry_attempt` | 1 for the first retry of this macro in this browser tab, 2 for the next, … |

---

### `load_failed_retry_resolved`

**Trigger:** The viewer reaches a terminal state on the page load that a "Try again" click started. Fired in `GenericViewer.vue`'s `viewerLoadState` watcher, once per retry.

`retry()` is a bare `location.reload()`, so the click and its result sit in two different page lifetimes. A `sessionStorage` marker (`utils/loadFailedRetry.ts`, keyed on the macro's `localId`, 10-minute TTL) carries the attempt across the reload; the marker stops owing an outcome once reported, so an iframe remount without a retry emits nothing.

Without this pair, `load_failed_shown` counts impressions only. Measured 2026-08-18..22: 391 external impressions across 128 macros, with the transient-vs-permanent split unresolvable from telemetry.

| Property | Notes |
|---|---|
| `feature_area` | `"macro"` |
| `surface` | Where the panel is, as on `load_failed_shown`: `"viewer"`, `"fullscreen"` or `"modal"` |
| `macro_type` | Diagram type |
| `content_id` | Custom content ID |
| `retry_attempt` | Attempt number the resolution belongs to |
| `retry_outcome` | `"recovered"` = the diagram rendered; `"failed_again"` = the terminal panel came back |

---

### `fullscreen_opened`

**Trigger:** User clicks the Fullscreen button in the viewer toolbar. Fired in `GenericViewer.vue::fullscreen`.

| Property | Notes |
|---|---|
| `feature_area` | `"macro"` |
| `surface` | `"viewer"` |
| `macro_type` | Diagram type |
| `entry_point` | `"page_view"` |

---

### `editor_load_empty_active_field`

**Trigger:** Wipe-precursor telemetry. The editor opened with a `customContentId` but the active code field for the diagram type was empty or absent in the loaded doc. Indicates a partially-corrupted or partially-migrated macro that a save could silently wipe. Fires only in editor mode to avoid viewer page-view volume. Fired in `forgeIndex.ts` and `forge-swagger-editor.ts`.

| Property | Notes |
|---|---|
| `feature_area` | `"macro"` |
| `surface` | `"editor"` |
| `macro_type` | The diagram type whose active field was empty |
| `content_id` | The `customContentId` of the suspect macro |

---

### `graph_editor_init_empty`

**Trigger:** The DrawIO graph editor opened but its XML content was empty (no `<mxCell>` nodes). Signals a diagram whose stored data may be blank. Fired in `ForgeGraphEditor.vue`.

| Property | Notes |
|---|---|
| `feature_area` | `"macro"` |
| `surface` | `"editor"` |
| `macro_type` | `"graph"` |
| `content_id` | Custom content ID of the empty diagram |

---

### `swagger_editor_config_empty_with_modal`

**Trigger:** The OpenAPI editor opened in dashboard-Edit mode — `extension.config` carries no `customContentId` but `extension.modal.customContentId` supplies one (`isDashboardEdit`). Fired in `forge-swagger-editor.ts::initializeMacro`.

**Semantics changed 2026-07-05 (PR #298, dual-format dashboard):** originally added 2026-05-23 (ZEN-1170) as a safety-net regression detector when the `extension.modal.customContentId` fallback was removed — any firing meant a bug, and the Mixpanel board "OpenAPI Modal Fallback Regression Monitor" (11218509) watched for it staying at 0. The dual-format dashboard deliberately reintroduced that path (dashboard Edit opens this editor as a standalone modal carrying the id), so the event now measures the **intended** dashboard-Edit route. Non-zero volume is feature usage, not a regression.

| Property | Notes |
|---|---|
| `feature_area` | `"macro"` |
| `surface` | `"editor"` |
| `macro_type` | `"openapi"` |
| `content_id` | Custom content ID passed via `extension.modal.customContentId` |

---

### `close_guard_rejected`

**Trigger:** `view.onClose()` (the Forge bridge close hook registered in `setupCloseGuard`) threw or returned a rejected Promise — indicating the current Forge bridge version doesn't support `view.onClose` or that the registration itself failed. Fired in `closeGuard.ts`.

| Property | Notes |
|---|---|
| `feature_area` | `"system"` |
| `surface` | `"editor"` |

---

Every frontend event carries the `analytics_init_ms` super-property (#707): milliseconds from the iframe’s first retained track call to Mixpanel init completion, including the replay-config wait. It is measured once per iframe with a monotonic clock and reused by later events. It excludes event enrichment and network delivery.

### `analytics_init_degraded`

**Trigger:** The iframe's Mixpanel bootstrap (`_initMixpanel` in `trackAnalyticsEvent.ts`) stopped waiting for the Forge feature-flag download after `SESSION_REPLAY_CONFIG_TIMEOUT_MS` (3000 ms) and initialised Mixpanel with replay off. Fired once per iframe, after `mixpanel.init`, so it actually leaves. Before #707 a hung bridge call kept the init promise pending forever and every event for that iframe was dropped without a log line.

| Property | Notes |
|---|---|
| `feature_area` | `"system"` |
| `surface` | `"iframe_bootstrap"` |
| `module_key` | Forge `moduleKey` of the degraded iframe |
| `reason` | `"session_replay_config_timeout"` |
| `timeout_ms` | The wait that elapsed (3000) |

Replay for that iframe stays off even if the flag answer arrives later; there is no re-init. Every event from that iframe carries `session_replay_source = "timeout"` (distinct from `"off"`, which means the flag or policy said off).
