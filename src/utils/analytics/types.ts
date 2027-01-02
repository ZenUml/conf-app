// src/utils/analytics/types.ts

import type { WelcomeEventProperties } from "@/features/liteWelcome/events";
import type { ProductType } from "./productType";
import type { AppPageAction, AppPageSection } from "./appPage";
import type {
  FeatureArea,
  TitleDraftLookupStatus,
  TitleDraftCopyExperimentId,
  TitleDraftCopyExperimentVersion,
  TitleDraftCopyVariant,
  TitleDraftAddFailure,
  TitleDraftPreviewCloseReason,
  TitleDraftPreviewRenderFailure,
  MacroTypeValue,
  CaptureFailureStage,
  Surface,
  EntryPoint,
  CreationOrigin,
  OperationMode,
  RenderMode,
  RenderGateMode,
  RenderGateOutcome,
  CacheState,
  ContentState,
  PasteFenceLanguage,
  DiagramPasteAction,
  CacheSource,
  PlantUmlRenderer,
  McpViewPlantUmlRenderer,
  McpViewFullscreenOutcome,
  McpViewAction,
  McpViewDownloadFormat,
  McpViewActionOutcome,
  PlantUmlLocalFailureReason,
  PlantUmlUnresolvedInclude,
  PlantUmlPngPurpose,
  PlantUmlPngFailure,
  ContentSource,
  MacroCountSource,
  PaywallPolicySource,
  DashboardFormatFilter,
  DiagramLocationsLoadOutcome,
  DiagramLocationsFilter,
  AgentLinkDisconnectReason,
  AgentLinkExpiryCause,
  AgentLinkRenderOutcome,
  AgentLinkGuardrailRejectReason,
  AgentLinkGuardrailErrorKind,
  AgentLinkGuardrailErrorHint,
  AgentLinkGuardrailDslKind,
  AgentLinkSessionSuspendReason,
  AgentLinkListScope,
  AgentLinkMacroKeySource,
  AgentLinkIdentityFailure,
  AgentLinkFailureStep,
  AgentLinkOAuthRevokeReason,
  AgentLinkOAuthRoute,
  AgentLinkOAuthAtlassianReason,
  AgentLinkAppViewFailure,
  AgentLinkOAuthChainRevokeReason,
  AgentLinkOAuthTokenRefreshOutcome,
  AgentLinkPaywallGate,
  AgentLinkQuotaFullStatus,
  AgentLinkWriteResult,
  AgentLinkMcpButtonPlacement,
  AgentLinkMcpButtonReveal,
  AgentLinkMcpButtonVariant,
  AgentLinkMcpCopyTarget,
  AgentLinkMcpClientChoice,
  AgentLinkMcpCloseSource,
  AgentLinkMcpMode,
  AgentLinkMcpToolOutcome,
  McpProductType,
  AgentLinkAppVariant,
  AgentLinkMcpSessionSource,
  AgentLinkInternalProbeSource,
  AgentLinkMcpSiteSource,
  AgentLinkRenderValidation,
  AgentLinkRenderTypeSource,
  AgentLinkMcpChannel,
  AgentLinkRenderIssue,
  AgentLinkRenderRevisionState,
  AgentLinkRenderNextAction,
  ActivationPath,
  GalleryOpenTrigger,
  SamplePageTrigger,
  CodePanelToggleTrigger,
  InlineEditDiagram,
  InlineEditKind,
  InlineEditRejection,
  InlineEditUnavailableReason,
  SessionReplayEventSource,
  SessionReplayStartCallOutcome,
  ClarityReplayOutcome,
  GraphEditorModeValue,
  EditorReplaceScope,
  EditorInputMethod,
  ContentDeltaBucket,
  CopySource,
  CreateNotFoundShape,
  SaveFailureProbeStatus,
  SpaceProbeStatus,
  AuthoringOutcome,
  MagicFailureReason,
  FeedbackCaptureMethod,
  FeedbackDismissReason,
  FeedbackHandoffOutcome,
  HighlightTargetType,
  HighlightFeedback,
  HighlightFeedbackReason,
  HighlightFeedbackVariant,
  HighlightDismissStage,
  HighlightDismissCause,
} from "./catalog";

/** Bounded class of a FAILED AI Repair job; see src/components/aiRepairFailureKind.ts. */
export type RepairBackendFailureKind =
  | 'syntax_error'
  | 'no_change'
  | 'empty_output'
  | 'reply_not_diagram'
  | 'time_budget'
  | 'exception'
  | 'missing_output'
  | 'unknown';

/** Which parser rejected an AI Repair candidate (backend_failure_kind=syntax_error). */
export type RepairSyntaxErrorKind =
  | 'parse_error'
  | 'lexical_error'
  | 'no_diagram_type'
  | 'gantt_build'
  | 'zenuml_parse'
  | 'openapi_structure'
  | 'plantuml_syntax'
  | 'plantuml_frame'
  | 'other';

/** Sent with macro_save_succeeded for reviewed DSLs and standalone OpenAPI. */
export type PublishReview = Pick<AnalyticsProperties, 'diff_reviewed' | 'diff_change_count' | 'diff_tab_count'>;

/** How the browser recorded the download of a failed Mermaid module. */
export type MermaidModuleTiming = 'not_identified' | 'no_entry' | 'unreadable' | 'zero' | 'nonzero';

export type AnalyticsProperties = {
  // Document diff. Track bounded actions and counts only, never diagram text,
  // names, property values or local draft identifiers.
  /** The specific version submitted for publishing was reviewed. */
  diff_reviewed?: boolean;
  /** Terminal edit session only. Omitted unless a reviewable change existed. */
  diff_review_used?: boolean;
  /** At least one discard succeeded during the same eligible edit session. */
  diff_discarded?: boolean;
  diff_change_count?: number;
  diff_tab_count?: number;
  diff_review_type?: MacroTypeValue | "properties";
  diff_action?: "undo" | "reapply";
  diff_change_kind?: "addition" | "removal" | "replacement" | "property";
  diff_tab_change_count?: number;
  diff_navigation?: "previous" | "next" | "tab_switch";
  diff_change_index?: number;
  diff_close_source?: "back" | "escape" | "close" | "publish" | "discard" | "keep_changes" | "undo";
  diff_discard_scope?: "current_type" | "all";
  diff_discard_count?: number;
  diff_remaining_count?: number;
  diff_failure_kind?: "comparison_limit" | "baseline_changed" | "restore_failed" | "draft_update_failed";
  /** Fullscreen contact recovery. Identifiers are opaque; no email or free text. */
  feature?: 'fullscreen' | 'edit';
  policy_version?: 'fullscreen-contact-v1' | 'edit-contact-v1';
  attempt_id?: string;
  recovery_request_id?: string;
  recovery_grant_id?: string;
  /** `edit` only: the gated editor opens an existing diagram or creates a new one (one shared grant). */
  edit_target?: 'existing_diagram' | 'new_diagram';
  recovery_state?: 'disabled' | 'not_requested' | 'pending_activation' | 'active' | 'expired' | 'unavailable';
  recovery_action?: 'contact_support' | 'plan_usage' | 'return_inline' | 'continue_request' | 'dismiss_notice';
  recovery_outcome?: 'created' | 'reused' | 'activated' | 'already_active' | 'extended' | 'already_applied';
  scenario_codes?: Array<'inspect_details' | 'present' | 'discuss' | 'other'
    | 'fix_or_update' | 'keep_current' | 'prepare_review' | 'other'>;
  access_source?: 'existing' | 'temporary' | 'fail_open';
  duration_days?: number;
  mail_state?: 'queued' | 'accepted' | 'delivered' | 'bounced' | 'failed' | 'delivery_unknown';
  template_version?: string;
  recovery_mail_id?: string;
  support_outcome?: 'customer_replied' | 'next_step_agreed' | 'closed';

  /** Markdown render outcomes; counts only, never document contents. */
  markdown_mermaid_blocks?: number;
  markdown_failed_blocks?: number;
  source_length?: number;
  // Required at call site
  feature_area: FeatureArea;
  surface: Surface;
  // Auto-enriched by tracker (optional for callers)
  client_domain?: string;
  user_account_id?: string;
  /** MCP server events carry an McpProductType instead of a variant. */
  product_type?: ProductType | McpProductType;
  /** Targeted survey campaign identifier; no target identity or answer text. */
  survey_uuid?: string;
  survey_revision?: number;
  /** Cross-product display claim did not produce a banner. */
  survey_claim_result?: 'already_claimed' | 'unavailable' | 'invalid_response';
  /** Visible step when a targeted survey is dismissed, including an in-flight send. */
  survey_phase?: 'invite' | 'form' | 'submitting';
  environment_type?: string;
  /** Forge installation id (app_installed, backend-emitted; #1102). */
  installation_id?: string;
  // Contextual — required when scope implies them
  // Also carried by macro_export_requested/_succeeded/_failed (#435), sent
  // from src/export.js / src/asyncapi-export.js (Forge backend, outside this
  // frontend catalog's enforcement — see the event names' doc comment above).
  // 'none' there means the type genuinely could not be resolved (no
  // customContentId, or the custom-content GET failed), recorded explicitly
  // rather than omitted.
  macro_type?: MacroTypeValue;
  /** Bounded Magic failure category; no diagram text, SVG, or source hash. */
  magic_failure_reason?: MagicFailureReason;
  /** Title-first offer. Never carries the title or the draft source. */
  title_draft_status?: TitleDraftLookupStatus;
  title_draft_failure?: TitleDraftAddFailure;
  /** Present on preview_closed; native host dismissal cannot identify its control. */
  title_draft_close_reason?: TitleDraftPreviewCloseReason;
  /** Preview delay/rejection/empty output; sent on render_delayed/render_failed/reload_clicked. */
  title_draft_render_failure?: TitleDraftPreviewRenderFailure;
  /** Elapsed render time on rendered/render_delayed/render_failed, excluding analytics. */
  title_draft_render_ms?: number;
  /** Mermaid family of the draft: flowchart, sequence, state or er. */
  title_draft_kind?: string;
  /** Model confidence recorded by the batch, 0 to 1. */
  title_draft_confidence?: number;
  /** Present together only for a valid, explicitly assigned offer-copy exposure. */
  title_draft_experiment_id?: TitleDraftCopyExperimentId;
  title_draft_experiment_version?: TitleDraftCopyExperimentVersion;
  title_draft_variant?: TitleDraftCopyVariant;
  /** Opaque per-show ID, carried unchanged through this exposure's funnel. */
  title_draft_exposure_id?: string;
  /** Automatic writeback terminal outcome. Backend is temporary transport only. */
  magic_writeback_outcome?: 'written' | 'existing' | 'miss' | 'source_changed' | 'unavailable' | 'conflict' | 'invalid_target';
  /**
   * Non-sensitive code explaining a writeback `unavailable` outcome, or (on
   * `magic_writeback_skipped`) why the request was not sent; never error text.
   * Client-side values: `unknown`, `remote_<status>`, `client_exception`,
   * `no_user_credential` (backend 403: Forge sent no user token),
   * `guest_viewer` and `anonymous_viewer` (skipped, no backend call).
   */
  magic_writeback_reason?: string;
  /** Automatic Fullscreen assessment; includes a normal absent-artifact state. */
  magic_availability?: 'available' | 'missing_artifact' | 'stale_source' | 'invalid_artifact' | 'unsafe_svg' | 'check_failed';
  /** Initial display outcome after availability and browser-local preference resolve. */
  magic_default_result?: 'magic_shown' | 'original_preferred' | 'original_unavailable' | 'original_render_failed';
  /** Automatic default or deliberate toolbar click; never identifies the diagram. */
  magic_activation?: 'automatic' | 'manual';
  /** Explicit browser-local viewer choice; choosing Original is not a rating. */
  magic_preference?: 'magic' | 'original';
  magic_preference_storage?: 'persistent' | 'session';
  /** Explicit comparative feedback; never inferred from the displayed view. */
  magic_layout_preference?: 'magic' | 'original' | 'no_preference';
  // Diagram viewport pan/zoom. This is the user's explicit control intent, not
  // every intermediate wheel, drag, or pinch callback.
  // `fit` (back to fit) only from the MCP Apps view (agent_link_app_view_zoomed).
  viewport_action?: "zoom_in" | "zoom_out" | "fit_height" | "fit_width" | "fit";
  /** Header relocation is distinct from the existing floating editor toolbar. */
  viewport_control_location?: "header" | "canvas";
  /** Fit/zoom was applied by a ready renderer; disabled controls emit nothing. */
  viewport_outcome?: "applied";
  // Which control the reader used to zoom. `wheel` is one whole Ctrl/Cmd +
  // scroll gesture, not one per step, so a wheel zoom and a button click cost
  // the same one event and the two are directly comparable.
  // `keyboard` only from the MCP Apps view (agent_link_app_view_zoomed).
  viewport_input?: "toolbar" | "wheel" | "keyboard";
  // `viewport_input: wheel` only: whether the gesture held Ctrl/Cmd (a trackpad
  // pinch arrives as Ctrl too) or was a plain wheel. A plain wheel zooms only in
  // Fullscreen and the editor preview; on the page it scrolls and is not sent.
  wheel_modifier?: "none" | "ctrl_meta";
  entry_point?: EntryPoint;
  // Create funnel only (macro_create_started / macro_create_succeeded /
  // macro_create_cancelled). `creation_origin` names the surface that started
  // the create (see CreationOrigin). `creation_flow_id` is generated once per
  // editor iframe, the first time a create event is emitted, and shared by that
  // iframe's start, success and cancel events; it is the join key for one
  // creation. It is not `macro_uuid` (absent for a byline create: there is no
  // macro yet) and not `journey_id` (only on macro_authoring_ended).
  creation_origin?: CreationOrigin;
  creation_flow_id?: string;
  confluence_space?: string;
  macro_uuid?: string;
  // Lifecycle
  operation_mode?: OperationMode;
  // macro_create_cancelled / macro_edit_cancelled: which close control ended
  // the editor session. `host_close` is the Atlassian modal X (view.onClose);
  // `discard_dialog` is the in-app "close without saving" confirmation;
  // `exit_button` is an editor's own cancel control (AsyncAPI Studio).
  close_source?: "host_close" | "discard_dialog" | "exit_button";
  // Whether the editor content differed from what was loaded when it closed.
  // Omitted when the editor cannot tell (AsyncAPI Studio, embed picker).
  had_changes?: boolean;
  // Wall time from editor mount to the close-without-save, in ms.
  editor_open_duration_ms?: number;
  // Shared DSL editor type-tab changes (#562). `from_macro_type` and
  // `to_macro_type` describe the observed UI transition; `macro_type` on the
  // same event is the destination for compatibility with existing breakdowns.
  // `type_requested` records whether the initial type came from an explicit
  // entry-point request (for example, a byline picker) rather than preference
  // restoration. `is_new_macro` reuses the existing create-vs-edit axis.
  from_macro_type?: MacroTypeValue;
  to_macro_type?: MacroTypeValue;
  type_requested?: boolean;
  // Session Replay policy. `macro_create_started` / `macro_edit_started` set
  // source=authoring; the Feedback trigger sets source=feedback. Both record
  // the synchronous SDK start-call outcome. That outcome is intentionally
  // distinct from actual capture: only a later `$mp_replay_id` proves that the
  // recorder became active.
  session_replay_source?: SessionReplayEventSource;
  session_replay_percent?: number;
  session_replay_start_call_outcome?: SessionReplayStartCallOutcome;
  // Microsoft Clarity replay (editor + fullscreen iframes, Lite and
  // Diagramly). Registered as super-properties once
  // per iframe, so no new event is sent. `clarity_session_id` joins a Mixpanel
  // event to its Clarity recording; set only when the outcome is 'started'.
  clarity_replay_outcome?: ClarityReplayOutcome;
  clarity_session_id?: string;
  // Clarity player link of that recording (project / visitor id / session id).
  clarity_replay_url?: string;
  // Milliseconds from the first retained track call to Mixpanel init completion.
  // Registered once per iframe as a super-property (#707).
  analytics_init_ms?: number;
  // analytics_init_degraded (#707): the Forge moduleKey of the iframe whose
  // Mixpanel init degraded, the closed-vocabulary `reason` (shared `reason`
  // field below; today only 'session_replay_config_timeout') and the timeout
  // that elapsed, in ms.
  module_key?: string;
  timeout_ms?: number;
  // Format slice chosen on the dual-format "My API Documents" dashboard
  // (dashboard_format_filtered). "all" = both AsyncAPI and OpenAPI shown.
  format_filter?: DashboardFormatFilter;
  result?: string;
  // AI entry-point impressions (ai_chat_button_shown /
  // ai_repair_button_shown) carry macro_type so their exposed users/volume
  // can be compared directly with the corresponding opened/requested event.
  // AI Chat failure events use only closed-vocabulary categories here. Never
  // attach the raw backend error, prompt, diagram code, or job id.
  failure_reason?: string;
  /** PNG export lifecycle stored in a Confluence page content property. */
  png_export_state?: 'generating' | 'waiting_for_publish' | 'generation_failed' | 'upload_denied' | 'upload_failed' | 'ready' | 'missing';
  /** Bounded reason for a rendered export text placeholder. */
  png_export_placeholder_reason?: 'generating' | 'waiting_for_publish' | 'generation_failed' | 'upload_denied' | 'upload_failed' | 'missing';
  /** Property operation whose failure did not interrupt saving or export. */
  png_export_property_operation?: 'read' | 'create' | 'update';
  /** Why a PNG state property write was skipped rather than failed. */
  png_export_skip_reason?: 'page_unavailable';
  // AI Repair performance lifecycle (ai_repair_requested / _succeeded /
  // _failed), plus the benign ordinary-chat ai_chat_no_change outcome.
  // `duration_ms` below is click-to-visible-result wall time;
  // `backend_duration_ms` is job started-to-terminal time reported by the
  // Diagramly backend; `backend_llm_duration_ms` sums only the backend LLM
  // calls across repair attempts. Keep all three so UI/polling and non-LLM
  // backend overhead remain attributable.
  poll_interval_ms?: number;
  timeout_budget_ms?: number;
  poll_count?: number;
  /** Pasted-code repair experiment; opaque client id, never the backend job id. */
  repair_session_id?: string;
  repair_trigger?: 'manual' | 'paste';
  repair_source_revision?: number;
  auto_repair_enabled?: boolean;
  repair_feature_enabled?: boolean;
  repair_cancel_reason?: 'source_changed' | 'type_changed' | 'document_changed' | 'preference_disabled' | 'editor_closed' | 'error_cleared' | 'user_cancelled';
  repair_preview_source?: 'automatic' | 'hover';
  repair_preview_close_reason?: 'close_button' | 'escape' | 'outside' | 'pointer_leave' | 'enlarge';
  repair_review_source?: 'thumbnail' | 'bar' | 'switch';
  repair_review_path?: 'direct' | 'preview' | 'diff' | 'both';
  repair_dismiss_reason?: 'dismiss_button';
  error_bar_minimized?: boolean;
  paste_lines?: number;
  repair_change_count?: number;
  repair_change_index?: number;
  error_details_reason?: 'default' | 'restored';
  error_copy_target?: 'error' | 'ai_prompt';
  error_copy_outcome?: 'copied' | 'failed' | 'stale';
  error_copy_prompt_version?: 'v1';
  backend_duration_ms?: number;
  backend_llm_duration_ms?: number;
  repair_attempts?: number;
  /** ai_repair_failed only: bounded class of a FAILED Diagramly job, derived
   * from fixed server strings by aiRepairFailureKind.ts. Never the error text. */
  backend_failure_kind?: RepairBackendFailureKind;
  /** ai_repair_failed only, with backend_failure_kind=syntax_error: which parser rejected it. */
  backend_syntax_error_kind?: RepairSyntaxErrorKind;
  /** ai_repair_failed only, failure_phase=start: HTTP status of the start call. */
  start_http_status?: number;
  ai_model?: string;
  reasoning_disabled?: boolean;
  failure_phase?:
    | 'ensure'
    | 'start'
    | 'poll'
    | 'server'
    | 'timeout'
    | 'sync'
    | 'history_load'
    | 'version_restore';
  // Upgrade
  ui_component?: string;
  // Paywall gate evaluation (paywall_gate_evaluated). `gate_fired` = did the
  // Lite paywall block this mount; `macro_count` = the count the decision used;
  // `macro_count_source` = where that count came from / why it was unusable
  // (the #302 fail-open signal). `css_enabled` / `space_paid` / `is_lite` are
  // the other gate inputs, captured so a not-fired decision is fully explained.
  // `space_paid_scope` = which grant satisfied `space_paid` — 'user_license'
  // (per-requester extension), 'space_license' (whole-space extension or a
  // paid plan), or 'paid_rail' (D1 ForgeInstallation trial-window
  // suppression — a recent Full/Diagramly install on the same tenant, NOT a
  // real license; see functions/api/space-status.ts checkPaidRail). Lets
  // user-level, space-level, and paid-rail unlocks be measured separately.
  gate_fired?: boolean;
  macro_count?: number;
  macro_count_source?: MacroCountSource;
  css_enabled?: boolean;
  // Which policy produced the effective Lite paywall decision on this
  // evaluation (lite-paywall-default-on): `default_on` when the backend
  // explicitly returned `PAYWALL_EXEMPT: false`, `exemption` when it returned
  // `true`, `fail_open` when the property was absent or unusable. See
  // PaywallPolicySource in catalog.ts for the full contract.
  paywall_policy_source?: PaywallPolicySource;
  space_paid?: boolean;
  space_paid_scope?: 'user_license' | 'space_license' | 'paid_rail';
  // paywall-rhythm W1: which path the user picked on the last-continue
  // commitment prompt. 'continue_last' burns the final attempt; 'unlock' and
  // 'ask_admin' route to the bundle CTA / advocacy copy without burning it.
  commitment_answer?: 'unlock' | 'ask_admin' | 'continue_last';
  // paywall-rhythm W2: which tier of investment-mirror copy was shown with
  // this event. 'space' ships first (client-side macro count); 'personal' and
  // 'team' arrive with the /api/user-diagram-stats endpoint.
  mirror_level?: 'personal' | 'space' | 'team';
  is_lite?: boolean;
  source?: string;
  // Embed AutoConvert lifecycle. Absent when the Forge context has no cloudId
  // or the link cannot be parsed; false is reserved for the rejected
  // cross-tenant path. The raw deeplink/cloudId must never be tracked.
  is_same_site?: boolean;
  // Daily macro-count inventory snapshots. These events are emitted by the
  // Cloudflare backend, but their scalar property vocabulary lives here as the
  // cross-runtime analytics contract. Snapshot payloads must never include
  // content rows, page/content ids, titles, logical hashes, or raw errors.
  run_id?: string;
  captured_at?: string;
  space_key?: string;
  space_count?: number;
  content_count?: number;
  changed_space_count?: number;
  zeroed_space_count?: number;
  sequence_count?: number;
  graph_count?: number;
  openapi_count?: number;
  mermaid_count?: number;
  plantuml_count?: number;
  markdown_count?: number;
  unknown_count?: number;
  type_request_count?: number;
  chunk_count?: number;
  change_reason?: "new" | "changed" | "zeroed";
  previous_total?: number;
  current_total?: number;
  delta_total?: number;
  previous_sequence_count?: number;
  current_sequence_count?: number;
  previous_graph_count?: number;
  current_graph_count?: number;
  previous_openapi_count?: number;
  current_openapi_count?: number;
  previous_mermaid_count?: number;
  current_mermaid_count?: number;
  previous_plantuml_count?: number;
  current_plantuml_count?: number;
  previous_markdown_count?: number;
  current_markdown_count?: number;
  previous_unknown_count?: number;
  current_unknown_count?: number;
  // AsyncAPI member of the same COUNT_FIELDS family (registered 2026-12-05).
  previous_asyncapi_count?: number;
  current_asyncapi_count?: number;
  failure_stage?: string;
  completed_type_count?: number;
  last_completed_type?: string;
  processed_contents?: number;
  processed_spaces?: number;
  // Lite->Full macro conversion (vendor-operated queue). Same backend-emitted
  // contract as the snapshot block above: never include page/content bodies,
  // titles, or raw errors. `convert_job_id` is our own D1 row id, not an
  // Atlassian identifier. `convert_skip_reason` is a closed vocabulary so the
  // phase-2 decision ("is embed demand real?") is a groupBy, not a text mine.
  convert_dry_run?: boolean;
  convert_request_source?: string;
  convert_failure_stage?:
    | "claim"
    | "page_read"
    | "bodies_fetch"
    | "content_create"
    | "adf_rewrite"
    | "page_update"
    | "pages_failed"
    | "report";
  // PlantUML paste normalisation (conf-app#632)
  diagrams_pasted?: number;
  paste_truncated?: boolean;
  // ADR-0010 self-hosted PlantUML rendering
  plantuml_renderer?: PlantUmlRenderer | McpViewPlantUmlRenderer;
  // MCP Apps view (agent_link_app_view_rendered): whether the host offered
  // the fullscreen display mode, i.e. whether the view showed its button.
  fullscreen_available?: boolean;
  // agent_link_app_view_fullscreen_requested only.
  fullscreen_outcome?: McpViewFullscreenOutcome;
  // agent_link_app_view_zoomed: whether the view was in fullscreen.
  fullscreen_active?: boolean;
  // agent_link_app_view_action_used only.
  view_action?: McpViewAction;
  download_format?: McpViewDownloadFormat;
  action_outcome?: McpViewActionOutcome;
  plantuml_failure_reason?: PlantUmlLocalFailureReason;
  plantuml_unresolved_include?: PlantUmlUnresolvedInclude;
  // ADR-0010: a GitHub C4-PlantUML URL include was rewritten to the hosted C4
  // library for this render. On macro_viewed (local renders) and on
  // plantuml_local_render_failed. Absent when nothing was rewritten.
  plantuml_include_rewritten?: boolean;
  // ADR-0010 step 6: on plantuml_png_produced / plantuml_png_failed.
  plantuml_png_source?: PlantUmlRenderer;
  plantuml_png_purpose?: PlantUmlPngPurpose;
  plantuml_png_failure?: PlantUmlPngFailure;
  // True when a backup raster was drawn (local) or re-fetched (server) at a
  // higher resolution so it reaches the PDF column width (resolution.ts).
  plantuml_png_upscaled?: boolean;

  // AI
  prompt_length?: number;
  generation_source?: string;
  accepted_title?: string;
  suggestion_id?: string;
  chat_message_count?: number;
  turn_index?: number;
  input_source?: "typed" | "suggestion" | "syntax_repair";
  // AI Chat prompt submissions and AI Repair requests use this to distinguish
  // an explicit user retry from the first attempt. Pair with ai_model to compare
  // the normal model with the stronger repair fallback.
  retry_after_failure?: boolean;
  // Shared by the AI-chat open/close + code-visibility toggles and by
  // editor_code_panel_toggled (the editor's left source pane). Always the
  // state the surface moved INTO, never the state it came from.
  interaction_state?: "opened" | "closed" | "shown" | "hidden";
  // editor_code_panel_toggled only: which affordance the user used. Separate
  // from `interaction_state` because the two answer different questions — how
  // often the panel is hidden vs. which control gets reached for — and only
  // 'gutter_drag' is one-way (there is no drag-open).
  code_panel_trigger?: CodePanelToggleTrigger;
  // editor_preview_element_clicked only (P6 measurement). The first element
  // clicked in the editor preview, what came before it, and what followed it
  // inside the 10 s window.
  preview_target_kind?: "node" | "cluster" | "edge" | "label";
  preview_zoomed_in_before?: boolean;
  preview_code_panel_hidden?: boolean;
  preview_drag_count_before?: number;
  preview_background_click_count_before?: number;
  preview_click_count_in_window?: number;
  preview_double_click_count_in_window?: number;
  preview_source_focused_in_window?: boolean;
  preview_source_changed_in_window?: boolean;
  preview_window_completed?: boolean;
  preview_ms_since_editor_open?: number;
  // editor_inline_edit_* and editor_source_selection_hint_shown identify the Mermaid label kind. Bounded values:
  // never the edited text, the actor or node id, or the message index.
  inline_edit_kind?: InlineEditKind;
  /**
   * Diagram type being edited or demonstrated in the introduction. Optional
   * because events sent before flowchart inline edit carry none (read absent
   * as 'sequence').
   */
  inline_edit_diagram?: InlineEditDiagram;
  /** mermaid_inline_edit_intro_shown: the example starts in its final state. */
  inline_edit_intro_reduced_motion?: boolean;
  /** editor_inline_edit_unavailable: why it is read-only (absent on events sent before 2026-11-21). */
  inline_edit_unavailable_reason?: InlineEditUnavailableReason;
  /** editor_inline_edit_rejected: the EditRejection reason. */
  inline_edit_rejection?: InlineEditRejection;
  /** editor_inline_edit_cancelled: Esc, or the box closed with unchanged text. */
  inline_edit_cancel_reason?: "escape" | "unchanged";
  /** Participant edits only: the participant has an alias (`participant A as Alice`). */
  inline_edit_had_alias?: boolean;
  /** Time the text box was open, on succeeded / rejected / cancelled. */
  inline_edit_ms_open?: number;
  change_kind?: "request" | "syntax_repair" | "undo" | "rollback";
  version_id?: string;
  version_number?: number;
  version_count?: number;
  // Published macro Versions. version_number is the selected revision (the
  // target for a write), latest_version_number is the pre-write baseline.
  // The preview mode is absent on Undo, which runs in the parent viewer.
  version_history_mode?: 'diagram' | 'code' | 'diff';
  comparison_from_version?: number;
  version_comparison_type?: 'previous' | 'custom';
  previous_version_history_mode?: 'diagram' | 'code' | 'diff';
  is_historical?: boolean;
  restore_action?: 'restore' | 'undo';
  /** New Confluence revision confirmed by a successful restore or Undo. */
  saved_version_number?: number;
  is_retry?: boolean;
  error_category?: "syntax_error";
  lines_added?: number;
  lines_removed?: number;
  cancel_reason?: "panel_closed" | "component_unmounted";
  close_reason?: "user_closed";
  // Planned Mermaid highlight viewer feedback. All are bounded interaction
  // fields only: never add source, node/edge IDs or text, diagram IDs, free
  // text, or customer data. `highlight_target_type` is used by the once-per-
  // viewer-session `mermaid_highlight_used` event (including a first group
  // hover or selection); feedback fields are used
  // only by their corresponding planned prompt events.
  highlight_target_type?: HighlightTargetType;
  highlight_feedback?: HighlightFeedback;
  highlight_feedback_reason?: HighlightFeedbackReason;
  highlight_feedback_variant?: HighlightFeedbackVariant;
  highlight_dismiss_stage?: HighlightDismissStage;
  // Canvas pill only: how many highlight uses preceded `feedback_shown`
  // (the pill waits for the third), and whether `feedback_dismissed` came
  // from the × button or the 10 s auto-dismiss.
  highlight_use_count?: number;
  highlight_dismiss_cause?: HighlightDismissCause;
  highlight_enabled?: boolean;
  // Feedback
  feedback_score?: number;
  feedback_text?: string;
  // csat_reply_displayed: time from the start of the reply lookup to the mounted
  // notice, and whether that passed the 1.5 s banner decision deadline.
  csat_reply_late?: boolean;
  csat_reply_wait_ms?: number;
  // In-product support request funnel. These properties describe interaction
  // state only. Never add description text, screenshot bytes, diagram source,
  // or other report content to analytics.
  host_module?: string;
  feedback_capture_method?: FeedbackCaptureMethod;
  feedback_has_screenshot?: boolean;
  feedback_dismiss_reason?: FeedbackDismissReason;
  feedback_handoff_outcome?: FeedbackHandoffOutcome;
  // Confluence custom-content version number the reporter was looking at
  // (integer only, never diagram source). Sent on feedback_report_submit_*
  // when known; absent for surfaces with no loaded diagram.
  custom_content_version?: number;
  // Join keys between the viewer iframe and the Feedback modal iframe, which
  // are separate Mixpanel sessions. `feedback_token` is the per-open random id;
  // `viewer_replay_id` is the viewer's `$mp_replay_id`. Both are registered as
  // super-properties, never report content.
  feedback_token?: string;
  viewer_replay_id?: string;
  // Content
  content_id?: string;
  content_type?: string;
  content_status?: string;
  page_id?: string;
  custom_content_id?: string;
  attachment_name?: string;
  /** Sorted key names (never values) of a macro config with no customContentId, on macro_export_failed `missing_custom_content_id`. */
  macro_config_keys?: string;
  /**
   * macro_export_failed with no customContentId: 'empty' = a config object with
   * no key of ours (failure_reason `empty_macro_config`), 'absent' = no config
   * object, 'present' = keys but no id (both `missing_custom_content_id`).
   */
  macro_config_state?: 'absent' | 'empty' | 'present';
  // Load-failed recovery panel — "Try again" (load_failed_retry_clicked /
  // load_failed_retry_resolved). `retry_attempt` counts retries of the SAME
  // macro inside one browser session and starts at 1; it survives the reload
  // through the sessionStorage marker, so attempt 2+ marks a user who retried
  // a failure that had already failed a retry. `retry_outcome` is the state the
  // viewer reached after the reload: 'recovered' = the diagram rendered,
  // 'failed_again' = the terminal panel came back.
  retry_attempt?: number;
  retry_outcome?: 'recovered' | 'failed_again';
  // Snapshot attachments: which flow wrote it, and fallback freshness.
  snapshot_trigger?: 'save' | 'editor_backfill' | 'viewer_backfill';
  snapshot_age_days?: number;
  // Why a best-effort snapshot write was skipped rather than failed
  // (snapshot_backfill_skipped). `no_write_permission`: the app-auth upload was
  // denied (401/403) — typically a read-only viewer with no attachment-write
  // permission. `page_not_published`: the host page is an unpublished draft
  // (404) so there is nothing to attach to yet; the save-path/backfill
  // self-heals once the page is published. `rate_limited`: Confluence answered
  // 429 to the lookup or the write; a later view backfills.
  snapshot_skip_reason?: 'no_write_permission' | 'page_not_published' | 'rate_limited';
  // Who wrote the snapshot (snapshot_created), or whose write failed last
  // (snapshot_backfill_skipped, snapshot_create_failed): `user` = the viewer
  // or editor as themselves, `app` = the app after the user's write was denied.
  snapshot_writer?: 'user' | 'app';
  // Only on snapshot_create_failed after a same-name 400 with no winner found.
  // A failed read makes the result inconclusive even if the other read missed.
  snapshot_recovery_outcome?: 'no_match' | 'lookup_failed';
  // Diagram attribution and impact (Phase 1). These values intentionally
  // exclude viewer keys, attribution names, and other users' account IDs.
  has_last_updated_by?: boolean;
  has_audience_count?: boolean;
  // Whether the diagram met the viewport rule when the 3s dwell timer fired.
  // `false` identifies the registrations produced by the ready-watcher path,
  // which armed the timer without any viewport check before 2026-09-02.
  was_intersecting?: boolean;
  // Which element the audience dwell gate watched. `footer` means the diagram
  // node was unavailable and the gate fell back to the 29px attribution strip,
  // which is the pre-2026-09-02 behaviour rather than the intended one.
  gate_target?: 'diagram' | 'footer';
  space_admin_count?: number;
  error_kind?: string;                 // failure class, e.g. 'http' | 'network' | 'other'
  // Join key on every `attachment_upload_*` event (model/Attachment.ts
  // UploadContext), mirroring the backend joinKeyProps() in src/export.js so
  // analysts can left-join uploads -> exports on (cloud_id, custom_content_id,
  // page_id).
  cloud_id?: string;
  // Restored 2026-09-03 after the `app_first_seen` Mixpanel emit was deleted:
  // the property is NOT dead. src/export.js `joinKeyProps()` (:203) stamps
  // `account_id` on every export event, and mixpanelService's /import call
  // reads it back as the event's `distinct_id` (:239). The declaration keeps
  // the typed frontend path able to carry the same key without a cast.
  account_id?: string;
  // True when the current user is resolved to be a space admin of the current
  // space. Set on `space_admin_active` (Phase 5a admin-activity probe) and, from
  // Phase 5b, on every page-banner event so the funnel can be split by audience.
  // See utils/paywall/spaceAdminProbe.ts.
  is_space_admin?: boolean;
  // True when the page-banner iframe received the previous page's space after
  // a Confluence SPA navigation and the space was corrected from the page URL.
  // Set on paywall page-banner events; a forward navigation that now shows no
  // banner sends no event, so this counts corrected banners, not all stale loads.
  space_context_stale?: boolean;
  // Phase 5b: WHICH gate admitted the paywall page banner, and therefore which
  // copy/CTA set the user saw.
  //   'editor'      — legacy gate: this user created/edited a macro in the last
  //                   30 days. Sees "ask an admin" advocacy copy.
  //   'space_admin' — new gate: this user is a space admin of an over-limit
  //                   space, regardless of whether they author diagrams. Sees
  //                   the direct-purchase copy (Enterprise Bundle) instead.
  // A user who is BOTH is reported as 'space_admin' — the stronger audience.
  // This is the primary split for judging Phase 5b: 60d baseline was 358 unique
  // users reached on the 'editor' gate across 19 CSS tenants, against 5,021
  // unique space admins already loading the banner iframe unreached.
  banner_audience?: 'editor' | 'space_admin';
  // Impression metadata on every page-banner event. `show_count` is
  // the 1-based ordinal of the CURRENT impression for this browser+tenant+space
  // (prior showCount + 1); `hours_since_last_shown` is the whole-hour gap since
  // the previous impression and is absent on a first impression. These fields
  // describe exposure; they do not limit when the banner appears.
  show_count?: number;
  hours_since_last_shown?: number;
  // Advertised annual price on the bundle CTA at click time (USD, per space).
  // Recorded on the event so a later price change stays comparable.
  bundle_price_usd?: number;
  /** Seasonal offer advertised on the CTA or forwarded to Stripe. */
  bundle_offer?: 'black_friday_2026';
  /** Confirmed unpaid rows offering a one-space checkout on Plan and usage. */
  purchasable_space_count?: number;
  /** Per-space Lite limit at the time of a checkout action. */
  macro_limit?: number;
  // JSM Apply Extension automation. `extension_action` is the fixed policy
  // command, never an arbitrary duration. Initial grants are requester-only
  // for 7 days; feedback grants renew the same requester for 60 days.
  // `extension_action_outcome` distinguishes a real write from an idempotent
  // replay, while `extension_failure_stage` is deliberately low-cardinality.
  extension_action?: 'initial' | 'feedback';
  extension_action_outcome?: 'applied' | 'already_applied';
  extension_scope?: 'user';
  extension_days?: 7 | 60;
  extension_failure_stage?:
    | 'request_validation'
    | 'tenant_resolution'
    | 'space_validation'
    | 'paid_status'
    | 'idempotency'
    | 'license_write'
    | 'license_verify'
    | 'unexpected';
  // Attribution token embedded in the Stripe Payment Link URL
  // (`<clientDomain>__<spaceKey>`, sanitised to Stripe's [A-Za-z0-9_-]).
  // Stripe returns it verbatim on the Checkout Session, so a $299 payment
  // joins back to the exact bundle CTA click without manual reconciliation.
  client_reference_id?: string;
  // Bundle checkout funnel join key: a random id made when the checkout link is
  // built, sent on paywall_bundle_cta_clicked and on every bundle_checkout_* event.
  checkout_click_id?: string;
  // Which Bundle CTA built the checkout link.
  checkout_surface?: 'plan_usage' | 'upgrade_prompt';
  // bundle_checkout_redirected: whether the handoff page was served.
  handoff_outcome?: 'served' | 'invalid_ref';
  // bundle_checkout_continued: what sent the buyer to Stripe.
  checkout_trigger?: 'auto' | 'button';
  countdown_stopped?: boolean;
  // bundle_checkout_continued: where the buyer was sent. `session` = a
  // server-created Checkout Session (no custom fields); `payment_link` = the
  // fixed Payment Link (no session key, a promotion code, or Stripe failed).
  checkout_target?: 'session' | 'payment_link';
  // bundle_checkout_open_result: why router.open did not open the handoff page.
  checkout_open_outcome?: 'declined' | 'error';
  // Cohort targeting (cohorts_refreshed). `cohorts` = comma-joined cohort list
  // the refresh resolved; empty string = user in no cohort (still a successful
  // refresh). `cohort_count` = same list's length, for numeric filtering.
  cohorts?: string;
  cohort_count?: number;
  // Lite byline activation (byline_*). `page_has_diagram` / `diagram_count`
  // describe the page the modal opened on — the two populations behave
  // differently (index-a-diagram vs create-the-first-one) and the create
  // funnel must be measurable separately for each. `macro_types` is the
  // comma-joined set found on the page, in the same lowercase vocabulary as
  // `macro_type`, empty string when none.
  // `dwell_ms` = modal mount → close, carried on byline_dismissed so a
  // fat-finger open is distinguishable from a real look.
  page_has_diagram?: boolean;
  diagram_count?: number;
  macro_types?: string;
  dwell_ms?: number;
  // Byline listing health. Nothing on the listing path rejects — forgeRequest
  // resolves error bodies — so a 403 or rate-limit is otherwise reported as a
  // page with zero diagrams. `listing_failed` marks a `diagram_count: 0` that
  // means "unknown" rather than "none", which matters because byline_opened is
  // the Phase 1 readout; `failed_type_count` counts the probed custom-content
  // types that errored, so a partial failure is visible too.
  listing_failed?: boolean;
  failed_type_count?: number;
  // Which trigger put the byline's paste link on the clipboard
  // (advocacy_message_copied, ui_component: 'byline_created_link'). 'auto' is
  // the copy performed for the user at save; 'manual' is the button. They fail
  // for different reasons — the automatic write is not user-gesture-initiated
  // inside the Forge iframe — and a run of 'manual' copies against one created
  // link means the automatic one is not surviving to the paste.
  copy_trigger?: 'auto' | 'manual';
  // Was the host page already in the Confluence editor when the byline opened.
  // Carried on every byline event because it splits two genuinely different
  // journeys — reader-discovers-the-app vs author-mid-edit — and because the
  // detection degrading to false is otherwise indistinguishable from "nobody
  // opens the byline while editing".
  host_in_editor?: boolean;
  // byline_create_clicked / _diagram_created / _create_cancelled: what the editor
  // opened on. 'example' = the panel's example, 'blank' = empty, 'starter' = the
  // usual starter template (list chips and the failed-listing picker).
  create_source?: "example" | "blank" | "starter";
  // `enrolled` means the installation renders the byline. Since the
  // 2026-08-22 general rollout that is every installation with a resolvable
  // cloudId, so `not_enrolled` is no longer emitted — it is retained here
  // because historical events in Mixpanel still carry it, and dropping it from
  // the union would make that data untypeable. `no_signal` is the distinct
  // live case where the runtime gave us no cloudId at all: it still suppresses,
  // and it must not collapse into the same value as a deliberate hide.
  byline_visibility_reason?:
    | "full_present"
    | "full_absent"
    | "full_stale"
    | "enrolled"
    | "not_enrolled"
    | "no_signal";
  // Byline thumbnails: how many of `diagram_count` resolved to a backup-PNG
  // attachment. Coverage is the whole question for this feature — diagrams
  // saved before the attachment backup existed, failed captures, and viewers
  // without attachment read permission all land here as a shortfall, and a
  // consistently low ratio means the visual index is not worth its requests.
  thumbnail_count?: number;
  // byline_unplaced_scanned. How many of the page's listed diagrams no macro on
  // the published page references — a diagram saved from the byline and never
  // pasted. Read against `diagram_count` from the same event. Deliberately
  // absent rather than 0 when the ADF could not be read: "scanned, found none"
  // and "could not scan" must not collapse into the same number.
  // Also carried by unplaced_banner_evaluated / _shown, where it is the
  // VERIFIED count from that load's own ADF scan — not the marker's stored
  // one, which may name diagrams the user has since pasted.
  unplaced_count?: number;
  // unplaced_banner_evaluated. Date.now() − the updatedAt of whichever RECORD
  // admitted the load — the content property on the gated path, the localStorage
  // marker on the fallback (`unplaced_source` says which). Named for the marker
  // because that store came first; it measures the same thing either way: how
  // long ago the byline last observed these diagrams unplaced. Read against
  // `result`, it says how quickly a stale record is discovered — a large age on
  // an 'all_placed' result means we kept paying for the verification scan long
  // after the user fixed the page.
  unplaced_marker_age_ms?: number;
  // diagram_revealed: how long between the surface requesting the reveal (just
  // before it reloaded the page) and the macro claiming it. Spans a full
  // Confluence page load, so it is a page-weight number as much as ours — read
  // against REVEAL_TTL_MS, which is what a slower page would have exceeded.
  reveal_age_ms?: number;
  // diagram_comment_posted (#1047). has_creator_mention: the comment @mentions
  // the diagram's creator (false for an app-account creator, or when the
  // creator is unknown). is_read_back: the post got a 5xx or no answer, and
  // reading the comments back found it saved.
  has_creator_mention?: boolean;
  is_read_back?: boolean;
  // diagram_comment_posted / post_failed: a new thread or a reply to one.
  comment_kind?: 'thread' | 'reply';
  // diagram_comment_posted (thread): the thread has a pin on the diagram.
  has_pin?: boolean;
  // diagram_comment_posted (thread): the pin is on a diagram element and follows
  // it after edits (item 279; ZenUML only so far). Never the element's key or text.
  has_element_anchor?: boolean;
  // diagram_comment_state_changed / state_change_failed.
  state_change?: 'resolved' | 'reopened' | 'pin_moved';
  // diagram_added_to_page: which step produced a 'forbidden' or 'failed'
  // result. `result` alone is a bucket — 'failed' covers a Confluence 5xx, an
  // unparsable page body and a macro key we refused to guess, which need
  // different fixes and would otherwise be indistinguishable in the readout.
  failure_reason?: string;
  // The response code behind a failure_reason that came from an HTTP call
  // ('page_read_failed', 'page_write_failed'). Absent for the others, which
  // never made a request that returned one.
  http_status?: number;
  // Sample page (src/sample-page.js, server-side). editors_30d: distinct last
  // editors in the chosen space over 30 days (sample_page_created).
  // failed_step: draft | custom_content | publish | search | pages | spaces |
  // space permissions (sample_page_skipped reason=failed). removal: trashed |
  // archived | deleted, and days_since_created (sample_page_removed).
  editors_30d?: number;
  // Sample-page experiment arm: treatment (page created) or holdout (no page,
  // stable SHA-256 split of the site with HOLDOUT_SALT in
  // src/sample-page-variants.js). On _created, _removed and _skipped
  // reason=holdout.
  group?: "treatment" | "holdout";
  // sample_page_skipped reason=existing_usage: which of our Confluence apps
  // already has diagrams on the site (full_or_diagramly: only macro keys the
  // two apps share were found), and how it was found (content_type: custom
  // content of an installed app; macro: macros on pages, which also covers an
  // uninstalled app).
  existing_product?: "lite" | "full" | "diagramly" | "full_or_diagramly";
  existing_via?: "content_type" | "macro";
  failed_step?: string;
  removal?: "trashed" | "archived" | "deleted";
  days_since_created?: number;
  // Diagram locations (Plan and usage, plan_usage_locations_*). Counts and
  // outcomes only: no page ids, page titles, search text or space keys, which
  // are customer content. `page_index` counts fetched batches from 0.
  load_outcome?: DiagramLocationsLoadOutcome;
  locations_filter?: DiagramLocationsFilter;
  listed_count?: number;
  hidden_count?: number;
  has_more?: boolean;
  page_index?: number;
  // Which store armed the unplaced banner. 'property' is the Confluence content
  // property — cross-user, and gated server-side by displayConditions, so the
  // iframe only boots on pages that have it. 'marker' is the per-browser
  // localStorage fallback, used when the property write was denied.
  //
  // Read as a ratio this is the health of the whole cross-user path: a rising
  // 'marker' share means property writes are failing in the field and the
  // banner has quietly degraded to creator-only reach.
  unplaced_source?: 'property' | 'marker';
  // unplaced_banner_evaluated, result 'yielded'. Which higher-priority banner
  // took the page instead. Two Confluence modules render two iframes, so this
  // notice stands down rather than stack — and the count says how often the
  // page's one banner slot was already spoken for, which is the only way to
  // tell "nobody sees this" apart from "nobody has unplaced diagrams".
  suppressed_by?: 'paywall' | 'paywall-admin' | 'paywall-unknown' | 'team-share' | 'csat';
  // team_share_* events. Whether the saved diagram had a usable title (never the
  // title itself) and the site's diagram count when the prompt was armed.
  has_diagram_title?: boolean;
  site_diagram_count_bucket?: '1' | '2-5';
  // team_share_copied: what was copied and how the clipboard write went.
  copy_kind?: 'message' | 'link';
  copy_method?: 'clipboard_api' | 'exec_command' | 'manual_fallback';
  // team_share_dismissed.
  dismiss_kind?: 'not_now';
  // macro_icon_requested (backend). Which icon Confluence loaded, and the
  // request's coarse client facts; no raw User-Agent or IP.
  icon?: 'mermaid' | 'swagger' | 'drawio';
  event_source?: 'backend';
  $browser?: string;
  $browser_version?: number;
  $os?: string;
  $city?: string;
  $region?: string;
  mp_country_code?: string;
  // insert_hint_* events. The macro tab on show: 'mermaid' | 'drawio' | 'swagger'.
  insert_hint_tab?: 'mermaid' | 'drawio' | 'swagger';
  // insert_hint_tab_changed: what moved the tab. Auto rotation is not tracked.
  insert_hint_source?: 'click' | 'keyboard';
  // insert_hint_shown: which impression of this account's three this is.
  insert_hint_impression?: number;
  // insert_hint_dismissed: how long the strip was on screen.
  insert_hint_visible_ms?: number;
  // All four insert_hint_* events: who the banner is for. 'never_creator' has
  // created no diagram of this app on this site; 'lapsed_creator' last created
  // more than 30 days ago. Active creators are not shown the banner.
  insert_hint_audience?: 'never_creator' | 'lapsed_creator';
  // All insert_hint_* events: how the site got the hint. 'site_rule' = a
  // hand-kept installContext rule of the insert-hint-enabled flag;
  // 'new_install' = enabled by the first-touch worker for a new install
  // (attribute rule insertHintAuto = new-install). Events before 2026-12-08
  // have no value and are all site_rule.
  insert_hint_rollout?: 'site_rule' | 'new_install';
  // entry_point_exposed: which entry point was shown, and the dedupe window.
  entry_point_surface?: 'insert_menu' | 'homepage_feed' | 'admin_get_started' | 'apps_page' | 'space_page';
  exposure_window?: 'site_variant_utc_day' | 'account_site_30d';
  // entry_point_exposed (browser): ISO start of this account's 30-day cycle.
  exposure_cycle_start?: string;
  // app_page_* events (src/utils/analytics/appPage.ts). The entry is
  // `entry_point_surface` ('apps_page' | 'admin_get_started'); the variant is
  // `product_type`. `app_page_layout` names the design that rendered.
  app_page_layout?: 'get_started' | 'workspace';
  // app_page_section_shown / app_page_action_clicked: the section scrolled
  // into view, or the section the clicked control sits in.
  app_page_section?: AppPageSection;
  // app_page_action_clicked: which control.
  app_page_action?: AppPageAction;
  // app_page_action_clicked on the recent-diagrams card: which tab
  // ('mine' = the viewer contributed; 'site' = anything the viewer can read).
  // Also on app_page_section_shown for `recent`: the tab it opened on.
  recent_tab?: 'mine' | 'site';
  // app_page_action_clicked `create_dialog_closed`: how the create dialog closed.
  create_dialog_close_source?: 'done' | 'close_button' | 'escape' | 'overlay';
  // app_page_action_clicked `getting_started_toggle` / `help_toggle`: the
  // section is open after the click.
  is_expanded?: boolean;
  // App page A/B test (src/utils/appPageExperiment.ts). `app_page_arm` is the
  // half the site is assigned to by its cloudId, on every Lite and Full event
  // (so downstream conversions split by it too), whether or not the test runs
  // for the site. `is_app_page_experiment_on` (app_page_* events on the Apps
  // page) says whether it ran on this load: the flag app-page-workspace-enabled
  // was on for the site and no dev override applied. Compare new_page vs
  // old_page among rows with is_app_page_experiment_on = true; the page that
  // actually rendered is `app_page_layout`.
  app_page_arm?: 'new_page' | 'old_page';
  is_app_page_experiment_on?: boolean;
  // app_page_* events: the site's Lite usage when the page loaded.
  // 'no_limit' on Full; 'unknown' when the usage lookup failed or was slow.
  usage_state?: 'over_limit' | 'within_limit' | 'no_limit' | 'unknown';
  // app_page_* events (Lite): spaces over the per-space limit, and the site's
  // stored diagram total, from /api/plan-usage. Omitted when unknown.
  over_limit_space_count?: number;
  site_macro_count?: number;
  // app_page_* events and plan_usage_viewed: the viewer is in a site or
  // Confluence admin group (src/utils/siteAdmin.ts). Omitted when unknown.
  is_site_admin?: boolean;
  // app_page_* events: the viewer contributed to at least one diagram on this
  // site (CQL `contributor = currentUser()`). Omitted when unknown.
  has_own_diagrams?: boolean;
  // All insert_hint_* events from the one-line strip carry 'strip'; 'animation'
  // is the earlier full banner. insert_hint_expanded: "Show me" was clicked.
  insert_hint_design?: 'strip' | 'animation';
  welcome_experiment?: WelcomeEventProperties["welcome_experiment"];
  welcome_arm?: WelcomeEventProperties["welcome_arm"];
  welcome_tab?: WelcomeEventProperties["welcome_tab"];
  welcome_source?: WelcomeEventProperties["welcome_source"];
  welcome_example?: WelcomeEventProperties["welcome_example"];
  welcome_selection?: WelcomeEventProperties["welcome_selection"];
  welcome_visible_ms?: number;
  welcome_skip_backfilled?: boolean;
  welcome_full_status_ms?: number;
  welcome_pending_reads?: Array<'first_touch' | 'exemptions' | 'full_status'>;
  welcome_read_retries?: string[];
  welcome_skip_occurred_at_ms?: number;
  welcome_interacted?: boolean;
  welcome_close_method?: WelcomeEventProperties["welcome_close_method"];
  welcome_return_visit?: boolean;

  // page_editor_opened: ISO start of this account's 30-day cycle on this site.
  editor_cycle_start?: string;
  // whats_new_* events. `whats_new_release_id` is the release's stable id from
  // src/utils/whatsNew/releases.ts (e.g. '2026-10'), never its copy.
  whats_new_release_id?: string;
  // whats_new_banner_shown: which impression of this release this browser is on.
  whats_new_show_count?: number;
  // whats_new_banner_dismissed: whether the list was opened before dismissing.
  whats_new_expanded?: boolean;
  // whats_new_link_clicked: the item's stable id within its release.
  whats_new_item_id?: string;
  // diagram_added_to_page, from the placement picker. Where the diagram went
  // among the page's top-level blocks.
  placement_position?: "start" | "middle" | "end";
  // diagram_added_to_page and placement_picker_opened: top-level blocks on the
  // page. A short page has few places to choose from, so read position with it.
  placement_block_count?: number;
  // diagram_added_to_page: the user left the preselected end-of-page gap alone.
  // A high share means the picker is an extra click on the old append.
  placement_default_kept?: boolean;
  // diagram_added_to_page. How many macros the page already carried when the
  // one-click place ran. Read with `result`: a page at the Lite limit is the
  // case where placing a diagram and hitting the paywall collide, and this is
  // the only number that would show it.
  page_macro_count?: number;
  // Draft-restore banner (draft_banner_* / draft_restored / draft_discarded).
  // `draft_scope_kind` = which draft namespace the banner is for: 'edit' (a
  // specific custom-content id) or 'new' (an unsaved diagram of some type).
  // `draft_age_ms` = Date.now() − draft.savedAt at event time — how stale the
  // recovered work was when the user chose what to do with it.
  draft_scope_kind?: 'new' | 'edit';
  // ADR-0013 (review item 3): the restore banner offered a draft whose base is
  // older than the published version (or that predates release 3).
  is_conflict?: boolean;
  draft_age_ms?: number;
  // Staleness hint (staleness_hint_*). `drift_count` = page versions newer
  // than the diagram's last update at decision time; `is_diagram_author` =
  // current accountId equals the diagram custom content's last-version
  // authorId (picks the copy variant).
  drift_count?: number;
  is_diagram_author?: boolean;
  /**
   * @deprecated No longer sent from 2026-12-09 (#879). It was set on
   * `viewer_source_opened`, `viewer_source_copied` and `create_guide_opened`
   * from the `canUserEdit()` stub, which always answered true, so every
   * recorded value is `true` and carries no information.
   */
  has_edit_permission?: boolean;
  // `viewer_source_opened`: true when the panel was opened in the Fullscreen
  // viewer, false in the inline page viewer. `surface` stays 'viewer' in both
  // places so existing reports keep working. Added 2026-11-18; before that the
  // split could only be inferred from session_replay_source.
  is_fullscreen?: boolean;
  // Inline title rename from the viewer (viewer_rename_cancelled): why edit
  // mode was left without a write. 'escape' = Esc pressed; 'unchanged' =
  // committed the same title; 'empty' = committed a blank title (refused,
  // the previous title stands).
  rename_exit_reason?: 'escape' | 'unchanged' | 'empty';
  // Inline title rename, on all four viewer_rename_* events: where the click
  // that opened the rename landed, and whether the field changed before the
  // exit. Together with the next action (Edit click, a new start) they split
  // cancels into "clicked the title text / the pencil and typed nothing"
  // (likely not a rename) and "typed, then left" (a rename that stopped).
  // rename_trigger: 'title_text' = the title's text span; 'pencil' = the
  // pencil icon; 'title_edge' = the button's padding outside both;
  // 'keyboard' = Enter or Space on the focused button (click with
  // event.detail 0); 'unknown' = started with no click event.
  rename_trigger?: 'title_text' | 'pencil' | 'title_edge' | 'keyboard' | 'unknown';
  // had_input (declared below with the editor's input summary, same meaning:
  // at least one input event) is also sent on viewer_rename_*: true once the
  // field changed after it opened. Deletion counts, so every 'empty' exit is
  // had_input=true — true means "touched the field", not "typed a new name".
  // viewer_rename_*: true once a `copy` event fired in the open rename field
  // (Cmd/Ctrl+C or the context menu). Tests whether some title clicks are an
  // attempt to copy the title. The copied text is never read.
  had_copy?: boolean;
  // Copy outcome, shared by the "Copy diagram link" action (deeplink_copied —
  // catalog.ts), viewer_source_copied and the Connect MCP dialog copies:
  // 'copied' = clipboard write succeeded, 'clipboard_failed' = the write
  // returned false or threw, 'unavailable' = the deeplink couldn't be minted
  // at all (no host/contentId, or cloudId unresolved). The retired Copy for
  // AI action (removed 2026-11-14) also sent 'copied_diagram_only'.
  outcome?: 'copied' | 'clipboard_failed' | 'unavailable';
  // Copy -> editor attribution. A marker is written only after a successful
  // clipboard write and contains metadata only — never diagram text or hashes.
  copy_id?: string;
  copy_source?: CopySource;
  ms_since_copy?: number;
  // Per-transaction editor replacement signal. journey_id/session_id join the
  // operation to the editor lifecycle; replace_index preserves repeated whole
  // replacements rather than collapsing them into a session boolean.
  journey_id?: string | null;
  session_id?: string;
  // --- macro_authoring_ended (utils/journeyTracking.ts) ---------------------
  // How the authoring session ended. Named `authoring_outcome` rather than
  // reusing the existing `outcome`, which is the copy result union and
  // would collide on type.
  authoring_outcome?: AuthoringOutcome;
  // Wall-clock ms from startEditJourney to the terminal event — the editor's
  // real dwell time, measured directly instead of inferred from the span
  // between surrounding events.
  authoring_duration_ms?: number;
  // Did the user actually author anything in this session? Separates "editor
  // opened, nothing typed" from "typed and gave up" — the distinction the
  // create funnel could not make. Only populated where the editor-mutation
  // session runs (sequence/mermaid/plantuml); ABSENT means not instrumented,
  // never false. See editorMutationTelemetry.getEditorInputSummary.
  // The Lite paywall gate blocked the authoring session this event describes.
  // See EditJourneyMeta.paywallBlocked for why it lives on the terminal event.
  paywall_blocked?: boolean;
  had_input?: boolean;
  time_to_first_input_ms?: number;
  input_event_count?: number;
  replace_index?: number;
  ms_since_editor_open?: number;
  replace_scope?: EditorReplaceScope;
  replaced_coverage_ratio?: number;
  editable_chars_before?: number;
  inserted_chars?: number;
  input_method?: EditorInputMethod;
  content_delta_ratio?: number;
  content_delta_bucket?: ContentDeltaBucket;
  // Editor lifecycle summary, attached to save/cancel/failure events. These
  // fields describe the edit history; macro_save_succeeded remains the actual
  // persistence outcome.
  had_global_replace?: boolean;
  global_replace_count?: number;
  post_replace_local_edit_count?: number;
  net_delta_from_open_bucket?: ContentDeltaBucket;
  delta_from_last_replace_bucket?: ContentDeltaBucket;
  last_copy_id?: string;
  last_copy_source?: CopySource;
  // Bottom-pill "Copy diagram link" (deeplink_copied — catalog.ts). Which
  // affordance minted the deeplink: the old bottom pill or the header More menu. Not
  // the same surface as the `/deeplink-ticket` share-preview endpoint, which
  // is owned by other PRs. See `outcome` above for this event's values.
  link_source?: 'viewer_pill' | 'header_more_menu' | 'fullscreen_header';
  // Where in the viewer chrome an action was invoked (staged header, 2026-10).
  // The bottom pill is gone: its actions (Copy diagram link, Copy page link,
  // Export PNG, Versions, Download debug info) moved into the inline header's
  // More (⋯) menu (`header_more_menu`) and onto Fullscreen's header
  // (`fullscreen_header`); at collapse stage 3 Source and Connect MCP also
  // run from the More menu. Carried by deeplink_copied, fullscreen_opened
  // (entry_point=export), viewer_source_opened, and in
  // the free-form details of the legacy trackEvent copy_link /
  // show_content_versions / debug_bundle_downloaded events. Absent = the
  // action's own header button (or an event from before 2026-10).
  // `canvas_hint`: the "Turn off" button on the first-use highlight hint
  // (mermaid_highlight_preference_changed only).
  // `attribution_list`: "View version history" in the author list under the
  // diagram (show_content_versions only).
  action_location?: 'header_more_menu' | 'fullscreen_header' | 'canvas_hint' | 'attribution_list';
  // viewer_more_menu_opened: the inline header's collapse stage when the More
  // menu opened, and agent_link_mcp_button_shown: the stage when the button
  // was shown. 0 all labels, 1 Edit + Refined icon-only, 2 Fullscreen
  // icon-only, 3 Source + Connect MCP moved into the menu. Absent in Fullscreen.
  header_stage?: 0 | 1 | 2 | 3;
  // In-viewer Edit dup gate (edit_dup_gate_evaluated): outcome of the
  // click-time same-page shared-id check. `same_page_macro_count` = how many
  // macros on the page reference the clicked macro's customContentId (absent
  // when the scan failed). `copy_reason` rides on
  // editor_publish_blocked_fork_unlinkable to say which copy flavor tripped
  // the editor-side backstop.
  edit_dup_gate_outcome?: 'blocked' | 'passed' | 'scan_failed';
  same_page_macro_count?: number;
  copy_reason?: 'same-page-duplicate' | 'cross-page';
  // AI-prepared byline activation nudge. `prepared_age_days` is how stale the
  // curated diagram was when served; `activation_path` describes how the user
  // completed the flow.
  // Diagram type reuses the existing `macro_type` above rather than the design's
  // `diagram_type` synonym — one name per concept.
  prepared_age_days?: number;
  activation_path?: ActivationPath;
  // Diagramly demo-page engagement: set automatically for macro_* events when
  // the macro lives on a page tagged with the `diagramly-demo-page` page
  // property. See utils/analytics/demoPageStatus.ts.
  is_demo_page?: boolean;
  // macro_* on the sample page created at install (page property sample-diagrams).
  is_sample_page?: boolean;
  // Export PNG dialog (export_png_succeeded / export_png_failed —
  // ExportModal.vue). `method` = delivery path the PNG went out through;
  // `background` mirrors the ExportState background option value
  // ('transparent' | 'white' | 'warm' | 'cool' | 'custom'). has_note/
  // has_arrow/has_callout/has_watermark record which overlay types were
  // present in the exported image (ExportState's computed flags of the same
  // names). `failure_reason` (declared above) carries export_png_failed's
  // reason, e.g. 'no_capture_node' | 'blob_null' | 'exception' |
  // 'clipboard_denied'.
  method?: 'download' | 'clipboard';
  background?: string;
  has_note?: boolean;
  has_arrow?: boolean;
  has_callout?: boolean;
  has_watermark?: boolean;
  has_rectangle?: boolean;
  annotation_count?: number;
  annotation_type?: 'note' | 'arrow' | 'callout' | 'rectangle' | 'watermark';
  annotation_change?: 'move' | 'resize' | 'text' | 'style';
  // export_annotation_tool_clicked (ExportPreview.vue). Which annotation tool
  // the user reached for. Fired on activation only, not on turning a tool back
  // off: the intent is already recorded by then.
  tool?: 'arrow' | 'callout' | 'note' | 'rectangle' | 'watermark';
  // Performance
  render_mode?: RenderMode;
  // Where a cached_svg render sourced its SVG (Phase 2: 'cc_body'). Absent/'none' for live_render.
  cache_source?: CacheSource;
  // Where the macro's CONTENT (doc) came from this render — 'fetch' (network) or
  // 'swr_cache' (id-keyed content cache, the revisit fast path). Distinct from
  // cache_source (rendered-SVG cache). Absent when no content fetch was involved.
  content_source?: ContentSource;
  // macro_viewed: the page that owns the custom content loaded by id. Differs
  // from `page_id` (the page the macro is rendered on) for a macro on a copied
  // page that still points at the source page's content. Absent when no by-id
  // fetch completed before the event (e.g. a render from the content cache).
  content_page_id?: string;
  duration_ms?: number;
  // Graph Diagram/Board chrome switch (graph_editor_mode_switch_*).
  // `from_mode` / `to_mode` are the chrome values, never document types.
  from_mode?: GraphEditorModeValue;
  to_mode?: GraphEditorModeValue;
  has_unsaved_changes?: boolean;
  // True when the mxfile re-loaded after iframe reload matches the captured
  // pre-switch body (page/shape identity preserved).
  content_preserved?: boolean;
  // Wall time from switch click to operable chrome, in ms. Distinct from
  // render-time `duration_ms` so the two never share a property.
  reload_duration_ms?: number;
  // Browser cache state at render time, measured via Resource Timing transferSize
  // of same-origin JS bundles, plus the raw summed wire bytes. Lets cold/warm
  // render-time comparisons use a measured signal rather than inferring cache
  // state from duration magnitude. See utils/analytics/trackRenderTime.ts.
  cache_state?: CacheState;
  // macro_viewed, license_notice_shown, license_notice_evaluated (outcome
  // `shown`): whether this browser already reported this macro on this surface
  // today (UTC). `first` is always emitted; `repeat` is emitted at
  // MACRO_VIEWED_REPEAT_SAMPLE_RATE / LICENSE_NOTICE_REPEAT_SAMPLE_RATE and
  // carries `sample_rate`. Absent when the browser cannot remember (no storage,
  // no macro id): that event is emitted.
  view_of_day?: "first" | "repeat";
  // license_notice_shown: the dedupe rule the event was sent under. 2 = once per
  // user x site x UTC day (from the release of PR #1401). Absent = earlier
  // builds: first per browser x macro x UTC day plus 10% of repeats.
  dedupe_version?: number;
  // Marks a coverage event (one per unit, never sampled, no sample_rate), so
  // it is not confused with sampled events. license_notice_shown:
  // "user_site_utc_day".
  coverage_unit?: "user_site_utc_day";
  // #113: body classification at render time (default starter / authored / empty). Wipe detection.
  content_state?: ContentState;
  // Full only: Forge `license.active` at render time. Absent on other variants
  // and whenever Forge supplies no boolean; Forge also reports false for free apps.
  license_active?: boolean;
  // Why the Full license notice was shown; missing license fields alone are never evidence.
  // "lite_licence_inactive" (item 236): the Lite macro notice for a site whose
  // free subscription was cancelled while the app is still installed.
  license_notice_basis?: "forge_inactive" | "forge_legacy_free" | "marketplace_legacy_free" | "development_mock" | "site_policy_limit_reached" | "lite_licence_inactive";
  // Lite licence-inactive macro notice: whole UTC days from today to the
  // predicted uninstall date in KV. 0 on the day itself, negative once the
  // date has passed and the app is still installed.
  days_to_uninstall?: number;
  // Per-site paywall enforcement stage from /api/space-status `enforcement.stage`.
  enforcement_stage?: "notice" | "watermark" | "block_create" | "block_edit";
  // Full viewer evaluation completed, including hidden and unavailable decisions.
  license_notice_outcome?: "shown" | "active" | "unknown" | "disabled" | "unavailable";
  transfer_bytes?: number;
  // Phase 0b sub-timings (renderPerf). Attribute duration_ms to load phases so we
  // can pick the right optimization lever. Absent phases are omitted, not 0.
  bootstrap_ms?: number;   // __macroLoadStart → first app code (head scripts incl. DrawIO + bundle eval)
  context_ms?: number;     // Forge getContext() resolution
  fetch_ms?: number;       // custom-content REST round trip. Recorded by whoever owns the load: forgeIndex for the sequence family, viewerBootstrap for graph/openapi/embed (#413).
  render_ms?: number;      // viewer render (lib load + diagram render)
  measured_sum_ms?: number; // bootstrap+context+fetch+render; duration_ms − this = unattributed remainder
  tab_hidden?: boolean;    // tab was backgrounded during load → exclude from percentiles (artifact)
  // Sequence macro only: whether the self-hosted IBM Plex Sans face reached `loaded`
  // before the first render. 'fallback' = core measured text with Helvetica (Forge CSP
  // refuses core's own data: font). Absent on other macro types.
  diagram_font?: 'plex' | 'fallback';
  // Publish/save round-trip latency, in ms. Rides on macro_create_succeeded /
  // macro_save_succeeded. Measures how long the persistence to Confluence took
  // — from the start of saveToPlatform's real work (custom-content save +
  // getMacroData) to the moment the success event is emitted. Deliberately
  // EXCLUDES the post-event syncCustomContent (D1 mirror), which is not on the
  // user-perceived publish path. Distinct from the render-time `duration_ms`
  // above so save-latency and render-latency never share a property. See
  // model/ContentProvider/Persistence.ts (saveToPlatform).
  save_duration_ms?: number;
  // User-perceived publish latency, in ms: the interval from the Publish/Save
  // click (save-handler entry, synchronous with the click) to the editor's
  // redirect (view.submit() / view.close()). Rides on macro_publish_completed.
  // Superset of save_duration_ms — additionally covers the post-save work
  // (snapshot upload, D1 mirror sync, save-time attachment race, writeback
  // context lookup). Only the graph, openapi and embed editors still add a
  // fixed 500 ms setTimeout before the redirect; the sequence family
  // (forgeIndex.ts) and asyncapi do not. See utils/analytics/publishTiming.ts.
  publish_duration_ms?: number;
  // Per-step breakdown of publish_duration_ms (macro_publish_completed only).
  // Each is the wall time of ONE awaited step on the close path, in ms. A step
  // that did not run in this publish is ABSENT, never 0 — a missing key means
  // "skipped", a 0 means "ran and was instant". snapshot_ms, mirror_sync_ms and
  // attachment_ack_ms run at the same time, each timed from its own start to its
  // own end, so the longest of the three, not their sum, is what the user waits
  // (before 2026-12 they ran one after another). attachment_capture_ms is a slice
  // INSIDE attachment_ack_ms; writeback_context_ms runs after all three.
  //   snapshot_ms           — diagram-source snapshot upload after the save
  //                           (Persistence.ts): the page-id lookup plus the
  //                           upload, also when the upload fails. Absent when
  //                           no upload was attempted (no snapshot built, or no
  //                           page id).
  //   mirror_sync_ms        — the awaited D1 mirror sync (syncCustomContent)
  //                           in saveToPlatform (Persistence.ts).
  //   attachment_capture_ms — save-time PNG backup: time spent producing the
  //                           PNG (DOM capture plus source-metadata injection;
  //                           model/Attachment.ts). Absent when no PNG was
  //                           produced. Sequence family only.
  //   attachment_ack_ms     — save-time PNG backup: race entry until the race
  //                           settled — the existing-attachment lookup, the
  //                           capture above, the backend ack, an error, or the
  //                           6000 ms cap. attachment_ack_ms minus
  //                           attachment_capture_ms is therefore lookup + ack.
  //                           Sequence family only (forgeIndex.ts).
  //   attachment_timed_out  — true when the 6000 ms cap won that race; false
  //                           when the backup settled first (success or error).
  //   writeback_context_ms  — the isInserting()/isConfiguring() awaits that
  //                           run before the redirect (forgeIndex.ts). Named
  //                           writeback_context_ms, NOT context_ms: renderPerf
  //                           already emits `context_ms` (getContext() latency)
  //                           on macro_viewed, and save-latency and
  //                           render-latency never share a property name (see
  //                           save_duration_ms above).
  snapshot_ms?: number;
  mirror_sync_ms?: number;
  attachment_capture_ms?: number;
  attachment_ack_ms?: number;
  attachment_timed_out?: boolean;
  writeback_context_ms?: number;
  // P1.3 fetch split (children of fetch_ms — NOT part of measured_sum_ms):
  // custom-content GET vs full-page-ADF copy-scan. See renderPerf.ts.
  custom_content_fetch_ms?: number;
  page_adf_fetch_ms?: number;
  // Random per-iframe id + performance.timeOrigin. Makes concurrent
  // duplicate mounts of one macro (remount storms) directly countable
  // without burst reconstruction. See renderIdentity.ts.
  instance_nonce?: string;
  time_origin?: number;
  // Viewport render gate (#382): how this viewer render was released.
  // Absent on ungated renders (flag off / editor / fullscreen / non-sequence).
  // 'immediate'   — in or near (rootMargin) the top-level viewport at boot
  // 'scrolled_in' — released by scrolling into the prefetch margin
  // 'background'  — released by the jittered background-fill timer
  // 'failopen'    — gate errored or IntersectionObserver unavailable; rendered at once
  // See utils/renderGate/viewportGate.ts.
  render_gate?: RenderGateOutcome;
  // Wall time (ms) the mount ACTUALLY waited on the viewport gate, measured
  // at the mount-site await (renderGate/maybeGateViewerRender). NOT the
  // gate's age: the gate runs concurrently with the content fetch, so when
  // the fetch is the slower leg this is ~0 even for a 'background' release.
  // duration_ms includes exactly this much gate-induced delay — subtracting
  // it (or splitting by render_gate) is legitimate.
  render_deferred_ms?: number;
  // Hidden-Mermaid wait (#706). `layout_wait_ms` (on macro_viewed): wall time the
  // viewer waited for a measurable SVG text layout after mermaid.render() threw
  // `svg element not in render tree`; absent when no wait happened. Unlike
  // render_deferred_ms it is not gate-induced, but duration_ms includes it, so
  // subtract it (or exclude present values) in percentile work. `waited_ms` (on
  // viewer_render_deferred / viewer_render_abandoned): the wait so far / in total.
  layout_wait_ms?: number;
  // macro_viewed: first fitted display scale of a non-empty inline Mermaid or
  // Draw.io diagram, before user zoom. 1 is natural size.
  initial_scale_ratio?: number;
  waited_ms?: number;
  // viewer_load_failed, Mermaid module failures only (utils/mermaid/moduleFailure.ts).
  // Read from PerformanceResourceTiming at the moment of failure. File name only,
  // never the URL. `zero` = the browser recorded an empty module; it does not
  // say why it was empty. Numbers are absent, never 0, when not available.
  mermaid_module_file?: string;
  mermaid_module_timing?: MermaidModuleTiming;
  // Downloads recorded for that file. The fields below describe the failed one;
  // mermaid_module_latest_timing (count > 1 only) says how the last one ended.
  mermaid_module_entry_count?: number;
  mermaid_module_latest_timing?: 'unreadable' | 'zero' | 'nonzero';
  mermaid_module_protocol?: 'http/1.0' | 'http/1.1' | 'h2' | 'h3' | 'other';
  mermaid_module_decoded_bytes?: number;
  mermaid_module_transfer_bytes?: number;
  mermaid_module_http_status?: number;
  // Strict (no-margin) top-level-viewport intersection at first observation.
  // The direct client-side measure of "was this macro on screen at boot".
  visible_at_boot?: boolean;
  // Gate depth for this render (#382 spike): 'render' = paint-only gating
  // (fetch ran immediately), 'load' = the content fetch also waited for the
  // viewport turn. Absent when render_gate is absent. With gate_mode='load',
  // fetch_ms starts at gate release, so render_deferred_ms still bounds the
  // total gate-induced delay inside duration_ms.
  gate_mode?: RenderGateMode;
  // Volume sampling: present (and < 1) only when this event was emitted under a
  // keep-probability < 1 (see utils/analytics/eventSampling.ts). Downstream
  // analysis extrapolates true volume as `count / sample_rate`. Absent ⇒ 1.0
  // (every occurrence emitted).
  sample_rate?: number;
  // --- fullscreen_zoom_summary (utils/viewport/fullscreenZoomSummary.ts) ---
  zoom_session_id?: string;
  summary_seq?: number;
  summary_trigger?: 'idle' | 'unload';
  zoom_in_clicks?: number;
  zoom_out_clicks?: number;
  fit_clicks?: number;
  wheel_gestures?: number;
  zoom_ratio_end?: number;
  zoom_ratio_max?: number;
  session_ms?: number;
  // Live Agent Link (see catalog.ts agent_link_* events). `time_to_connect_ms`
  // = waiting→connected latency (agent_link_agent_connected); `render_ok` /
  // `dsl_len_delta` characterize an applied edit (agent_link_edit_applied);
  // `session_duration_ms` / `edits_count` summarize the session at teardown
  // (agent_link_disconnected). `reason` is overloaded across edit_failed
  // (render/persist failure), disconnected (AgentLinkDisconnectReason),
  // guardrail_rejected (AgentLinkGuardrailRejectReason), and
  // session_suspended/session_resumed (AgentLinkSessionSuspendReason); kept as
  // a free-form string so edit_failed can carry its own failure text.
  time_to_connect_ms?: number;
  render_ok?: boolean;
  dsl_len_delta?: number;
  // welcome_skipped supplies the closed reason vocabulary in liteWelcome/skipReasons.ts.
  reason?:
    | string
    | AgentLinkDisconnectReason
    | AgentLinkGuardrailRejectReason
    | AgentLinkSessionSuspendReason
    | AgentLinkIdentityFailure
    | AgentLinkOAuthRevokeReason
    | AgentLinkAppViewFailure
    | AgentLinkOAuthAtlassianReason
    | AgentLinkOAuthChainRevokeReason;
  session_duration_ms?: number;
  edits_count?: number;
  // #314 (agent_link_session_expired only): true when the session had
  // actually reached 'connected'/'suspended' (an agent was paired) before the
  // token lapsed, false when the TTL expired while still 'waiting'/'timeout'
  // (nobody ever paired). Lets the funnel distinguish "lost a live agent" from
  // "the connect window itself timed out".
  had_agent_connected?: boolean;
  // PR1 sliding TTL (spec 2026-07-13 §7).
  // agent_link_session_extended: seconds until the NEW deadline at fire time.
  expires_in_sec?: number;
  // True once the effective deadline is bounded by the 60-min absolute cap
  // rather than the 10-min idle window (both _extended and _expired carry it).
  hit_cap?: boolean;
  // agent_link_session_expired only.
  expiry_cause?: AgentLinkExpiryCause;
  // Planned ahead of implementation (2026-07-09, catalog.ts's "Planned ahead
  // of implementation" block) — F/G/C fire these once built.
  //
  // F (agent_link_first_feedback / agent_link_render_completed): both key off
  // the same in-flight op. `ms_since_op_received` = op-received -> "AI
  // thinking" state shown (perceived-latency number); `total_ms` = op-received
  // -> render terminal outcome (superset of `render_ms`, which is view-layer
  // render time only, already declared above for macro load perf).
  // `render_outcome` carries agent_link_render_completed's success/failure.
  ms_since_op_received?: number;
  total_ms?: number;
  render_outcome?: AgentLinkRenderOutcome;
  // C: DSL string lengths in/out of the pre-persist guardrail (parse +
  // data-loss round-trip check), so a rejected op's size can be correlated with
  // the reject reason. Their dedicated event (agent_link_guardrail_rejected)
  // was deleted 2026-09-02 as never-emitted; these ride other agent_link events.
  // Characters; named by rule N7 of docs/analytics/property-naming.md (were input_len / output_len).
  input_source_length?: number;
  output_source_length?: number;
  // G (agent_link_session_resumed only): elapsed ms between the paired
  // agent_link_session_suspended and this resume. Absent when the session
  // never actually suspended (e.g. a duplicate/no-op resume signal).
  resume_latency_ms?: number;
  // U — discovery tool surface (agent_link_diagram_read / _search_performed /
  // _list_performed). `by_content_id` = read_diagram targeted a discovered
  // contentId rather than the bound diagram. `query_len` = search query length
  // ONLY (never the raw query — privacy). `hits` = candidate rows returned
  // (recall size for search/list). `list_scope` = page / space / site.
  by_content_id?: boolean;
  query_len?: number;
  hits?: number;
  list_scope?: AgentLinkListScope;
  // V — headless macro-identity resolution (agent_link_identity_resolved only).
  // The refusal side rides the shared `reason` field above as an
  // AgentLinkIdentityFailure.
  macro_key_source?: AgentLinkMacroKeySource;
  // W — headless authorization (agent_link_oauth_*). `site_count` is how many
  // Atlassian sites the grant reaches, from accessible-resources. The revoke
  // cause rides the shared `reason` field as an AgentLinkOAuthRevokeReason
  // (agent_link_oauth_revoked) or an AgentLinkOAuthChainRevokeReason
  // (agent_link_oauth_chain_revoked).
  site_count?: number;
  // Where an MCP /authorize was routed (agent_link_oauth_authorize_routed).
  // When it is 'atlassian', the shared `reason` field carries an
  // AgentLinkOAuthAtlassianReason.
  oauth_route?: AgentLinkOAuthRoute;
  // The MCP authorization server's own refresh endpoint, separate from the
  // upstream Atlassian grant refresh. One terminal event per inbound request.
  oauth_refresh_outcome?: AgentLinkOAuthTokenRefreshOutcome;
  oauth_request_id?: string;
  refresh_reuse_age_ms?: number;
  // X — headless writes (agent_link_diagram_created / _updated). The outcome
  // rides the shared `result` field above as an AgentLinkWriteResult.
  // `paywall_gate` is which branch of the §9.1 Lite gate decided a create,
  // including 'count_unknown' for its fail-open path; `guardrail_rejected`
  // marks an update the write guard refused (parse error or data loss) rather
  // than one that reached Confluence. The target site rides the shared
  // `cloud_id` field above, as it does on X/Y/AA.
  paywall_gate?: AgentLinkPaywallGate;
  guardrail_rejected?: boolean;
  // Why the write guard refused, on `_tool_called` and the write event of a
  // `guardrail_rejected` call. `reason` there is only that code, which cannot
  // tell a source that did not parse from a suspected truncation.
  guardrail_reason?: AgentLinkGuardrailRejectReason;
  // The same refusals, in enough detail to judge whether the guard was right
  // (2026-11: 10% of headless update_diagram calls were refused and the
  // reason alone could not separate false alarms from real ones).
  // `guardrail_kept_pct` = new non-whitespace length as a % of the current
  // (data_loss only; the threshold is 80, and only when 300 or more
  // non-whitespace characters are removed). `guardrail_error_kind` = class of
  // the first parse error (parse_error only); `guardrail_error_hint` = the
  // known Mermaid mistake it matched, when one did (the refusal tells the agent
  // the fix; 2026-12). `guardrail_dsl_kind` = the
  // Mermaid diagram keyword of the refused source (Mermaid only). Sizes ride
  // the shared `input_len` (current) / `output_len` (proposed) above.
  guardrail_kept_pct?: number;
  guardrail_error_kind?: AgentLinkGuardrailErrorKind;
  guardrail_error_hint?: AgentLinkGuardrailErrorHint;
  guardrail_dsl_kind?: AgentLinkGuardrailDslKind;
  // Accepted headless update_diagram / update_page calls carry the same sizes
  // and `guardrail_kept_pct` (2026-12), so a refusal can be compared with the
  // write that followed it. `guardrail_overridden` = the data-loss check would
  // have refused and the agent sent `confirmLargeRemoval: true`.
  // `custom_content_id_hash` (update_diagram only, refused or accepted) = the
  // first 16 hex characters of SHA-256 over `cloudId:contentId`: joins calls on
  // one diagram without sending its id or content.
  guardrail_overridden?: boolean;
  custom_content_id_hash?: string;
  // agent_link_diagram_updated only: true when the call renamed the diagram
  // (a non-blank `title` that differs from the stored one, #789).
  title_changed?: boolean;
  // Shadow MCP write quota (functions/agent-link/oauth/writeQuota.ts), on the
  // four headless write events when the write changed Confluence. Measured,
  // never enforced. `quota_month_write_count` = this write's position in the
  // site's UTC calendar month, itself included. `quota_in_trial` = within the
  // trial days (default 30) of the site's first counted write.
  // `quota_full_status` = the D1 approximation of "site has Full".
  // `quota_would_block` = past the trial, over the monthly limit (default 30)
  // and no Full; absent when that turns on a `quota_full_status` of 'unknown'.
  quota_month_write_count?: number;
  quota_in_trial?: boolean;
  quota_full_status?: AgentLinkQuotaFullStatus;
  quota_would_block?: boolean;
  // Z — Connect MCP dialog (agent_link_mcp_dialog_*). `mcp_mode` says how the
  // dialog connects the agent (headless only, for now); `mcp_copy_target` says
  // which block a Copy click targeted. The copy outcome rides the shared
  // `outcome` field ('copied' | 'clipboard_failed'); dwell rides `dwell_ms`.
  mcp_mode?: AgentLinkMcpMode;
  mcp_copy_target?: AgentLinkMcpCopyTarget;
  // The client tab showing in step 1 (opened / copied / closed /
  // client_selected / install_clicked), and how the dialog closed (closed).
  mcp_client_choice?: AgentLinkMcpClientChoice;
  mcp_close_source?: AgentLinkMcpCloseSource;
  // agent_link_mcp_button_shown (and `mcp_button_reveal` on _dialog_opened):
  // where the button sat and whether it was visible at rest. Inline shown
  // events also carry `header_stage`.
  mcp_button_placement?: AgentLinkMcpButtonPlacement;
  mcp_button_reveal?: AgentLinkMcpButtonReveal;
  // The viewer-header Connect MCP button test arm (catalog.ts
  // AgentLinkMcpButtonVariant). Sent 2026-11-28..2026-12-12 on every
  // GenericViewer agent_link_mcp_* event; no longer sent (test ended).
  mcp_button_variant?: AgentLinkMcpButtonVariant;
  // AA — headless MCP tool usage (agent_link_mcp_tool_called /
  // _initialized). `mcp_tool` is the tool name from the server's own list
  // ('unknown' for anything else); `mcp_tool_outcome` is how the call ended;
  // latency rides `duration_ms`; the target site rides `cloud_id` (only when
  // the argument is UUID-shaped — anything else is client free text). `mcp_client_name` / `mcp_client_version` are
  // the client's MCP `clientInfo`, trimmed to 64 chars. On a successful
  // read_diagram / create_diagram / update_diagram the diagram's type rides the
  // shared `macro_type` (closed vocabulary; omitted when unknown), so usage can
  // be split by type. `_tool_called` on the headless path also names the host in
  // `oauth_client_id` / `oauth_client_name`, because a stateless tools/call
  // carries no `clientInfo`, and the site in `client_domain` (bare subdomain, as
  // `is_internal_client_domain` expects).
  mcp_tool?: string;
  mcp_tool_outcome?: AgentLinkMcpToolOutcome;
  // On a successful page-scoped list_diagrams: how many of the listed diagrams
  // are embedded on that page from another page (an embed macro's target),
  // rather than stored on it. Omitted on every other call.
  embedded_diagram_count?: number;
  // On a `reason: 'upstream'` tool_error: which step failed, the HTTP status
  // it got (when there was one), and for step 'identity' the resolver's
  // refusal. See AgentLinkFailureStep.
  failure_step?: AgentLinkFailureStep;
  upstream_status?: number;
  identity_failure?: AgentLinkIdentityFailure;
  mcp_client_name?: string;
  mcp_client_version?: string;
  // MCP tracking v1 (functions/agent-link/mcpAnalytics.ts), on both MCP
  // servers' events. `mcp_session_id` = the first 16 hex digits of the SHA-256
  // of the Mcp-Session-Id the server minted at initialize (never the id); on
  // the render server it is also the distinct id, as `render:<mcp_session_id>`.
  // `server_version` = package.json version of the deployed server. `country` =
  // Cloudflare's two-letter CF-IPCountry (never the address). `app_variant`
  // (headless only) = the targeted site's installed app (AgentLinkAppVariant).
  mcp_session_id?: string;
  server_version?: string;
  country?: string;
  app_variant?: AgentLinkAppVariant;
  // True on calls from our own checks (CI smoke, release verification, E2E),
  // which have no user or site for `is_internal_client_domain` to read. True
  // when the x-zenuml-internal-probe header equals the server's
  // MCP_INTERNAL_PROBE_KEY secret, or the client's name is exactly one of
  // INTERNAL_CLIENT_NAMES (functions/agent-link/mcpAnalytics.ts); `?via=internal`
  // never counts. The name is self-reported, so this is for reports only, never
  // access, limits or billing. Both MCP servers send false otherwise. False is
  // not proof of a customer: a person on the team testing a connector looks the
  // same. To exclude our own calls: `internal_probe` is not true.
  internal_probe?: boolean;
  // Only when `internal_probe` is true: 'key' = the probe key matched;
  // 'client_name' = only the self-reported name did.
  internal_probe_source?: AgentLinkInternalProbeSource;
  // Render endpoint: true when the request comes from a known internet
  // scanner or MCP directory crawler (clientInfo such as
  // `internet-census-mcp-scanner` or `pluginfast-mcp-directory`, or a
  // CensysInspect User-Agent), decided server-side (mcpAnalytics.ts
  // isKnownBot). Separate
  // from `internal_probe`, which marks our own traffic.
  is_bot?: boolean;
  // Headless `_tool_called`: how the call's session was found
  // (AgentLinkMcpSessionSource).
  mcp_session_source?: AgentLinkMcpSessionSource;
  // Headless `_initialized`: where its site came from (AgentLinkMcpSiteSource).
  mcp_site_source?: AgentLinkMcpSiteSource;
  // Public render endpoint only: which published URL the connection came
  // through (its `via` query parameter). See AgentLinkMcpChannel.
  mcp_channel?: AgentLinkMcpChannel;
  // render_diagram on the public render endpoint (`mcp_mode: 'render'`): did
  // the source parse.
  render_validation?: AgentLinkRenderValidation;
  render_type_source?: AgentLinkRenderTypeSource;
  // ZenUML sources only: recognised mistakes (lint warnings on a parsed
  // source, targeted hints on a failed one), and whether warnings were sent.
  render_issues?: AgentLinkRenderIssue[];
  render_warnings_returned?: boolean;
  // True when render_diagram also returned a rewritten source that parses
  // with no warnings (today: the two `group` mistakes).
  render_fix_suggested?: boolean;
  // Attempt chain via the `revision` token render_diagram returns; the server
  // stores nothing (see AgentLinkRenderRevisionState).
  render_attempt?: number;
  render_revision_state?: AgentLinkRenderRevisionState;
  render_fix_applied?: boolean;
  render_next_actions?: AgentLinkRenderNextAction[];
  // Starter-template gallery (#334). `template_id` identifies which curated
  // template was applied (editor_template_applied only) — flat across the
  // whole catalog (e.g. "mmd-auth-flow"), not scoped per macro_type, so it is
  // a stable Mixpanel dimension regardless of macro_type. `is_new_macro` is
  // the same create-vs-edit discriminator Header.vue already uses for its
  // macro_create_started/macro_edit_started split (`!diagram.id`) — reused
  // here so the gallery's funnel joins against that axis rather than
  // inventing a second one.
  template_id?: string;
  is_new_macro?: boolean;
  // Onboarding funnel. `trigger` (editor_starter_shown) and
  // `template_gallery_trigger` (editor_template_gallery_opened) both use
  // GalleryOpenTrigger — kept as two separate property names rather than one
  // shared key because the two events can, in principle, both be present on
  // the same underlying gallery-open session and need independent values.
  // The server-side sample_page_created / sample_page_skipped events reuse
  // the key for what ran the pipeline (SamplePageTrigger).
  trigger?: GalleryOpenTrigger | SamplePageTrigger;
  template_gallery_trigger?: GalleryOpenTrigger;
  // Foreign-dialect hint (#373). `macro_type` on these events is always the
  // CURRENT macro's type (sequence — the only surface this ships on today);
  // `detected_dialect` is the OTHER dialect the pasted source looks like,
  // reusing MacroTypeValue rather than inventing a parallel enum since the
  // detectable dialects are already macro types users can switch to.
  detected_dialect?: MacroTypeValue;
  // Paste handling (diagram_paste_handled, diagram_paste_move_undone) and the
  // foreign-dialect hint events. `has_markdown_fence`: the source or paste
  // carried a Markdown code fence. No property here carries diagram text.
  has_markdown_fence?: boolean;
  fence_language?: PasteFenceLanguage;
  paste_action?: DiagramPasteAction;
  paste_chars?: number;
  // convert_to_png toPng_failed / toPng_timeout (#1061). Bounded: no diagram
  // text, data URL or query string. See CaptureFailureStage in catalog.ts.
  capture_failure_stage?: CaptureFailureStage;
  capture_error?: string;
  capture_node_width?: number;
  capture_node_height?: number;
  document_visibility?: string;
  // Error
  error_code?: string;
  error_name?: string;
  // graph_icon_proxy_*: icons.diagrams.net URLs found in the diagram, and how
  // many the backend returned as data URLs. Counts only, never URLs.
  external_icon_count?: number;
  icon_resolved_count?: number;
  // First per-icon code the backend reported (fetch_failed, http_<status>,
  // bad_content_type, too_large). Says why, where error_code says only "missing".
  upstream_error_code?: string;
  // save_failed_diagnosed (create 404 diagnosis). `error_shape` classifies the
  // Confluence 404 envelope; the `can_*` booleans are read off the caller's own
  // `operations` list on the host page, so `can_create_cc_type=false` is
  // Confluence's statement, not our inference. `page_reachable=false` means the
  // probe itself 404'd (unpublished draft owned by someone else, or a page the
  // caller cannot view) and every `can_*` field is then absent;
  // `probe_http_status` then carries the HTTP status so a scope/permission
  // refusal (403), a retired route (410) and a missing page (404) are
  // distinguishable. Every one of the 96 probes fired in production before
  // 2026-09-11 reported page_unreachable and nothing else; the staging
  // spot check on 2026-09-11 read 410 off the v1 route, which is why the
  // probe moved to v2.
  error_shape?: CreateNotFoundShape;
  // ADR-0013 sync-state events (diagram_sync_*, local_copy_write_failed).
  // `sync_state`/`from_sync_state`: not_synced | failed | conflict | syncing.
  // `sync_outcome`: created | updated | found_existing. `conflict_reason`:
  // newer_version | found_different | version_conflict.
  sync_state?: string;
  from_sync_state?: string;
  sync_outcome?: string;
  sync_attempt_count?: number;
  local_copy_age_ms?: number;
  sync_duration_ms?: number;
  conflict_reason?: string;
  conflict_resolution?: 'discarded' | 'published';
  probe_status?: SaveFailureProbeStatus;
  page_reachable?: boolean;
  page_status?: string;
  probe_http_status?: number;
  can_create_cc_type?: boolean;
  can_create_attachment?: boolean;
  can_create_page?: boolean;
  can_update_page?: boolean;
  // Host page createdAt (ISO) when the probe could read the page.
  page_created_at?: string;
  // Space control read, made only when the page probe answered
  // page_unreachable: tells "caller lost the whole space" (not_visible) from
  // a page-level cause (ok). space_probe_http_status carries the error status.
  space_probe_status?: SpaceProbeStatus;
  space_probe_http_status?: number;
  // saveWithTransientRetry: 0-based attempt that failed, and whether another
  // automatic attempt follows. Only the bare Not Found + page_unreachable
  // shape is ever scheduled.
  auto_retry_attempt?: number;
  auto_retry_scheduled?: boolean;
  // Real HTTP status and Atlassian trace id (first of atl-traceid,
  // x-trace-id, atl-request-id, x-arequestid, x-b3-traceid) of a failed
  // custom-content write and of the two save-failure probe GETs. Lets
  // Atlassian support find the request. No user content.
  response_http_status?: number;
  trace_id?: string;
  trace_header?: string;
  probe_response_status?: number;
  probe_trace_id?: string;
  draft_probe_response_status?: number;
  draft_probe_trace_id?: string;
  // Attachment upload failures (#392). `via_app_fallback` is true when the
  // user-side write 401/403'd and the app-authenticated fallback
  // (/forge-upload-attachment) was attempted before this failure — so the
  // recorded status/message describe the APP's write, not the user's.
  // Without it, a post-fallback failure is indistinguishable from a plain
  // user-side one and the #211 population can only be recovered by
  // count-matching against attachment_upload_app_fallback_started at 10%
  // sampling. `fallback_from_status` carries the original user-side status
  // (401/403) that triggered the fallback.
  via_app_fallback?: boolean;
  fallback_from_status?: number;
  // `attachment_upload_succeeded` only: the create POST 400'd with v1's "Cannot
  // add a new attachment with same file name" (the v2 existence gate missed an
  // attachment v1 already holds — visibility lag or a concurrent upload from
  // another iframe, #75) and the upload then landed as a new version. Absent on
  // every ordinary create/update.
  recovered_from?: 'same_name_400';
  // `attachment_upload_succeeded` with `recovered_from` only: which re-read
  // resolved the existing attachment. Current writes use v2 only; v1 is historical.
  recovered_read_via?: 'v1' | 'v2';
  // `attachment_upload_succeeded` with `recovered_from: 'same_name_400'` only:
  // the re-read showed another writer had already stored this upload's
  // metaKey (racing iframes), so no new version was POSTed.
  skipped_duplicate?: boolean;
  // HTTP status of an attachment lookup made while writing the PNG backup or the
  // JSON source snapshot: 200 or the error status after a create met an existing
  // name (server or browser), and the error status when the snapshot's first
  // lookup failed. Absent when no such lookup ran or it got no response. On
  // attachment_upload_async_succeeded / _failed, attachment_upload_succeeded /
  // _failed / _rate_limited and snapshot_create_failed.
  lookup_http_status?: number;
  // Low-cardinality Confluence exception class parsed out of the error
  // envelope — PermissionException / NotFoundException / BadRequestException.
  // The raw `error_message` is capped at 200 chars and the envelope prefix
  // ({"statusCode":…,"data":{…},"message":"com.atlassian…) eats ~180 of them,
  // so before this the class name itself was truncated mid-word and could not
  // even be substring-matched in JQL.
  //
  // Every producer sets this unconditionally, using the explicit `'none'`
  // sentinel when the envelope carries no parseable class (see
  // NO_CONFLUENCE_ERROR_CLASS in SnapshotAttachment.ts). It stays optional here
  // only because most events never carry it at all — do NOT read that as
  // licence to omit it on an event that does. An omitted property cannot be
  // told apart from an unparseable class, nor from an event predating the
  // field, which is the ambiguity #398 was filed about and the reason #435
  // chose `macro_type: 'none'` over omission.
  confluence_error_class?: string;
  // attachment_upload_failed, only when `forgeRequest` threw ForgeRequestError:
  // a non-JSON body (an HTML error/login page instead of JSON) or, for callers
  // that opt in, a JSON body with a non-2xx status (e.g. the properties PUT).
  // `failed_request` is the templated call that got it, e.g.
  // `GET /wiki/api/v2/pages/{id}/attachments` vs the properties PUT;
  // `response_content_type` / `response_title` say what the page was ('none'
  // when absent). The status itself rides on `http_status`.
  failed_request?: string;
  response_content_type?: string;
  response_title?: string;
  // attachment_upload_rate_limited / attachment_upload_deferred. The cooldown
  // after a 429 comes from the response's Retry-After header when the bridge
  // passes one through ('header', with `retry_after_s`), else a fixed default
  // ('default'); `cooldown_ms` is what was applied after clamping.
  // `cooldown_remaining_ms` is how long a skipped view still had to wait.
  retry_after_source?: 'header' | 'default';
  retry_after_s?: number;
  cooldown_ms?: number;
  cooldown_remaining_ms?: number;
  // attachment_upload_suppressed: why the view-time backup upload was skipped
  // ('permission_denied': 403 PermissionException for the user and the app
  // fallback on this page in the last 24 h; 'fallback_failed': on this page
  // load another macro's user-side write got a 401/403 and its app fallback
  // then failed with no response, a 5xx, a 429 or a 401/403/404 for the app,
  // so this load sends no more uploads), how
  // many uploads this account has skipped on the page since a denial, and the
  // denial's age. `http_status` (403) is set only for 'permission_denied'.
  // attachment_upload_failed: `denial_memoized` is true on the failure that
  // started such a window.
  suppress_reason?: 'permission_denied' | 'fallback_failed';
  // Where the denial was known from: 'memo' = the 24 h localStorage memo of an
  // earlier load; 'in_flight' = this page load, from the first macro's upload
  // that the other macro iframes waited for (permissionDenialFlight.ts).
  suppress_source?: 'memo' | 'in_flight';
  suppressed_count?: number;
  denied_age_ms?: number;
  denial_memoized?: boolean;
  // A PNG backup write refused with 401/403 and the write that later landed.
  // attachment_upload_async_failed `app_not_permitted`: which write Confluence
  // refused the app ('create' a new attachment, 'update' a new version of an
  // existing one — only that leaves an older PNG for exports to show).
  // attachment_upload_succeeded / attachment_upload_async_succeeded: set only
  // when the PNG state (src/lib/pngExportState.js) remembered a refusal;
  // `recovered_after_ms` is the time from that refusal to this write, and
  // `denied_operation` is 'unknown' when the refusal predates the field.
  // Browser `attachment_upload_succeeded` carrying it is sent at rate 1.
  denied_operation?: 'create' | 'update' | 'unknown';
  recovered_from_state?: 'upload_denied';
  recovered_after_ms?: number;
  // load_custom_content_v2_missing: why the custom content could not be
  // loaded. `load_status` is 'not_found' only for an all-404 NOT_FOUND
  // envelope (the case that triggers recovery), else 'other_error';
  // `error_class` is 'structured' for a Confluence `{ errors: [...] }` body
  // and 'malformed' for a body with no `body.raw.value`. `http_status` /
  // `error_code` come from the first structured error.
  // `page_id` is the page the macro is rendered on, when the Forge context
  // has one; join it with `content_page_id` on macro_viewed for the same
  // content id to tell a cross-page reference from a same-page one.
  load_status?: 'not_found' | 'other_error';
  // load_failed_shown (GenericViewer) reuses `error_class`, `http_status` and
  // `direct_fetch_status` from the store's load error, and adds 'thrown' for a
  // by-id fetch that rejected instead of returning a response. For 'thrown',
  // `error_name` is the rejection's name (e.g. TypeError) and `error_message`
  // its message scrubbed of query strings, emails and 4+ digit runs, max 100
  // chars (utils/fetchErrorDiagnostics.ts).
  error_class?: 'thrown' | 'structured' | 'malformed';
  error_message?: string;
  // customcontent_orphan_observed and customcontent_fetch_unavailable (#1014):
  // the by-id GET (the "direct fetch") that ran before any probe. Without these, `recoverable: 'probe_skipped_no_probe_result'`
  // could not say whether the fetch hit a 403, a 5xx, a thrown request or a
  // malformed body — they all collapsed to "no probe result" (#148).
  // `direct_fetch_status` mirrors fetchCustomContentByIdV2WithStatus;
  // `direct_fetch_http_status` / `direct_fetch_error_code` come from the first
  // structured Confluence error (absent for thrown/malformed);
  // `direct_fetch_error_class` is 'thrown' | 'structured' | 'malformed'.
  direct_fetch_status?: 'ok' | 'not_found' | 'other_error';
  direct_fetch_http_status?: number;
  direct_fetch_error_code?: string;
  direct_fetch_error_class?: 'thrown' | 'structured' | 'malformed';
  // Thrown direct fetch only: the rejection's name (e.g. TypeError) and its
  // message scrubbed of query strings, emails and 4+ digit runs, max 100 chars
  // (utils/fetchErrorDiagnostics.ts). Separates a network failure from a
  // host-side bridge rejection when there is no HTTP status.
  direct_fetch_error_name?: string;
  direct_fetch_error_message?: string;
  // Build info — auto-enriched from VITE_APP_VERSION / VITE_APP_COMMIT
  app_version?: string;
  app_commit?: string;

  // ---------------------------------------------------------------------------
  // Registered 2026-12-05 from propertyRegistryBaseline.json: names sent before
  // the registry check (#1412). Types follow the current call sites; names and
  // values are unchanged. Several overlap with older names (see the PR); do not
  // rename them here, renames break saved Mixpanel reports.

  // Legacy trackEvent() envelope (src/utils/window.ts) and the backend export
  // upload outcome (functions/forge-upload-attachment.ts).
  /** trackEvent() category argument; "unknown" when none was passed. */
  event_category?: string;
  /** trackEvent() label argument; "" when none was passed. */
  event_label?: string;

  // Paywall / upgrade prompt (trackUpgradeEvent, mountPaywallGate).
  /** Paywalled action. Same members as PaywallActionType (src/utils/paywall/mountPaywallGate.ts). */
  action_type?: 'page_editor' | 'page_editor_create' | 'byline_create' | 'fullscreen_viewer';
  /** Milliseconds the upgrade modal had been open (replaces time_spent / time_to_decision, which were seconds). */
  modal_open_duration_ms?: number;
  /** Advocacy draft preview toggled open (true) or closed (false). */
  expanded?: boolean;
  /** Extension request click: request details were copied to the clipboard. */
  copied_request_details?: boolean;
  /** Extension request click: the support request URL opened. */
  request_url?: string;
  /** "Continue editing" attempts left before / after this click. */
  remaining_attempts_before?: number;
  remaining_attempts_after?: number;
  /** Where the continue-attempt counter is stored. */
  storage_source?: 'local_storage';
  /** Paywall warning banner severity. */
  severity?: 'none' | 'warning' | 'critical';
  /** Macros used as a percentage of the plan limit (rounded). */
  macro_usage_pct?: number;

  // Orphaned custom content recovery (src/utils/orphanTelemetry.ts and the
  // per-macro open paths).
  /**
   * Same value as `macro_type`, sent beside it during the dual-write window.
   * TODO(property-naming G3): stop sending on 2027-01-05.
   */
  diagram_kind?: 'sequence' | 'graph' | 'openapi' | 'embed';
  /**
   * Probe verdict. An enum, not a string boolean: the two `probe_skipped_*`
   * values mean no probe ran. Rule R5 lists it as the one permitted exception.
   */
  recoverable?: 'true' | 'false' | 'probe_failed' | 'probe_skipped_no_page_id' | 'probe_skipped_no_probe_result';
  recovery_used?: boolean;
  /** Same-page children that matched the orphan's diagram body. */
  candidate_count?: number;
  page_children_total?: number;
  /**
   * customcontent_orphan_observed: `live` when this load listed the page's
   * children, `memo` when it reused this browser's earlier outcome
   * (orphanRecoveryMemo.ts; page_children_total is then absent).
   */
  probe_source?: 'live' | 'memo';
  /** customcontent_orphan_observed: Forge host content type of the macro's page (`page`, `blogpost`). */
  host_content_type?: string;
  /** Probe exception message. */
  probe_error_message?: string;
  /** Present (true) only when the page-children listing was cut short. */
  truncated?: true;
  /** searchCustomContent: custom-content records read across all pages (before the orphan filter). */
  search_record_count?: number;
  /** searchCustomContent: `/wiki/api/v2/custom-content` calls made (250 records each). */
  search_page_count?: number;
  /** searchCustomContent: more records existed past the 2000-record cap. */
  is_search_truncated?: boolean;
  /** searchCustomContent: a later page failed, so the list holds only the pages read before it. */
  is_search_partial?: boolean;
  /** Custom content id the orphan or legacy macro was recovered to. */
  recovered_custom_content_id?: string;
  /** Opened macro is a page copy. */
  is_copy?: boolean;
  old_custom_content_id?: string;
  /** Custom content id created by a save or repair. */
  new_custom_content_id?: string;
  /** Embed macro: the custom content id the user picked. */
  selected_custom_content_id?: string;
  /** Save needed a macro-config writeback. */
  writeback_required?: boolean;

  // Legacy content-property macros (src/utils/legacyContentPropertyTelemetry.ts).
  /** Macro config (storage) uuid of a legacy content-property macro; not the current macro's macro_uuid. Also on attachment_upload_* and macro_export_* for a Connect-era macro whose backup PNG is zenuml-<uuid>.png. */
  legacy_uuid?: string;
  value_type?: 'object' | 'string_legacy' | 'string' | 'null' | 'other';

  // Editor open / save (src/forgeIndex.ts, forge-*-editor.ts, Header.vue).
  /** Macro editor opened to insert a new macro. */
  inserting?: boolean;
  /** Macro editor opened from the macro config panel. */
  configuring?: boolean;

  // Viewer (src/components/Viewer/GenericViewer.vue).
  /** load_failed_shown: the failed load had a custom content id or not. */
  state?: 'with_id' | 'no_id';
  /** load_failed_shown: values in docs/analytics/events-catalog.md. */
  snapshot_lookup?: 'none' | 'read_failed' | 'not_applicable';
  probe_outcome?: 'not_run' | 'no_sibling' | 'lookup_failed' | 'lookup_truncated' | 'multiple_siblings' | 'sibling_unreadable';
  had_cached_copy?: boolean;
  /**
   * Diagnostic bundle and PNG attachment upload: same value as `macro_type`,
   * sent beside it during the dual-write window.
   * TODO(property-naming G3): stop sending on 2027-01-05.
   */
  diagram_type?: string;
  had_custom_content_id?: boolean;
  latest_version_number?: number | null;
  error_count?: number;
  bundle_size_bytes?: number;

  // PNG attachment upload (src/model/Attachment.ts, functions/forge-upload-attachment.ts).
  /** Hash of the PNG content used to skip unchanged uploads. */
  content_hash?: string;
  attachment_id?: string;
  /** Attachment id written by the app fallback. */
  fallback_attachment_id?: string;
  /** The upload ran as part of a save. */
  from_save?: boolean;

  // Forge export (src/export.js, src/asyncapi-export.js; Forge backend JavaScript).
  /** Export requested by Confluence: 'word', 'pdf' or the host's exportType. */
  format?: string;
  /** AsyncAPI export path; only 'asyncapi_spec' is sent. */
  export_path?: 'asyncapi_spec';
  error_stack?: string;
  media_width_px?: number | null;
  media_height_px?: number | null;
  /** The export retried the attachment read as the user. */
  used_asuser_fallback?: true;
  fallback_http_status?: number;
  fallback_error_name?: string;
  /** Missing-PNG probe: the same file found trashed/archived, 'none', or the probe's HTTP failure. */
  attachment_other_status?: string;
  /** Missing-PNG probe: current attachments on the page (first 250), and how many are the app's. */
  page_attachment_count?: number;
  page_zenuml_attachment_count?: number;
  page_attachment_count_capped?: boolean;
  page_attachment_probe_http_status?: number;

  // Agent Link MCP (functions/agent-link/).
  /** The MCP client declared the UI extension capability. */
  client_declares_ui?: boolean;
  /** Negotiated MCP protocol version string. */
  protocol_version?: string;
  oauth_client_id?: string;
  oauth_client_name?: string;
  /** Short detail beside `reason` on a failed MCP Apps view (truncated). */
  reason_detail?: string;

  // Backend (functions/).
  /** app_installed: the installer account id was present. */
  installer_known?: boolean;
  /** Lite-to-Full conversion job. */
  convert_scope?: 'space' | 'pages';
  convert_page_count?: number;
  /** Job status reported by the conversion worker. */
  convert_status?: string;
  /**
   * macro_convert_job_completed: the job's merged stats, mapped from the D1
   * camelCase keys by conversionStatsProps (functions/conversion/service.ts).
   */
  convert_pages_total?: number;
  convert_pages_succeeded?: number;
  convert_pages_failed?: number;
  convert_pages_skipped_unpublished_edits?: number;
  convert_pages_skipped_not_current?: number;
  convert_pages_skipped_moved_away?: number;
  convert_pages_nothing_to_convert?: number;
  convert_content_skipped_not_page?: number;
  convert_macros_converted?: number;
  convert_macros_skipped_embed?: number;
  convert_macros_skipped_asyncapi?: number;
  convert_macros_skipped_unknown_key?: number;
  convert_macros_skipped_body_missing?: number;
  convert_macros_skipped_connect_format?: number;
  /** Fullscreen recovery support command id (opaque). */
  support_command_id?: string;

  // Settings pages, document picker, analytics dashboard.
  /** Global settings route. */
  page_type?: 'global_settings_get_started' | 'ai_aide';
  /** Get Started page content version, e.g. '2025.04'. */
  version?: string;
  /** Internal analytics dashboard: report id, saved-view slug, CSV export. */
  report?: string;
  slug?: string;
  file_name?: string;
  row_count?: number;
};
