import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  sampleRateFor,
  decideSample,
  EVENT_SAMPLE_RATES,
  OCTOBER_REDUCED_EVENTS,
  OCTOBER_RETAINED_EVENTS,
  OCTOBER_STOP_EVENTS,
  PAYWALL_GATE_ROUTINE_SAMPLE_RATE,
  paywallGateEvaluatedSampleRate,
} from "./eventSampling";

describe("eventSampling", () => {
  // Base-rate assertions below describe the rates before the event budget began.
  beforeEach(() => vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-09-15T00:00:00Z")));
  afterEach(() => vi.mocked(Date.now).mockRestore());

  describe("dated rates", () => {
    it("sends editor_preview_element_clicked at 100% until 2026-12-23, then 10%", () => {
      const lastFullDay = Date.parse("2026-12-22T23:59:59.999Z");
      const firstSampledDay = Date.parse("2026-12-23T00:00:00Z");
      expect(sampleRateFor("editor_preview_element_clicked", Date.parse("2026-11-25T00:00:00Z"))).toBe(1);
      expect(sampleRateFor("editor_preview_element_clicked", lastFullDay)).toBe(1);
      expect(sampleRateFor("editor_preview_element_clicked", firstSampledDay)).toBe(0.1);
      expect(decideSample("editor_preview_element_clicked", () => 0.05, firstSampledDay))
        .toEqual({ keep: true, rate: 0.1 });
      expect(decideSample("editor_preview_element_clicked", () => 0.5, firstSampledDay))
        .toEqual({ keep: false, rate: 0.1 });
    });
  });

  describe("December 2026 emergency window", () => {
    const december = Date.parse("2026-12-10T00:00:00Z");
    const january = Date.parse("2027-01-01T00:00:00Z");
    it("keeps a further 10% of the listed browser events on top of their current rate", () => {
      for (const name of ["png_export_state_changed", "diagram_audience_registration_succeeded"]) {
        expect(sampleRateFor(name, december)).toBe(0.01);
        expect(sampleRateFor(name, january)).toBe(0.1);
      }
    });
    it("leaves error events, per-occurrence events and everything else at their current rate", () => {
      for (const name of ["diagram_audience_registration_failed",
        "macro_viewed", "page_editor_opened", "license_notice_shown", "title_draft_requested",
        "agent_link_mcp_button_shown", "macro_save_succeeded", "viewport_control_used"]) {
        expect(sampleRateFor(name, december)).toBe(sampleRateFor(name, january));
      }
    });
  });

  describe("event budget (from October 2026, ongoing)", () => {
    const october = Date.parse("2026-10-12T00:00:00Z");
    const before = Date.parse("2026-09-30T23:59:59.999Z");
    const after = Date.parse("2026-11-01T00:00:00Z");

    it("keeps macro_viewed at full rate across September, October, and November", () => {
      for (const time of [before, october, after]) {
        expect(sampleRateFor("macro_viewed", time)).toBe(1);
        expect(decideSample("macro_viewed", () => { throw new Error("RNG must not run"); }, time))
          .toEqual({ keep: true, rate: 1 });
      }
    });

    it("stops the five named diagnostics from October 2026 onward", () => {
      for (const name of [
        "cohorts_refreshed", "editor_global_replace_observed",
        "report_macro_metrics", "snapshot_backfill_skipped",
        "whats_new_banner_evaluated",
      ]) {
        expect(sampleRateFor(name, october)).toBe(0);
        expect(sampleRateFor(name, before)).toBe(name === "report_macro_metrics" ? 0.1 : 1);
        expect(sampleRateFor(name, after)).toBe(0);
      }
    });

    it("retains core funnels, failures, and feedback/survey events", () => {
      for (const name of [
        "macro_viewed", "macro_create_started", "macro_save_succeeded", "paywall_gate_evaluated",
        "snapshot_created", "ai_chat_prompt_failed", "attachment_upload_failed",
        "feedback_report_opened", "targeted_survey_shown", "csat_displayed",
        "magic_writeback_completed", "agent_link_mcp_tool_called",
      ]) expect(sampleRateFor(name, october)).toBe(sampleRateFor(name, after));
    });

    it("keeps the macro creation entry and process events at full rate", () => {
      // A new customer's first events are the creation entry points. Sampling
      // them at 10% made "what did this site do first" unanswerable: the real
      // first event was dropped nine times in ten, so the journey appeared to
      // start mid-flow. These are an acquisition funnel, not volume telemetry.
      const names = [
        "new_diagram_link_seeded", "macro_type_changed",
        "editor_starter_shown", "editor_template_gallery_opened", "editor_template_applied",
        "get_started_route_accessed",
        "app_page_viewed", "app_page_section_shown", "app_page_action_clicked",
        "byline_create_clicked", "byline_diagram_created", "byline_create_cancelled",
        "byline_editor_deeplinked",
      ];
      for (const name of names) {
        expect(OCTOBER_RETAINED_EVENTS.has(name)).toBe(true);
        expect(OCTOBER_REDUCED_EVENTS.has(name)).toBe(false);
        expect(sampleRateFor(name, october)).toBe(1);
        expect(sampleRateFor(name, after)).toBe(1);
        expect(decideSample(name, () => { throw new Error("RNG must not run"); }, after))
          .toEqual({ keep: true, rate: 1 });
      }
    });

    it("keeps fullscreen_zoom_summary at full rate: it samples per view itself", () => {
      // fullscreenZoomSummary.ts keeps 10% of Fullscreen views and sends every
      // row of a kept view. A second, per-row cut here would break the
      // "last row per zoom_session_id" rule and overwrite its sample_rate.
      expect(OCTOBER_RETAINED_EVENTS.has("fullscreen_zoom_summary")).toBe(true);
      expect(OCTOBER_REDUCED_EVENTS.has("fullscreen_zoom_summary")).toBe(false);
      expect(sampleRateFor("fullscreen_zoom_summary", after)).toBe(1);
    });

    it("keeps the unplaced-diagram funnel at full rate", () => {
      // byline_opened and the four unplaced_* events are the only record of
      // whether a byline-created diagram's author was told it was not on the
      // page. At 10% a single site's journey could not be read.
      const names = [
        "byline_opened", "unplaced_property_write",
        "unplaced_banner_evaluated", "unplaced_banner_shown", "unplaced_banner_dismissed",
      ];
      for (const name of names) {
        expect(OCTOBER_RETAINED_EVENTS.has(name)).toBe(true);
        expect(OCTOBER_REDUCED_EVENTS.has(name)).toBe(false);
        expect(sampleRateFor(name, october)).toBe(1);
        expect(sampleRateFor(name, after)).toBe(1);
      }
    });

    it("keeps the complete paid conversion and Request Full funnel at current rates", () => {
      const names = [
        "paywall_banner_dismissed", "paywall_banner_shown", "paywall_bundle_cta_clicked",
        "bundle_checkout_open_result",
        "paywall_gate_evaluated", "paywall_triggered", "paywall_continue_used",
        "paywall_continued_editing", "paywall_blocked_create", "paywall_blocked_edit",
        "paywall_attempts_exhausted",
        "paywall_marketplace_cta_clicked", "paywall_learn_more_clicked",
        "upgrade_modal_shown", "upgrade_modal_dismissed",
        "plan_usage_viewed", "plan_usage_purchase_clicked", "plan_usage_request_full_clicked",
        "request_full_reason_copied", "request_full_atlassian_clicked", "request_full_guide_shown",
      ];
      for (const name of names) {
        expect(OCTOBER_RETAINED_EVENTS.has(name)).toBe(true);
        expect(OCTOBER_REDUCED_EVENTS.has(name)).toBe(false);
        expect(sampleRateFor(name, october)).toBe(sampleRateFor(name, after));
      }
    });

    it("keeps the placement picker funnel at full rate", () => {
      for (const name of ["placement_picker_opened", "placement_picker_dismissed", "diagram_added_to_page"]) {
        expect(OCTOBER_RETAINED_EVENTS.has(name)).toBe(true);
        expect(OCTOBER_REDUCED_EVENTS.has(name)).toBe(false);
        expect(sampleRateFor(name, october)).toBe(1);
      }
    });

    it("keeps the macro version history funnel at full rate", () => {
      for (const name of [
        "version_history_opened", "version_history_selected", "version_history_mode_changed",
        "version_history_code_copied", "version_restore_succeeded", "version_restore_failed",
        "version_restore_undone",
      ]) {
        expect(OCTOBER_RETAINED_EVENTS.has(name)).toBe(true);
        expect(sampleRateFor(name, Date.parse("2026-12-19T00:00:00Z"))).toBe(1);
        expect(sampleRateFor(name, Date.parse("2027-01-01T00:00:00Z"))).toBe(1);
      }
    });

    it("keeps the complete AI Chat and AI Repair event families at full rate", () => {
      const names = [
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
        "ai_repair_failure_dismissed",
        "ai_repair_applied",
        "ai_repair_dismissed",
        "ai_repair_preview_shown",
        "ai_repair_preview_closed",
        "ai_repair_preview_opened",
      ];

      for (const name of names) {
        expect(OCTOBER_RETAINED_EVENTS.has(name)).toBe(true);
        expect(OCTOBER_REDUCED_EVENTS.has(name)).toBe(false);
        expect(sampleRateFor(name, october)).toBe(1);
        expect(sampleRateFor(name, after)).toBe(1);
        expect(decideSample(name, () => { throw new Error("RNG must not run"); }, after))
          .toEqual({ keep: true, rate: 1 });
      }
    });

    it("reduces only listed success/info events to one tenth of their existing arrival rate", () => {
      expect(sampleRateFor("viewer_more_menu_opened", october)).toBe(0.1);
      expect(sampleRateFor("diagram_attribution_shown", october)).toBe(0.005);
      expect(sampleRateFor("space_admin_active", october)).toBe(0.01);
      expect(sampleRateFor("convert_to_png", october)).toBe(0.01);
      expect(sampleRateFor("analytics_dashboard_export", october)).toBe(0.1);
      expect(sampleRateFor("create_attachmentmermaid", october)).toBe(0.01);
      expect(sampleRateFor("create_attachmentmermaid", before)).toBe(0.1);
      expect(sampleRateFor("create_attachmentmermaid", after)).toBe(0.01);
      expect(sampleRateFor("new_unregistered_product_event", october)).toBe(1);
    });

    it("draws once against the final absolute rate", () => {
      expect(decideSample("diagram_attribution_shown", () => 0.004, october)).toEqual({ keep: true, rate: 0.005 });
      expect(decideSample("diagram_attribution_shown", () => 0.005, october)).toEqual({ keep: false, rate: 0.005 });
      expect(decideSample("report_macro_metrics", () => 0, october)).toEqual({ keep: false, rate: 0 });
    });

    it("keeps the reviewed classes disjoint and paired success signals together", () => {
      for (const name of OCTOBER_RETAINED_EVENTS) {
        expect(OCTOBER_REDUCED_EVENTS.has(name)).toBe(false);
        expect(OCTOBER_STOP_EVENTS.has(name)).toBe(false);
      }
      for (const name of OCTOBER_REDUCED_EVENTS) {
        expect(OCTOBER_STOP_EVENTS.has(name)).toBe(false);
        expect(name).not.toMatch(/fail|error|reject|unavailable|blocked|invalid|missing|unresolved|refused|feedback|survey|csat/);
      }
      for (const name of [
        "diagram_attribution_shown", "diagram_audience_registration_succeeded",
        "whats_new_banner_shown", "viewport_control_used",
      ]) {
        expect(OCTOBER_REDUCED_EVENTS.has(name)).toBe(true);
        expect(sampleRateFor(name, october)).toBeCloseTo(sampleRateFor(name, before) / 10);
        expect(sampleRateFor(name, after)).toBe(sampleRateFor(name, october));
      }
    });
  });
  describe("sampleRateFor", () => {
    it("defaults unknown events to 1 (always emit)", () => {
      expect(sampleRateFor("macro_viewed")).toBe(1);
      expect(sampleRateFor("macro_save_succeeded")).toBe(1);
      expect(sampleRateFor("paywall_triggered")).toBe(1);
      expect(sampleRateFor("something_brand_new")).toBe(1);
    });

    it("returns 0 for an event explicitly configured to never emit", () => {
      // No production event is currently rate-0 (the last two — renderer
      // prefetch's telemetry — were deleted 2026-09-02 along with their
      // emit call sites), but the mechanism itself (rate 0 = never emit,
      // documented above EVENT_SAMPLE_RATES) must still work for whichever
      // event needs it next. A synthetic key exercises the branch without
      // depending on today's config.
      const key = "__test_zero_rate_event__";
      EVENT_SAMPLE_RATES[key] = 0;
      try {
        expect(sampleRateFor(key)).toBe(0);
      } finally {
        delete EVENT_SAMPLE_RATES[key];
      }
    });

    it("samples the PNG lifecycle diagnostics but keeps their failure event", () => {
      const november = Date.parse("2026-11-15T00:00:00Z");
      expect(sampleRateFor("png_export_state_changed", november)).toBe(0.1);
      expect(sampleRateFor("png_export_state_persistence_skipped", november)).toBe(0.1);
      expect(sampleRateFor("png_export_state_persistence_failed", november)).toBe(1);
    });

    it("samples the high-volume diagnostics to 10%", () => {
      expect(sampleRateFor("convert_to_png")).toBe(0.1);
      expect(sampleRateFor("upload_attachment")).toBe(0.1);
      expect(sampleRateFor("duplication_detect")).toBe(0.1);
      expect(sampleRateFor("space_admin_active")).toBe(0.1);
      expect(sampleRateFor("click")).toBe(0.1);
    });

    it("matches create_attachment<diagramType> variants by prefix", () => {
      expect(sampleRateFor("create_attachment")).toBe(0.1);
      expect(sampleRateFor("create_attachmentmermaid")).toBe(0.1);
      expect(sampleRateFor("create_attachmentplantuml")).toBe(0.1);
      expect(sampleRateFor("create_attachmentsequence")).toBe(0.1);
    });

    it("leaves error / funnel events at full fidelity", () => {
      // not in the map → full rate, so incident detection & funnels stay intact
      expect(sampleRateFor("attachment_upload_failed")).toBe(1);
      expect(sampleRateFor("viewer_load_failed")).toBe(1);
      expect(sampleRateFor("save_failed")).toBe(1);
      expect(sampleRateFor("csat_displayed")).toBe(1);
      expect(sampleRateFor("macro_create_succeeded")).toBe(1);
    });
  });

  describe("decideSample", () => {
    it("always keeps rate-1 events with rate 1", () => {
      const d = decideSample("macro_viewed", () => 0.999999);
      expect(d).toEqual({ keep: true, rate: 1 });
    });

    it("never keeps rate-0 events", () => {
      const key = "__test_zero_rate_event__";
      EVENT_SAMPLE_RATES[key] = 0;
      try {
        const d = decideSample(key, () => 0);
        expect(d).toEqual({ keep: false, rate: 0 });
      } finally {
        delete EVENT_SAMPLE_RATES[key];
      }
    });

    it("keeps a fractional event only when rng falls under the rate", () => {
      // rate 0.1 — rng 0.05 < 0.1 → keep; rng 0.5 ≥ 0.1 → drop
      expect(decideSample("convert_to_png", () => 0.05)).toEqual({
        keep: true,
        rate: 0.1,
      });
      expect(decideSample("convert_to_png", () => 0.5)).toEqual({
        keep: false,
        rate: 0.1,
      });
    });

    it("keeps roughly the configured fraction over many trials", () => {
      // deterministic cycling rng across [0,1) — ~10% should land under 0.1
      let i = 0;
      const rng = () => (i++ % 100) / 100;
      let kept = 0;
      for (let n = 0; n < 100; n++) {
        if (decideSample("upload_attachment", rng).keep) kept++;
      }
      expect(kept).toBe(10); // values 0.00..0.09 → keep
    });

    it("sends an attachment_upload_succeeded that lands after a refusal at full rate", () => {
      const inBudget = Date.parse("2026-12-31T00:00:00Z");
      expect(decideSample("attachment_upload_succeeded", () => 0.5, inBudget).keep).toBe(false);
      expect(decideSample("attachment_upload_succeeded", () => 0.999, inBudget, { recovered_from_state: "upload_denied" }))
        .toEqual({ keep: true, rate: 1 });
      expect(decideSample("upload_attachment", () => 0.5, inBudget, { recovered_from_state: "upload_denied" }).keep).toBe(false);
    });
  });

  it("every configured rate is within [0, 1]", () => {
    for (const rate of Object.values(EVENT_SAMPLE_RATES)) {
      expect(rate).toBeGreaterThanOrEqual(0);
      expect(rate).toBeLessThanOrEqual(1);
    }
  });

  describe("searchDiagramsForge (December 2026 cut)", () => {
    it("stops the info path in every window; window.ts keeps the error path at full rate", () => {
      expect(sampleRateFor("searchDiagramsForge", Date.parse("2026-09-15T00:00:00Z"))).toBe(0);
      expect(sampleRateFor("searchDiagramsForge", Date.parse("2026-12-10T00:00:00Z"))).toBe(0);
      expect(sampleRateFor("searchDiagramsForge", Date.parse("2027-02-01T00:00:00Z"))).toBe(0);
      expect(decideSample("searchDiagramsForge", () => 0)).toEqual({ keep: false, rate: 0 });
    });
  });

  describe("paywall_gate_evaluated per-occurrence rule", () => {
    const routine = {
      gate_fired: false,
      macro_count_source: "kv",
      macro_count: 40,
      macro_limit: 100,
      css_enabled: true,
      space_paid: false,
      paywall_policy_source: "default_on",
    };
    const R = PAYWALL_GATE_ROUTINE_SAMPLE_RATE;

    it("is 10%", () => expect(R).toBe(0.1));

    it.each([
      ["under the limit, enforced, unpaid", {}, R],
      ["already paid, over the limit", { macro_count: 150, space_paid: true }, R],
      ["CSS explicitly off (exemption), over the limit", { macro_count: 150, css_enabled: false, paywall_policy_source: "exemption" }, R],
      ["count one below the limit", { macro_count: 99 }, R],
      ["gate fired", { gate_fired: true, macro_count: 150 }, 1],
      ["count equals the limit, enforced, unpaid (suspected bypass)", { macro_count: 100 }, 1],
      ["over the limit, enforced, unpaid (suspected bypass)", { macro_count: 150 }, 1],
      ["source zero (read failed)", { macro_count_source: "zero" }, 1],
      ["source undefined (read failed)", { macro_count_source: "undefined" }, 1],
      ["source collect", { macro_count_source: "collect" }, 1],
      ["source mock", { macro_count_source: "mock" }, 1],
      ["macro count missing", { macro_count: undefined }, 1],
      ["macro count not a number", { macro_count: "40" }, 1],
      ["macro count NaN", { macro_count: Number.NaN }, 1],
      ["limit missing", { macro_limit: undefined }, 1],
      ["policy fail_open (anomaly), under the limit", { paywall_policy_source: "fail_open", css_enabled: false }, 1],
      ["CSS off but not by an exemption, over the limit", { macro_count: 150, css_enabled: false, paywall_policy_source: "default_on" }, 1],
      ["CSS unknown, paid unknown, over the limit", { macro_count: 150, css_enabled: undefined, space_paid: undefined }, 1],
      ["gate_fired missing", { gate_fired: undefined }, 1],
    ])("%s -> %s", (_label, override, expected) => {
      expect(paywallGateEvaluatedSampleRate({ ...routine, ...override })).toBe(expected);
    });
  });
});

describe("fullscreen open sampling by build", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it.each([
    ["full", 1],
    ["lite", 1],
    ["diagramly", 0.1],
    ["asyncapi", 0.1],
  ] as const)("keeps the intended rate for %s throughout the budget", async (product, rate) => {
    vi.stubEnv("PRODUCT_TYPE", product);
    vi.resetModules();
    const sampling = await import("./eventSampling");
    for (const now of [Date.UTC(2026, 9, 1), Date.UTC(2026, 11, 15), Date.UTC(2027, 0, 2), Date.now()]) {
      expect(sampling.decideSample("fullscreen_opened", () => 0.99, now)).toEqual({ keep: rate === 1, rate });
      expect(sampling.sampleRateFor("fullscreen_view_ready", now)).toBe(1);
      expect(sampling.sampleRateFor("viewport_control_used", now)).toBe(0.1);
      expect(sampling.sampleRateFor("click", now)).toBe(0.01);
    }
    expect(sampling.OCTOBER_RETAINED_EVENTS.has("fullscreen_opened")).toBe(rate === 1);
    expect(sampling.OCTOBER_REDUCED_EVENTS.has("fullscreen_opened")).toBe(rate === 0.1);
  });
});
