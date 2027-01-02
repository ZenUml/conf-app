// src/utils/analytics/eventSampling.ts
//
// Central, build-time event sampling to keep Mixpanel volume under quota.
//
// Both emit paths consult this before calling `mixpanel.track`:
//   - trackAnalyticsEvent (modern) keyed on the AnalyticsEventName
//   - trackEvent          (legacy, utils/window.ts) keyed on the `action` arg
//
// An event maps to a keep-probability in [0, 1]:
//   1 (or absent) — always emit (the default; product, paywall, funnel, error events)
//   0             — never emit (telemetry whose purpose is served; e.g. validated rollouts)
//   0 < r < 1     — emit a random fraction r; the emitted event is stamped with
//                   `sample_rate: r` so downstream extrapolates `count / r`.
//
// Single source of truth: change a rate here, and it takes effect on the next
// deploy across every call site of that event — no per-site edits.
import { isEventBudgetActive } from "@/lib/octoberBudgetWindow.js";
import { decemberEmergencyFactor, roundSampleRate } from "@/lib/decemberEmergencySampling.js";

export const EVENT_SAMPLE_RATES: Record<string, number> = {
  // --- Sampled to 10% -------------------------------------------------------
  // High-volume success / info diagnostics. 10% plus `sample_rate` extrapolation
  // is ample for rate/health trends; we do not need every occurrence.
  convert_to_png: 0.1, // model/Attachment.ts — PNG render side-effect
  upload_attachment: 0.1, // model/Attachment.ts — attachment upload (success path)
  attachment_upload_succeeded: 0.1,
  attachment_upload_app_fallback_started: 0.1,
  attachment_upload_app_fallback_succeeded: 0.1,
  attachment_upload_skipped: 0.1,
  // 403 PermissionException negative memo (2026-12-04): one per view of a page
  // whose backup upload was denied in the last 24 h. Replaces the repeat
  // `attachment_upload_failed` http_403 events (638 in the 7 days to
  // 2026-12-04, sent in full), so 10% is ~270 a month. `suppressed_count`
  // carries the running total per page and account.
  attachment_upload_suppressed: 0.1,
  sync_custom_content: 0.1, // services/CustomContent.ts (success path)
  update_custom_content: 0.1, // model/ApWrapper2.ts (info path)
  report_macro_metrics: 0.1, // KV metrics reporting
  duplication_detect: 0.1, // model/ApWrapper2.ts — cross/same-page warning probe
  click: 0.1, // generic UI-click telemetry (edit/fullscreen/copy_link/…)
  close_guard_rejected: 0.1, // editor close-guard diagnostic
  mermaid_inline_edit_intro_shown: 0.1,

  // Phase-5a admin-activity probe (spaceAdminProbe.ts). The measurement question
  // — "do admins load Confluence pages on Lite installs?" — is answered (~38k
  // distinct domain×space×admin contexts in 17 days; the 30-day localStorage
  // throttle works, ~86% of triples fire exactly once). The volume is genuine
  // cardinality, not a leak, so sample the signal rather than chase the throttle.
  space_admin_active: 0.1,

  // --- Quota reduction 2026-08-26 -------------------------------------------
  // Fired once per macro view by DiagramAttributionFooter.vue, so it scales
  // with `macro_viewed` and was the joint-largest product event at 62,338 in
  // the 2026-08-19..25 week (9.8% of all volume). Its question — how often the
  // attribution byline is seen, and with which of its two optional fields — is
  // a rate, not a census, so 5% plus `sample_rate` extrapolation answers it.
  diagram_attribution_shown: 0.05,

  // --- Quota reduction 2026-10-31 -------------------------------------------
  // PNG lifecycle diagnostic (docs/features/png-export-state.md), added
  // 2026-10-19 unsampled. 29,438 events in the 7 days to 2026-10-30 across
  // both transports (10.3% of billable volume); the browser half is
  // 13.4k/week. It feeds state-mix trends, which survive extrapolation.
  // The Forge export transport samples its own emit in exportSampling.js.
  png_export_state_changed: 0.1,
  // A 404 on the page-properties endpoint (draft/deleted/not visible), not a
  // fault. `png_export_state_persistence_failed` stays unsampled.
  png_export_state_persistence_skipped: 0.1,

  // --- December 2026 cut (product data analyst, item 217) --------------------
  // Legacy trackEvent action from ApWrapper2.searchDiagramsForge (homepage
  // feed, Agent Link search). The info row only says "found N diagrams":
  // 333 info vs 4 error in the 24 h to 2026-12-08. Rate 0 stops the info
  // path; window.ts sends category 'error' before consulting this table, so
  // every failure still arrives at full rate.
  searchDiagramsForge: 0,
};

// --- Preview and CI builds -------------------------------------------------
// Two build kinds never serve a customer. ci- builds carry the production
// Mixpanel token; pr- builds carry the dev project's since January 2027
// (docs/ops/pr-preview-mixpanel-token.md):
// - pr-dev-environment.yml builds each PR's Forge environment `pr-N` with
//   VITE_APP_VERSION "pr-N-<sha>"; it is installed on one internal site.
// - staging-deploy.yml, called by CI with a source ref (PR validation, main
//   staging validation, benchmarks), builds "ci-<sha>-<variant>" for the
//   internal staging sites, where E2E tests run.
// Release builds are "v<version>-<variant>" or the release tag.
//
// These names are not sent from a pr- or ci- build in any category, errors
// included. On 2026-12-10 pr- builds sent 5,520 of the project's 5,568
// report_macro_metrics (403 errors: a DEVELOPMENT environment calling the
// staging metrics-cache). In the 24 h to 2026-12-11 04:00 UTC pr- and ci-
// builds still sent about 1,624 of the interaction events below. ci- builds
// also stop sending report_macro_metrics, including its ~21 error events per
// 30 days; test failures there are read from CI output. Every other event
// (macro_viewed, other errors), and every event from a release build, is
// unchanged.
export const PREVIEW_BUILD_STOP_EVENTS = new Set<string>([
  "report_macro_metrics",
  "magic_layout_feedback_prompt_shown",
  "diagram_comment_thread_opened",
  "macro_authoring_ended",
  "macro_edit_started",
  "ai_chat_button_shown",
  "agent_link_mcp_button_shown",
  "viewer_more_menu_opened",
  "magic_view_requested",
  "magic_view_succeeded",
  "magic_default_resolved",
  "magic_availability_checked",
  "diagram_comment_state_changed",
  "diagram_comment_posted",
  "viewport_control_used",
]);

/**
 * True when this build is a preview or CI build (app version pr- or ci-) and
 * `name` is one it must not send. Checked first on both browser send paths
 * (trackEvent and trackAnalyticsEvent), before sampling and before the error
 * bypass.
 */
export function isStoppedInPreviewBuild(
  name: string,
  appVersion: string | undefined = import.meta.env.VITE_APP_VERSION,
): boolean {
  return /^(pr|ci)-/.test(appVersion ?? "") && PREVIEW_BUILD_STOP_EVENTS.has(name);
}

// macro_viewed stays at rate 1 in the tables above and below: its sampling is
// per occurrence, not per name. trackRenderTime sends the first render of a
// macro per browser per UTC day and this fraction of the repeats
// (utils/analytics/macroViewOfDay.ts). 0.1 from 2026-11-06; 0.01 from the
// release of PR #1410 (owner, 2026-12-04). The per-day dedupe and this rate are
// the only sampling macro_viewed takes (macroViewedSamplingRule.spec.ts).
export const MACRO_VIEWED_REPEAT_SAMPLE_RATE = 0.01;

// title_draft_requested is also sampled per occurrence (features/titleDraft/
// offer.ts): `ready` is the offer's denominator and stays at 100%; `pending`
// and `no_diagram` are sent at this rate with `sample_rate`. On 2026-11-09 the
// event was 3,917 of 34,285 billable events (11%), 74% `pending`, 24%
// `no_diagram`, 2% `ready`.
export const TITLE_DRAFT_LOOKUP_MISS_SAMPLE_RATE = 0.1;

// license_notice_evaluated (outcome `shown`) is sampled per occurrence
// (features/licenseNotice/noticeOccurrence.ts): the first per browser x macro x
// UTC day is always sent, repeats at this rate with `sample_rate`. On
// 2026-11-16 one enforced Lite site sent 15,440 + 15,710 notice events over
// 4,905 user x macro keys (~31k billable events in one day).
// license_notice_shown used the same rule until 2026-12; since then it is sent
// once per user x site x UTC day, unsampled (licenseNoticeShownOfDay): ~4,050
// a day on 2026-12-01..03 over ~250 user x day pairs.
export const LICENSE_NOTICE_REPEAT_SAMPLE_RATE = 0.1;

// paywall_gate_evaluated is sampled per occurrence (utils/paywall/
// mountPaywallGate.ts): only a routine decision is kept at this rate, with
// `sample_rate`. Routine = gate not fired, count read from KV, count and limit
// both numbers, a policy that is not fail_open, and at least one of: the space
// is paid, CSS is off by an explicit exemption, or the count is under the
// limit. Fired gates, failed or fresh count reads, fail_open policy, missing
// values and over-limit enforced unpaid spaces (suspected bypass) stay at
// 100%. A 15-day replay (2026-11-23..12-07, deduplicated raw export) found
// 70% of rows routine, ~500 a day before and ~185 after, with the per-tenant
// results of client-health (paywall_friction) and detect-bypassers unchanged:
// neither reads a routine row.
export const PAYWALL_GATE_ROUTINE_SAMPLE_RATE = 0.1;

export interface PaywallGateEvaluatedSampleInput {
  gate_fired?: unknown;
  macro_count_source?: unknown;
  macro_count?: unknown;
  macro_limit?: unknown;
  css_enabled?: unknown;
  space_paid?: unknown;
  paywall_policy_source?: unknown;
}

/** Keep-probability for one paywall_gate_evaluated occurrence. */
export function paywallGateEvaluatedSampleRate(p: PaywallGateEvaluatedSampleInput): number {
  if (p.gate_fired !== false) return 1;
  if (p.macro_count_source !== "kv") return 1;
  const count = p.macro_count;
  const limit = p.macro_limit;
  if (typeof count !== "number" || !Number.isFinite(count)) return 1;
  if (typeof limit !== "number" || !Number.isFinite(limit)) return 1;
  if (p.paywall_policy_source === "fail_open") return 1;
  const paid = p.space_paid === true;
  const cssExplicitlyOff = p.css_enabled === false && p.paywall_policy_source === "exemption";
  const underLimit = count < limit;
  return paid || cssExplicitlyOff || underLimit ? PAYWALL_GATE_ROUTINE_SAMPLE_RATE : 1;
}

// Events whose volume is controlled where they are emitted rather than by
// name in the tables here: sampled per occurrence (the rates above) or
// deduplicated per browser per UTC day. sampleRateFor() does not read this
// set; it records the decision for eventVolumeClassification.spec.ts, which
// requires every AnalyticsEventName to have one.
export const PER_OCCURRENCE_SAMPLED_EVENTS = new Set<string>([
  // Lite only. This visit must verify a pilot assignment. Immediate and buffered
  // reasons share the per-browser/site/account/experiment cap. No forced replay.
  "welcome_skipped",
  "macro_viewed", // macroViewOfDay.ts: repeats at MACRO_VIEWED_REPEAT_SAMPLE_RATE
  "title_draft_requested", // titleDraft/offer.ts: misses at TITLE_DRAFT_LOOKUP_MISS_SAMPLE_RATE
  "license_notice_shown", // licenseNotice/noticeOccurrence.ts: once per user x site x day
  "license_notice_evaluated", // licenseNotice/noticeOccurrence.ts
  "paywall_banner_shown", // PaywallWarningBanner.vue: once per browser x site x space x day
  "agent_link_mcp_button_shown", // agentLink/connectMcpShown.ts: once per viewer x day
  "paywall_gate_evaluated", // paywall/mountPaywallGate.ts: routine decisions at PAYWALL_GATE_ROUTINE_SAMPLE_RATE
]);

// Rates that change on a fixed date. Before `until` (exclusive, UTC) the
// event is sent at `before`; from then on at `after`.
//
// editor_preview_element_clicked (P6, 2026-11-18): the owner chose 100% for
// the first four weeks, so every type gets enough sessions for the read-out
// (PlantUML has ~600 editor opens a month), then 10%. Worst case one event per
// Mermaid/PlantUML editor session, ~13k a month (1.3% of the 1M cap); the
// expected 10-30% of sessions that click an element is ~1.3k-4k a month.
export const DATED_SAMPLE_RATES: Record<
  string,
  { until: string; before: number; after: number }
> = {
  editor_preview_element_clicked: { until: "2026-12-23", before: 1, after: 0.1 },
};

// Prefix rules apply when no exact match is found. `create_attachment` is
// emitted as `create_attachment<diagramType>` (e.g. create_attachmentmermaid)
// at forgeIndex.ts, so an exact key cannot cover every variant.
const PREFIX_RULES: ReadonlyArray<readonly [string, number]> = [
  ["create_attachment", 0.1],
];

// Event budget, started October 2026 and kept in force (isEventBudgetActive;
// the OCTOBER_ names record when it began). Only these conf-app browser event
// names are stopped. Other products in the shared Mixpanel project are unaffected.
export const OCTOBER_STOP_EVENTS = new Set<string>([
  "cohorts_refreshed",
  "editor_global_replace_observed",
  "report_macro_metrics",
  "snapshot_backfill_skipped",
  "whats_new_banner_evaluated",
]);

// Count every Full/Lite open alongside fullscreen_view_ready. At 10%, 341
// opens in 30 days imply ~3,410 at full rate (+3,069, 0.31% of the 1M cap).
// Other builds keep the existing budget reduction.
const retainFullscreenOpens = import.meta.env.PRODUCT_TYPE === "full" || import.meta.env.PRODUCT_TYPE === "lite";

// The reviewed core/error list is explicit so an expanded success/info
// allowlist cannot silently reduce a protected event during this budget.
export const OCTOBER_RETAINED_EVENTS = new Set<string>([
  // A team reply notice shown in the page banner (2026-12-29), rate 1. Replies
  // are written by hand and the server offers each one three times, so three
  // events per reply, plus a few when pages open together or a count request
  // fails. Expected well under 100 a month.
  "csat_reply_displayed",
  // A Mermaid diagram pasted over the untouched example of a new diagram, and
  // the Undo on its toast. Only while the example is untouched, so at most a
  // few per new diagram.
  "diagram_example_replaced",
  "diagram_example_restored",
  // A type previewed in the empty byline panel. Panel opens by new users run
  // about 105 a week and each preview is one click: a few thousand a month at
  // most. It is the only record of looking without opening the editor.
  "byline_example_previewed",
  // Lite licence-inactive macro notice (item 236), rate 1. A click on "Copy
  // message for admin": at most a handful per site, and the notice runs only on
  // the ~25 Lite sites the uninstall-risk patrol lists. Under 100 a month.
  "license_notice_admin_message_copied",
  // Sample page for new installs (2026-12-07), rate 1. Created/skipped/removed
  // are at most one each per new installation (Lite + Full + Diagramly saw
  // ~27 installs in the 6 weeks to 2026-12-07); viewed is once per browser
  // per sample page per day. Upper bound well under 1,000 events a month.
  "sample_page_created",
  "sample_page_skipped",
  "sample_page_removed",
  "sample_page_viewed",
  // ADR-0013 sync-state transitions (P6). Only the author's browser of a
  // diagram whose Publish could not reach Confluence emits them, at most one
  // attempt per diagram per browser per 5 minutes. save_failed volume bounds
  // diagram_sync_deferred (a few hundred a month); started/succeeded/failed
  // follow it. Failure-class, never reduced.
  "diagram_sync_deferred",
  "diagram_sync_started",
  "diagram_sync_succeeded",
  "diagram_sync_failed",
  "diagram_sync_conflict_detected",
  "diagram_draft_key_bound",
  "local_copy_write_failed",
  "diagram_sync_superseded",
  "diagram_sync_conflict_resolved",
  "diagram_draft_key_lookup_failed",
  // By-id custom content fetch failed without proving the content absent
  // (#1014), rate 1. Carved out of customcontent_orphan_observed, where it was
  // `recoverable: probe_skipped_no_probe_result`: 290 weighted events in the 7
  // days to 2026-12-04 (orphan_observed is sampled at 0.1). At full rate that
  // is ~1,250 a month (0.13% of the 1M cap). Failure-class, so never reduced.
  "customcontent_fetch_unavailable",
  // "Share it with your team" strip (2026-11-28), rate 1. One shown event per
  // first diagram create on a Lite/Full site with at most 5 diagrams, shown once
  // per account per site; copied and dismissed follow at most once each.
  // Estimated upper bound 5,710 events a month in total (0.6% of the 1M cap).
  "team_share_prompt_shown",
  "team_share_copied",
  "team_share_dismissed",
  // "Insert a diagram" hint strip (2026-11-29), rate 1. Edit mode only, at most
  // 3 shown per account per browser; tab_changed, replayed and dismissed follow
  // user clicks. Estimate: see PR (well under 1% of the 1M cap).
  "insert_hint_shown",
  "insert_hint_tab_changed",
  "insert_hint_replayed",
  "insert_hint_dismissed",
  // Strip "Show me" (2026-12-02), rate 1: one per click, an estimated 30-100 a
  // day (1,000-3,000 a month, 0.1-0.3% of the 1M cap); the insert_hint family
  // was about 990 a day on 21 sites on 2026-12-01.
  "insert_hint_expanded",
  // Page editor opened (2026-12-01), rate 1, Lite only. One per account per site
  // per browser per 30-day cycle. Estimate: 34,938 Lite person x site publishers
  // in 30 days x 1.2-1.5 openers per publisher = 42,000-52,000 events a month
  // (4-5% of the 1M cap). Owner accepted the overage cost.
  // December 2026: only the stable 10% user cohort sends it
  // (src/lib/decemberEmergencySampling.js, applied in pageEditorOpened.ts).
  "page_editor_opened",
  ...(import.meta.env.PRODUCT_TYPE === "lite" ? [
    "welcome_shown",
    "welcome_tab_changed",
    "welcome_gallery_clicked",
    "welcome_dismissed",
    "welcome_gallery_viewed",
    "welcome_example_opened",
  ] : []),
  // Macro-icon beacon (2026-11-30), backend-only, sent at full rate. The cap is
  // MIXPANEL_MAX_PER_DAY (1,000 a day, ~30,000 a month = 3% of the 1M cap) in
  // functions/macro-icon/[name].ts; no sampling happens here. December 2026:
  // a further 10% there (src/lib/decemberEmergencySampling.js).
  "macro_icon_requested",
  // Entry-point exposure (2026-12-07), rate 1, not in the December emergency
  // list: a funnel exposure must reach every tenant. insert_menu is one per
  // site x variant x UTC day: D1 MacroIconRequest had 130-190 Lite sites and
  // 1-7 Diagramly sites a weekday (2026-11-30..12-07); with Full about 200 a
  // day, ~6,000 a month. Browser surfaces are one per account x site x surface
  // per 30 days: homepage_feed_viewed had 904 sampled rows in 30 days (~9,000
  // mounts at 10%), so at most ~9,000 and likely far fewer after the 30-day
  // dedupe; get started and the apps page ~55 a month (get_started_route_accessed).
  // Total under ~15,000 a month (<1.5% of the 1M plan, <3% of December's
  // ~20k-a-day budget).
  "entry_point_exposed",
  // Connect MCP dialog funnel, rate 1 (2026-11-26). At 10% the funnel's first
  // step was a sample while agent_link_oauth_authorized is sent in full: a
  // 30-day funnel showed 2 of 25 openers signing in when 35 users did. One
  // event per deliberate click; 66 sampled rows in 30 days, so ~700 a month
  // at full rate (0.07% of the 1M cap).
  "agent_link_mcp_dialog_opened",
  "agent_link_mcp_dialog_copied",
  "agent_link_mcp_dialog_closed",
  "agent_link_mcp_promo_dismissed",
  // Backend: a failed MCP sign-in (oauth/callback.ts, oauth/consent.ts). At
  // most one per attempt; ~70 Atlassian sign-ins started in 30 days.
  "agent_link_oauth_failed",
  // Rate 1 on purpose: fullscreenZoomSummary.ts keeps 10% of Fullscreen views
  // and stamps sample_rate itself, so a kept view sends every row. About 500 a
  // month. Must not sit in OCTOBER_REDUCED_EVENTS (a second, per-row cut).
  "fullscreen_zoom_summary",
  ...(retainFullscreenOpens ? ["fullscreen_opened"] : []),
  // MCP Apps view Copy / Download / Save / Open buttons (#1271): one per
  // deliberate press, sent by functions/agent-link/viewEvent.ts, so bounded by
  // presses on views already counted, unsampled, by agent_link_app_view_rendered.
  // Rate 1: the per-action, per-outcome splits are the point.
  "agent_link_app_view_action_used",
  // Mermaid sequence inline edit: user actions in the editor preview only, and
  // `unavailable` at most once per editor session (a few hundred a month at
  // most). Rate 1 on purpose, so it must not sit in OCTOBER_REDUCED_EVENTS: a
  // 10% cut would leave too few rejections per reason to read.
  "editor_source_selection_hint_shown", // First visible hint per Mermaid editor mount.
  "editor_inline_edit_started",
  "editor_inline_edit_succeeded",
  "editor_inline_edit_rejected",
  "editor_inline_edit_cancelled",
  "editor_inline_edit_unavailable",
  "title_draft_requested",
  "title_draft_flag_shown",
  "title_draft_not_now",
  "title_draft_preview_opened",
  "title_draft_preview_closed",
  "title_draft_added",
  "title_draft_add_failed",
  "title_draft_undone",
  "title_draft_undo_failed",
  "title_draft_edit_clicked",
  "agent_link_edit_failed",
  "ai_title_generation_failed",
  "attachment_upload_async_failed",
  "attachment_upload_failed",
  "cohorts_refresh_failed",
  // Rare, and the only read on whether the placement picker earns its extra
  // step: at 10% a typical week would leave only a handful of events.
  "diagram_added_to_page",
  // Diagram comments (#1047): one event per thread opened, post or resolve,
  // behind diagram-comments-enabled (internal sites first); tens a month.
  "diagram_comment_thread_opened",
  "diagram_comment_load_failed",
  "diagram_comment_posted",
  "diagram_comment_post_failed",
  "diagram_comment_state_changed",
  "diagram_comment_state_change_failed",
  "placement_picker_opened",
  "placement_picker_dismissed",
  "diagram_audience_registration_failed",
  "export_png_failed",
  "feedback_link_clicked",
  "feedback_report_dismissed",
  "feedback_report_handoff_opened",
  "feedback_report_handoff_requested",
  "feedback_report_opened",
  "feedback_report_submit_requested",
  "feedback_report_submit_succeeded",
  "load_failed_retry_clicked",
  "load_failed_retry_resolved",
  "macro_authoring_ended",
  "macro_create_cancelled",
  "macro_create_started",
  "macro_create_succeeded",
  "macro_edit_cancelled",
  "macro_edit_started",
  "macro_export_failed",
  "macro_publish_completed",
  "macro_save_failed",
  "macro_save_succeeded",
  "macro_viewed",
  "magic_layout_feedback_prompt_shown",
  "magic_layout_feedback_submitted",
  "magic_layout_feedback_updated",
  "magic_view_failed",
  "markdown_render_failed",
  "mermaid_highlight_feedback_answered",
  "mermaid_highlight_feedback_dismissed",
  "mermaid_highlight_feedback_reason_selected",
  "mermaid_highlight_feedback_shown",
  "paywall_banner_dismissed",
  "paywall_banner_shown",
  "paywall_bundle_cta_clicked",
  "bundle_checkout_open_result",
  "paywall_gate_evaluated",
  "paywall_triggered",
  "plan_usage_request_full_clicked",
  "publish_failed",
  "render_failed",
  "request_full_atlassian_clicked",
  "request_full_guide_shown",
  "save_existence_check_failed",
  "save_failed",
  "save_failed_diagnosed",
  "snapshot_create_failed",
  "snapshot_created",
  "update_custom_content_error",
  "view_submit_failed",
  "viewer_load_failed",
  // Preserve the low-volume AI Chat and AI Repair event families end to end. Sampling
  // requests, successes, applications, or outcomes makes usage and conversion
  // rates unknowable; keeping only failures would also bias health reporting.
  "ai_chat_button_shown",
  "ai_chat_opened",
  "ai_chat_closed",
  "ai_chat_suggestion_selected",
  "ai_chat_prompt_submitted",
  "ai_chat_no_change",
  "ai_chat_change_applied",
  "ai_chat_prompt_failed",
  "ai_chat_prompt_cancelled",
  "ai_chat_code_visibility_toggled",
  "ai_chat_syntax_issue_shown",
  "ai_chat_syntax_repair_requested",
  "ai_chat_diff_toggled",
  "ai_chat_history_opened",
  "ai_chat_history_load_succeeded",
  "ai_chat_history_load_failed",
  "ai_chat_version_restore_requested",
  "ai_chat_version_restored",
  "ai_chat_change_undone",
  "ai_chat_version_restore_failed",
  "ai_repair_button_shown",
  "ai_repair_requested",
  "ai_repair_succeeded",
  "ai_repair_failed",
  // At most one explicit dismissal per failed attempt, a subset of ai_repair_failed.
  "ai_repair_failure_dismissed",
  "ai_repair_applied",
  "ai_repair_dismissed",
  // Editor only. One eligibility event per large paste, at most one preview
  // and cancellation per attempt, and one event per explicit interaction.
  // Default error details open once per visible error episode, never on
  // every render. Keep these counts comparable with the repair lifecycle.
  "ai_repair_paste_eligible",
  "ai_repair_suggestion_shown",
  "ai_repair_preview_shown",
  "ai_repair_preview_closed",
  "ai_repair_preview_opened",
  "ai_repair_cancelled",
  "ai_repair_diff_opened",
  "ai_repair_diff_navigated",
  // Opt-in macro Versions funnel, full rate. One open per loaded dialog,
  // one event per completed selection, explicit mode change or successful
  // copy, and one outcome per write. No events per macro render or list row.
  "version_history_opened",
  "version_history_selected",
  "version_history_mode_changed",
  "version_history_code_copied",
  "version_restore_succeeded",
  "version_restore_failed",
  "version_restore_undone",
  // Opt-in review: one open/close pair, one navigation event per deliberate
  // step, 2–3 events per discard dialog, and one event per successful or failed
  // single-change restore. No separate click, scroll, hover or typing event.
  // Comparison failure is deduplicated per editor session.
  "diff_review_opened",
  "diff_review_navigated",
  "diff_review_closed",
  "diff_comparison_failed",
  "diff_discard_requested",
  "diff_discard_cancelled",
  "diff_discard_confirmed",
  "diff_discard_succeeded",
  "diff_discard_failed",
  "diff_change_undone",
  "diff_change_reapplied",
  "diff_change_restore_failed",
  "ai_repair_undone",
  "ai_repair_auto_setting_changed",
  "syntax_error_details_opened",
  "syntax_error_details_minimized",
  "syntax_error_copied",
  // Connect MCP discovery denominator. Deduplicated to one per viewer per
  // UTC day in the viewer, so it stays low-volume at full rate.
  "agent_link_mcp_button_shown",
  // Preserve the low-volume paid conversion funnel end to end.
  "upgrade_modal_shown",
  "upgrade_modal_dismissed",
  "paywall_continue_used",
  "paywall_continued_editing",
  "paywall_blocked_create",
  "paywall_blocked_edit",
  "paywall_attempts_exhausted",
  "paywall_marketplace_cta_clicked",
  "paywall_learn_more_clicked",
  "plan_usage_viewed",
  "plan_usage_purchase_clicked",
  "request_full_reason_copied",
  // Macro creation entry and process events. A new customer's first events are
  // these entry points, so sampling them made "what did this site do first"
  // unanswerable (the true first event was dropped nine times in ten). They are
  // an acquisition funnel, not volume telemetry.
  "new_diagram_link_seeded",
  "macro_type_changed",
  "editor_starter_shown",
  "editor_template_gallery_opened",
  "editor_template_applied",
  "get_started_route_accessed",
  // The app's page and the admin Get Started page (2026-12-18), rate 1. The
  // page had 72 get_started_route_accessed rows in 30 days (50 users, 2026-12);
  // a visit sends one app_page_viewed, at most four app_page_section_shown and
  // a click or two, so well under 1,000 a month (<0.1% of the 1M cap). Full
  // rate because the redesign is judged by a before/after comparison on about
  // 50 visitors a month; a 10% sample would leave five.
  "app_page_viewed",
  "app_page_section_shown",
  "app_page_action_clicked",
  // At most one per app_page_viewed (2026-12-20): the same volume as the view.
  "app_page_context_loaded",
  // At most one per Apps page view, on the few sites on the list
  // (docs/ops/byline-links.md). Under 100 a month.
  "byline_hidden_notice_shown",
  "byline_create_clicked",
  "byline_diagram_created",
  "byline_create_cancelled",
  "byline_editor_deeplinked",
  // Unplaced-diagram funnel. A diagram created from the page byline is saved
  // but not placed on the page; these are the only record of whether its author
  // was told and whether the banner had a chance to show, so at 10% one site's
  // journey could not be read. Measured cost, all sites, 2026-11-03..11-16
  // (estimated true volume minus events already sent): byline_opened +675,
  // unplaced_property_write +621, unplaced_banner_evaluated +819,
  // unplaced_banner_shown +288, unplaced_banner_dismissed ~0: about 2.4k per
  // 14 days, ~5k billable events a month, ~0.4% of the ~1.23M monthly volume.
  "byline_opened",
  "unplaced_property_write",
  "unplaced_banner_evaluated",
  "unplaced_banner_shown",
  "unplaced_banner_dismissed",
  // Headless MCP, backend-emitted (2026-12-08): at most one per MCP session,
  // only when its initialize named no site. 92 headless tool calls in all on
  // 2026-12-07/08, so well under 1,000 a month.
  "agent_link_mcp_session_site_resolved",
]);

// Explicit conf-app browser success/info allowlist. Core lifecycle, paywall,
// error/failure, feedback, survey, and CSAT names stay at current rates.
// Unknown names remain unchanged. The full reviewed list follows below.
export const OCTOBER_REDUCED_EVENTS = new Set<string>([
  // Restored from the stop list 2026-11-18 at 10% when a plain wheel started to
  // zoom in Fullscreen and the editor preview: the zoom rule changed, and this
  // event is the only read on whether readers use it. One event per gesture.
  "viewport_control_used",
  "markdown_render_requested",
  "markdown_render_succeeded",
  "markdown_seeded_from_mermaid",
  "plantuml_paste_normalized",
  "embed_autoconvert_detected",
  "embed_autoconvert_target_resolved",
  "asyncapi_dashboard_page_opened",
  "dashboard_format_filtered",
  "dashboard_create_selected",
  "macro_export_requested",
  "macro_export_succeeded",
  "export_annotation_tool_clicked",
  "export_annotation_created",
  "export_annotation_changed",
  "export_annotation_deleted",
  "export_annotations_restored",
  "export_png_opened",
  "export_png_succeeded",
  "export_png_dismissed",
  "ai_title_generation_requested",
  "ai_title_generation_succeeded",
  "ai_title_dismissed",
  "ai_title_accepted",
  "ai_title_modified",
  "magic_writeback_requested",
  "magic_writeback_skipped",
  "magic_availability_checked",
  "magic_default_resolved",
  "magic_view_requested",
  "magic_view_succeeded",
  "magic_view_restored",
  "magic_preference_changed",
  "space_admin_active",
  "advocacy_message_copied",
  "advocacy_draft_preview_clicked",
  "extension_request_clicked",
  "extension_action_requested",
  "extension_action_succeeded",
  "graph_editor_init_empty",
  "graph_editor_mode_switch_requested",
  "graph_editor_mode_switch_succeeded",
  "editor_load_empty_active_field",
  "swagger_editor_config_empty_with_modal",
  ...(retainFullscreenOpens ? [] : ["fullscreen_opened"]),
  "viewer_source_opened",
  "viewer_source_copied",
  "mermaid_highlight_used",
  "mermaid_highlight_preference_changed",
  "mermaid_highlight_hint_shown",
  "mermaid_highlight_hint_dismissed",
  "viewer_more_menu_opened",
  "deeplink_copied",
  "staleness_hint_shown",
  "staleness_hint_clicked",
  "staleness_hint_dismissed",
  "byline_list_retried",
  "byline_diagram_opened",
  "byline_diagram_source_copied",
  "byline_dismissed",
  "byline_thumbnails_loaded",
  "byline_unplaced_scanned",
  "byline_view_close_requested",
  "whats_new_banner_shown",
  "whats_new_banner_expanded",
  "whats_new_banner_dismissed",
  "whats_new_link_clicked",
  "diagram_revealed",
  "snapshot_fallback_rendered",
  "diagram_attribution_shown",
  "diagram_audience_registration_succeeded",
  "attachment_upload_async_succeeded",
  "attachment_upload_async_skipped",
  "macro_count_snapshot_completed",
  "macro_count_space_changed",
  "macro_convert_job_claimed",
  "macro_convert_job_completed",
  "draft_banner_shown",
  "draft_restored",
  "draft_discarded",
  "draft_banner_dismissed",
  "edit_dup_gate_evaluated",
  "agent_link_connect_clicked",
  "agent_link_session_created",
  "agent_link_setup_shown",
  "agent_link_agent_connected",
  "agent_link_page_read",
  "agent_link_edit_applied",
  "agent_link_disconnected",
  "agent_link_render_completed",
  "agent_link_session_suspended",
  "agent_link_session_resumed",
  "agent_link_session_expired",
  "agent_link_session_extended",
  "agent_link_diagram_read",
  "agent_link_search_performed",
  "agent_link_list_performed",
  "agent_link_identity_resolved",
  "agent_link_oauth_authorized",
  "agent_link_oauth_revoked",
  "agent_link_oauth_chain_revoked",
  "agent_link_diagram_created",
  "agent_link_diagram_updated",
  "agent_link_page_created",
  "agent_link_page_updated",
  "agent_link_mcp_initialized",
  "activation_nudge_clicked",
  "activation_served",
  "activation_cache_miss",
  "activation_diagram_edited",
  "activation_completed",
  "activation_nudge_dismissed",
  "editor_code_panel_toggled",
  "macro_second_diagram_prompt_shown",
  "macro_second_diagram_prompt_clicked",
  "foreign_dialect_hint_shown",
  "foreign_dialect_hint_switch_clicked",
  "foreign_dialect_hint_dismissed",
  "homepage_feed_viewed",
  "homepage_feed_action_clicked",
  "homepage_feed_diagram_opened",
  "homepage_feed_example_expanded",
  "ai_aide_route_accessed",
  "analytics_dashboard_deleted_saved_view",
  "analytics_dashboard_export",
  "analytics_dashboard_inspect_row",
  "analytics_dashboard_loaded_saved_view",
  "analytics_dashboard_page_view",
  "analytics_dashboard_saved_view",
  "attachment_upload_app_fallback_started",
  "attachment_upload_app_fallback_succeeded",
  "attachment_upload_queued",
  "attachment_upload_skipped",
  "attachment_upload_succeeded",
  "click",
  "convert_to_png",
  "customcontent_orphan_macro_repaired",
  "customcontent_orphan_observed",
  "duplication_detect",
  "document_list",
  "get_feature_flags",
  "get_started_page_view",
  "get_started_view_docs",
  "legacy_content_property_macro_repaired",
  "legacy_content_property_restored",
  "legacy_custom_content_by_uuid_restored",
  "load",
  "sync_custom_content",
  "update_custom_content",
  "update_recreate_fallback",
  "upload_attachment",
  "writeback_unbound_first_save",
]);

/**
 * Keep-probability for an event name/action. Defaults to 1 (always emit).
 * The December 2026 emergency factor (src/lib/decemberEmergencySampling.js)
 * multiplies on top for its listed events.
 */
export function sampleRateFor(name: string, now = Date.now()): number {
  return roundSampleRate(baseSampleRateFor(name, now) * decemberEmergencyFactor(name, now));
}

function baseSampleRateFor(name: string, now: number): number {
  let currentRate = 1;
  const dated = Object.prototype.hasOwnProperty.call(DATED_SAMPLE_RATES, name)
    ? DATED_SAMPLE_RATES[name]
    : undefined;
  if (dated) {
    currentRate = now < Date.parse(`${dated.until}T00:00:00Z`) ? dated.before : dated.after;
  } else if (Object.prototype.hasOwnProperty.call(EVENT_SAMPLE_RATES, name)) {
    currentRate = EVENT_SAMPLE_RATES[name];
  } else {
    for (const [prefix, rate] of PREFIX_RULES) {
      if (name.startsWith(prefix)) {
        currentRate = rate;
        break;
      }
    }
  }
  if (!isEventBudgetActive(now)) return currentRate;
  if (OCTOBER_STOP_EVENTS.has(name)) return 0;
  if (OCTOBER_RETAINED_EVENTS.has(name)) return currentRate;
  // The legacy `create_attachment<diagramType>` family has a dynamic suffix.
  // Its error-category emit still bypasses sampling in window.ts.
  if (OCTOBER_REDUCED_EVENTS.has(name) || name.startsWith("create_attachment")) {
    return currentRate / 10;
  }
  return currentRate;
}

/**
 * Occurrences of a sampled name that are sent at full rate, decided by their
 * properties. `attachment_upload_succeeded` is 1% in the budget window, which
 * would leave a handful of the uploads that land after an earlier 401/403
 * (`recovered_from_state`). Those are bounded by the refusals that precede
 * them: about 100 to 200 a week in December 2026 (save-time and view-time
 * upload_denied together), so under 1,000 events a month.
 */
export function sampleRateOverrideFor(name: string, props?: Record<string, unknown>): number | undefined {
  if (name === "attachment_upload_succeeded" && props?.recovered_from_state) return 1;
  return undefined;
}

export interface SampleDecision {
  /** Whether to emit this occurrence. */
  keep: boolean;
  /** The applied rate — stamp as `sample_rate` when < 1 so volume extrapolates. */
  rate: number;
}

/**
 * Decide whether to emit one occurrence of `name`. `rng` is injectable so tests
 * are deterministic; production uses Math.random.
 */
export function decideSample(
  name: string,
  rng: () => number = Math.random,
  now = Date.now(),
  props?: Record<string, unknown>,
): SampleDecision {
  const rate = sampleRateOverrideFor(name, props) ?? sampleRateFor(name, now);
  if (rate >= 1) return { keep: true, rate: 1 };
  if (rate <= 0) return { keep: false, rate: 0 };
  return { keep: rng() < rate, rate };
}
