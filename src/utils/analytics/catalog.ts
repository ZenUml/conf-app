// src/utils/analytics/catalog.ts

export type FeatureArea =
  | "lite_welcome"
  | "diff_viewer"
  | "macro"
  | "macro_count"
  | "ai"
  | "upgrade"
  | "content"
  | "confluence"
  | "feedback"
  | "system"
  | "agent_link"
  // The confluence:contentBylineItem entry point under the page title. Its own
  // area because it is an activation surface, not part of a macro's lifecycle:
  // it renders on every page, including pages with no diagram at all.
  | "byline"
  // The confluence:homepageFeed card in the right panel of the Confluence
  // Home page. Its own area for the same reason as "byline" above: it is an
  // activation surface disconnected from any macro's lifecycle, rendered on
  // the Home page rather than on a page carrying a diagram.
  | "homepage_feed"
  | "diagram_impact"
  // The "What's new" release-notes strip in the shared page-banner host. Its
  // own area because, like "byline", it renders on any page — including pages
  // with no diagram — and measures announcement reach, not a macro lifecycle.
  | "whats_new"
  // The title-first diagram offer: a flag on a page with no diagram, a preview
  // modal, then one macro at the top of the page. Its own area because it runs
  // on pages that carry no diagram yet and measures first contact.
  | "title_draft"
  // Diagram comments (#1047): page footer comments that link to one diagram,
  // listed and posted from the viewer's Comment button. Its own area because it
  // measures reader-to-author discussion, not a macro lifecycle step.
  | "diagram_comments"
  // Full variant: the "no active license" watermark and upgrade strip in the
  // viewer. Its own area because it measures a licensing notice, not a macro
  // lifecycle step.
  | "license_notice"
  // The "share it with your team" strip shown once after a person's first
  // diagram on a small site. Its own area: it measures a sharing prompt on a
  // page banner, not a macro lifecycle step.
  | "team_share"
  // The "insert a diagram with the slash menu" hint strip, shown in the page
  // editor. Its own area: it measures a how-to prompt on a page banner.
  | "insert_hint"
  // The one sample page created asApp on a newly installed site (Forge
  // function src/sample-page.js) and its views. Its own area: it measures an
  // activation artifact, not a macro lifecycle step.
  | "sample_page"
  // entry_point_exposed: a surface that offers our macros was shown.
  | "entry_point"
  // app_page_*: the app's own page in the Confluence Apps menu and the admin
  // Get Started page (one component, GetStarted.vue). Its own area: it
  // measures a destination page, not a macro lifecycle step.
  | "app_page";

/** What the draft lookup found for this page. */
export type TitleDraftLookupStatus = "pending" | "ready" | "no_diagram";

/** Versioned title-draft offer-copy test; assignments are account-sticky. */
export type TitleDraftCopyExperimentId = "title-draft-offer-copy";
export type TitleDraftCopyExperimentVersion = 1;
export type TitleDraftCopyVariant = "A" | "B";

/** Bounded preview failure; never includes the draft or a thrown error message. */
export type TitleDraftPreviewRenderFailure = "timeout" | "render_error" | "empty_svg";

/** Why a title-draft preview closed without adding a diagram. */
export type TitleDraftPreviewCloseReason =
  | "escape"
  | "render_failed"
  // Confluence does not distinguish its X, overlay, or host-handled Escape.
  | "host_dismissed"
  // A dismissed payload from a previously loaded iframe carried no reason.
  | "unknown";
/** Why a title-draft Add did not place a new diagram. */
export type TitleDraftAddFailure =
  | "already_added"
  | "forbidden"
  | "conflict"
  | "save_failed"
  | "failed";

/** Magic's finite failure vocabulary; never send source, SVG, or hashes. */
export type MagicFailureReason =
  | "missing_artifact"
  | "invalid_artifact"
  | "stale_source"
  | "unsafe_svg"
  | "render_failed"
  | "source_changed";

/**
 * Where a failed DOM-to-PNG capture stopped (#1061). Carried as
 * `capture_failure_stage` on the legacy `convert_to_png` events with
 * `event_label` `toPng_failed` and `toPng_timeout`. Both keep their name and
 * label, so existing dashboards still count them.
 *
 *   capture_target  the capture element was missing or could not be inspected
 *   external_icons  the Graph icon proxy did not finish or failed
 *   dom_to_svg      html-to-image could not serialise the node
 *   inline_images   an `<image>` in the capture SVG could not be embedded
 *   svg_load        the capture SVG would not load as an image
 *   canvas          2d canvas unavailable
 *   unknown         the failure carried no stage (any other rejection)
 *
 * Properties added to those two events (all bounded, none carry diagram text):
 *   capture_failure_stage  one of the values above
 *   capture_error          short text, URLs removed, at most 120 characters
 *   macro_type             MacroTypeValue of the diagram; `none` when unknown
 *   capture_node_width     capture node width in CSS px, when a node exists
 *   capture_node_height    capture node height in CSS px, when a node exists
 *   document_visibility    `document.visibilityState` at failure time
 * A timeout never settled, so it has no stage: `capture_failure_stage` is
 * `unknown` and the other fields are still sent.
 */
export type CaptureFailureStage =
  | "capture_target"
  | "external_icons"
  | "dom_to_svg"
  | "inline_images"
  | "svg_load"
  | "canvas"
  | "unknown";

export type MacroTypeValue =
  | "sequence"
  | "mermaid"
  | "markdown"
  | "graph"
  | "openapi"
  | "asyncapi"
  | "embed"
  | "plantuml"
  | "none";

/** Target kind traced by the planned Mermaid highlight viewer interaction. */
export type HighlightTargetType = "node" | "edge" | "group";

/** Explicit answer to the planned Mermaid highlight feedback prompt. */
export type HighlightFeedback = "like" | "dislike";

/** Bounded follow-up reason shown after a Mermaid highlight dislike. */
export type HighlightFeedbackReason =
  | "unclear"
  | "distracting"
  | "not_useful"
  | "other";

/**
 * Surface variant that displayed the Mermaid highlight feedback prompt.
 * `sidebar` is the retired 260px side card (shipped to 2026-10-10);
 * `canvas_pill` is the auto-dismissing pill floating at the canvas bottom.
 */
export type HighlightFeedbackVariant = "footer" | "toolbar" | "sidebar" | "canvas_pill";

/** Prompt step at which planned Mermaid highlight feedback was dismissed. */
export type HighlightDismissStage = "question" | "reason";

/**
 * Why a Mermaid highlight pill closed without an answer. Feedback pill:
 * `close` is the × button, `timeout` is its 10 s auto-dismiss. First-use
 * hint ("Highlighting connections"): `close` is ×, `turn_off` is its
 * "Turn off" button, which also disables highlights.
 */
export type HighlightDismissCause = "close" | "timeout" | "turn_off";

export type Surface =
  | "welcome_dialog"
  | "diagram_gallery"
  // conf-app#368: on macro_viewed, `viewer`-vs-`editor` comes from
  // ApWrapper2.isDisplayMode(). Builds before 2026-07-19 stamped the native
  // macro-config surface (insert / edit-params dialog) as `viewer`, so
  // historical "viewer" render volumes include ~3% authoring-session renders
  // (no custom_content_id, inflated duration_ms from long-lived editor
  // iframes). Segment by app_version when comparing across the fix.
  | "viewer"
  | "editor"
  | "modal"
  | "page_banner"
  | "dashboard"
  | "get_started"
  | "route"
  // Byline activation nudge. MUST be passed explicitly on every activation_*/
  // byline_* event: the dialog runs in a contentBylineItem iframe where
  // ApWrapper2.isDisplayMode() returns true (no extension.modal/.macro), so an
  // inferred surface would mislabel byline activity as `viewer` — the exact
  // #368 misclassification (see MEMORY project_368_surface_misclassification).
  | "byline"
  | "forge_trigger"
  // Public /macro-icon/<name>.png beacon (backend, no UI).
  | "macro_icon"
  | "scheduled_job"
  // Vendor-operated actions launched from the ZenUML JSM agent view. This is
  // deliberately separate from `route`: it measures a support workflow, not
  // customer traffic to a Pages endpoint.
  | "support_automation"
  // The MCP Apps view, in the host's frame (src/mcp-app-view.ts).
  | "mcp_app_view"
  // An MCP server's own events: agent_link_mcp_tool_called and
  // agent_link_mcp_initialized on both the render and headless servers
  // (functions/agent-link/mcpAnalytics.ts). Before MCP tracking v1
  // (2026-12) they carried `backend`.
  | "mcp"
  // The Fullscreen Connect rail (AgentLink/ConnectPanel.vue) — distinct from
  // the small-macro `viewer` surface that hosts the initial Connect button.
  | "fullscreen"
  | "png_export"
  // The contentBylineItem modal. Confluence boots this iframe only when the
  // item is CLICKED (measured 2026-08-01: 5 opens against 39,197 macro views on
  // the variants that ship it), so every event carrying this surface is a
  // deliberate user action — there are no byline impressions to filter out.
  | "byline"
  // Not a UI surface: the iframe's own analytics bootstrap (_initMixpanel).
  // Used by analytics_init_degraded, which fires before any surface is known.
  // Segment by the `module_key` property to see which iframe degraded.
  | "iframe_bootstrap";

export type EntryPoint =
  | "editor_document_status"
  | "review_edits_header"
  | "page_view"
  | "macro_toolbar"
  | "page_editor"
  | "get_started"
  | "viewer_notice"
  | "ai_prompt"
  | "ai_repair"
  | "dashboard"
  | "route"
  | "forge_trigger"
  | "byline"
  // fullscreen_opened fired by the Export PNG button rather than by a user who
  // wanted Fullscreen. Without it these opens are indistinguishable from
  // deliberate ones and inflate Fullscreen engagement by one per export.
  | "export"
  | "unknown";

export type OperationMode = "create" | "edit" | "unknown";

// Which surface started a create. Carried on macro_create_started,
// macro_create_succeeded and macro_create_cancelled (never on edit events) so
// the onboarding funnel can be split by where the author came from, which
// `entry_point` cannot do: every editor-hosted create records
// `entry_point: page_editor`, whether the user inserted a macro or clicked
// "Add a diagram" in the byline.
//
// - page_editor  the ordinary insert-macro / slash-menu / macro-toolbar path
//                (also the default when nothing else is carried)
// - byline_view  Lite/Full byline opened while the host page is being viewed
// - byline_editor byline opened while the host page is in the editor
// - dashboard    the My API Documents dashboard's "Create" menu
// - homepage     reserved: the homepage feed card has no create action today
// - unknown      an origin value was carried but is not one of these
//
// Separate from EntryPoint on purpose: entry_point semantics (and every
// existing breakdown that uses them) stay untouched.
export const CREATION_ORIGINS = [
  "page_editor",
  "byline_view",
  "byline_editor",
  "homepage",
  "dashboard",
  "unknown",
] as const;
export type CreationOrigin = (typeof CREATION_ORIGINS)[number];

// How an authoring session ended. Emitted by journeyTracking.endEditJourney on
// macro_authoring_ended — the terminal event that makes the create funnel add
// up. `saved` is the explicit save path, `cancelled` an explicit close/discard,
// `window_close` the unload fallback for editors with no explicit cancel hook
// (graph, embed) and for browser-level teardown anywhere.
export type AuthoringOutcome = "saved" | "cancelled" | "window_close";

// Text-editor mutation telemetry. Replacement scope describes how much of the
// editable OLD document a user transaction covered; content delta describes
// how different the resulting text is. Keeping the two axes separate avoids
// treating a whole-document paste with a tiny textual change as a local edit.
export type EditorReplaceScope = "full" | "near_full";
export type EditorInputMethod =
  | "paste"
  | "typing"
  | "delete"
  | "drop"
  | "undo"
  | "redo"
  | "unknown";
export type ContentDeltaBucket = "none" | "tiny" | "small" | "medium" | "large";
export type CopySource = "view_source";

// Format slice selected on the dual-format ("My API Documents") dashboard's
// tab / Format filter. "all" shows both AsyncAPI and OpenAPI docs.
export type DashboardFormatFilter = "all" | "asyncapi" | "openapi";

export type RenderMode = "live_render" | "cached_svg";

// Viewport render gate (#382): how a gated viewer render was released.
// Property is ABSENT on ungated renders (flag off / editor / fullscreen /
// non-sequence-family) — see utils/renderGate/viewportGate.ts.
export type RenderGateOutcome =
  | "immediate"
  | "scrolled_in"
  | "background"
  | "failopen";

// Viewport gate depth (#382): what the gate held back for this render.
//   load   — the default: content fetch (and SWR revalidate) waited for the
//            viewport turn too, so an offscreen mount costs ~bundle boot +
//            context until released
//   render — paint-only gating (fetch ran immediately); reachable only via
//            the zenuml.gateMode localStorage diagnostic override
// Absent whenever render_gate is absent.
export type RenderGateMode = "render" | "load";

// Browser cache state at macro render time, derived from Resource Timing
// transferSize of the macro's same-origin JS bundle:
//   warm    — bundle served from HTTP/disk cache (transferSize ~ 0)
//   cold    — bundle downloaded over the wire (transferSize = wire bytes)
//   unknown — Resource Timing unavailable (e.g. test env) or no same-origin script seen
// Lets cold-vs-warm render-time comparisons use a measured signal instead of
// inferring cache state from duration magnitude. See trackRenderTime.ts.
export type CacheState = "cold" | "warm" | "unknown";

// What the macro body looked like when `macro_viewed` fired (#113 wipe detection):
//   empty    — the type-specific body field is null / undefined / whitespace-only
//   default  — the body equals the bundled starter content for that type
//   authored — anything else (also: types with no known body field)
// A custom_content_id that was once `authored` and is now `empty` is a
// high-confidence wipe. See utils/analytics/contentState.ts.
export type ContentState = "default" | "authored" | "empty";

// diagram_paste_handled: the info string of a Markdown fence found in a paste.
// `none` = no fence, or a fence without a language.
export type PasteFenceLanguage = "mermaid" | "plantuml" | "other" | "none";
// diagram_paste_handled: what the editor did with the paste.
export type DiagramPasteAction = "fence_removed" | "moved_to_mermaid" | "inserted_unchanged";

// Where a `cached_svg` render sourced its SVG. `none` for `live_render`.
// `cc_body` = SVG co-stored in the custom-content body (Phase 2);
// `attachment` / `localstorage` reserved for a future static fast-path viewer.
export type CacheSource = "none" | "cc_body" | "attachment" | "localstorage";

// Which engine drew a PlantUML diagram (ADR-0010). `server` = the public
// www.plantuml.com server, which receives the diagram source; `local` = the
// @plantuml/core engine in the viewer's own browser, which sends nothing;
// `server_fallback` = the local engine was chosen but could not draw this
// diagram, so the server drew it and received the source after all.
// Rides on macro_viewed for macro_type=plantuml only; absent elsewhere.
export type PlantUmlRenderer = "server" | "local" | "server_fallback";
// The MCP Apps view's vocabulary for `plantuml_renderer`: it never asks the
// server, so a diagram the engine cannot draw is `failed`, not `server_fallback`.
export type McpViewPlantUmlRenderer = "local" | "failed";
// What the host did when the MCP Apps view asked for fullscreen or to leave it
// (agent_link_app_view_fullscreen_requested).
export type McpViewFullscreenOutcome = "entered" | "exited" | "declined" | "failed";
// What the MCP Apps view's keep-it buttons did (agent_link_app_view_action_used, #1271).
// `save_confluence` sends "save this to Confluence" into the chat (ui/message);
// the agent does the save, so `done` means the host took the message.
// `open_diagramly` opens the diagram in Diagramly.ai with ui/open-link (the
// host confirms first); `done` means the host opened the link.
export type McpViewAction = "copy_source" | "download" | "save_confluence" | "open_diagramly";
// `svg` for a drawing (sequence, mermaid, plantuml, graph); `source` for a
// document (openapi, asyncapi, markdown), whose source is the useful file.
export type McpViewDownloadFormat = "svg" | "source";
// `done`: the clipboard accepted the text, or the browser was handed the file.
// The sandbox may still refuse to save it without telling the frame, so a
// download `done` is "started", not "saved". `failed`: copy refused, or the
// image could not be produced.
export type McpViewActionOutcome = "done" | "failed";

// Why the local PlantUML engine produced no diagram (ADR-0010). A syntax error
// is NOT a failure: the engine draws it like the server did, and the existing
// syntax-error path reports it.
//   load_failed  — the engine chunk did not load (network, CSP)
//   include      — an !include / stdlib library the engine could not resolve
//   engine_error — the engine crashed or called its error callback, or the
//                  source holds several complete diagrams, which the server
//                  merges and the engine cannot
export type PlantUmlLocalFailureReason = "load_failed" | "include" | "engine_error";

// For a `include` failure (ADR-0010): what kind of include the engine could not
// resolve. `stdlib` = a `<lib/...>` library we do not host yet; `url` = an
// `!include https://...` (the engine has no network access); `local` = a file
// path. Never carries the library name, URL or path.
export type PlantUmlUnresolvedInclude = "stdlib" | "url" | "local";

// ADR-0010 step 6: what a PlantUML PNG raster was made for.
//   backup         — the silent `zenuml-<id>.png` attachment PDF/Word export reads
//   export         — the interactive Export PNG download / clipboard copy
//   export_preview — the Export PNG dialog's preview of that same raster
export type PlantUmlPngPurpose = "backup" | "export" | "export_preview";

// ADR-0010 step 6: why no PlantUML PNG raster came back.
//   raster_failed       — the local SVG drew but could not be rasterised on a
//                         canvas (decode, canvas or encode failure). The server
//                         is NOT asked instead: the viewer drew this diagram
//                         locally, so its source must not leave the browser now.
//   server_no_png       — plantuml.com answered without an image/png body
//   server_fetch_failed — the plantuml.com request itself threw (network, CORS)
export type PlantUmlPngFailure = "raster_failed" | "server_no_png" | "server_fetch_failed";

// Where the diagram CONTENT (the macro's doc) came from on this render — distinct
// from cache_source, which is about the rendered SVG.
//   fetch     — loaded over the network this view (first view / cache miss)
//   swr_cache — served from the id-keyed content cache BEFORE the fetch (a revisit
//               fast path), with a background revalidate that re-renders on change
// Absent when no content fetch was involved (legacy/new macros, or macro types not
// yet wired for the content cache). See utils/renderCache/contentCacheStore.ts.
export type ContentSource = "fetch" | "swr_cache";

// Where the macro count used by the Lite paywall gate came from, and — when the
// count is unusable — WHY. Rides on `paywall_gate_evaluated.macro_count_source`.
// This is the dispositive dimension for the #302 fail-open leak: the gate is
// `macrosCreated >= 100`, but `macrosCreated` defaults to 0, so a `undefined`
// (read failed) or `zero` (under-return) source means the gate silently does not
// fire on a genuinely over-limit space. `kv` = served from the KV cache (may be
// stale-low); `collect` = fresh space enumeration; `mock` = localStorage override.
export type MacroCountSource = "kv" | "collect" | "undefined" | "zero" | "mock";

// Which policy produced the Lite paywall's effective enabled/disabled state
// for this `paywall_gate_evaluated` decision (lite-paywall-default-on):
//   default_on — the backend explicitly returned `PAYWALL_EXEMPT: false`;
//                 Lite's paywall is on, per the fixed default policy.
//   exemption  — the backend explicitly returned `PAYWALL_EXEMPT: true`
//                 (a domain or the wildcard `"*"` entry in PAYWALL_EXEMPTIONS).
//   fail_open  — the `PAYWALL_EXEMPT` property was absent (missing/unreadable/
//                 malformed KV, or the lookup was never made) — an unavailable
//                 decision, not evidence the tenant is safe to restrict.
export type PaywallPolicySource = "default_on" | "exemption" | "fail_open";

// Onboarding funnel: how a starter surface (template gallery / starter-shown
// event) came to be visible. 'auto_first_open' = the editor opened it itself
// on a brand-new blank macro; 'manual' = the user asked for it (Templates
// button). Shared by editor_starter_shown's `trigger` and
// editor_template_gallery_opened's `template_gallery_trigger` so the two
// surfaces stay comparable on the same axis.
export type GalleryOpenTrigger = "auto_first_open" | "manual";

// What ran the sample-page pipeline (src/sample-page.js): the install
// lifecycle trigger, or the daily scheduled backfill for an existing
// installation. On sample_page_created and sample_page_skipped.
export type SamplePageTrigger = "installed" | "backfill";

// Which control the user reached for to hide/show the editor's left code
// panel. 'panel_button' is the toggle pinned to the panel's bottom-left
// corner — one button that both hides and shows, so it is not two values;
// 'gutter_drag' is the split gutter dragged to the far left until the pane
// snapped shut. Both live at the panel's edge: the toolbar carries no control
// for this pane at all.
// Kept on one event (editor_code_panel_toggled) rather than split per control,
// because the question is "how often is the panel hidden", with "by which
// affordance" as a breakdown. Which direction a given event went is
// `interaction_state`, never the trigger — a drag only ever closes the panel,
// so pairing the two values into a funnel would be lopsided by construction.
export type CodePanelToggleTrigger = "panel_button" | "gutter_drag";

// Mermaid inline edit (editor_inline_edit_*). Mirrors EditableKind
// and EditRejection in src/features/mermaidInlineEdit/types.ts, in snake case
// for Mixpanel; kept as literals so the catalog has no feature import.
// `participant_label` / `message_text`: sequence diagrams; `node_label` /
// `edge_label`: flowcharts (2026-11-21, registered ahead of the flowchart UI).
export type InlineEditKind = "participant_label" | "message_text" | "node_label" | "edge_label";
// Which Mermaid diagram type an editor_inline_edit_* event came from.
export type InlineEditDiagram = "sequence" | "flowchart";
// editor_inline_edit_unavailable: why the diagram or label is read-only.
// `no_map`: the position parser gave no source map, so the whole diagram is
// read-only (sequence: sent after the render; flowchart: sent on the
// double-click). The others mirror FlowReadOnlyReason in
// src/features/mermaidInlineEdit/types.ts (flowchart labels, sent on the
// double-click of a read-only label).
export type InlineEditUnavailableReason =
  | "no_map"
  | "markdown"
  | "shape_data"
  | "html"
  | "shared_edge_label"
  | "no_label"
  | "linked_node"
  | "unsupported";
export type InlineEditRejection =
  | "stale_source"
  | "name_exists"
  | "invalid_characters"
  | "empty"
  | "position_mismatch";

// Effective Session Replay policy stamped on analytics events. `authoring`
// means a sampled macro create/edit start requested recording independently of
// the Forge targeting flag. See macro_create_started / macro_edit_started below.
// `plan_usage_page` is the same kind of hardcoded override, in the opposite
// direction from the page-banner's hardcoded 0% — see _initMixpanel in
// trackAnalyticsEvent.ts. `fullscreen` is a third of that kind: the modal is
// the deliberate-intent viewer surface, and it cannot be expressed as a Forge
// flag because the cohort system buckets by install/account, not by surface.
// `feedback` records the explicit start requested by the Feedback trigger.
// `feedback_dialog` records the Feedback modal iframe itself, which starts at
// 100% on init (the viewer's `feedback` source covers only the trigger click).
// `license_notice` records the explicit start requested when the Full
// "No active license" notice or the Lite site-policy notice is shown
// (license_notice_shown): 5% of browser x site x UTC days, one per day at most.
// `timeout` means the Forge flag download did not settle within
// SESSION_REPLAY_CONFIG_TIMEOUT_MS (#707) so replay was forced off; `off` is
// reserved for "the flag/policy said off".
export type SessionReplayEventSource =
  | "targeted"
  | "authoring"
  // First empty new macro of a browser on a site (editor_template_gallery_opened
  // with template_gallery_trigger "auto_first_open"): always recorded.
  | "first_authoring"
  | "plan_usage_page"
  | "fullscreen"
  | "feedback"
  | "license_notice"
  | "title_draft_preview"
  | "feedback_dialog"
  | "timeout"
  | "off";

// `start_session_recording()` is a void SDK call whose recorder work continues
// asynchronously. `returned` records only that the call did not synchronously
// throw; it is not proof that a replay was uploaded. `$mp_replay_id` on a later
// event is the outcome evidence. `skipped_sampled` means the call was never
// made for this event: authoring replay and the license notice are sampled, and
// this event was outside the current sample. It does not prove that a recorder
// is inactive (an earlier event or an SDK-resumed recording may already have
// started one). Its share of authoring events is the live measurement of the
// authoring sampling rate.
// `skipped_daily_cap` means a license notice did not force a recording because
// this browser already made its one license-notice replay decision for the site
// today, whether that decision was to record or not (or cannot remember the day).
export type SessionReplayStartCallOutcome =
  | "returned"
  | "threw"
  | "skipped_sampled"
  | "skipped_daily_cap";

/**
 * Microsoft Clarity replay start outcome, registered once per iframe as the
 * `clarity_replay_outcome` super-property (no event of its own).
 * `started`         — clarity.start() was called (text and images masked,
 *                     no cookies, no account id).
 * `skipped_surface` — not an editor or fullscreen iframe, or no Confluence site.
 * `skipped_variant` — Full or AsyncAPI (only Lite and Diagramly record).
 * `skipped_gpc`     — the browser sends Global Privacy Control.
 * `skipped_internal` — one of our own sites, or a staging or development
 *                     Forge environment.
 * `skipped_opt_out` — the site or account opted out via support, or the
 *                     opt-out lookup gave no clear answer.
 * `skipped_geo`     — the Worker at stats.zenuml.com answered and did not say
 *                     yes (EEA/UK/CH visitor, or a non-2xx reply).
 * `skipped_timeout` — no answer from the Worker within 2 s.
 * `skipped_unreachable` — the browser could not get an answer from
 *                     stats.zenuml.com (network error, blocked host,
 *                     unreadable body).
 * `failed`          — the SDK threw while starting.
 */
export type ClarityReplayOutcome =
  | "started"
  | "skipped_surface"
  | "skipped_variant"
  | "skipped_gpc"
  | "skipped_internal"
  | "skipped_opt_out"
  | "skipped_geo"
  | "skipped_timeout"
  | "skipped_unreachable"
  | "failed";

/**
 * Which 404 NOT_FOUND envelope a failed custom-content CREATE returned.
 * `bare_not_found`      — `"title":"Not Found"`, detail null: the permission-
 *                          masked refusal (verified 2026-08-30 on lite-stg).
 * `container_not_found` — `"title":"Unable to find container content…"`: the
 *                          page id does not resolve for this caller (bogus id,
 *                          or another user's unpublished draft).
 * `other`               — any other 404 NOT_FOUND title.
 */
export type CreateNotFoundShape = "bare_not_found" | "container_not_found" | "other";

/** Outcome of the operations probe behind save_failed_diagnosed. */
export type SaveFailureProbeStatus = "ok" | "page_unreachable" | "failed";
// Space control read made only when the page probe says page_unreachable:
// "ok" = the caller still sees the space, "not_visible" = the space read was
// refused too (empty ?keys= listing or an error envelope), "failed" = no
// answer (request threw, no space context, unknown body).
export type SpaceProbeStatus = "ok" | "not_visible" | "failed";

/** How an optional screenshot was added to an in-product support request. */
export type FeedbackCaptureMethod = "current_view" | "upload";

/** Why an opened feedback dialog closed without a successful submission. */
export type FeedbackDismissReason = "close_button" | "cancel_button" | "escape";

/** Observable outcome when the saved report hands off to public support. */
export type FeedbackHandoffOutcome = "opened" | "blocked" | "failed";

export type AnalyticsEventName =
  // DSL and OpenAPI review: explicit user actions and comparison/restore outcomes.
  | "diff_review_opened"
  | "diff_review_navigated"
  | "diff_review_closed"
  | "diff_comparison_failed"
  | "diff_discard_requested"
  | "diff_discard_cancelled"
  | "diff_discard_confirmed"
  | "diff_discard_succeeded"
  | "diff_discard_failed"
  | "diff_change_undone"
  | "diff_change_reapplied"
  | "diff_change_restore_failed"
  // Markdown: debounced document render starts/completes in editor or viewer.
  // Properties: feature_area=content, macro_type=markdown, source_length,
  // markdown_mermaid_blocks, markdown_failed_blocks. Never include source.
  | "markdown_render_requested"
  | "markdown_render_succeeded"
  | "markdown_render_failed"
  // First transition from Mermaid seeds an untouched Markdown buffer.
  // Existing macro_type_changed tracks every tab selection; normal macro
  // create/edit/publish lifecycle events track persistence outcomes.
  | "markdown_seeded_from_mermaid"
  // macro_viewed: sequence renders also carry diagram_font=plex|fallback (hosted IBM Plex Sans loaded before first render).
  // Non-empty inline Mermaid and Draw.io also carry initial_scale_ratio,
  // measured at first layout (1 = natural size), before user zoom.
  | "macro_viewed"
  // Both authoring-start events apply the same iframe-level replay sample before
  // the event is sent. Editor entries must emit the event from the iframe that owns the
  // interaction; the replay policy itself stays centralized here.
  | "macro_create_started"
  | "macro_create_succeeded"
  | "macro_edit_started"
  // Editor iframe closed without a successful save, for the create and the
  // edit lifecycle respectively. Emitted from utils/analytics/editorCloseOutcome
  // on `view.onClose` (the Atlassian modal X — the only close control the
  // Forge editors have; the in-app exit button no longer exists) and from the
  // explicit discard dialog where one remains. `close_source` says which.
  // Before 2026-09-11 macro_edit_cancelled fired only from the discard dialog
  // of the text editors, which no control reaches, so it recorded 0 events
  // for 12 weeks while ~17% of customer edit sessions never saved.
  // Idempotent per iframe; markEditorSaved() suppresses it after a save.
  | "macro_create_cancelled"
  | "macro_edit_cancelled"
  | "macro_save_succeeded"
  | "macro_save_failed"
  // Fired once per failed CREATE whose Confluence answer was a 404 NOT_FOUND
  // envelope, AFTER a read-only probe of the caller's own operations on the
  // host page (`GET /api/v2/pages/{pageId}?include-operations=true`; the v1
  // `?expand=operations` route answers 410 Gone through Forge's
  // requestConfluence proxy, which is why every probe before 2026-09-11
  // reported page_unreachable). The bare
  // `"title":"Not Found"` shape is a permission-masked refusal: on 2026-08-30
  // (lite-stg, four permission sets) a user holding "Add pages" but not "Add
  // attachments" got exactly that shape on POST /api/v2/custom-content while
  // PUT still succeeded, and the `operations` list carried
  // `create/<our custom-content type>` only alongside `create/attachment`.
  // A page that exists only as a never-published draft answers the plain GET
  // with 404 although POST /api/v2/custom-content under it succeeds (lite-stg
  // 2026-09-11), so a 404 is retried once with `get-draft=true` before the
  // page is called unreachable; `page_status` then reads `draft`. The legacy `save_failed` event keeps the raw error; this
  // event records WHY (`error_shape`, `can_create_cc_type`,
  // `can_create_attachment`, `can_create_page`, `page_reachable`,
  // `probe_http_status`) so the cause is read off the event instead of
  // inferred. One probe per failure; never fired on success.
  | "save_failed_diagnosed"
  // ADR-0013 (release 3) sync-state transitions, one event per transition (P6).
  // Fired only from the author's own browser, which holds the local copy; low
  // volume (a failed Publish, then at most one attempt per diagram per
  // browser per 5 minutes while it is unsynced). `operation_mode` create|edit,
  // `sync_state` the state entered (not_synced|failed), `sync_outcome`
  // created|updated|found_existing, `sync_attempt_count` 1-based,
  // `local_copy_age_ms` since Publish kept the copy.
  // - diagram_sync_deferred: Publish committed the macro although the content
  //   write failed after the silent retries; the local copy is kept (editor).
  // - diagram_sync_started: a background sync attempt began (-> Syncing).
  // - diagram_sync_succeeded: Confluence holds the content (-> Synced); the
  //   local copy is cleared.
  // - diagram_sync_failed: the attempt failed (-> Not synced yet, or Failed
  //   when the probe proved the create permission is missing, E1).
  // - diagram_sync_conflict_detected: someone else published a newer version,
  //   or the content found by draftKey differs; nothing is overwritten and
  //   the copy is kept (`conflict_reason`).
  // - diagram_draft_key_bound: a macro found by draftKey got its content id
  //   written back from the page editor (Bound).
  // - local_copy_write_failed: Publish could not keep even a local copy (P3);
  //   the editor stays open and interrupts the user.
  | "diagram_sync_deferred"
  | "diagram_sync_started"
  | "diagram_sync_succeeded"
  | "diagram_sync_failed"
  | "diagram_sync_conflict_detected"
  | "diagram_draft_key_bound"
  | "local_copy_write_failed"
  // Review of PR #1434:
  // - diagram_sync_superseded: a background attempt finished after a NEWER
  //   local copy was kept (a later failed Publish); it left that copy alone.
  // - diagram_sync_conflict_resolved: the author settled a conflict
  //   (`conflict_resolution` discarded | published).
  // - diagram_draft_key_lookup_failed: the draftKey lookup of a flagged macro
  //   failed (or hit the page cap); the viewer shows the load-failed state.
  | "diagram_sync_superseded"
  | "diagram_sync_conflict_resolved"
  | "diagram_draft_key_lookup_failed"
  // Terminal event for ONE authoring session, emitted exactly once per
  // startEditJourney. This is the event the create funnel was missing: before
  // it, an attempt that did not save produced no event at all, so
  // macro_create_started had no denominator-completing counterpart and ~89% of
  // non-completions were unattributable (measured 2026-08-18..31: 640 failed
  // non-byline attempts, median 5s to last activity, only ~11% carrying any
  // error signal).
  //
  // Reconciliation invariant this exists to enable:
  //   macro_create_started ~= macro_authoring_ended{authoring_outcome=*}
  // A persistent gap between the two means an editor lost its terminal hook —
  // which is exactly how the pre-existing gap went unnoticed.
  //
  // `authoring_outcome` says how it ended, `authoring_duration_ms` how long it
  // lived, and `journey_id` ties it to the start event for that same session
  // (it also survives the viewer -> dialog iframe handoff via
  // continueEditJourney, so a dialog edit is one journey, not two).
  //
  // `had_input` / `time_to_first_input_ms` / `input_event_count` separate "the
  // editor opened and nothing was typed" from "the user authored and gave up".
  // They are present only where the editor-mutation session runs (the
  // sequence/mermaid/plantuml CodeMirror editor); graph/openapi/embed have no
  // input hook yet, so ABSENT means "not instrumented", never "no input".
  // For edits with reviewable changes, diff_review_used and diff_discarded
  // describe the whole journey, including sessions closed without publishing.
  | "macro_authoring_ended"
  // Fires when the shared DSL editor's selected type tab changes. `from` and
  // `to` capture the observed UI action; `macro_type` repeats the destination
  // for existing type breakdowns. This is an action signal, not proof of a
  // successful render or publish.
  | "macro_type_changed"
  // Fires when a PlantUML paste carried its own @startuml/@enduml markers and the
  // editor rewrote it to fit the pinned scaffold (conf-app#632). `diagrams_pasted`
  // counts the @startuml blocks found; `paste_truncated` is true when more than one
  // was present and only the first was kept, because the macro renders a single
  // diagram and merging them silently produced a picture the author never wrote.
  | "plantuml_paste_normalized"
  // ADR-0010: the in-browser PlantUML engine could not draw a body it was
  // asked to draw, and the viewer fell back to the plantuml.com server.
  // `plantuml_failure_reason` says why; `surface` says viewer or editor.
  // Never carries the source. Read against macro_viewed with
  // plantuml_renderer=local vs server_fallback before widening the rollout.
  // For reason=include, `plantuml_unresolved_include` says which kind of
  // include still needs the server (stdlib / url / local).
  | "plantuml_local_render_failed"
  // ADR-0010 step 6: a PlantUML PNG raster was produced (`_produced`) or not
  // (`_failed`). `plantuml_png_source` says who drew it, reusing the
  // PlantUmlRenderer values: `local` = rasterised from the in-browser engine's
  // SVG, nothing sent; `server` / `server_fallback` = fetched from
  // plantuml.com/plantuml/png, which received the source. `plantuml_png_purpose`
  // says what for (backup / export / export_preview). `_produced` carries
  // `plantuml_png_upscaled` for a backup raised toward the PDF target width;
  // `_failed` carries `plantuml_png_failure`. A `server_fallback` event also
  // carries the engine's `plantuml_failure_reason`. Never carries the source.
  | "plantuml_png_produced"
  | "plantuml_png_failed"
  // Fires the instant the editor begins its redirect after a Publish/Save —
  // i.e. immediately before view.submit() / view.close(). Carries
  // `publish_duration_ms`, the user-perceived click→redirect latency. This is a
  // WIDER window than macro_save_succeeded's `save_duration_ms` (which is only
  // the persistence round-trip inside saveToPlatform): it additionally covers
  // the post-save work — snapshot upload, D1 mirror sync, the save-time
  // attachment race, and the writeback context lookup. Only the graph, openapi
  // and embed editors still add a fixed 500 ms setTimeout before the redirect;
  // the sequence family (forgeIndex.ts) and asyncapi do not. Emitted from all
  // 5 save flows (sequence/mermaid/plantuml via forgeIndex, graph, openapi,
  // asyncapi, embed).
  //
  // Per-step properties say WHERE that wait goes: `snapshot_ms`,
  // `mirror_sync_ms` (every flow that saves through saveToPlatform) and
  // `attachment_capture_ms`, `attachment_ack_ms`, `attachment_timed_out`,
  // `writeback_context_ms` (sequence family only). A step that did not run is
  // absent, never 0. Definitions: types.ts, next to `publish_duration_ms`.
  // See utils/analytics/publishTiming.ts.
  | "macro_publish_completed"
  // Embed re-target attempted from a non-submittable surface (e.g. the
  // view-mode Edit modal). view.submit() throws "view is not submittable"
  // there, so the embed's document reference cannot be changed — the user
  // must re-target from the page editor. Tracks how often users hit this.
  | "embed_retarget_blocked"
  // A pasted confluence.zenuml.com deeplink autoconverted into an embed
  // macro. `detected` is the per-viewer-init denominator; exactly one of
  // `target_resolved`, `failed`, or `cross_tenant_rejected` follows. Because the
  // autoConvertLink persists in ADF, these measure render attempts rather
  // than unique paste actions.
  | "embed_autoconvert_detected"
  // The deeplink's cloudId doesn't match the pasting site's — rejected
  // fail-soft rather than fetching cross-tenant.
  | "embed_autoconvert_cross_tenant_rejected"
  // A same-tenant autoConvert link resolved to an existing custom-content
  // document. This is a data-resolution signal, not proof that the diagram
  // painted successfully; macro_viewed remains the rendered-view signal.
  | "embed_autoconvert_target_resolved"
  // An autoConvert link could not be resolved. `failure_reason` distinguishes
  // parser/matcher drift (`invalid_url`) from missing custom content
  // (`target_missing`). Cross-tenant rejection keeps its dedicated event.
  | "embed_autoconvert_failed"
  // AsyncAPI dashboard: user clicked a document card's "Page:" reference to
  // open the Confluence page hosting the doc. Tracks dashboard → page nav.
  | "asyncapi_dashboard_page_opened"
  // Dual-format dashboard: user switched the format tab / Format filter
  // (All / AsyncAPI / OpenAPI). Tracks how the mixed AsyncAPI+OpenAPI document
  // list is being sliced; the chosen value rides on `format_filter`.
  | "dashboard_format_filtered"
  // Dual-format dashboard: user picked a format from the "Create New API"
  // split-button menu (AsyncAPI vs OpenAPI) — the funnel entry BEFORE the
  // editor's own macro_create_started fires. `macro_type` carries the choice.
  | "dashboard_create_selected"
  // conf-app#435: these three carry `macro_type` (reusing the property already
  // registered below, not a new one — see the field's doc comment in
  // src/utils/analytics/types.ts) so per-diagram-type export failure rates are
  // a direct query, not a join against `custom_content_id` history. Emitted
  // from the Forge backend (src/export.js, src/asyncapi-export.js), which
  // posts to Mixpanel /import directly rather than through
  // trackAnalyticsEvent/AnalyticsProperties — this union documents the shape,
  // it doesn't enforce it there.
  | "macro_export_requested"
  | "macro_export_succeeded"
  | "macro_export_failed"
  // A PNG was absent and a fresh page property explained why. This is a
  // rendered text placeholder, never a successful media export.
  | "macro_export_placeholder_shown"
  // Persisted PNG lifecycle changes and best-effort property failures.
  | "png_export_state_changed"
  | "png_export_state_persistence_failed"
  // An expected, benign non-write: the page's properties endpoint 404s for
  // this identity (unpublished draft, deleted page, or a page the app cannot
  // see). Kept apart from _failed so that event means a real fault.
  | "png_export_state_persistence_skipped"
  // Export PNG dialog (ExportModal.vue): richer overlay-annotated PNG export
  // (background + note/arrow/callout/watermark overlays), tracked separately
  // from the generic macro_export_* triple above (unused by any call site as
  // of this registration). opened = modal shown; succeeded = PNG delivered
  // via download or clipboard (`method`), with the `background` value and
  // has_note/has_arrow/has_callout/has_watermark overlay flags; failed = an
  // export attempt failed before delivery (`failure_reason`); dismissed =
  // modal closed with no successful export in that open session.
  // Intent, as opposed to the outcome flags on export_png_succeeded: a user
  // who picks a tool and exports without the annotation is otherwise
  // indistinguishable from one who never wanted it. Needed to read whether
  // annotation is unused because nobody wants it or because the dialog was
  // too small to operate (see ExportModal.vue's inline variant).
  | "export_annotation_tool_clicked"
  // Export workspace: created after placement/nonempty text, changed after a
  // completed move/resize/style/text edit (never pointer-move or each keystroke),
  // deleted on explicit removal. No annotation text or coordinates are tracked.
  | "export_annotation_created"
  | "export_annotation_changed"
  | "export_annotation_deleted"
  // Restored when reopening the same diagram during the current page visit.
  | "export_annotations_restored"
  | "export_png_opened"
  | "export_png_succeeded"
  | "export_png_failed"
  | "export_png_dismissed"
  // Renamed 2026-09-08 from `ai_generation_*`: these three are the AI *title*
  // generator in useAutoTitle.ts (97% fire automatically on editor init), not a
  // text->diagram feature. Data before the first release carrying this commit
  // lives under the old names — see the mixpanel skill's rename table.
  | "ai_title_generation_requested"
  | "ai_title_generation_succeeded"
  | "ai_title_generation_failed"
  | "ai_title_dismissed"
  | "ai_title_accepted"
  | "ai_title_modified"
  // A Graph with one short label takes that label as its title on request. The
  // model is not called, so no ai_title_generation_* event fires.
  | "ai_title_label_used"
  // A stored title is model refusal text saved before PR #1053 (isSavedRefusalTitle
  // in lib/aiTitleGuard.js). surface=viewer: the header shows "Untitled diagram"
  // instead, once per title the viewer renders. surface=editor: the editor
  // cleared it on open, so the next Publish saves a real title. macro_type set.
  | "saved_refusal_title_hidden"
  // AI entry-point impressions. Fire on each hidden -> visible transition of
  // the editor button (not on component re-renders), with macro_type so the
  // denominator can be compared directly with the existing click/request
  // events below.
  | "ai_chat_button_shown"
  | "ai_chat_opened"
  | "ai_chat_closed"
  | "ai_chat_suggestion_selected"
  // Model attribution: prompt_submitted records the exact model requested from
  // conf-app; no_change / change_applied / prompt_failed / prompt_cancelled
  // repeat it so every terminal outcome can be grouped without joining client
  // events. Never attach prompt or diagram text.
  | "ai_chat_prompt_submitted"
  // Ordinary chat only: the backend exhausted its validation attempts with an
  // unchanged diagram and completed the request as a benign no-change result.
  // Syntax repair keeps its fail-closed error path and never emits this event.
  | "ai_chat_no_change"
  | "ai_chat_change_applied"
  | "ai_chat_prompt_failed"
  | "ai_chat_prompt_cancelled"
  | "ai_chat_code_visibility_toggled"
  | "ai_chat_syntax_issue_shown"
  | "ai_chat_syntax_repair_requested"
  | "ai_chat_diff_toggled"
  | "ai_chat_history_opened"
  | "ai_chat_history_load_succeeded"
  | "ai_chat_history_load_failed"
  | "ai_chat_version_restore_requested"
  | "ai_chat_version_restored"
  | "ai_chat_change_undone"
  | "ai_chat_version_restore_failed"
  // AI Repair CTA impression. SEMANTICS CHANGED 2026-09-07: the button is now
  // armed only after the store error has stood unchanged for
  // AI_REPAIR_ARM_DELAY_MS (src/components/aiRepairArming.ts), on top of the
  // editor's own validation debounce. So one event means "the author stopped
  // typing and sat on a syntax error", i.e. a plausible stuck moment. Before
  // that date the gate was a bare `!!error`, and because Editor.vue clears the
  // error on every keystroke, the event fired once per typing pause — a single
  // editing session could emit six of them in twenty seconds. Do not compare
  // counts across the release that carries this change without accounting for
  // it, and re-date this note if the arm delay is ever retuned.
  | "ai_repair_button_shown"
  // AI Repair performance lifecycle. requested fires immediately before the
  // start request and carries poll_interval_ms + timeout_budget_ms plus the
  // requested ai_model / reasoning_disabled overrides when supplied. A
  // user-triggered retry repeats requested with retry_after_failure=true; that
  // retry's ai_model is the stronger fallback selected by conf-app. succeeded /
  // failed close the same user-perceived interval with duration_ms, poll_count,
  // and any backend timing/attempt/config metadata returned by job-status.
  // backend_duration_ms covers the whole Diagramly worker interval, while
  // backend_llm_duration_ms sums only its LLM calls across repair attempts.
  // failed additionally carries failure_phase, backend_failure_kind (+
  // backend_syntax_error_kind) for a FAILED job and start_http_status for a
  // failed start — enums/numbers only; never attach diagram code,
  // error source text, or a job id to these events.
  | "ai_repair_requested"
  | "ai_repair_succeeded"
  | "ai_repair_failed"
  // Explicitly closing a failed attempt is separate from declining a valid suggestion.
  | "ai_repair_failure_dismissed"
  | "ai_repair_applied"
  | "ai_repair_dismissed"
  // Pasted-code repair funnel. Eligible is recorded once per qualifying real
  // paste, including preference/flag-off cases. Existing lifecycle events carry
  // repair_trigger + repair_session_id; succeeded now means validated preview
  // ready, not merely a COMPLETED backend job. No source, prompt, error text,
  // source hashes or backend job identifiers may be sent.
  | "ai_repair_paste_eligible"
  | "ai_repair_suggestion_shown"
  // Compact reminder (automatic or reopened) and explicit full-size review.
  | "ai_repair_preview_shown"
  | "ai_repair_preview_closed"
  | "ai_repair_preview_opened"
  | "ai_repair_cancelled"
  | "ai_repair_diff_opened"
  | "ai_repair_diff_navigated"
  | "ai_repair_undone"
  | "ai_repair_auto_setting_changed"
  // Error-bar details: opened distinguishes default display from restore;
  // minimized is explicit intent. Copy reports one terminal outcome per click,
  // distinguishing error-only text from an AI prompt with the full matching DSL.
  | "syntax_error_details_opened"
  | "syntax_error_details_minimized"
  | "syntax_error_copied"
  // Fullscreen Mermaid Magic: requested on manual click or automatic default,
  // succeeded only after the prepared SVG is visible, failed on validation or
  // render rejection, restored on an explicit Original click. All use
  // feature_area=ai, surface=fullscreen|viewer, macro_type=mermaid;
  // magic_availability_checked counts one current source/artifact assessment,
  // including absent/stale artifacts, without treating those as user-facing
  // errors. magic_default_resolved records the initial view decision. Both
  // exclude obsolete async attempts. magic_activation distinguishes automatic
  // from manual show requests. No source, SVG, hashes, or comment text.
  // Since the staged viewer header (2026-10) the same events also fire from
  // the INLINE macro's single "Refined" toggle and its layout survey strip:
  // `surface` is then `viewer` instead of `fullscreen`, so the two funnels
  // stay comparable on one set of names. Inline never reports the
  // absent-artifact assessment (an inline view of a plain Mermaid diagram is
  // not a Magic assessment; it would add an event to every Mermaid page view).
  // Automatic reviewed-artifact writeback, requested after a missing/stale
  // Confluence artifact; completed records a finite outcome.
  // Fullscreen: `requested` on every attempt and `completed` for every outcome
  // (surface=fullscreen). Inline (since 2026-10, so staged layouts reach
  // inline-only viewers): the request runs at most once per diagram+source
  // per browser per 24h, `requested` never fires (~10k inline Mermaid views a
  // day), and `completed` fires only for a non-`miss` outcome (surface=viewer).
  // Properties: feature_area=ai, surface=fullscreen|viewer, macro_type=mermaid,
  // magic_writeback_outcome and duration_ms. Never source, SVG, hashes or errors.
  // magic_writeback_reason (only when outcome=unavailable): backend codes
  // read_<status>, artifact_invalid, lease_lost, put_<status>, put_mismatch,
  // confirm_<status>, confirm_mismatch, exception; client codes unknown,
  // remote_<status> (callRemote threw HTTP <status>), client_exception, and
  // no_user_credential (the backend answered 403: Forge sent no user token).
  // magic_writeback_skipped: the viewer did NOT call the backend because the
  // viewer is a guest or an anonymous visitor. Forge omits the user token on
  // invokeRemote for them, so the call could only fail. Trigger: the first
  // writeback attempt for a diagram+source in an iframe (inline or Fullscreen),
  // after the usual eligibility checks and before any request. It shares the
  // inline 24h per-browser claim with the request path, so inline it fires at
  // most once per diagram+source per browser per 24h (Fullscreen: once per
  // iframe), and it fires neither `requested` nor `completed`. Properties: feature_area=ai,
  // surface=fullscreen|viewer, macro_type=mermaid, magic_writeback_reason =
  // guest_viewer | anonymous_viewer. Never source, SVG, hashes, ids or errors.
  | "magic_writeback_requested"
  | "magic_writeback_completed"
  | "magic_writeback_skipped"
  | "magic_availability_checked"
  | "magic_default_resolved"
  | "magic_view_requested"
  | "magic_view_succeeded"
  | "magic_view_failed"
  | "magic_view_restored"
  | "magic_preference_changed"
  | "magic_layout_feedback_prompt_shown"
  | "magic_layout_feedback_submitted"
  | "magic_layout_feedback_updated"
  | "upgrade_modal_shown"
  | "paywall_triggered"
  | "paywall_blocked_create"
  // Lite paywall on an EDIT (as opposed to paywall_blocked_create, the
  // create-time block). Emitted by mountPaywallGate.ts. paywall_continued_editing
  // is its counterpart: the user hit "Continue editing" instead of being
  // blocked. Both were live and documented in UpgradeEventName /
  // trackUpgradeEvent before being registered here.
  | "paywall_blocked_edit"
  | "upgrade_modal_dismissed"
  | "paywall_continue_used"
  | "paywall_continued_editing"
  | "paywall_attempts_exhausted"
  // Last-continue commitment beat (paywall-rhythm W1): when only one continue
  // attempt remains, the plain Continue link is replaced by a three-option
  // commitment prompt (degrees of yes — no "no" option). `commitment_answer`
  // records which path the user picked; the paywall's effectiveness at its
  // final metered step is unmeasurable without it.
  | "paywall_commitment_answered"
  // Fires once per Lite paywall gate evaluation (editor + fullscreen-viewer
  // mount), whether or not the gate fired. Direct instrumentation for the #302
  // fail-open leak: `gate_fired` + `macro_count` + `macro_count_source` let us
  // measure how often an over-limit space slips through because the count read
  // failed / under-returned, and split the cause (KV stale-low vs collect fail).
  // `space_paid_scope` additionally splits a paid gate by user-level vs
  // space-level extension grant. See utils/paywall/mountPaywallGate.ts.
  | "paywall_gate_evaluated"
  | "paywall_banner_shown"
  | "paywall_banner_dismissed"
  // Phase 5b: the space-admin-only purchase CTA on the page banner. A space
  // admin can buy an Enterprise Bundle ($299/space/yr, Stripe) WITHOUT a
  // Confluence site admin — the Marketplace upgrade path needs a site admin,
  // which a space admin is not. This is the only event that measures whether
  // admin-targeted copy produces a purchase intent rather than another relay
  // hop. Distinct from `extension_request_clicked` (asks US for more free
  // time) and `advocacy_message_copied` (asks SOMEONE ELSE to act).
  // Also fires on a Plan and usage row click: surface=dashboard, space_key,
  // macro_count, macro_limit, bundle_price_usd and client_reference_id identify
  // the selected space and its checkout attribution. bundle_offer identifies a
  // seasonal price on the existing CTA and handoff events. The campaign adds
  // no event sends, sampling changes, or replay sources.
  | "paywall_bundle_cta_clicked"
  // Bundle checkout path (spec 2026-11-20-bundle-checkout-path-design.md).
  // The Bundle CTA opens our own handoff page on the backend host, because
  // router.open shows Atlassian's "Opening external page" dialog for
  // buy.stripe.com but not for *.zenuml.com (observed 2026-11-20).
  // `bundle_checkout_redirected` (server): the handoff page was served
  //   (`handoff_outcome: served`) or refused a bad link (`invalid_ref`).
  // `bundle_checkout_continued` (server): the page sent the buyer on to Stripe;
  //   `checkout_trigger` is auto (3 s countdown) or button, and
  //   `countdown_stopped` says whether Stop was used first.
  //   `checkout_target` is session (server-created Checkout Session) or
  //   payment_link (the fallback).
  // `bundle_checkout_open_result` (client): router.open did not open the page
  //   (`checkout_open_outcome: declined | error`). Opens are not sent; the
  //   server event counts them.
  // All three carry `checkout_click_id`, also on paywall_bundle_cta_clicked,
  // so the click → page → Stripe funnel joins without a user id in the URL.
  | "bundle_checkout_redirected"
  | "bundle_checkout_continued"
  | "bundle_checkout_open_result"
  // The Marketplace (Full plan) rail. Separate event from the bundle rail
  // because they need different people: Marketplace requires a Confluence SITE
  // admin, the bundle requires nobody. Splitting them is how we find out which
  // wall a tenant is actually stuck behind.
  //
  // Restores measurement deleted in 05b5287f (2026-05-12), which removed the
  // pricing UI *and* its `upgrade_cta_clicked` emitter together. Any analysis
  // reading that event's 0 as "nobody wants to buy" is reading an absent
  // emitter — buy-intent has been unmeasurable since, not measured as zero.
  | "paywall_marketplace_cta_clicked"
  // Footer "Why do I need to upgrade?" link in the paywall modal. Until
  // 2026-08-10 this was a bare target="_blank" anchor, silently dropped by the
  // Forge iframe sandbox (no allow-popups) — zero effect on click AND zero
  // telemetry, so the four months of no clicks are an absent emitter, not
  // absent interest. Low-intent signal vs the two purchase rails: it measures
  // "wants to understand the pricing story", not "ready to pay".
  | "paywall_learn_more_clicked"
  | "space_admin_active"
  | "advocacy_message_copied"
  | "advocacy_draft_preview_clicked"
  | "extension_request_clicked"
  // JSM "Apply Extension" lifecycle. requested fires after the dedicated
  // automation secret is authenticated and the command shape is accepted;
  // succeeded fires only after the requester-scoped SPACE_LICENSE_KV record
  // is read back active; failed closes every authenticated attempt that did
  // not reach that state. Backend-emitted through Mixpanel /import. Never add
  // the Jira ticket key, raw JSM description, or customer reply to telemetry.
  | "extension_action_requested"
  | "extension_action_succeeded"
  | "extension_action_failed"
  | "csat_displayed"
  | "csat_submitted"
  | "csat_dismissed"
  // A team reply notice became visible (page banner), once per mount, at the
  // moment the browser asks the server to count the showing. The two are
  // separate evidence: this is sent even when the count request fails. Never
  // add the reply text, the conversation reference or an email address.
  | "csat_reply_displayed"
  // "Share it with your team" strip (page banner), Lite/Full, once per account
  // per site after a first diagram create on a site with at most 5 diagrams.
  // shown = committed to display; copied = a copy action completed; dismissed =
  // "Not now". Properties carry counts and kinds only: never a page or diagram
  // title, URL or the copied message text.
  | "team_share_prompt_shown"
  | "team_share_copied"
  | "team_share_dismissed"
  // "Insert a diagram" hint strip (page banner), edit mode, Lite/Full/Diagramly,
  // at most 3 impressions per account per browser. shown = one impression;
  // tab_changed = a person switched tab (auto rotation is never tracked);
  // replayed = the Replay button; dismissed = the close button.
  // Insert-hint page banner. All four events carry insert_hint_audience
  // ('never_creator' | 'lapsed_creator'). `shown` is sent once per 30-day
  // cycle (first impression of the cycle); volume decision: full rate.
  | "insert_hint_shown"
  | "insert_hint_tab_changed"
  | "insert_hint_replayed"
  | "insert_hint_dismissed"
  // Insert-hint strip (2026-12-02): "Show me" clicked in the one-line strip,
  // which opens the animated banner below it. Trigger: one per click (Hide and
  // a second Show me each count; Hide fires nothing). Properties: feature_area
  // 'insert_hint', surface 'page_banner', insert_hint_tab (the word in the
  // chip), insert_hint_design 'strip', insert_hint_audience. Volume: full rate;
  // estimated 30-100 a day (5-15% of impressions, a guess), 1,000-3,000 a
  // month. The whole insert_hint family measured about 990 events a day on 21
  // sites on 2026-12-01 (~30,000 a month, 3% of the 1M plan). Not a forced
  // session-replay source.
  | "insert_hint_expanded"
  // The person opened the Confluence page editor (page-banner host, Lite only).
  // Sent before any banner or feature-flag decision, so banner sites and control
  // sites share one starting point for the insert-hint experiment. Trigger: a
  // page-banner load in edit mode with an accountId. Dedupe: once per account per
  // site per browser per 30-day cycle (localStorage `page_editor_opened-<site>`).
  // Properties: feature_area 'insert_hint', surface 'page_banner',
  // editor_cycle_start (ISO start of this cycle). Volume: full rate, about
  // 42,000-52,000 events a month (34,938 Lite person x site publishers in 30
  // days, x1.2-1.5), about 4-5% of the 1M plan. No forced session replay.
  | "page_editor_opened"
  // Lite welcome and read-only gallery. A live, visible dialog counts once
  // per participant. Gallery views and example choices are bounded client-side.
  // Terminal Lite pilot exclusion. Properties: reason, welcome_experiment, welcome_arm.
  | "welcome_skipped"
  | "welcome_shown"
  | "welcome_tab_changed"
  | "welcome_gallery_clicked"
  | "welcome_dismissed"
  | "welcome_gallery_viewed"
  | "welcome_example_opened"
  // Lite/Full targeted survey funnel. The server selects the recipient from a
  // verified Forge identity; events contain campaign metadata only, never the
  // target, selected answer, or free text.
  | "targeted_survey_shown"
  | "targeted_survey_claim_requested"
  | "targeted_survey_claim_failed"
  | "targeted_survey_opened"
  | "targeted_survey_dismissed"
  | "targeted_survey_submit_requested"
  | "targeted_survey_submitted"
  | "targeted_survey_submit_failed"
  | "feedback_link_clicked"
  // In-product feedback funnel. feedback_report_opened fires as the surface
  // trigger opens the dialog, after requesting Session Replay, and carries
  // session_replay_source=feedback plus the synchronous SDK call outcome.
  // feedback_report_submit_requested/_succeeded/_failed also carry
  // custom_content_version (integer, when known).
  // Events before feedback_report_submit_requested
  // contain interaction context only: never description, screenshot bytes,
  // diagram source, or any other draft report content. The report payload is
  // allowed to leave the iframe only after the user explicitly presses Send.
  | "feedback_report_opened"
  | "feedback_report_capture_requested"
  | "feedback_report_capture_succeeded"
  | "feedback_report_capture_failed"
  | "feedback_report_capture_removed"
  | "feedback_report_submit_requested"
  | "feedback_report_submit_succeeded"
  | "feedback_report_submit_failed"
  | "feedback_report_handoff_requested"
  | "feedback_report_handoff_opened"
  | "feedback_report_handoff_blocked"
  | "feedback_report_dismissed"
  | "graph_editor_init_empty"
  // Graph (DrawIO) Diagram/Board chrome switch. Same mxfile, two DrawIO
  // chromes: `diagram` is the existing Atlas/standard embed; `board` is
  // DrawIO Sketch (`ui=sketch&sketch=1`). requested fires on a click that
  // intends to change mode (same-mode clicks are a no-op and emit nothing);
  // succeeded fires only after the iframe has reloaded, the previous mxfile
  // has been re-loaded, and the switch control is operable; failed fires
  // instead of succeeded on capture/reload/restore/init errors.
  | "graph_editor_mode_switch_requested"
  | "graph_editor_mode_switch_succeeded"
  // A Board macro whose independent document is missing, empty or malformed.
  // GenericViewer's load_failed_shown cannot separate this from a 404.
  | "graph_board_document_invalid"
  // Graph macro whose diagram uses icons from icons.diagrams.net. Forge's CSP
  // refuses that host, so the viewer asks our backend for the icons as data
  // URLs. Fires only for diagrams that have such icons. requested: the backend
  // call starts (`external_icon_count`). succeeded: every icon was applied
  // (`icon_resolved_count`, `duration_ms`). failed: at least one icon is missing
  // (`error_code`: timeout, http_<status>, request_failed, bad_response,
  // none_resolved, apply_failed, partial; partial also carries
  // `icon_resolved_count`; none_resolved and partial carry the backend's
  // `upstream_error_code`). A failed diagram still renders, without the
  // missing icons, and PNG capture of it is refused. `surface` is `viewer` or
  // `editor`; in the editor the load waits a bounded time for the call, then
  // opens without the missing icons, and nothing gates capture.
  | "graph_icon_proxy_requested"
  | "graph_icon_proxy_succeeded"
  | "graph_icon_proxy_failed"
  | "editor_load_empty_active_field"
  | "swagger_editor_config_empty_with_modal"
  | "fullscreen_opened"
  // The `fullscreen_` prefix is historical: these events serve ONE recovery gate with
  // two features. `feature` ('fullscreen' | 'edit') tells them apart; for `edit`,
  // `surface` is 'editor' and activation (first successful save) is reported with the
  // same `_activation_completed` / `_activation_failed` events. `fullscreen_view_ready`
  // is Fullscreen-only (the editor has no equivalent moment). For `edit`, `edit_target`
  // says whether the gated editor opened an existing diagram (`block_edit`) or a new
  // one (`block_create`); both share one 7-day grant.
  // Contact recovery: intent, durable request, successful view and support outcomes
  // stay separate. Never put email addresses or free-form customer text in events.
  | "fullscreen_recovery_gate_shown"
  | "fullscreen_recovery_action_selected"
  | "fullscreen_recovery_request_submitted"
  | "fullscreen_recovery_request_completed"
  | "fullscreen_recovery_request_failed"
  | "fullscreen_view_ready"
  | "fullscreen_recovery_activation_completed"
  | "fullscreen_recovery_activation_failed"
  | "fullscreen_recovery_mail_status_changed"
  | "fullscreen_recovery_support_outcome_recorded"
  | "fullscreen_recovery_manual_extension_completed"
  | "fullscreen_recovery_manual_extension_failed"
  // Diagram viewport (pan/zoom) controls in fullscreen, normal viewer, and editor
  // preview. `macro_type` says which renderer was being zoomed, `viewport_input`
  // which control did it.
  //
  // Still one event per act of intent, never per callback: a toolbar click is
  // one, and a whole Ctrl/Cmd + scroll gesture is one (createGestureGate closes
  // for the rest of the gesture), so the two are directly comparable and neither
  // produces the high-frequency stream that kept wheel out of this event
  // originally. Pan and pinch remain unemitted -- they have no discrete moment
  // to attach to.
  //
  // Two changes worth knowing when reading a report across them:
  //   2026-09-11 renamed from `mermaid_viewport_control_used`, which shipped
  //     with the mermaid-only viewport and carries ~2 days of data. The property
  //     shape was unchanged, so a report spanning it unions both names.
  //   2026-09-13 wheel gestures started firing it, alongside the new
  //     `viewport_input` property. Volume steps up on that date for reasons that
  //     are not a behaviour change; filter `viewport_input == "toolbar"` for a
  //     series comparable with what came before (older events carry no
  //     `viewport_input` at all, so treat absent as toolbar).
  //   2026-10 stopped (rate 0) under the event budget; no data until:
  //   2026-11-18 restored at 10% (`sample_rate` stamped) when a plain wheel
  //     started to zoom at the pointer in Fullscreen and the editor preview.
  //     Wheel events from then carry `wheel_modifier` (none | ctrl_meta); one
  //     event per gesture as before. Wheel zoom is continuous now, so
  //     `viewport_action` is the gesture's first direction. The same change
  //     retired `viewport_zoom_hint_shown` ("use Ctrl/Cmd + scroll"): the plain
  //     wheel it explained now zooms, so there is nothing left to hint.
  // Header fit controls: one click on Fit height / Fit width fires this event
  // after the ready renderer applies the requested axis fit. Properties:
  // viewport_action=fit_height|fit_width, viewport_input=toolbar,
  // viewport_control_location=header, viewport_outcome=applied; macro_type and
  // surface identify the actual renderer and viewer/fullscreen host. Header
  // zoom clicks use zoom_in|zoom_out with the same location/outcome. Disabled
  // (not ready) controls do not emit. Existing editor/wheel events are retained.
  | "viewport_control_used"
  // One reader's zooming in one Fullscreen view, summed (proposal P2: does
  // Fullscreen open too small, and does each click move far enough?). Sent
  // from utils/viewport/fullscreenZoomSummary.ts, Fullscreen surface only.
  //
  // Sent 10 s after the view settles (open, then each zoom) with the running
  // totals, so one view can send several rows. They share `zoom_session_id`;
  // `summary_seq` counts up. ANALYSIS: take the row with the highest
  // `summary_seq` per `zoom_session_id`. The last send at teardown
  // (`summary_trigger: unload`) is best-effort; a view closed within 10 s of
  // opening may send nothing.
  //
  // Sampling is per view, not per row: 10% of views send all their rows
  // (stamped `sample_rate: 0.1` by the caller), the rest send none, so the
  // last-row rule still holds. Never a forced session replay.
  //
  // Properties: zoom_in_clicks / zoom_out_clicks / fit_clicks = toolbar
  // clicks; wheel_gestures = whole wheel gestures (one per gesture, as in
  // viewport_control_used); zoom_ratio_end / zoom_ratio_max = scale divided
  // by the opening scale (1 = as opened); session_ms = time since the view
  // opened.
  | "fullscreen_zoom_summary"
  // Viewer "View source" panel (#333): read-only DSL affordance for all viewers
  // (including users without edit permission). Opened from the hover toolbar on
  // text-DSL types only (sequence / mermaid / plantuml). `is_fullscreen` on
  // viewer_source_opened splits inline from Fullscreen opens (2026-11-18).
  | "viewer_source_opened"
  | "viewer_source_copied"
  // Published macro Versions, from the inline viewer or fullscreen. Only
  // successful loads count as opens/selections. Restore and Undo each have
  // one write outcome, with restore_action distinguishing failed attempts.
  | "version_history_opened"
  | "version_history_selected"
  | "version_history_mode_changed"
  | "version_history_code_copied"
  | "version_restore_succeeded"
  | "version_restore_failed"
  | "version_restore_undone"
  // Inline title rename from the viewer's top edge (no editor modal). Gated by
  // the same predicate as the Edit button plus the click-time same-page
  // duplicate guard (utils/guardEditClick.ts). started = the title entered
  // edit mode; succeeded = the custom-content PUT landed (carries
  // save_duration_ms, the fresh GET + PUT round-trip); failed = the guard
  // refused, the PUT threw, or the returned id did not match
  // (`failure_reason`); cancelled = edit mode left without a write
  // (`rename_exit_reason`: escape / unchanged / empty — a blank title on
  // Enter is refused inline and keeps editing, so it fires nothing; `empty`
  // is a blank title on blur, where the previous title simply stands).
  // All four carry `rename_trigger` (title_text / pencil / title_edge /
  // keyboard / unknown: where the opening click landed) and `had_input` (the
  // field changed before the exit) and `had_copy` (a copy event fired in the
  // field) — see types.ts. Added 2026-11-18 to tell
  // a mistaken title click from a rename that was dropped.
  // A rename writes a new custom-content version but is deliberately NOT a
  // macro_save_succeeded: that event is the edit-volume signal for dashboards
  // and rides on saveToPlatform (snapshot upload, CSAT, surface: editor), none
  // of which a title-only write goes through. D1 CustomContentVersion recency
  // still registers the rename. First rollout offers the control on the
  // sequence and Mermaid macros only, so macro_type is `sequence` or
  // `mermaid` until it widens.
  | "viewer_rename_started"
  | "viewer_rename_succeeded"
  | "viewer_rename_failed"
  | "viewer_rename_cancelled"
  // Planned ahead of the Mermaid highlighting implementation. Every event
  // uses feature_area=macro, surface=viewer or fullscreen,
  // and macro_type=mermaid. Do not send
  // source, node/edge IDs or text, diagram IDs, free text, or customer data.
  // `used` fires once per diagram render session after meaningful node/edge tracing,
  // never for pointermove. `feedback_shown` fires only when the prompt is
  // actually visible. `feedback_answered` is an explicit like/dislike click;
  // `feedback_reason_selected` is an optional bounded reason after dislike.
  // `feedback_dismissed` records a prompt close/skip and its optional stage;
  // `preference_changed` records the explicit highlighter on/off choice and
  // is separate from liking the interaction.
  | "mermaid_highlight_used"
  | "mermaid_highlight_feedback_shown"
  | "mermaid_highlight_feedback_answered"
  | "mermaid_highlight_feedback_reason_selected"
  | "mermaid_highlight_feedback_dismissed"
  | "mermaid_highlight_preference_changed"
  // First-use hint at the canvas bottom-left ("Highlighting connections ·
  // Turn off"), design "Viewer Header Highlight Analysis" option 1e. `shown`
  // fires on the first highlight use per device (localStorage-gated, so at
  // most once per browser); `dismissed` carries highlight_dismiss_cause
  // (`close` = ×, `turn_off` = the button, which also records
  // preference_changed with action_location=canvas_hint).
  | "mermaid_highlight_hint_shown"
  | "mermaid_highlight_hint_dismissed"
  // Viewer header "More" (⋯) menu, closed -> open. feature_area=macro,
  // surface=viewer|fullscreen, macro_type, and on the inline macro
  // `header_stage` (0-3) — the collapse stage the header was in, because at
  // stage 3 Source and Connect MCP are reachable only through this menu.
  | "viewer_more_menu_opened"
  // Every accepted, user-attributed CodeMirror transaction that replaces at
  // least 95% of the editable OLD document. This is an operation signal; a
  // saved outcome is established separately by macro_save_succeeded carrying
  // the same journey_id and the edit-session summary properties.
  | "editor_global_replace_observed"
  // Bottom-pill "Copy diagram link" action (task 6, docs/superpowers/sdd/
  // 2026-07-26-embed-deeplink-productization): mints and copies the bare
  // embed deeplink (https://<host>/d/<cloudId>/<contentId>) for the diagram
  // being viewed — the supply side of the autoConvert paste->embed flow.
  // `link_source` records which affordance minted it: `viewer_pill` (the
  // bottom pill, before 2026-10), `header_more_menu` (the inline header ⋯
  // menu that replaced it) or `fullscreen_header` (Fullscreen's header
  // "Diagram link" button).
  // Fires once per click, in a finally block, after the terminal outcome is
  // known. `outcome` distinguishes
  // a successful clipboard write from a clipboard-write failure from the
  // three "couldn't even mint a link" paths (missing host/contentId, or an
  // unresolvable cloudId), which used to fire this event identically to
  // success.
  | "deeplink_copied"
  // Editor staleness hint (docs/superpowers/specs/
  // 2026-07-18-job-b-editor-staleness-hint-design.md). Shown on inline
  // page-editor renders when the host page drifted >=5 versions past the
  // diagram's last update. Job B shell / author-conversion core: the north
  // star is a non-author's first macro_save_succeeded after a hint click.
  | "staleness_hint_shown"
  | "staleness_hint_clicked"
  | "staleness_hint_dismissed"
  // User-cohort targeting pipeline (docs/superpowers/plans/
  // 2026-07-18-user-cohort-targeting-pipeline.md). The macro iframe refreshes
  // the current user's cohort membership from /api/user-cohorts (KV-backed,
  // offline-computed) and persists it as a localStorage marker for synchronous
  // reads by other iframes (page banner, upgrade modal). `refreshed` fires on
  // a successful fetch (including an empty cohort list); `refresh_failed` on
  // network/auth/malformed-response errors.
  | "cohorts_refreshed"
  | "cohorts_refresh_failed"
  // Lite byline activation, Phase 1 (docs/superpowers/specs/
  // 2026-07-25-lite-byline-activation-design.md). The whole point of Phase 1 is
  // to measure whether a contentBylineItem earns clicks in OUR app: the same
  // module has been opened 39 times in 3.5 months on Diagramly and never on
  // Full, so `byline_opened` IS the experiment's readout, not supporting
  // telemetry. Every event here is user-initiated — Confluence boots the byline
  // iframe on click only.
  // Fires exactly ONCE per modal open, even though the emit sits after the
  // listing resolves (it needs diagram_count to be the readout at all). The
  // retry button re-runs the same loader, so an unguarded emit counted a retry
  // as a second open — an inflation only users who hit a load failure could
  // produce, biasing the primary metric toward the failure population.
  | "byline_opened"
  // A retried listing, so the retry rate is measurable without it landing in
  // byline_opened. `result` = 'recovered' | 'failed'.
  | "byline_list_retried"
  // A listed diagram was acted on from the modal (jump / open fullscreen).
  | "byline_diagram_opened"
  // The diagram's DSL was copied to the clipboard from a card. Deliberately NOT
  // byline_diagram_opened: "the index helped me find and open a diagram" and "I
  // grabbed the source text" are different intents, and folding them together
  // makes index engagement read higher than the behaviour it describes.
  | "byline_diagram_source_copied"
  // "Add a diagram" clicked. Splits from byline_editor_deeplinked so an
  // intent-to-create that fails to route is still visible.
  | "byline_create_clicked"
  // A type picked in the empty panel: it swaps the large example and does not
  // open the editor. `macro_type` is the previewed type.
  | "byline_example_previewed"
  // The modal routed the user to the page editor (router.navigate). Phase 1's
  // create path ends here: the macro itself is inserted with the editor's own
  // insert menu. North star = a first-ever macro_create_succeeded by an
  // accountId within 30 minutes of this event.
  | "byline_editor_deeplinked"
  // Modal closed with no diagram opened and no create click — the "looked and
  // left" outcome. `dwell_ms` separates a misfire from a real evaluation.
  | "byline_dismissed"
  // Thumbnail resolution finished. Separate from byline_opened because
  // thumbnails load AFTER the list paints (they must never delay the Phase 1
  // readout), so the coverage number simply does not exist yet when
  // byline_opened fires. `thumbnail_count` vs `diagram_count` is the coverage
  // ratio that decides whether the visual index earns its requests.
  | "byline_thumbnails_loaded"
  // The page's published ADF was scanned to find which listed diagrams no macro
  // references. `unplaced_count` vs `diagram_count` measures the one failure
  // mode the whole create→paste handoff has: a diagram saved from the byline
  // that the user never pasted. It is already counted against the Lite
  // 100-macro limit at that point, so a rising ratio is both a UX failure and a
  // quota cost. Emitted once per open, after the list paints — the scan is a
  // full-page ADF GET and must never delay it.
  | "byline_unplaced_scanned"
  // The byline editor produced a saved diagram, and (when a cloudId is
  // available) a deeplink to place it. This is the conversion the picker exists
  // for: unlike byline_create_clicked it cannot fire on intent alone — a custom
  // content exists by the time it does.
  | "byline_diagram_created"
  // The byline editor closed without saving. Splits abandonment from failure,
  // which byline_create_clicked alone cannot distinguish.
  | "byline_create_cancelled"
  // "Done" was pressed on the post-create panel while the host page was in the
  // editor, and the app asked Confluence to close the byline view. Forge
  // documents view.close() as a *request* with no module restrictions stated,
  // but says nothing about contentBylineItem specifically — `result`
  // ('closed' | 'unsupported' | 'failed') is how we find out whether a byline
  // item can dismiss itself, rather than assuming it.
  | "byline_view_close_requested"
  // ---- Unplaced-diagram page banner (byline surface, page_banner surface) ----
  //
  // The byline already labels a diagram "not on this page" (BylineDiagrams.vue,
  // `isUnplaced`), but Confluence boots the byline iframe only on CLICK — 5
  // opens against 39,197 macro views — so the label reaches almost nobody. The
  // page banner mounts on every page load, which is where the fact has to be
  // said. Fired from UnplacedDiagramsBanner.vue.
  //
  // Two gates admit a load. The dedicated `zenuml-unplaced-banner` module is
  // gated by Confluence itself on a content property, so its iframe is never
  // created on a page with nothing to say; the shared page-banner host gates
  // its fallback synchronously off the localStorage marker. Either way the
  // ~99.9% of page loads with no record pay nothing.
  //
  // `unplaced_banner_evaluated` fires on every load past those gates, and it is
  // the denominator that makes their cost measurable. `result` covers every
  // path out, so that claim actually holds:
  //   'unplaced'          — the banner shows.
  //   'all_placed'        — the record was stale (the user pasted the link
  //                         since), so we paid one ADF read and showed nothing.
  //   'scan_failed'       — the page ADF could not be read; we show nothing
  //                         rather than claim what we cannot prove.
  //   'record_unreadable' — the gate fired but the record did not read back
  //                         (forbidden, malformed, already emptied).
  //   'property_covers_page' — FALLBACK path only: a content property exists (or
  //                         could not be ruled out), so the gated module is
  //                         carrying this page's notice and the fallback stood
  //                         down rather than stack a second banner. Distinct
  //                         from 'record_unreadable', which means we had
  //                         nothing to say; here we had something and someone
  //                         else is saying it.
  //   'expired'           — nobody has re-confirmed the record in 30 days, so
  //                         we stop buying an ADF read for it.
  //   'shows_exhausted'   — this browser has been told about this record the
  //                         maximum number of times.
  //   'page_mismatch'     — the fallback record names a different page than the
  //                         one it was read on, so it says nothing. Any hit
  //                         here is a bug: the record reached the wrong page.
  //   'dismissed_quiet'   — this user dismissed the notice within the quiet
  //                         window, so the load stood down before reading the
  //                         record at all.
  //   'dismissed_version' — this user dismissed the notice for exactly this
  //                         record version; a new diagram re-arms it.
  //   'yielded'           — a higher-priority banner has the page's one banner
  //                         slot; `suppressed_by` names it. Two Confluence
  //                         modules mean two iframes, so this notice stands
  //                         down rather than stack (utils/banners/priority.ts).
  //
  // The two 'dismissed_*' results are what separates "the gate never fires" from
  // "it fires and everyone has already said no" — the question that otherwise
  // needs a browser and the user's own localStorage to answer.
  //
  // A rising 'all_placed' share is the signal that the record's write/retire
  // cycle is leaking, not that users are ignoring the banner. A rising
  // 'record_unreadable' share means the gate and the reader disagree — most
  // likely a permission the writer holds and the reader does not. A high
  // 'yielded' share is how we tell "nobody sees this notice" apart from
  // "nobody has unplaced diagrams".
  | "unplaced_banner_evaluated"
  // The banner is committed to displaying. Split from _evaluated because only
  // this one is an impression: it is the denominator for the copy and dismiss
  // rates, and `unplaced_count` on it is the verified count (post-scan), not
  // the marker's possibly-stale one.
  | "unplaced_banner_shown"
  // The user dismissed the banner. Dismissal is scoped to the marker version it
  // was shown for, so a NEW unplaced diagram re-arms the banner rather than
  // being silenced by an old dismissal — which means this event counts
  // "not now, for these diagrams", never "never again".
  | "unplaced_banner_dismissed"
  // The byline recorded (or cleared) the page's unplaced set as a Confluence
  // CONTENT PROPERTY — the shared, cross-user store the banner's
  // `displayConditions` gate reads server-side.
  //
  // This event exists to measure the one assumption the property design rests
  // on: that the byline user can actually write a page property. The write runs
  // as the USER (requestConfluence), and a user who can create custom content
  // on a page cannot be assumed to hold edit permission on the page itself.
  // `result` = 'written' | 'deleted' | 'unchanged' | 'forbidden' | 'failed'.
  // Also emitted by the BANNER when it retires a record it proved stale, so a
  // reader who lacks delete permission is visible instead of leaving every
  // later reader to pay the same ADF read forever.
  // A material 'forbidden' share means the cross-user path is not reaching the
  // people who need it and the localStorage fallback is carrying the feature —
  // which is exactly what `unplaced_source` on the banner events reports from
  // the other end.
  | "unplaced_property_write"
  // "What's new" page banner (src/components/WhatsNew/WhatsNewBanner.vue).
  // Audience: browsers that have rendered one of our macros on this site
  // (src/utils/whatsNew/state.ts), for at most WHATS_NEW_MAX_SHOWS loads per
  // release and only inside the release's display window. Every event carries
  // `whats_new_release_id`.
  //
  // `whats_new_banner_evaluated` fires once per mount — i.e. only on loads the
  // host's synchronous gate already admitted, never on the ~all page loads it
  // turned away. `result` covers every path out:
  //   'shown'            — the strip is on screen.
  //   'yielded_unplaced' — the page carries the unplaced-diagram content
  //                        property (or the read could not rule it out), so
  //                        the separately gated unplaced banner owns the page
  //                        and this one stands down rather than stack.
  //   'failed'           — mount threw; the iframe closed showing nothing.
  // A high 'yielded_unplaced' share means the announcement is losing its slot,
  // not that nobody is eligible.
  | "whats_new_banner_evaluated"
  // The strip is committed to displaying — the impression. Denominator for
  // expand and dismiss rates. `whats_new_show_count` is which impression of
  // this release this was for this browser (1..WHATS_NEW_MAX_SHOWS).
  | "whats_new_banner_shown"
  // The user opened the inline list ("See what's new"). The engagement signal:
  // shown → expanded is the headline conversion for the feature.
  | "whats_new_banner_expanded"
  // The user dismissed the strip. Retires THIS release for this browser; the
  // next release re-arms it. `whats_new_expanded` separates "read, then closed"
  // from "closed without reading".
  | "whats_new_banner_dismissed"
  // A per-item "Learn more" link was opened. `whats_new_item_id` names the item,
  // which is how we learn which announced feature actually draws interest.
  | "whats_new_link_clicked"
  // One-click place: the app writes the macro into the page ADF itself, instead
  // of handing over a link for the user to paste. THE conversion event for this
  // whole feature — every other event here measures noticing, and this one
  // measures the thing actually getting fixed. Read against
  // `advocacy_message_copied` (ui_component 'byline_unplaced_link' /
  // 'page_banner_unplaced_link'), which is the same intent taking the four-step
  // route: copy, open the editor, paste, publish.
  //
  // `result`:
  //   'added'           — a new page version carries the macro.
  //   'already_present' — the page already referenced it (someone else placed
  //                       it, or a double click); nothing was written.
  //   'forbidden'       — the user cannot edit this page. Expected, not a bug:
  //                       the notice reaches every reader, and a reader is not
  //                       always an author. The UI falls back to the link.
  //   'conflict'        — the page changed under us twice; we do not force.
  //   'failed'          — anything else. `failure_reason` says which, because
  //                       one bucket covering six causes cannot be acted on:
  //                       a Confluence 5xx, a page shape we cannot parse and a
  //                       macro key we refused to guess need different fixes.
  //
  // `failure_reason` narrows 'forbidden' and 'failed' to the step that produced
  // them. `http_status` carries the response code where there was one.
  //   'read_forbidden'        — the page GET was refused. Rarer and stranger
  //                             than the write case: this user cannot even READ
  //                             a page they are looking at.
  //   'write_forbidden'       — the page PUT was refused. The expected refusal:
  //                             the notice reaches every reader, and a reader is
  //                             not always an author.
  //   'unresolved_macro_key'  — appId/envId or the macro key could not be
  //                             resolved, so no safe extensionKey exists. We
  //                             refuse rather than render an unknown extension
  //                             on a customer's page. Any volume here is a
  //                             platform change and this feature is dead until
  //                             it is fixed.
  //   'page_read_failed'      — the GET was not ok, with `http_status`.
  //   'page_body_missing'     — no ADF body or no usable version number.
  //   'page_body_unparsable'  — the body did not parse as a doc with content.
  //   'page_write_failed'     — the PUT was not ok, with `http_status`.
  //   'threw'                 — an exception, already logged to the console.
  //
  // A material 'forbidden' share means the banner is reaching the wrong
  // audience and the button should be gated rather than offered-then-refused.
  //
  // Since the placement picker it also says WHERE: `placement_position`,
  // `placement_block_count` and `placement_default_kept`. A result of
  // 'page_changed' means the page moved while the user was choosing and the
  // spot they chose no longer exists, so nothing was written.
  | "diagram_added_to_page"
  // The placement picker: the page drawn from its ADF, with a selectable gap
  // between each top-level block. `result`:
  //   'loaded'      — the page drew and the user can choose.
  //   'load_failed' — the picker opened but could not read the page.
  //   'open_failed' — the modal never opened. Fired by the surface that asked,
  //                   because there is no picker iframe to report it.
  // `surface` is the surface that opened the picker, not the modal itself.
  | "placement_picker_opened"
  // Left without choosing: Cancel or the modal's own close. Read against
  // `placement_picker_opened` 'loaded' — together with `placement_default_kept`
  // on `diagram_added_to_page`, this says whether the picker earns its extra
  // click over the append it replaced. `dwell_ms` splits a mis-click from a
  // real look at the page.
  | "placement_picker_dismissed"
  // The macro that was just placed pulled the reloaded page to itself and
  // flashed a ring around the diagram. Fired by the MACRO, not by the surface
  // that placed it: the two are different iframes and only the macro knows it
  // rendered.
  //
  // It is the second half of `diagram_added_to_page` (result 'added') and only
  // means anything read against it. A gap between the two is the reveal being
  // requested and never claimed — the macro never booted, the reload never
  // happened, or the request went stale — which is invisible from the placing
  // side, because that iframe is gone by then. `reveal_age_ms` says how long
  // the round trip took; a value near the TTL is a page slow enough that the
  // next one would have missed it.
  | "diagram_revealed"
  // Diagram comments (#1047, pins; feature_area "diagram_comments"; surface
  // "viewer" in the macro, "modal" in the small-macro Forge modal).
  // thread_opened: a pin or list row opened a thread. load_failed: the
  // comments, the page property or the authors could not be read (http_status
  // when Confluence answered); failure_reason "permissions" when the reader's
  // operations read failed before anything else loaded. posted: comment_kind thread | reply; a thread
  // also carries has_pin (false for list-only types), has_element_anchor
  // (the pin follows a diagram element) and has_creator_mention;
  // is_read_back is true when the post got a 5xx or no answer and the
  // read-back found it. post_failed: comment_kind and failure_reason rejected
  // (4xx, nothing saved), not_saved (uncertain answer, read-back did not find
  // it), unconfirmed (the read-back itself failed). state_changed and
  // state_change_failed: state_change resolved | reopened | pin_moved (the
  // page property write). Never the comment text, an author or an account id.
  | "diagram_comment_thread_opened"
  | "diagram_comment_load_failed"
  | "diagram_comment_posted"
  | "diagram_comment_post_failed"
  | "diagram_comment_state_changed"
  | "diagram_comment_state_change_failed"
  // Two independent producers, disambiguated by `failure_stage` (reliability
  // audit 2026-08-06 §3/§4/§12 items 1-2, conf-app#149/#150):
  // - unset/'syntax': GenericViewer's `$store.state.error` watcher — client-
  //   side syntax validation (mermaid/plantuml/sequence) or, for PlantUML
  //   only, its own fetch failure (audit §2.1 — PlantUML's fetch-failure
  //   class is a separate, still-open investigation, audit §12 item 3).
  // - 'render_crash': trackViewerRenderCrash() — a genuine exception from the
  //   render pipeline itself (mermaid.js, zenuml.render, GraphViewer,
  //   SwaggerUIBundle) that previously produced a silent blank/broken macro
  //   with `console.error` as the only signal. Before this, Mermaid+Sequence
  //   (81% of view volume) had no way to distinguish "never rendered" from
  //   "rendered fine", and Graph/OpenAPI (12.4%) had no failure telemetry at
  //   all — a Graph crash fired neither this event nor `macro_viewed`.
  | "viewer_load_failed"
  // #707: Mixpanel init had to proceed without an input it normally waits for,
  // so the iframe's events leave with a degraded configuration instead of not at
  // all. Fired once per iframe, AFTER mixpanel.init, from the bootstrap in
  // trackAnalyticsEvent.ts. Properties: feature_area=system,
  // surface=iframe_bootstrap, module_key, reason, timeout_ms.
  // reason='session_replay_config_timeout': the Forge feature-flag download
  // (FeatureFlags.initialize, a bare bridge postMessage with no timeout of its
  // own) did not settle within SESSION_REPLAY_CONFIG_TIMEOUT_MS; Mixpanel
  // initialised with replay off and that iframe's replay stays off.
  | "analytics_init_degraded"
  // Hidden-Mermaid wait (#706). Since PR #695 the viewer waits, with no deadline,
  // for an SVG text layout when mermaid.render() throws `svg element not in
  // render tree` (collapsed expand, background tab, display:none ancestor), and
  // a hidden macro and a silently broken one looked the same in Mixpanel (a
  // boot with neither macro_viewed nor viewer_load_failed). Three outcomes of
  // that wait, none of which retries or blanks the diagram:
  // - viewer_render_deferred: ONE heartbeat per wait, emitted when the wait
  //   passes 10 s. Props: macro_type=mermaid, surface, reason='no_layout',
  //   waited_ms (time actually waited at emit), plus render_gate /
  //   visible_at_boot when the viewport gate recorded them.
  // - viewer_render_abandoned: the wait was cancelled before it resolved
  //   (unmount, diagram cleared or replaced). Same props; waited_ms is the
  //   total wait. Sent with sendBeacon (trackAnalyticsEventBeforeUnload)
  //   because the cancel usually coincides with iframe teardown.
  // - success: macro_viewed carries layout_wait_ms (types.ts), the same shape as
  //   render_deferred_ms; a retry that fails still goes out as viewer_load_failed.
  | "viewer_render_deferred"
  | "viewer_render_abandoned"
  // Load-failed recovery panel — the "Try again" button (GenericViewer.vue).
  // `retry()` is a bare location.reload(), so the click and its result sit in
  // two different page lifetimes: the click event is emitted before the reload,
  // and the resolution event after it, matched through a sessionStorage marker
  // (utils/loadFailedRetry.ts) keyed on the macro's localId. Without the pair
  // there is no way to tell a transient content-fetch failure (recovers on
  // reload) from a permanently unavailable diagram — both render the same
  // terminal panel, and 2026-08-18..22 telemetry could only count impressions
  // (391 external, 128 macros) with no recovery rate attached.
  | "load_failed_retry_clicked"
  | "load_failed_retry_resolved"
  // Diagram source snapshot attachments (resilience for cross-page copies /
  // deleted source pages — see docs/superpowers/plans/2026-07-18-diagram-source-snapshot-attachments.md)
  | "snapshot_created"
  | "snapshot_create_failed"
  // Emitted when a snapshot write did NOT happen for an EXPECTED, by-design
  // reason rather than a genuine error — the write path is best-effort and must
  // "degrade silently" (see the plan). Splitting these out of
  // snapshot_create_failed keeps that event a real error signal: a plain viewer
  // with no attachment-write permission (`no_write_permission`, 401/403 from the
  // app-auth upload) and a save onto a not-yet-published draft page
  // (`page_not_published`, 404 — the same benign condition the PNG backup
  // recovers from) are the two normal outcomes, not failures. `snapshot_skip_reason`
  // carries which one. Genuine transport / 5xx errors still emit
  // snapshot_create_failed.
  | "snapshot_backfill_skipped"
  | "snapshot_fallback_rendered"
  // Diagram attribution and audience impact (Phase 1): the read-only footer
  // and its three-second continuous-visibility registration flow.
  | "diagram_attribution_shown"
  // `result` on _succeeded is the backend RegistrationResult:
  // 'new_unique' | 'repeat' | 'excluded_contributor'. 'excluded_contributor'
  // (the creator/updater/contributor viewing their own diagram) writes no
  // audience row, so only 'new_unique' and 'repeat' are counted registrations.
  // 'write_failed' is reported on _failed, never here.
  | "diagram_audience_registration_succeeded"
  | "diagram_audience_registration_failed"
  // Save-time PNG backup upload, async mode (#392). The frontend hands the PNG
  // to /forge-upload-attachment with `async: true`, gets an ack after
  // validation, emits `attachment_upload_queued` and returns — the real
  // Confluence write finishes server-side in `waitUntil`, after the editor
  // iframe is gone. These two are that write's terminal outcome, emitted by
  // the Cloudflare function (not the browser tracker), so the save path stops
  // being a blind channel: before this, ~34% of all upload attempts had no
  // success/failure signal at all. `attachment_upload_queued` remains the
  // denominator; every queued event should be followed by exactly one of
  // these. `failure_stage` splits WHERE the server-side write died
  // (read_check / upload / properties_put / handler_error).
  // `_failed` with event_label `app_not_permitted` (was `http_403` before the
  // release of this label): Confluence refused the app's own write with a
  // PermissionException; `denied_operation` says create or update (only a
  // refused update leaves an older PNG for exports). `_succeeded` with
  // `recovered_from_state: 'upload_denied'` is a write that landed after such a
  // refusal; `recovered_after_ms` is how long after.
  | "attachment_upload_async_succeeded"
  | "attachment_upload_async_failed"
  // The async counterpart of `attachment_upload_skipped`: the save-time write
  // 404'd because the host page is not published yet, which is the SAME benign
  // condition the sync path already records as a skip rather than an error.
  // Without this the identical situation was a `skipped` on one path and a
  // `_failed` on the other — recreating, on the path that carries ~34% of all
  // attempts, exactly the mislabeling #392 exists to remove (verified on
  // lite-stg: 14 async failures, all http 404, zero successes).
  //
  // A 404 is only benign when the page really is unpublished, so the two are
  // told apart by `content_status`, read from the page GET the upload already
  // performs: not-current -> this skip; `current` -> a real failure labelled
  // `app_no_access` (the app cannot see the page — #211), never a skip.
  | "attachment_upload_async_skipped"
  // Confluence rate-limited the PNG attachment write: a 429 on the attachments
  // GET, the data POST or the properties PUT. Production 2026-10-22/23 showed
  // these as the whole non-JSON `attachment_upload_failed` bucket (an HTML
  // "HTTP Status 429 – Too Many Requests" page on the attachments GET), mostly
  // from one site whose page views each fire a backfill. The write is deferred
  // (the next view after the cooldown retries), not failed, and starts a
  // per-site cooldown. Properties: page_id, custom_content_id,
  // attachment_name, http_status, failed_request, retry_after_source,
  // retry_after_s, cooldown_ms.
  // Also the JSON source snapshot, only when its lookup got the 429
  // (attachment_name ends in .json; lookup_http_status 429). Those rows carry
  // the snapshot_* properties instead of failed_request and the cooldown ones:
  // the snapshot does not start a cooldown.
  | "attachment_upload_rate_limited"
  // A view-time backfill skipped without sending any request because this
  // site's rate-limit cooldown is still running. Properties: page_id,
  // custom_content_id, cooldown_remaining_ms.
  | "attachment_upload_deferred"
  // A view-time backup upload skipped without any request because this
  // account's upload on this page, and the app fallback after it, was refused
  // with a 403 PermissionException in the last 24 h
  // (utils/attachment/permissionDenialMemo.ts), or because another macro on
  // the same page load was just refused, or its app fallback failed after a
  // user-side 401/403 (permissionDenialFlight.ts).
  // Properties: page_id, custom_content_id, attachment_name, suppress_reason,
  // suppress_source, http_status, suppressed_count, denied_age_ms.
  | "attachment_upload_suppressed"
  // Daily macro-count inventory snapshots. These are emitted by the
  // Cloudflare snapshot service, not by the browser tracker. Registering them
  // here keeps the shared analytics vocabulary explicit before the scheduled
  // job is wired (docs/superpowers/specs/
  // 2026-07-18-daily-macro-count-snapshots-design.md).
  | "macro_count_snapshot_completed"
  | "macro_count_space_changed"
  | "macro_count_snapshot_failed"
  // Lite->Full macro conversion (vendor-operated queue, phase 1). Emitted by
  // the Cloudflare conversion service, not the browser tracker — same
  // contract as the macro-count snapshot events above. Lifecycle: a job is
  // enqueued by the vendor admin script, claimed by the Full app's scheduled
  // function, then each page either converts or fails; `completed` closes the
  // job with totals. `macro_skipped` is per-macro (embed macros and unknown
  // keys are skipped by design in v1, and the skip is the signal that tells
  // us when phase-2 embed support becomes worth building).
  | "macro_convert_job_claimed"
  | "macro_convert_job_completed"
  // A site installed the app (#1102). Emitted by functions/forge-installed.ts
  // from the Forge `avi:forge:installed:app` trigger, not by the browser
  // tracker — same contract as the snapshot/conversion events above. Upgrades
  // are deliberately NOT sent: every deploy fires `upgraded` on every install.
  // distinct_id is the installer's accountId (the same id the frontend passes
  // to mixpanel.identify), so "installer published a diagram within 24h" is a
  // plain Mixpanel funnel: app_installed -> macro_create_succeeded.
  // Properties: feature_area 'system', surface 'forge_trigger', product_type,
  // cloud_id, installation_id, app_version, client_domain (only when D1
  // already knows the site's domain — often absent on a brand-new install).
  | "app_installed"
  // Sample page for a newly installed site (item 212; design:
  // docs/superpowers/specs/2026-12-07-sample-page-new-install-design.md).
  // _created / _skipped / _removed are server-side: the Forge function
  // src/sample-page.js sends them through Mixpanel's import API (surface
  // forge_trigger).
  // distinct_id is the installer's accountId when Forge supplies it, so the
  // site's funnel joins app_installed. Properties: feature_area 'sample_page',
  // product_type, cloud_id, installation_id, trigger (installed | backfill:
  // install lifecycle trigger or the daily backfill of an existing install,
  // whose distinct_id is installation:<id>); _created adds space_key, page_id,
  // editors_30d; _skipped adds reason (flag_off | existing_usage |
  // existing_sample_page | holdout | no_space | failed), and for
  // existing_usage existing_product (lite | full | diagramly |
  // full_or_diagramly: which of our apps already has diagrams on the site)
  // and existing_via (content_type | macro); _removed adds
  // page_id, space_key, removal (trashed | archived | deleted),
  // days_since_created. "A diagram was created after the sample page" is the
  // funnel sample_page_created -> macro_create_succeeded on cloud_id; the
  // holdout arm is sample_page_skipped reason=holdout.
  | "sample_page_created"
  | "sample_page_skipped"
  | "sample_page_removed"
  // Browser: a macro on the sample page loaded, once per browser per page per
  // day (utils/analytics/samplePageViewed.ts). Distinct users = unique
  // distinct_id. Not derived from macro_viewed, which is cohort-sampled.
  | "sample_page_viewed"
  // Confluence loaded one of our macro icons (slash menu / macro browser), from
  // functions/macro-icon/[name].ts. Backend-only, one per row inserted into D1
  // MacroIconRequest on a *.atlassian.net Referer, capped at MIXPANEL_MAX_PER_DAY
  // (1,000) a day in the function. distinct_id is `site:<client_domain>`: the
  // request carries no user. Properties: feature_area 'insert_hint', surface
  // 'macro_icon', client_domain (bare subdomain), icon, product_type (when ?v=
  // is valid), event_source 'backend', $browser, $browser_version, $os, $city,
  // $region, mp_country_code.
  | "macro_icon_requested"
  // An entry point that lets a person discover or insert our macros was shown
  // (exposure, not a click), so a funnel can tell "never saw an entry point"
  // from "saw one and did not use it". One event name for every surface;
  // `entry_point_surface` says which:
  //   insert_menu     backend, functions/macro-icon/[name].ts: Confluence loaded
  //                   our macro icon for the slash menu or macro browser. First
  //                   D1 row of the UTC day per site x variant; distinct_id
  //                   `site:<domain>` (the request carries no user).
  //                   exposure_window 'site_variant_utc_day'. Lite, Diagramly
  //                   and Full (the variants whose manifest loads the icons from
  //                   the backend).
  //   homepage_feed   the Confluence Home "Create a diagram" card was mounted.
  //   admin_get_started  the admin Get Started page (confluence:globalSettings).
  //   apps_page       the app's page in the Apps menu (confluence:globalPage
  //                   zenuml-dashboard-page).
  //   space_page      AsyncAPI "My API Documents" space page.
  // The four browser surfaces send once per account x site x surface x browser
  // per 30-day cycle (localStorage `entry_point_exposed-<site>`), with the user
  // identity; exposure_window 'account_site_30d'. Not sampled (an exposure
  // that feeds a funnel must reach every tenant). Other entry points already
  // have their own exposure event: insert_hint_shown (insert-hint page banner),
  // unplaced_banner_shown, page_editor_opened (the page editor, Lite). The page
  // byline item has none: Confluence renders it without our iframe.
  | "entry_point_exposed"
  | "close_guard_rejected"
  // Close-guard draft-restore banner (utils/restoreDraftBanner.ts). Shipped
  // 2026-05-10 without instrumentation, so 2.5 months of usage are dark —
  // these four decide whether the feature earns its keep. `shown` is the
  // denominator; `restored` / `discarded` / `dismissed` are the user's three
  // exits (✕ leaves the draft in localStorage, Discard deletes it).
  | "draft_banner_shown"
  | "draft_restored"
  | "draft_discarded"
  | "draft_banner_dismissed"
  // The by-id GET of a macro's custom content failed without proving it absent
  // (429, 403, 5xx, a thrown request or a malformed body), so no orphan probe
  // ran. Emitted by orphanTelemetry.reportOrphanObserved (legacy trackEvent,
  // category 'warning') INSTEAD of `customcontent_orphan_observed`, which now
  // means only "the content is confirmed gone" (#1014). Before this event
  // existed the same case went out as an orphan with
  // `recoverable: 'probe_skipped_no_probe_result'`. Properties: diagram_kind,
  // page_id, direct_fetch_status, direct_fetch_http_status,
  // direct_fetch_error_code, direct_fetch_error_class.
  | "customcontent_fetch_unavailable"
  // In-viewer Edit gate for same-page shared-id macros (view-fork silent
  // orphan: view-editing a macro whose customContentId is shared by N>1
  // macros on the page forks a new CC on save, but the in-viewer modal cannot
  // write the new id back into the macro config — writebackGate.ts / #170 —
  // so the edit lands in a CC nothing references). Evaluated on every viewer
  // Edit click that carries a customContentId; `edit_dup_gate_outcome`:
  // 'blocked' = duplicates found, modal NOT opened, user steered to the page
  // editor; 'passed' = unique reference, modal opened; 'scan_failed' = the
  // ADF count scan errored, fail-open (modal opened; the editor-side backstop
  // below still guards Publish).
  // Also produced by every inline title rename commit (utils/renameDiagramTitle.ts
  // runs the same guardEditClick), so this is gate volume, not Edit-click volume.
  | "edit_dup_gate_evaluated"
  // The editor-side backstop caught what the click gate let through (its
  // fail-open path, the staleness-hint CTA on an inline page-editor render,
  // or any other non-submittable entry): the modal editor loaded a doc
  // flagged isCopy in a surface where view.submit({config}) cannot persist,
  // so Publish is disabled with an explanatory tooltip instead of silently
  // minting an unreferenced CC. `copy_reason` says which copy flavor.
  | "editor_publish_blocked_fork_unlinkable"
  // Live Agent Link (docs/superpowers/specs/2026-07-08-live-agent-link-design.md
  // §10). Funnel: connect_clicked → session_created → agent_connected →
  // edit_applied → disconnected; setup_shown measures first-time connector
  // friction; edit_failed is the real failure signal.
  | "agent_link_connect_clicked"
  | "agent_link_session_created"
  | "agent_link_setup_shown"
  | "agent_link_agent_connected"
  | "agent_link_page_read"
  | "agent_link_edit_applied"
  | "agent_link_edit_failed"
  | "agent_link_disconnected"
  // Planned ahead of implementation (2026-07-09 charter §6/§7/§4-C — project
  // rule: events before features). Not fired by any code yet; registered so
  // Tracks F (thinking-state UX), G (session lifecycle), and C (update_diagram
  // guardrails) can wire trackAnalyticsEvent calls directly against a
  // reviewed name/property contract instead of inventing one mid-feature.
  //
  // F — perceived-latency pair, both keyed to the same in-flight op:
  // first_feedback = the instant the render surface shows the "AI thinking"
  // state (an op was received); render_completed = that same op's terminal
  // outcome (rendered, or not). `ms_since_op_received` on first_feedback is
  // the perceived-latency number (op receipt -> visible feedback); render_completed's
  // `total_ms` is op receipt -> terminal outcome (superset of `render_ms`,
  // which is view-layer render time only — see `render_ms` below).
  | "agent_link_first_feedback"
  | "agent_link_render_completed"
  // G — session lifecycle beyond the terminal agent_link_disconnected:
  // suspended = the link survives an implicit drop (Fullscreen closed via X,
  // or an unexpected ws close) instead of tearing down, staying resumable by
  // token within TTL; resumed = a suspended session was reattached. A
  // suspended session that never resumes before TTL still ends in
  // agent_link_disconnected(reason: 'timeout') — these two are the states in
  // between, not a replacement for the terminal event.
  | "agent_link_session_suspended"
  | "agent_link_session_resumed"
  // #314 — the client-side TTL watchdog fires this the instant `expiresAt`
  // (the 10-min idle window, sliding — spec 2026-07-13 §3) lapses, from ANY still-live state (waiting/
  // timeout/connected/suspended). Distinct from agent_link_disconnected: no
  // explicit user action or wire disconnect envelope caused this — the token
  // simply died server-side and the client noticed on its own clock.
  // `had_agent_connected` distinguishes "an agent was actually paired and
  // lost its session" from "nobody ever paired before the token lapsed".
  | "agent_link_session_expired"
  // PR1 sliding TTL (spec 2026-07-13 §7): fired by the relay owner when a
  // status envelope moves the deadline forward — throttled client-side to at
  // most one per minute, NOT one per op.
  | "agent_link_session_extended"
  // U — discovery tool surface (search_diagrams / list_diagrams, plus
  // read_diagram gaining a by-contentId mode). The trust boundary requires the
  // user to SEE everything the agent did, so every discovery op is both an
  // activity-feed row AND tracked here (design §3 "activity feed", scenarios
  // S3/S4/S5). `diagram_read` fires for the bound read AND a discovered-hit
  // read — `by_content_id` discriminates. `search_performed` / `list_performed`
  // carry the recall size (`hits`) so the read-side eval (charter §6 Track E:
  // "did the right diagram surface") has a volume signal; the raw query is
  // never sent — only `query_len` (privacy).
  | "agent_link_diagram_read"
  | "agent_link_search_performed"
  | "agent_link_list_performed"
  // V — headless macro-identity resolution (design
  // 2026-09-19-headless-diagram-mcp-design.md §6). Emitted by the BACKEND, not
  // the macro: a headless create has no iframe to report from. `_resolved`
  // carries `macro_key_source` so a cache-hit rate is readable; `_unresolved`
  // carries the refusal in `reason` (AgentLinkIdentityFailure). The refusal is
  // the load-bearing one — a site we cannot identify is a site where creating
  // a macro would publish a broken extension, so the resolver declines and
  // this event is the only record that a user hit that wall.
  // `_unresolved` is emitted by headless create_diagram (headlessMcp.ts) with
  // `mcp_tool`, `cloud_id` and the refusal in `reason`; the same refusal also
  // rides `identity_failure` on that call's `agent_link_mcp_tool_called`.
  | "agent_link_identity_resolved"
  | "agent_link_identity_unresolved"
  // W — headless authorization (design §5/§11 Phase 3). Backend-emitted like
  // the identity pair above. `_authorized` fires once per completed consent,
  // carrying how many Atlassian sites the grant reaches (`site_count`);
  // `_refresh_failed` fires when a rotating refresh token no longer works,
  // which is the signal that a user must re-consent and the only warning we
  // get before every headless call for them starts failing; `_revoked` fires
  // when a grant is dropped, whether the user asked or a refresh died.
  // Emitted from oauth/headlessMcp.ts (refresh path, tokenStore.getAccessToken)
  // and oauth/callback.ts ('reauthorized'). `_refresh_failed` carries the
  // Atlassian GrantFailure code in `reason` (invalid_grant | invalid_client);
  // transient failures (5xx, network) are not reported. There is no
  // user-initiated disconnect yet, so `reason: 'user'` is not emitted.
  | "agent_link_oauth_authorized"
  // `_failed`: an MCP sign-in that did not finish, with `reason`: the
  // Atlassian leg's failure (atlassian_denied | state_mismatch | missing_code
  // | exchange_failed | me_failed | config, from oauth/callback.ts) or
  // 'consent_declined' (Cancel on our consent screen, oauth/consent.ts).
  // Callback failures carry no user (the account is not known yet).
  | "agent_link_oauth_failed"
  | "agent_link_oauth_refresh_failed"
  // OUR MCP authorization-server refresh endpoint (oauth/authServer.ts), not
  // the upstream Atlassian grant refresh above. One event per inbound refresh
  // request at its terminal result; oauth_request_id correlates a replayed
  // inbound request with the original response without exposing credentials.
  // See docs/analytics/oauth-refresh-retry.md.
  | "agent_link_oauth_token_refresh_completed"
  | "agent_link_oauth_revoked"
  // `_authorize_routed` fires once per MCP /authorize request and says where
  // it went (`oauth_route`, AgentLinkOAuthRoute): to Atlassian, straight to our
  // consent screen, or straight to a code. The last two exist only because the
  // signed returning-user cookie let /authorize skip the Atlassian hop; when it
  // did not, `reason` (AgentLinkOAuthAtlassianReason) says why. The
  // 'atlassian' share is the number of consent screens we still cost a
  // returning user.
  | "agent_link_oauth_authorize_routed"
  // X — MCP Apps (io.modelcontextprotocol/ui). Backend-emitted. The extension is
  // bilateral: a host that did not declare it never sees `_meta.ui`, and a tool
  // result then renders as plain text, which looks like a broken view but is
  // not. `_view_requested` is the only proof the host actually fetched the view
  // — without it we cannot tell "host does not support apps" from "host support
  // negotiated but the iframe never rendered", which is a real open bug
  // upstream (modelcontextprotocol/ext-apps#671). Both carry `oauth_client_id`
  // and `oauth_client_name` (the DCR registration's client_name), because a
  // view fetch has no clientInfo of its own; `_failed` also carries `detail`
  // (≤120 chars: the URI asked for, or the guard's message). Without those the
  // 2026-09-29 burst of eight failures could only be attributed by hand.
  | "agent_link_app_view_requested"
  | "agent_link_app_view_failed"
  // What the MCP Apps view did with one tool result, reported by the view itself
  // (POST /mcp/view-event), since only the host's frame knows: the server's
  // `agent_link_mcp_tool_called` ends when the source is handed over. Carries
  // `macro_type` and `render_outcome` (rendered | failed), and for PlantUML
  // `plantuml_renderer` (local | failed; the view has no server fallback, ADR-0010
  // step 7) and on failure `plantuml_failure_reason`. A syntax error the engine
  // drew counts as rendered. Also `fullscreen_available`: whether the host
  // listed `fullscreen` in its availableDisplayModes (so the view showed its
  // fullscreen button). Never carries the source, a title or any free text,
  // and no user or site: the endpoint accepts these enums and nothing else.
  // `mcp_mode: 'local'` on this, _fullscreen_requested and _zoomed = the
  // result came from the local @zenuml/render-mcp server (0.1.3+); absent =
  // a remote server (render or headless).
  | "agent_link_app_view_rendered"
  // The MCP Apps view's fullscreen button was pressed, and what the host did
  // with `ui/request-display-mode` (POST /mcp/view-event, like _rendered).
  // Carries `macro_type` and `fullscreen_outcome`: `entered` (host switched
  // to fullscreen), `exited` (back to inline), `declined` (host answered with
  // the mode it was already in), `failed` (host answered with an error). The
  // button only shows where the host lists `fullscreen` in its
  // availableDisplayModes, so the denominator is _rendered with
  // `fullscreen_available: true`. Enums only, like _rendered.
  | "agent_link_app_view_fullscreen_requested"
  // A deliberate zoom in the MCP Apps view (POST /mcp/view-event, like
  // _rendered), the view's counterpart of viewport_control_used. Carries
  // `macro_type`, `viewport_action` (zoom_in | zoom_out | fit, where fit is
  // the "back to fit" control), `viewport_input` (toolbar | wheel | keyboard;
  // here a plain wheel zooms, no Ctrl/Cmd needed, and a wheel or pinch
  // gesture counts once, as in the Confluence viewer) and `fullscreen_active` (whether the view was in fullscreen).
  // Enums only, like _rendered.
  | "agent_link_app_view_zoomed"
  // A press of the view's Copy or Download button (POST /mcp/view-event, like
  // _rendered; #1271). Carries `macro_type`, `mcp_mode`, `view_action`
  // (copy_source | download | save_confluence | open_diagramly;
  // open_diagramly opens diagramly.ai/import with ui/open-link and is `done`
  // when the host opened it, `failed` when it refused, the user cancelled, or
  // the diagram is too large for the link; save_confluence posts a
  // request into the chat with ui/message, and the agent saves it, so its
  // `done` means the host accepted the message, not that a diagram was
  // saved), `download_format` (download only: svg for a
  // drawing, source for a document) and `action_outcome` (done | failed; a
  // download `done` means the browser was handed the file, which a host's
  // sandbox can still block silently). Denominator: _rendered with
  // `render_outcome: rendered`. Enums only, like _rendered.
  | "agent_link_app_view_action_used"
  // One per MCP initialize. Carries what the CLIENT advertised, which is the
  // only way to tell "the host never offered MCP Apps" apart from "it offered
  // them and did not render" — the view-fetch events cover the second case
  // only, and on 2026-10-03 a Desktop session rendered nothing while never
  // fetching the view, which neither existing event could explain. Carries
  // `oauth_client_id`, the key the view events share, so a handshake can be
  // joined to the view fetch it did or did not lead to.
  | "agent_link_mcp_initialized"
  // OUR refresh-token chain (one per MCP sign-in) revoked by the token
  // endpoint, distinct from `_revoked` above, which is about the upstream
  // Atlassian grant. Fires when a used refresh token is presented again
  // (`reason: 'refresh_reused'`, OAuth 2.1 §4.3.1 reuse detection) or a
  // refresh token arrives under another client_id (`'client_mismatch'`).
  // Either means the token may be in two hands, so every refresh and access
  // token issued from that sign-in stops working. Volume here is a security
  // signal, or a client that refreshes concurrently.
  | "agent_link_oauth_chain_revoked"
  // X — headless writes (design §7/§10). Backend-emitted, for the same reason
  // as the pair above. `_created` carries the AddToPageResult-shaped outcome
  // in `result` and, in `paywall_gate`, which branch of the §9.1 Lite gate
  // decided it. That property is the load-bearing one: the gate fails OPEN
  // when the space's macro count is unknown (the #302 shape, matching what the
  // frontend does), so 'count_unknown' volume is the only measure of how often
  // the limit is skipped rather than applied — the number the decision to fail
  // closed, or not, has to be made on. `_updated` has no gate (updating an
  // existing diagram consumes no limit, §9.1) and instead carries
  // `guardrail_rejected`, so the write guard's refusal rate is readable on the
  // headless path the way it already is on the relay. A successful `_updated`
  // also carries `title_changed` (#789): true when the call renamed the
  // diagram, false for a plain source edit. Both carry the target
  // site in `cloud_id` (from the tool's `cloudId` argument), so outcomes and
  // gate branches can be split per customer without joining on
  // agent_link_mcp_tool_called.
  // Successful writes that changed Confluence (`result` added | updated) on
  // X and Y also carry the shadow MCP write quota (2026-12, never enforced):
  // `quota_month_write_count`, `quota_in_trial`, `quota_full_status` and
  // `quota_would_block`; see types.ts.
  | "agent_link_diagram_created"
  | "agent_link_diagram_updated"
  // Y — headless PAGE writes, as distinct from the diagram writes above. A
  // page is not a macro, so no §9.1 paywall gate applies and `paywall_gate`
  // is absent here. What these carry instead is `guardrail_rejected`: a page
  // body is replaced wholesale, so the accident worth counting is an agent
  // truncating somebody's page. `result` uses the same AgentLinkWriteResult
  // vocabulary, so page and diagram writes share one conflict/success
  // breakdown. Like X, these carry the target site in `cloud_id`.
  | "agent_link_page_created"
  | "agent_link_page_updated"
  // Z — "Connect MCP" dialog (inline macro viewer; replaced the Copy for AI
  // button, removed 2026-11-14 with the agent-link flag). The first release offers the
  // headless MCP only (`mcp_mode: 'headless'`): no relay session is minted, so
  // the dialog carries setup instructions and a prompt naming this diagram.
  // opened = the button (or More menu item) click that shows the dialog;
  // copied = a Copy click on the setup command or the prompt
  // (`mcp_copy_target`, `outcome` copied | clipboard_failed); closed = the
  // dialog dismissed, with `dwell_ms`. Whether the agent then connected is
  // counted server-side by the headless OAuth and tool events.
  // shown = the denominator for opened: the button was rendered for a viewer,
  // with where it sat (`mcp_button_placement`) and whether it was visible at
  // rest or only on hover (`mcp_button_reveal`, also on opened). At most one
  // per viewer per UTC day (localStorage), not one per macro: a per-instance
  // impression is what made copy_for_ai_impression 19% of billable volume.
  // The Confluence Home page card offers the same setup inline: its opens,
  // copies and closes carry `mcp_button_placement: 'homepage_feed'` and
  // `surface: 'route'`, and its prompt names no diagram.
  | "agent_link_mcp_button_shown"
  | "agent_link_mcp_dialog_opened"
  | "agent_link_mcp_dialog_copied"
  | "agent_link_mcp_dialog_closed"
  // The dialog's step 1 is split into one tab per MCP client (2026-11), since
  // a `claude mcp add` command alone fits only Claude Code users. Every
  // opened / copied / closed row carries the tab showing at the time in
  // `mcp_client_choice`; closed also says how it closed in `mcp_close_source`
  // ('page_hidden' = the viewer left the page with the dialog open, which
  // used to leave no closed row at all). client_selected = a tab click
  // (`mcp_client_choice` is the new tab; the last choice is remembered per
  // browser). install_clicked = a one-click install link for that client
  // (Cursor, VS Code); whether the client then connected is still counted
  // server-side by agent_link_mcp_initialized (`mcp_client_name`).
  | "agent_link_mcp_client_selected"
  | "agent_link_mcp_install_clicked"
  // MCP promo surfaces (2026-11). Besides the toolbar/More-menu entry, the
  // dialog is promoted by a dismissible card in Fullscreen
  // (`mcp_button_placement: 'fullscreen_card'`), a card for a new, untouched
  // diagram in the macro editor ('editor_new_diagram'), and a tip docked in
  // the editor's code pane after sustained manual typing ('editor_tip').
  // Each placement fires agent_link_mcp_button_shown (deduped per placement
  // per viewer per UTC day) and its opens carry the same placement.
  // dismissed = the promo's × was clicked; it carries `mcp_button_placement`
  // and the promo is not shown again on any surface for that viewer.
  | "agent_link_mcp_promo_dismissed"
  // AA — headless MCP tool usage. Backend-emitted (oauth/headlessMcp.ts),
  // like the W/X/Y blocks above. `_tool_called` fires once per authenticated
  // `tools/call`, for EVERY tool — reads included, which nothing else counts
  // on the headless path (X/Y cover only the four writes, and the relay's
  // per-tool events come from the macro, which a headless call has none of).
  // It carries the tool in `mcp_tool`, the target site in `cloud_id` (absent
  // for list_sites / get_status, which take none), how the call ended in
  // `mcp_tool_outcome`, the closed-vocabulary error code (if any) in `reason`,
  // why the guard refused in `guardrail_reason` (with `guardrail_kept_pct`,
  // `guardrail_error_kind`, `guardrail_error_hint`, `guardrail_dsl_kind`, `input_source_length`, `output_source_length`
  // saying how; an accepted update carries the sizes and `guardrail_kept_pct`
  // too, plus `guardrail_overridden` when `confirmLargeRemoval` let a suspected
  // truncation through; update_diagram carries `custom_content_id_hash`), the host in `oauth_client_id` /
  // `oauth_client_name`, the site in `client_domain`, and server-side latency in
  // `duration_ms`. A `reason: 'upstream'` failure also names the step that
  // failed in `failure_step`, the HTTP status Confluence/Atlassian answered in
  // `upstream_status` (absent when there was none, e.g. an unparseable body),
  // and, for step 'identity', the resolver's refusal in `identity_failure`. The write events stay
  // separate: they carry write-specific properties (paywall_gate, result) this
  // one does not, and the same `cloud_id`. `_initialized` fires once per MCP session and carries
  // the MCP client's self-reported `clientInfo` (`mcp_client_name`,
  // `mcp_client_version`), so usage can be split by agent (Claude Code,
  // Cursor, …). Tool arguments and results are never sent. MCP tracking v1
  // (2026-12): both events carry `product_type: 'agent-link-mcp'`,
  // `surface: 'mcp'`, `mcp_session_id`, `server_version`, `internal_probe` and
  // `country`; `_tool_called` adds `app_variant`, `error_code` on every
  // failure, `mcp_client_name` / `mcp_client_version` (from the session the
  // call belongs to; `oauth_client_name` stays but is not the client), a
  // `cloud_id` for calls naming no site when the grant reaches one, and a
  // `client_domain` that falls back to D1 by `cloud_id`, then to 'unknown'.
  // The server mints the session id at initialize (Mcp-Session-Id); a
  // re-initialize from the same OAuth client with the same clientInfo within
  // 30 minutes continues the session and sends no second `_initialized`.
  // Since 2026-12-07 sessions live in D1 McpHeadlessSession, decided by one
  // UPSERT, so concurrent initializes share one session and one event.
  // `_initialized` also carries `app_variant`, `client_domain` and
  // `cloud_id` (the site of the user's latest call, else the grant's only
  // site; 'unknown' when neither). `_tool_called` adds `mcp_session_source`
  // (AgentLinkMcpSessionSource); a call from a client with no session on
  // record starts one, named from its OAuth registration when that is a
  // known host (Claude Code, Cursor).
  // Since 2026-12-08: the `_initialized` site may also come from the site the
  // user last viewed a diagram on (`mcp_site_source`, AgentLinkMcpSiteSource);
  // every headless event carries `environment_type` (PRODUCTION / STAGING /
  // DEVELOPMENT; staging sends to this project too); a call without a header
  // continues this OAuth client's session only inside the 30-minute idle
  // window, which every call extends, and otherwise starts one; and a call
  // from a new registration is named after the client the user last ran
  // under the same name.
  // Since 2027-01 the other events this endpoint sends (diagram / page writes,
  // `agent_link_app_view_requested` / `_failed`, `agent_link_identity_unresolved`,
  // `agent_link_oauth_refresh_failed` / `_revoked`) carry `internal_probe` too,
  // judged from that request alone: its key, session header or `_meta`.
  | "agent_link_mcp_tool_called"
  | "agent_link_mcp_initialized"
  // Once per headless MCP session whose `_initialized` named no site: sent
  // with the first tool call that does, with that call's `app_variant`,
  // `client_domain`, `cloud_id`, `mcp_tool` and the session's
  // `mcp_session_id` and client. A session's tenant is its `_initialized`'s
  // when that is not 'unknown', else this event's; a session with neither
  // never targeted a site.
  | "agent_link_mcp_session_site_resolved"
  // The public render endpoint (POST /mcp/render, no sign-in) reuses
  // the AA pair and the MCP Apps view pair (`agent_link_app_view_*`) rather
  // than adding events: every one of them carries `mcp_mode: 'render'`.
  // `_tool_called` for render_diagram also carries `macro_type` and
  // `render_validation`, so how often agents send source that does not parse
  // is readable per type, and `render_type_source` (given | detected), since
  // `diagramType` is optional and inferred from the source when omitted. No user or site exists on this path. A call refused
  // by the per-address limit is `mcp_tool_outcome: 'rate_limited'`; when the
  // limiter could not decide (D1 missing or failing) and let the call through,
  // `reason: 'rate_limit_unavailable'` rides the successful call. Our own smoke,
  // release-verification and E2E calls carry `internal_probe: true`: the
  // server sets it when the `x-zenuml-internal-probe` header equals its
  // MCP_INTERNAL_PROBE_KEY secret (`internal_probe_source: 'key'`), or, since
  // 2027-01, when the client's name is exactly one of INTERNAL_CLIENT_NAMES
  // (`'client_name'`; mcpAnalytics.ts), never from `?via=`. For a ZenUML source, `render_issues` lists
  // the recognised mistakes (AgentLinkRenderIssue; omitted when none) and
  // `render_warnings_returned` says whether lint warnings went back with a
  // source that parsed, so first-attempt pass rate and the mistake mix are
  // readable without a new event. `render_fix_suggested` says whether a
  // rewritten source (checked to parse with no warnings) went back too.
  // `render_attempt` is the call's position in the agent's chain of
  // revisions (1 when none was passed or it did not decode),
  // `render_revision_state` says which (AgentLinkRenderRevisionState),
  // `render_fix_applied` is true when the source equals the previous
  // result's suggested rewrite, and `render_next_actions` lists what the
  // result told the agent to do (AgentLinkRenderNextAction). MCP tracking v1
  // (2026-12): render events carry `product_type: 'render-mcp'`,
  // `surface: 'mcp'` and the v1 session fields, and their distinct id is
  // `render:<mcp_session_id>` (before: unknown_user_account_id). A request
  // with no session id of ours sends nothing; it is counted per day in D1
  // McpRenderUntracked instead, our own calls under `<event>:internal`.
  | "activation_nudge_clicked"
  | "activation_served"
  // Should be ~impossible by construction (the pipeline stamps the property only
  // after caching the result). Any volume here is a preparation-pipeline bug.
  | "activation_cache_miss"
  | "activation_diagram_edited"
  | "activation_completed"
  | "activation_nudge_dismissed"
  // Title-first offer. `requested` is the draft lookup, before any copy exposure.
  // When the independent offer-copy build switch is on, flag_shown records one native
  // flag exposure with title_draft_experiment_id/version, title_draft_variant
  // and a fresh title_draft_exposure_id. not_now and preview_opened describe
  // clicks on that same exposure. Preserve these explicit properties through
  // preview mount/render/failure, add click/result, close and post-reload actions.
  // Flag-off and legacy flows omit all experiment fields; never send copy text.
  // `requested` is sent at 100% for `ready` and at 10% with `sample_rate` for
  // `pending` / `no_diagram` (TITLE_DRAFT_LOOKUP_MISS_SAMPLE_RATE).
  | "title_draft_requested"
  // Native showFlag returned: exposure denominator, with experiment props above.
  | "title_draft_flag_shown"
  // Secondary offer action clicked, with the exposure that rendered the button.
  | "title_draft_not_now"
  // Primary offer action clicked, before opening the preview modal.
  | "title_draft_preview_opened"
  // Preview iframe mounted: initialize analytics and request replay at 100%.
  | "title_draft_preview_mounted"
  // SVG committed to the preview DOM.
  | "title_draft_preview_rendered"
  // The preview is still pending after 10s; recovery is offered and late success
  // remains valid. A delayed preview is not a confirmed render failure.
  | "title_draft_preview_render_delayed"
  // Preview rendering rejected or returned no SVG.
  // title_draft_render_failure identifies the bounded reason; render_ms is elapsed.
  | "title_draft_preview_render_failed"
  // Reload preview clicked after a render failure, before reloading only its iframe.
  // Uses the original exposure and the failure that offered the recovery action.
  | "title_draft_preview_reload_clicked"
  // An enabled Add to page action was accepted, before context/save work.
  | "title_draft_add_clicked"
  // Keeps the existing meaning: closed without added/already_added outcome.
  // title_draft_close_reason distinguishes known and host-level dismissals.
  | "title_draft_preview_closed"
  | "title_draft_added"
  | "title_draft_add_failed"
  | "title_draft_undone"
  | "title_draft_undo_failed"
  | "title_draft_edit_clicked"
  // Starter-template gallery (#334, JTBD: author job). The real "hire moment"
  // for diagram creation is at the macro editor, before the user has typed
  // anything — the gallery replaces the old external "Examples" link
  // (Header.vue templateClick, which sent the user away to zenuml.com/
  // mermaid.js.org/plantuml.com docs) with 6-10 curated, one-click,
  // in-product templates per text-DSL macro type (sequence/mermaid/plantuml).
  // `editor_template_gallery_opened` is the denominator; `editor_template_applied`
  // (keyed by `template_id`) is the per-template pull signal the JTBD's
  // success metric needs ("editor_template_applied share of new creates").
  // AI text->diagram entry from the same issue is explicitly OUT OF SCOPE
  // here (deferred 2026-08-03) — its ai_title_generation_* events already exist
  // above and are reused, not redefined, when that lands.
  | "editor_template_gallery_opened"
  | "editor_template_applied"
  // Onboarding funnel — starter-template surface visibility (companion to
  // the #334 gallery above, distinct denominator). Fires when the starter
  // surface becomes visible on an EMPTY new macro. `trigger` ('auto_first_open'
  // | 'manual') distinguishes an editor that opened the surface itself on a
  // brand-new blank macro from a user who asked for it via the Templates
  // button. Today only the `manual` path has a producer (Header.vue's
  // openTemplateGallery, alongside editor_template_gallery_opened) — no
  // auto-open-on-empty-macro surface exists yet, so `trigger: 'auto_first_open'`
  // is reserved for when one is built.
  | "editor_starter_shown"
  // Editor code-panel collapse (the left source pane of the text-DSL editor:
  // sequence / mermaid / plantuml / markdown). The user hides the code to give
  // the diagram preview the full width, and shows it again to edit. Fires once
  // per user-initiated toggle, from any of the panel's collapse controls;
  // `interaction_state` carries the state the panel moved INTO ('hidden' on
  // collapse, 'shown' on expand), so collapse rate is a groupBy rather than a
  // diff of two event names, and `code_panel_trigger` carries which control
  // did it (toolbar button / panel footer button / dragging the gutter shut). The AI-chat panel's own code toggle keeps its
  // existing `ai_chat_code_visibility_toggled` event — same underlying pane,
  // but a different surface and a different question ("does AI chat need the
  // code visible?"), so the two are not merged.
  | "editor_code_panel_toggled"
  // Editor preview element click (P6 measurement, 2026-11-18). Replays show
  // authors clicking boxes of the Mermaid/PlantUML preview, maybe expecting to
  // edit the node or find it in the source; nothing else counts this. Fires at
  // most once per editor session, 10 s after the first click on a diagram
  // element (node, subgraph, edge or label; a press that moved more than 4 px
  // is a pan drag and never starts the window), or when the editor closes
  // inside that window (`preview_window_completed: false`).
  // Mermaid and PlantUML only: the Sequence preview already edits in place and
  // Graph is DrawIO. `preview_source_*_in_window` answer "did the author then
  // look at (focus or press in the code pane) or change the source". Read-out rule:
  // docs/features/editor-preview-click.md.
  | "editor_preview_element_clicked"
  // Mermaid sequence inline edit (2026-11-20; no flag, on in the editor).
  // Editor preview only: a double-click on a participant label or a message
  // text of a Mermaid sequence diagram opens an in-place text layer over it
  // (the preview re-lays out live, the store is not written), and the commit
  // rewrites the source once. `started` = the layer opened (the denominator);
  // `succeeded` = the edit was written to the source (unchanged text sends
  // nothing here); `rejected` = the edit function or the stale-source check
  // refused it when the layer closed (`inline_edit_rejection`; an invalid text
  // while typing sends nothing); `cancelled` = Esc, or the layer closed with
  // unchanged text (`inline_edit_cancel_reason`); `unavailable` = a sequence
  // diagram rendered in the editor, but the position parser gave no map, so
  // the diagram stays read-only (at most once per editor session); for a
  // flowchart it is sent on the double-click of a label that is read-only
  // (or of any label when there is no map), at most once per editor session
  // per reason (`inline_edit_unavailable_reason`).
  // Properties: feature_area 'macro', surface 'editor', macro_type,
  // inline_edit_kind, inline_edit_had_alias (participant only),
  // inline_edit_ms_open, inline_edit_diagram ('sequence' | 'flowchart'; on every
  // editor_inline_edit_* event once flowchart inline edit ships, absent on events
  // sent before it). Flowchart labels use inline_edit_kind 'node_label' /
  // 'edge_label'. Never diagram text or ids. docs/features/mermaid-inline-edit.md.
  // First visible source-selection hint per editor mount (surface=editor, macro_type=Mermaid).
  | "editor_source_selection_hint_shown"
  | "editor_inline_edit_started"
  | "editor_inline_edit_succeeded"
  | "editor_inline_edit_rejected"
  | "editor_inline_edit_cancelled"
  | "editor_inline_edit_unavailable"
  // Mermaid inline-edit introduction (#1312): fires when the blocking modal
  // actually opens for an account and diagram type, before playback ends.
  // feature_area 'macro', surface 'editor', macro_type 'mermaid',
  // inline_edit_diagram, inline_edit_intro_reduced_motion. No diagram text.
  | "mermaid_inline_edit_intro_shown"
  // Onboarding funnel — "second diagram" prompt (registered ahead of its
  // producer: this task only registers the event names + properties so the
  // catalog/types are ready; no call site exists yet in this codebase. A
  // later task wires the actual prompt UI and emits these). `shown` is the
  // denominator; `clicked` is the accept action.
  | "macro_second_diagram_prompt_shown"
  | "macro_second_diagram_prompt_clicked"
  // Full variant, license explicitly inactive, flag on: the viewer's
  // watermark + upgrade strip. `shown` fires once per viewer mount when the
  // notice becomes visible (the denominator); `upgrade_clicked` is the
  // Marketplace button; `ticket_clicked` is the support fallback for a site
  // that cannot upgrade; `email_copied` is the click on the support address,
  // which copies it (mailto does nothing in the Forge sandbox). Properties:
  // feature_area 'license_notice', surface ('viewer' | 'fullscreen'),
  // macro_type.
  // Full viewer decision settles or expires; flag-off views emit nothing.
  // license_notice_basis distinguishes Forge inactivity from explicit Legacy Free evidence.
  // The Lite site-policy notice (basis 'site_policy_limit_reached') sends no
  // `evaluated`: its only outcome is `shown`, and the watermark and strip render
  // under one condition, so `license_notice_shown` (which carries
  // enforcement_stage and macro_count) is its exposure event. On 2026-11-18 the
  // duplicate was ~5,000 events a day.
  | "license_notice_evaluated"
  | "license_notice_shown"
  | "license_notice_upgrade_clicked"
  | "license_notice_ticket_clicked"
  | "license_notice_email_copied"
  // Lite per-site enforcement notice (license_notice_basis
  // 'site_policy_limit_reached'): the strip button "View plan and usage" was
  // clicked. Properties: feature_area 'license_notice', surface, macro_type,
  // license_notice_basis, enforcement_stage.
  | "license_notice_plan_usage_clicked"
  // Lite licence-inactive notice on the macro (item 236, license_notice_basis
  // 'lite_licence_inactive'): exposure is `license_notice_shown` from
  // LicenseNoticeStrip; this is the click on "Copy message for admin", which
  // copies a short reactivation request for the site admin. Properties:
  // feature_area 'license_notice', surface 'viewer', macro_type,
  // license_notice_basis, days_to_uninstall.
  | "license_notice_admin_message_copied"
  // Foreign-dialect hint (#373: PlantUML pasted into a ZenUML sequence macro
  // renders as wrong-but-plausible nonsense — see detectForeignDialect.ts for
  // the detection rule). `shown` is the denominator, fired once per becoming-
  // visible transition (not on every keystroke while it stays visible);
  // `switch_clicked` = the user accepted the correction and the editor moved
  // their source into the PlantUML tab; `dismissed` = the user closed the
  // hint without switching. Editor-only: the hint's action (switch macro
  // type) only exists on the editor's type-switcher surface, so it is not
  // shown in the read-only viewer.
  | "foreign_dialect_hint_shown"
  | "foreign_dialect_hint_switch_clicked"
  | "foreign_dialect_hint_dismissed"
  // Paste handling in the Sequence and Mermaid code editors (direction B,
  // 2026-11-17: a Markdown code fence left in a paste, or Mermaid text pasted
  // into the Sequence editor, stopped first saves and no event counted it).
  // `diagram_paste_handled` fires once per paste that carried a Markdown
  // fence or text of another dialect than the editor tab; a plain paste does
  // not fire it (macro_authoring_ended already counts paste input).
  // `macro_type` is the tab the paste landed in; `has_markdown_fence` and
  // `fence_language` describe the fence; `detected_dialect` is what the
  // pasted text looks like after the fence is removed; `paste_action` is what
  // the editor did (`fence_removed`, `moved_to_mermaid`, `inserted_unchanged`);
  // `content_state` is the tab's body BEFORE the paste (`default` = untouched
  // starter), which is the condition for the move; `paste_chars` is the length
  // of the inserted text. Never carries the pasted text.
  // `diagram_paste_move_undone` fires when the user clicks Undo on the toast
  // that follows `moved_to_mermaid`: the paste goes back into the Sequence tab
  // and later pastes in that editor session are no longer moved.
  | "diagram_paste_handled"
  | "diagram_paste_move_undone"
  // A whole Mermaid or PlantUML diagram pasted into the untouched example of a
  // new diagram replaces the example (`macro_type` says which). `diagram_example_replaced` fires once per such paste
  // (`has_markdown_fence`, `paste_chars`; never the pasted text), and
  // `diagram_example_restored` when the user clicks Undo on the toast that
  // follows. Keyboard undo is not counted.
  | "diagram_example_replaced"
  | "diagram_example_restored"
  // Confluence Home page "Create a diagram" card (confluence:homepageFeed —
  // see manifest.yml). The only onboarding surface a non-admin end user
  // encounters without first inserting a macro; the pre-existing
  // confluence:globalSettings "Get Started" page reaches only site admins.
  // `homepage_feed_viewed` fires once per mount (the card only exists while
  // its Home-page section is expanded); `homepage_feed_action_clicked` fires
  // on the quick-start button. `homepage_feed_diagram_opened` fires when a
  // recent-diagram row sends the user to the page that diagram lives on —
  // the one event that measures whether this card returns people to their
  // work, as opposed to merely being rendered. It carries `macro_type` (via
  // `toMacroType`, never the raw stored `diagramType`) so the row's type is
  // comparable with every other create/view surface.
  // `homepage_feed_example_expanded` fires when an example row is opened in
  // place. It is the funnel signal for the recognition half of the card: which
  // diagram type someone with none of their own wants to look at. Carries
  // `macro_type` so it lines up with the create events for the same type.
  | "homepage_feed_viewed"
  | "homepage_feed_action_clicked"
  | "homepage_feed_diagram_opened"
  | "homepage_feed_example_expanded"
  // Plan and usage (site-level, Lite paywall redesign phase 2). `plan_usage_viewed`
  // fires once per mount, carrying `is_site_admin` so the funnel splits by
  // whether the viewer sees the admin pricing/purchase block or the
  // usage-only view. `plan_usage_request_full_clicked` fires when either
  // audience opens the Request-Full guidance page from here (the entry point
  // named in the spec: banner -> Plan and usage -> "申请 Full").
  // Fires after usage and paid-status loading settle. purchasable_space_count
  // counts rows with a confirmed unpaid decision and a purchase action.
  | "plan_usage_viewed"
  | "plan_usage_request_full_clicked"
  // Admin's direct purchase entry point on the Plan and usage page itself
  // (distinct from the Request-Full flow, which is the non-admin/ask-someone
  // path). Reuses the same upgradeUrl as the existing paywall CTAs.
  | "plan_usage_purchase_clicked"
  // Request-Full guidance page funnel (spec: 展示 / 复制 / 跳转 — a jump does
  // NOT mean the native Atlassian request was actually submitted; there is no
  // public API to read that result back, so `request_full_atlassian_clicked`
  // is the funnel's last measurable step, not a submission event).
  // `request_full_reason_copied` fires on the user-facing reason-text copy
  // action (the text a REQUESTER pastes into Atlassian's native flow — never
  // the admin-facing purchase-reference text, which is a separate copy
  // action already covered by `advocacy_message_copied`).
  | "request_full_guide_shown"
  | "request_full_reason_copied"
  | "request_full_atlassian_clicked"
  // "Diagram locations" (conf-app#848): the screen behind "View diagram
  // locations" on the Plan and usage page. It lists the site's stored
  // diagrams with the page each one was created on (its owning page), read
  // as the viewer so Confluence applies their permissions. Macro placements
  // that embed a diagram stored on another page are not enumerated, so every
  // count on these events is a count of stored diagrams, never of placements.
  // `plan_usage_locations_shown` fires when the screen opens (`space_count` =
  // spaces with a reported count, `macro_count` = the reported site total).
  // `plan_usage_locations_loaded` fires per fetched batch (`page_index` 0 =
  // the first), with `load_outcome`, `listed_count`, `hidden_count` (records
  // whose page the viewer cannot read — omitted from the UI, counted here),
  // `has_more` and `duration_ms`. `plan_usage_locations_load_failed` fires
  // instead when a batch threw or Confluence answered a non-2xx the viewer
  // cannot act on (`http_status`).
  // `plan_usage_locations_filtered` fires on each search, space / type filter,
  // clear, page or page-size change (`locations_filter`), with `listed_count`
  // = matching rows after the change.
  // `plan_usage_locations_page_clicked` fires when "Open page" opens a row's
  // owning page (`macro_type` = the diagram on that row).
  | "plan_usage_locations_shown"
  | "plan_usage_locations_loaded"
  | "plan_usage_locations_load_failed"
  | "plan_usage_locations_filtered"
  | "plan_usage_locations_page_clicked"
  // The app's page (Apps menu -> "ZenUML Lite" / "ZenUML", a
  // confluence:globalPage) and the admin Get Started page
  // (confluence:globalSettings) render one component. Before these events
  // the page sent only get_started_route_accessed, whose page_type could not
  // tell the two apart, and no click event at all. Every app_page_* event
  // carries `entry_point_surface` (apps_page / admin_get_started),
  // `app_page_layout`, `usage_state`, and when known `is_site_admin`,
  // `has_own_diagrams`, `over_limit_space_count`, `site_macro_count`
  // (src/utils/analytics/appPage.ts). The variant is `product_type`.
  // `app_page_viewed` fires once per mount, at mount (see below).
  // `app_page_section_shown` fires once per section per mount when the
  // section first scrolls into view (`app_page_section`).
  // `app_page_action_clicked` fires on every control (`app_page_action`,
  // plus the `app_page_section` it sits in).
  // The redesigned page (`app_page_layout: workspace`, flag
  // app-page-workspace-enabled) sends the same three events with its own
  // sections and actions (appPage.ts AppPageSection / AppPageAction), plus
  // `recent_tab`, `macro_type`, `create_dialog_close_source`, `is_expanded`
  // where they apply. Its downstream clicks keep their own events and add
  // `entry_point_surface: apps_page` (paywall_bundle_cta_clicked,
  // plan_usage_viewed and request_full_guide_shown after its deep links) or
  // `mcp_button_placement: app_page` (agent_link_mcp_dialog_*).
  // A/B test (2026-12-19): `app_page_arm` (the site's half, from its cloudId)
  // is on every Lite/Full event; `is_app_page_experiment_on` on these events
  // says whether the test ran on that load (utils/appPageExperiment.ts).
  | "app_page_viewed"
  | "app_page_section_shown"
  | "app_page_action_clicked"
  // From 2026-12-20 app_page_viewed is sent at mount, without the facts above
  // (it used to wait up to 3 s for them and lost visitors who left first).
  // `app_page_context_loaded` follows once per mount when the facts load or
  // 3 s pass, carrying them; section and click events carry them once known.
  | "app_page_context_loaded"
  // Lite Apps page, once per mount: the line that says we hid both links under
  // page titles on this site (components/AppPage/BylineHiddenNotice.vue).
  // Separate from app_page_*, whose sections the A/B test compares.
  | "byline_hidden_notice_shown";

/**
 * How one Diagram-locations batch resolved. `ok` listed at least one row;
 * `empty` found no stored diagram the viewer can list in that space;
 * `forbidden` means Confluence refused the space or its custom content for
 * this viewer (403 / 404), which is an answer, not a failure. Failures carry
 * `failed` on plan_usage_locations_load_failed.
 */
export type DiagramLocationsLoadOutcome = "ok" | "empty" | "forbidden" | "failed";

/** Which control changed the Diagram-locations result set. */
export type DiagramLocationsFilter = "search" | "space" | "type" | "clear" | "page" | "page_size";

// How an activation run completed. 'copy_link' = the primary path (mint a deeplink
// and paste it into any page, #360's missing producer); 'draft_page' = the
// stall-breaker secondary that creates a page carrying the diagram.
export type ActivationPath = "copy_link" | "draft_page";

// Why an agent_link session ended (agent_link_disconnected). 'user' = explicit
// Disconnect click; 'timeout' = token/session TTL; 'idle' = no activity for the
// idle window; 'tab_close' = macro connection dropped (tab close/navigation).
export type AgentLinkDisconnectReason = "user" | "timeout" | "idle" | "tab_close";

// Why a session finally expired under the sliding-TTL policy (spec
// 2026-07-13 §3): 'idle' = 10-min idle window lapsed; 'absolute_cap' = the
// 60-min hard cap bounded an otherwise-active session.
export type AgentLinkExpiryCause = "idle" | "absolute_cap";

// Terminal outcome of an agent_link render (agent_link_render_completed) —
// the signal the F-track "thinking state" UI clears on. 'rendered' = the new
// complete diagram painted (success); 'failed' = the op errored/persist
// failed; 'timeout' = the render-safety backstop fired (no terminal signal
// within RENDER_SAFETY_TIMEOUT_MS, e.g. a dropped WS) and the shimmer was
// force-cleared. WHY a 'failed' op failed is carried by agent_link_edit_failed
// for the same op; this field only says how the render surface ended up.
// (agent_link_guardrail_rejected was deleted 2026-09-02 — never emitted.)
export type AgentLinkRenderOutcome = "rendered" | "failed" | "timeout";

// Why Track C's update_diagram guardrail rejected an op BEFORE persisting.
// Its dedicated event (agent_link_guardrail_rejected) was deleted 2026-09-02 as
// never-emitted; the type survives because it still widens the shared `reason`
// union in types.ts. 'parse_error' = the DSL didn't parse in the
// real parser (ZenUML/Mermaid/best-effort PlantUML — see charter §4-C);
// 'data_loss' = the replacement kept under 80% of the current content's
// non-whitespace length (updateDiagramGuard.ts DATA_LOSS_MIN_RATIO) while
// removing at least 300 of them (DATA_LOSS_MIN_REMOVED_NONWS); the page guard
// uses the same test, and `confirmLargeRemoval: true` lets either through
// (recorded as `guardrail_overridden`) — a length check, not a semantic diff;
// 'other' = any other pre-persist guardrail rejection not covered above.
export type AgentLinkGuardrailRejectReason = "parse_error" | "data_loss" | "other";

// What kind of parse error a `guardrail_reason: 'parse_error'` refusal was
// (guardrail_error_kind). Derived from the first parser error's text, which
// itself never leaves the backend. 'unknown_diagram' = Mermaid found no
// diagram type it knows (the shape of the 2026-11 false refusals on Mermaid
// `zenuml` blocks); 'unexpected_end' = the source ends mid-construct (got
// 'EOF', a missing @end, an unclosed brace) — the truncation signature;
// 'syntax' = any other grammar error.
export type AgentLinkGuardrailErrorKind = "unknown_diagram" | "unexpected_end" | "syntax";

// The known Mermaid mistake a parse refusal matched (guardrail_error_hint;
// functions/agent-link/mermaidParseErrors.ts), absent when none did. The
// refusal names the fix. 'semicolon_in_text' = a `;` on a sequenceDiagram line
// (Mermaid ends the statement there); 'reserved_end' = lowercase `end` used as
// an id; 'unquoted_label' = ( ) [ ] { } inside an unquoted flowchart label;
// 'angle_generic' = `List<T>` instead of `List~T~` in a classDiagram.
export type AgentLinkGuardrailErrorHint = "semicolon_in_text" | "reserved_end" | "unquoted_label" | "angle_generic";

// The diagram keyword at the top of a refused Mermaid source
// (guardrail_dsl_kind), from Mermaid's own keyword list. 'other' = a first
// word not on that list (never the word itself); 'empty' = no keyword at all.
export type AgentLinkGuardrailDslKind =
  | "flowchart"
  | "graph"
  | "sequenceDiagram"
  | "classDiagram"
  | "stateDiagram"
  | "stateDiagram-v2"
  | "erDiagram"
  | "journey"
  | "gantt"
  | "pie"
  | "quadrantChart"
  | "requirementDiagram"
  | "gitGraph"
  | "C4Context"
  | "C4Container"
  | "C4Component"
  | "C4Dynamic"
  | "C4Deployment"
  | "mindmap"
  | "timeline"
  | "zenuml"
  | "sankey-beta"
  | "xychart-beta"
  | "block-beta"
  | "packet-beta"
  | "architecture-beta"
  | "kanban"
  | "radar-beta"
  | "treemap-beta"
  | "other"
  | "empty";

// Why an agent_link session moved to/from 'suspended' (agent_link_session_suspended
// / agent_link_session_resumed — charter §7.2). 'fullscreen_closed' = the
// Fullscreen iframe closed via the browser/X control rather than the explicit
// Disconnect button; 'ws_drop' = the relay socket closed unexpectedly (not
// closedByCaller — see relayClient.ts) without an explicit disconnect;
// 'explicit' = the user re-opened Fullscreen deliberately after a suspend (or
// otherwise explicitly triggered the resume), as opposed to an automatic
// reconnect. A session suspended and never resumed within TTL still ends in
// agent_link_disconnected(reason: 'timeout') — that terminal event is separate.
export type AgentLinkSessionSuspendReason = "fullscreen_closed" | "ws_drop" | "explicit";

// How a discovery `list_diagrams` was scoped (agent_link_list_performed).
// 'page' = a single page's diagrams, 'space' = one space, 'site' = the whole
// estate (no space/page filter). Search (agent_link_search_performed) is always
// site-wide by design, so it has no scope field.
export type AgentLinkListScope = "page" | "space" | "site";

// Where a resolved headless macro identity came from (agent_link_identity_resolved).
// 'cached' = reused a previously resolved identity for this cloudId; 'discovered'
// = lifted fresh from an existing macro node on the site. A low 'discovered'
// share means the cache is doing its job; a rising one means it is not.
export type AgentLinkMacroKeySource = "cached" | "discovered";

// Why the resolver refused to hand back an identity (agent_link_identity_unresolved).
// 'no_macro_on_site' = the site has no ZenUML custom content to lift a key from,
// so the variant and environment cannot be proven — the expected outcome on a
// brand-new tenant, and a refusal rather than a guess by design.
// 'no_extension_node' = custom content exists but none of the sampled pages holds
// a Forge macro node from that app — orphaned content, or pages carrying only
// legacy Connect-format macros, which record no appId/environmentId.
// 'app_id_mismatch' = the lifted extensionKey names an appId that is not the one
// the custom-content type implies; the two disagreeing means something is wrong
// with our assumptions, not with the page, so we refuse rather than pick one.
// 'probe_failed' = a Confluence call failed; retryable, unlike the three above.
// Why an Atlassian grant ended (agent_link_oauth_revoked). 'user' = asked for
// it; 'refresh_rejected' = the rotating refresh token was refused, so the grant
// is dead whether the user knows it or not; 'reauthorized' = superseded by a
// fresh consent for the same user.
// Why the MCP Apps view could not be served (agent_link_app_view_failed).
// 'unknown_uri' = a ui:// URI we do not publish; 'fetch_failed' = the built
// view asset did not come back from our own origin, which means the deploy is
// incomplete rather than the host misbehaving.
export type AgentLinkAppViewFailure = "unknown_uri" | "fetch_failed";

export type AgentLinkOAuthRevokeReason = "user" | "refresh_rejected" | "reauthorized";

// Where an MCP /authorize request was sent (agent_link_oauth_authorize_routed).
// 'atlassian' = the full trip through Atlassian's 3LO screen; 'consent' = a
// recognised user with a live grant, sent straight to our per-client consent
// screen; 'issued' = recognised, live grant, and this client already approved,
// so a code was issued with no screen at all.
export type AgentLinkOAuthRoute = "atlassian" | "consent" | "issued";

// Why an MCP /authorize request still went to Atlassian. 'no_cookie' = first
// visit in this browser, or the cookie expired; 'invalid_cookie' = present but
// its signature did not verify; 'no_grant' = recognised, but no grant is stored
// (never seeded, or deleted); 'reauthorize_required' = the stored grant's
// refresh token was refused; 'refresh_failed' = Atlassian errored transiently
// while refreshing; 'forced' = the request carried prompt=login (switch account
// or site).
export type AgentLinkOAuthAtlassianReason =
  | "no_cookie"
  | "invalid_cookie"
  | "no_grant"
  | "reauthorize_required"
  | "refresh_failed"
  | "forced";

// Why the token endpoint revoked a refresh-token chain
// (agent_link_oauth_chain_revoked), carried in the shared `reason` field.
export type AgentLinkOAuthChainRevokeReason = "refresh_reused" | "client_mismatch";

// Terminal result of one MCP refresh-token request. This is our OAuth token
// endpoint lifecycle, separate from refreshing the stored Atlassian grant.
export type AgentLinkOAuthTokenRefreshOutcome = "rotated" | "retried" | "rejected" | "unavailable";

// The outcome of a headless write (agent_link_diagram_created / _updated).
// Mirrors AddToPageResult so the headless and byline paths are comparable:
// 'already_present' is a SUCCESS (an agent retried; nothing was duplicated)
// and 'conflict' is a deliberate refusal (a human edited the page first and
// we never force-publish).
export type AgentLinkWriteResult = "added" | "already_present" | "conflict" | "updated";

// Which block of the Connect MCP dialog a Copy click targeted
// (agent_link_mcp_dialog_copied): the one-time CLI setup command
// (`claude mcp add` or `codex mcp add`; `mcp_client_choice` says which), the
// bare server URL (Claude web or desktop custom connector,
// Cursor, VS Code and other clients), the Other tab's prompt asking a
// terminal agent to add the server to its own configuration
// ('install_prompt'), or the prompt naming this diagram.
export type AgentLinkMcpCopyTarget = "setup_command" | "server_url" | "install_prompt" | "prompt";

// The client tab of the Connect MCP dialog's step 1 (`mcp_client_choice`).
// 'claude_app' = Claude on the web or desktop (custom connector by URL);
// 'codex' = the Codex CLI (`codex mcp add`); 'chatgpt' = ChatGPT on the web
// (custom MCP server by URL); 'other' = any other MCP client (a prompt asking
// the agent to add the server, plus the URL and its name).
export type AgentLinkMcpClientChoice = "claude_code" | "claude_app" | "cursor" | "codex" | "vscode" | "chatgpt" | "other";

// How the Connect MCP dialog closed (`mcp_close_source` on
// agent_link_mcp_dialog_closed): its Done button, its × button, a click on the
// backdrop, Escape (inline viewer), or the viewer leaving the page with it open.
export type AgentLinkMcpCloseSource = "done" | "close_button" | "backdrop" | "escape" | "page_hidden";

// Where the Connect MCP entry sat: the macro's own header button, the More
// (⋯) menu, where header collapse stage 3 moves it, or the Confluence Home
// page card (confluence:homepageFeed), which has no diagram to name. Home-page
// rows carry it on agent_link_mcp_dialog_opened/_copied/_closed; the card's
// denominator is homepage_feed_viewed, not agent_link_mcp_button_shown.
// The MCP promo surfaces add 'fullscreen_card' (dismissible card in the
// Fullscreen viewer), 'editor_new_diagram' (card over a new, untouched
// diagram in the macro editor) and 'editor_tip' (tip in the editor's code
// pane after sustained manual typing).
// Viewer dialog rows (opened, client_selected, install_clicked, copied, closed)
// carry the placement the dialog was opened from. Before the 2026-12 fix only
// More-menu and Fullscreen-card opens did: a header-button open sent none, and
// no copy, tab or close row sent one, so a null placement there means 'toolbar'
// or unknown, never a separate entry.
export type AgentLinkMcpButtonPlacement =
  | "toolbar"
  | "more_menu"
  | "homepage_feed"
  | "fullscreen_card"
  | "editor_new_diagram"
  | "editor_tip"
  // The "Use with AI" card and header button on the redesigned app page
  // (app_page_layout workspace). Denominator: app_page_section_shown
  // `use_with_ai`.
  | "app_page";

// How the button showed: 'hover' = only on hover or focus, like the other
// inline header actions; 'always' = visible at rest (Fullscreen headers, and
// the inline button for editors in the 'outcome_label' arm below).
export type AgentLinkMcpButtonReveal = "always" | "hover";

// The viewer-header Connect MCP button test (from 2026-11, `mcp_button_variant`
// on every agent_link_mcp_* event GenericViewer sends: button_shown,
// dialog_opened/_copied/_closed, client_selected, install_clicked,
// promo_dismissed). Accounts split 50/50 by a stable hash
// (mcpButtonExperiment.ts, removed), so a person saw one arm on every page and site.
// 'control' = the button as before: labelled "MCP", revealed on hover inline.
// 'outcome_label' = labelled "Use with AI", and kept visible at rest inline
// for viewers who can edit the diagram (they then report
// `mcp_button_reveal: 'always'`). Read: dialog opens per viewer-day of
// agent_link_mcp_button_shown, by arm. Viewers without an account (anonymous)
// get 'control'.
// ENDED 2026-12-12: no measurable difference after two weeks (opens 1.70% vs
// 1.61% of exposed viewers); the owner kept the outcome label for everyone.
// The property is no longer sent; the type stays for reading old rows.
export type AgentLinkMcpButtonVariant = "control" | "outcome_label";

// How a Connect MCP dialog connects the agent: 'headless' = the agent signs
// in with OAuth and edits through Confluence directly (the only mode offered
// in the first release); 'relay' = a macro-minted session over the live relay;
// 'render' = the public render-only endpoint (POST /mcp/render), which
// needs no sign-in and no Atlassian site. Its events carry no user id, so they
// all share Mixpanel's unknown_user_account_id; split them by `mcp_mode`.
// 'local' = the @zenuml/render-mcp stdio server on the user's own machine
// (tools/render-mcp-local). It sends no events itself; only the MCP Apps view's
// agent_link_app_view_rendered / _zoomed / _fullscreen_requested carry it, when
// the tool result says it came from that server. Absent on those three = a
// remote server (render or headless), or a local package older than 0.1.3.
export type AgentLinkMcpMode = "headless" | "relay" | "render" | "local";

// Whether render_diagram's source parsed (agent_link_mcp_tool_called with
// `mcp_mode: 'render'`). 'valid' = the dialect's parser accepted it;
// 'invalid' = it reported errors, which go back to the agent beside the
// diagram; 'unvalidated' = a type with no parser here (Graph).
export type AgentLinkRenderValidation = "valid" | "invalid" | "unvalidated";

// Where render_diagram's diagram type came from: 'given' = the agent passed
// `diagramType`; 'detected' = it left it out and the server inferred it from
// the source. 'detected' with render_validation 'invalid' is the case worth
// watching: it can mean detection picked the wrong language.
export type AgentLinkRenderTypeSource = "given" | "detected";

// Which published URL a public render MCP connection came through: the `via`
// query parameter each channel's URL carries (`https://zenuml.com/mcp?via=docs`).
// On every `mcp_mode: 'render'` backend event. `none` = no `via` (existing
// installs, a bare URL); `other` = a value outside this list (the raw value is
// client-controlled text and is never recorded). `internal` is our own
// connectors; it does not set `internal_probe`.
export type AgentLinkMcpChannel =
  | "docs"
  | "plugin-claude"
  | "plugin-openai"
  | "claude-dir"
  | "chatgpt-dir"
  | "readme"
  | "internal"
  | "other"
  | "none";

// How an MCP call was recognised as ours (`internal_probe_source`, sent only
// with `internal_probe: true`): the secret probe key, or only the client name,
// which anyone could send.
export type AgentLinkInternalProbeSource = "key" | "client_name";

// What render_diagram recognised in a ZenUML ("sequence") source
// (agent_link_mcp_tool_called, `render_issues`). Lint warnings on a source
// that parsed but draws the wrong diagram: 'group_with_messages' = a message
// inside `group Name { }` (the group ends at its name and draws empty);
// 'block_in_async_message' = a one-line `A->B: text { ... }` whose block is
// read as message text. Parse failures with a targeted hint:
// 'group_after_message' = `group` after the first message;
// 'block_after_async_message' = a multi-line `{ }` block after `A->B: text`.
// 'unrecognised' = a failed parse that matched none of these, so the mistake
// mix has a complete denominator. A list rather than one code, because one
// source can carry several mistakes at once.
// render_diagram's attempt chain (agent_link_mcp_tool_called, `mcp_mode:
// 'render'`, `render_revision_state`). Each result carries a `revision` token
// the agent may pass back on its next call; the server keeps nothing.
// 'none' = no revision passed (a first attempt); 'valid' = a readable token
// from an earlier result; 'invalid' = a token that did not decode, treated
// as a first attempt.
export type AgentLinkRenderRevisionState = "none" | "valid" | "invalid";

// What render_diagram told the agent to do next (`render_next_actions`).
// 'apply_suggested_source' = call again with the checked rewrite;
// 'fix_and_retry' = fix the listed problems, no rewrite offered;
// 'confirm_with_user' = the rewrite guessed which participants belong in a
// group, so ask before relying on it; 'offer_to_save' = the diagram drew
// cleanly; offer to keep it in Confluence if a tool for that is connected.
export type AgentLinkRenderNextAction =
  | "apply_suggested_source"
  | "fix_and_retry"
  | "confirm_with_user"
  | "offer_to_save";

export type AgentLinkRenderIssue =
  | "group_with_messages"
  | "block_in_async_message"
  | "group_after_message"
  | "block_after_async_message"
  | "unrecognised";

// How one MCP `tools/call` ended (agent_link_mcp_tool_called), on both
// servers; MCP tracking v1 §2.2 allows these six and no others
// (functions/agent-link/mcpAnalytics.ts MCP_TOOL_OUTCOMES). Every value but
// 'success' carries `error_code`. 'success' = the tool returned a result;
// 'tool_error' = the tool refused or failed (a HeadlessToolError code, a
// missing scope as `error_code: 'scope_denied'`, an unexpected throw as
// 'internal_error'); 'invalid_input' = the arguments were wrong
// (bad_params, too_large); 'unknown_tool' = no such tool (`mcp_tool` is then
// 'unknown', never the client's string); 'rate_limited' = the public render
// endpoint refused the call because its caller's address passed the
// per-minute limit; 'timeout' = the work timed out (an upstream 408/504, or an
// abort). Before v1 (2026-12) events also carried 'scope_denied' and
// 'exception', and bad_params was 'tool_error'.
export type AgentLinkMcpToolOutcome = "success" | "tool_error" | "invalid_input" | "unknown_tool" | "rate_limited" | "timeout";

// `product_type` of MCP server events (MCP tracking v1). 'render-mcp' = the
// public render server; 'agent-link-mcp' = the headless Confluence server,
// whose one endpoint serves every variant, so the site's own variant rides
// `app_variant` instead.
export type McpProductType = "render-mcp" | "agent-link-mcp";

// How a headless `_tool_called` found its session. 'header' = the
// Mcp-Session-Id the client echoed; 'last_session' = none sent, so this OAuth
// client's latest session on record; 'started_by_call' = none on record, so
// the call started one (client named from its OAuth registration);
// 'none' = no session could be found or started.
export type AgentLinkMcpSessionSource = "header" | "last_session" | "started_by_call" | "none";

// Where a headless `_initialized` found its site (`mcp_site_source`).
// 'last_call' = the site of this user's latest tool call; 'grant' = the
// grant's only site, read with a still-valid access token; 'diagram_viewer' =
// the site the user last viewed one of our diagrams on (D1 DiagramAudience);
// 'none' = no site, so `client_domain` and `app_variant` are 'unknown'.
export type AgentLinkMcpSiteSource = "last_call" | "grant" | "diagram_viewer" | "none";

// Which of our apps the site a headless MCP call targeted has installed
// (`app_variant`), from its ForgeInstallation rows (oauth/siteFacts.ts),
// matched by cloudId or, for rows without one (backfills), by domain.
// 'multiple' = more than one; 'unknown' = none on record, or no site known.
export type AgentLinkAppVariant = "lite" | "full" | "diagramly" | "asyncapi" | "multiple" | "unknown";

// Which branch of the §9.1 Lite paywall gate decided a headless create.
// 'paid' = a live space or user licence, or a non-Lite variant, so the limit
// does not apply; 'under_limit' = counted and below the limit;
// 'over_limit' = counted at or past the limit and ALLOWED, because the limit no
// longer blocks (the UI block was retired in 2026-09 and headless create
// matches it); 'count_unknown' = the space's macro count could not be read,
// and the create was allowed. 'limit_reached' = counted and refused; no longer
// emitted, kept so historical events still type-check in queries.
export type AgentLinkPaywallGate = "paid" | "under_limit" | "over_limit" | "limit_reached" | "count_unknown";

// Whether a site has ZenUML Full, as the shadow MCP write quota approximates it
// (`quota_full_status` on headless write events; functions/agent-link/oauth/writeQuota.ts).
// 'installed' = our D1 has a Full install record for the site; that record
// survives uninstall and carries no license state, so it overstates Full.
// 'not_installed' = no such record. 'unknown' = the lookup failed.
export type AgentLinkQuotaFullStatus = "installed" | "not_installed" | "unknown";

// Which step of a headless tools/call failed, on agent_link_mcp_tool_called
// when `mcp_tool_outcome: 'tool_error'` with `reason: 'upstream'`. Every
// Confluence/Atlassian failure collapses into that one code, so without this a
// create_diagram that never worked cannot be told apart from a flaky read
// (2026-10-23: four creates on one Lite site, all 'upstream', cause unknowable).
// 'list_sites' = accessible-resources; 'identity' = the macro-identity resolve
// a create needs (its refusal rides `identity_failure`); 'variant_probe' =
// list_diagrams' installed-variant probe; 'page_read' / 'page_publish' /
// 'page_create' = the page GET / PUT / POST; 'list' = a custom-content listing;
// 'diagram_read' / 'diagram_write' = custom-content GET / PUT;
// 'content_create' = the custom-content POST of a create.
export type AgentLinkFailureStep =
  | "list_sites"
  | "identity"
  | "variant_probe"
  | "page_read"
  | "page_publish"
  | "page_create"
  | "list"
  | "diagram_read"
  | "diagram_write"
  | "content_create";

export type AgentLinkIdentityFailure =
  | "no_macro_on_site"
  | "no_extension_node"
  | "app_id_mismatch"
  | "probe_failed";

// Graph (DrawIO) editor chrome. `diagram` is Atlas/standard; `board` is
// Sketch. Unknown persisted values must normalize to `diagram`.
export type GraphEditorModeValue = "diagram" | "board";
