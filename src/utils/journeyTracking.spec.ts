import { vi, describe, it, expect, beforeEach } from "vitest";
import {
  startEditJourney,
  endEditJourney,
  continueEditJourney,
  setEditJourneyMeta,
  noteDocumentReview,
  getEditJourneyId,
  endEditJourneyBeforeCommit,
} from "@/utils/journeyTracking";
import {
  trackAnalyticsEvent,
  trackAnalyticsEventBeforeUnload,
  trackBeforeCommit,
} from "@/utils/analytics/trackAnalyticsEvent";
import { getEditorInputSummary } from "@/utils/analytics/editorMutationTelemetry";

vi.mock("@/utils/analytics/trackAnalyticsEvent", () => ({
  trackAnalyticsEvent: vi.fn(),
  trackAnalyticsEventBeforeUnload: vi.fn(),
  trackBeforeCommit: vi.fn(async () => undefined),
}));
vi.mock("@/utils/analytics/editorMutationTelemetry", () => ({
  getEditorInputSummary: vi.fn(() => ({})),
}));

describe("macro_authoring_ended", () => {
  beforeEach(() => {
    vi.mocked(trackAnalyticsEvent).mockClear();
    vi.mocked(trackAnalyticsEventBeforeUnload).mockClear();
    vi.mocked(getEditorInputSummary).mockReturnValue({});
    // Leave no journey open between cases.
    endEditJourney("cancelled");
    vi.mocked(trackAnalyticsEvent).mockClear();
  });

  it("emits exactly one terminal event carrying outcome, journey id and duration", () => {
    const journeyId = startEditJourney("macro-1", "macro", {
      macroType: "sequence",
      operationMode: "create",
    });

    endEditJourney("saved");

    expect(trackAnalyticsEvent).toHaveBeenCalledTimes(1);
    const [name, props] = vi.mocked(trackAnalyticsEvent).mock.calls[0];
    expect(name).toBe("macro_authoring_ended");
    expect(props).toMatchObject({
      feature_area: "macro",
      surface: "editor",
      authoring_outcome: "saved",
      journey_id: journeyId,
      macro_type: "sequence",
      operation_mode: "create",
    });
    expect(typeof props.authoring_duration_ms).toBe("number");
  });

  it("is idempotent per journey — a second end call reports nothing", () => {
    startEditJourney("macro-2", "macro", { macroType: "mermaid" });
    endEditJourney("saved");
    endEditJourney("cancelled");

    expect(trackAnalyticsEvent).toHaveBeenCalledTimes(1);
  });

  it("reports nothing when no journey is open", () => {
    endEditJourney("cancelled");
    expect(trackAnalyticsEvent).not.toHaveBeenCalled();
  });

  it("counts an eligible unreviewed edit even when it never publishes", () => {
    startEditJourney("m", "macro");
    noteDocumentReview("available", "mermaid");
    window.dispatchEvent(new Event("pagehide"));
    expect(trackAnalyticsEventBeforeUnload).toHaveBeenCalledWith("macro_authoring_ended",
      expect.objectContaining({ authoring_outcome: "window_close", operation_mode: "edit",
        macro_type: "mermaid", diff_review_used: false, diff_discarded: false }));
  });

  it("retains review and successful discard across later edits but never across journeys", () => {
    continueEditJourney("api-journey", "m");
    noteDocumentReview("available", "openapi");
    noteDocumentReview("opened", "openapi");
    noteDocumentReview("discarded", "openapi");
    noteDocumentReview("available", "openapi");
    endEditJourney("saved");
    expect(trackAnalyticsEvent).toHaveBeenCalledWith("macro_authoring_ended",
      expect.objectContaining({ journey_id: "api-journey", macro_type: "openapi", authoring_outcome: "saved",
        diff_review_used: true, diff_discarded: true }));

    startEditJourney("other", "dialog");
    endEditJourney("cancelled");
    startEditJourney("new", "macro", { operationMode: "create" });
    noteDocumentReview("available", "sequence");
    endEditJourney("saved");
    for (const [, props] of vi.mocked(trackAnalyticsEvent).mock.calls.slice(1)) {
      expect(props).not.toHaveProperty("diff_review_used");
      expect(props).not.toHaveProperty("diff_discarded");
    }
  });

  it("picks up meta resolved after the journey started", () => {
    startEditJourney("macro-3", "dialog", { macroType: "graph" });
    setEditJourneyMeta({ operationMode: "edit", paywallBlocked: true });
    endEditJourney("cancelled");

    expect(trackAnalyticsEvent).toHaveBeenCalledWith(
      "macro_authoring_ended",
      expect.objectContaining({
        macro_type: "graph",
        operation_mode: "edit",
        paywall_blocked: true,
      }),
    );
  });

  it("omits paywall_blocked when the gate never fired", () => {
    startEditJourney("macro-4", "macro", { macroType: "sequence" });
    endEditJourney("saved");

    const [, props] = vi.mocked(trackAnalyticsEvent).mock.calls[0];
    expect(props).not.toHaveProperty("paywall_blocked");
  });

  it("carries the authoring-intent summary when the editor provides one", () => {
    vi.mocked(getEditorInputSummary).mockReturnValue({
      had_input: true,
      input_event_count: 4,
      time_to_first_input_ms: 1_200,
    });
    startEditJourney("macro-5", "macro", { macroType: "sequence" });
    endEditJourney("cancelled");

    expect(trackAnalyticsEvent).toHaveBeenCalledWith(
      "macro_authoring_ended",
      expect.objectContaining({ had_input: true, input_event_count: 4 }),
    );
  });

  it("keeps a continued journey (viewer -> dialog handoff) as one session", () => {
    continueEditJourney("journey-from-parent", "macro-6", Date.now() - 5_000, {
      macroType: "openapi",
      operationMode: "edit",
    });
    expect(getEditJourneyId()).toBe("journey-from-parent");

    endEditJourney("saved");

    expect(trackAnalyticsEvent).toHaveBeenCalledWith(
      "macro_authoring_ended",
      expect.objectContaining({
        journey_id: "journey-from-parent",
        macro_type: "openapi",
      }),
    );
  });

  it("falls back to window_close on pagehide for editors with no cancel hook", async () => {
    startEditJourney("macro-7", "macro", { macroType: "graph" });

    window.dispatchEvent(new Event("pagehide"));

    expect(trackAnalyticsEventBeforeUnload).toHaveBeenCalledWith(
      "macro_authoring_ended",
      expect.objectContaining({ authoring_outcome: "window_close" }),
    );
    // The fallback consumed the journey — an explicit end must not double-report.
    endEditJourney("cancelled");
    expect(trackAnalyticsEvent).not.toHaveBeenCalled();
  });
});

// The failed-Publish path ends the journey right before view.submit, which can
// destroy the iframe: on zenuml 2026-12-07 (Diagramly v2026.12.061816) two
// Publishes produced one macro_authoring_ended; the forced-failure one was lost.
describe("endEditJourneyBeforeCommit", () => {
  beforeEach(() => {
    endEditJourney("cancelled");
    vi.mocked(trackAnalyticsEvent).mockClear();
    vi.mocked(trackBeforeCommit).mockReset();
    vi.mocked(trackBeforeCommit).mockImplementation(async () => undefined);
  });

  it("sends macro_authoring_ended through trackBeforeCommit and resolves when it is handed off", async () => {
    vi.mocked(trackBeforeCommit).mockClear();
    let release!: () => void;
    vi.mocked(trackBeforeCommit).mockImplementationOnce(() => new Promise<void>((r) => { release = r; }));
    startEditJourney("macro-2", "macro", { macroType: "sequence", operationMode: "create" });
    let settled = false;
    const p = endEditJourneyBeforeCommit("saved").then(() => { settled = true; });
    expect(getEditJourneyId()).toBeNull();
    expect(trackBeforeCommit).toHaveBeenCalledWith("macro_authoring_ended", expect.objectContaining({ authoring_outcome: "saved" }));
    expect(trackAnalyticsEvent).not.toHaveBeenCalledWith("macro_authoring_ended", expect.anything());
    await Promise.resolve();
    expect(settled).toBe(false);
    release();
    await p;
    expect(settled).toBe(true);
  });

  it("resolves at once when no journey is open", async () => {
    vi.mocked(trackBeforeCommit).mockClear();
    await endEditJourneyBeforeCommit("saved");
    expect(trackBeforeCommit).not.toHaveBeenCalled();
  });
});
