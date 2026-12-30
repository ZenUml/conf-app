// src/utils/analytics/trackAnalyticsEvent.spec.ts

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import mixpanel from "./mixpanelClient";
import { getClientDomain, getSpaceKey } from "@/utils/ContextParameters/ContextParameters";
import forgeGlobal from "@/model/globals/forgeGlobal";
import {
  _awaitableTrackAnalyticsEvent,
  getSessionReplayId,
  registerAnalyticsSuperProperties,
  _resetForTesting,
  startClarityReplayFor,
  SESSION_REPLAY_CONFIG_TIMEOUT_MS,
  APP_PAGE_REPLAY_CONFIG_TIMEOUT_MS,
  trackAnalyticsEvent,
  trackAnalyticsEventBeforeUnload,
  trackBeforeCommit,
} from "./trackAnalyticsEvent";
import { getSessionReplayConfig } from "./sessionReplayFlags";
import { startClarityReplay } from "./clarityReplay";
import { normalizeProductType } from "./productType";
import { appPageArm } from "@/utils/appPageArm";
import { getCurrentPageMarkers } from "./demoPageStatus";
import { EVENT_SAMPLE_RATES } from "./eventSampling";
import type { AnalyticsProperties } from "./types";

const viewerEventProperties: AnalyticsProperties = { feature_area: "macro", surface: "viewer" };

vi.mock("./mixpanelClient", () => ({
  MIXPANEL_RECORDER_SRC: "https://app.test/assets/mixpanel-recorder.min.js",
  default: {
    init: vi.fn(),
    identify: vi.fn(),
    track: vi.fn(),
    register: vi.fn(),
    unregister: vi.fn(),
    start_session_recording: vi.fn(),
    stop_session_recording: vi.fn(),
    get_session_recording_properties: vi.fn(),
    request_batchers: { events: { flush: vi.fn() } },
  },
}));

vi.mock("./sessionReplayFlags", () => ({
  getSessionReplayConfig: vi.fn(),
}));

// Never settles by default, so existing assertions on the last register()
// call are unaffected; the Clarity test below resolves it explicitly.
vi.mock("./clarityReplay", () => ({
  startClarityReplay: vi.fn(() => new Promise(() => {})),
}));

vi.mock("./demoPageStatus", () => ({
  getCurrentPageMarkers: vi.fn(),
}));

vi.mock("@/model/globals/forgeGlobal", () => ({
  default: {
    isForge: true,
    forgeContext: { localId: "macro-abc", environmentType: "production" },
  },
}));

vi.mock("@/utils/ContextParameters/ContextParameters", () => ({
  getClientDomain: vi.fn().mockReturnValue("example.atlassian.net"),
  getSpaceKey: vi.fn().mockReturnValue("ENG"),
}));

const mockGlobals = {
  apWrapper: {
    currentUser: { atlassianAccountId: "user-123" },
    getMacroData: vi.fn().mockResolvedValue({ uuid: "fallback-uuid" }),
    getCurrentSpaceAdmins: vi.fn().mockResolvedValue([
      { type: "user", id: "user-999", displayName: "Alice Admin" },
      { type: "user", id: "user-123", displayName: "Bob Builder" },
    ]),
  },
};

// Identity resolution (2026-07-26). Measured: 4 event names lose 17-100% of
// their user attribution because they fire before the Forge context resolves
// (ai_aide_route_accessed 100%, renderer_prefetch_* 35-37%,
// legacy_content_property_load_failed 30%). The old code called
// mixpanel.identify("unknown_user_account_id") — a constant SHARED BY EVERY
// USER — which permanently pins those events to one bogus profile. Staying on
// Mixpanel's own per-device anonymous id instead lets the later identify()
// merge them into the right user, with no delay and no dropped events.
describe("trackAnalyticsEvent — identity resolution", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    _resetForTesting();
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-09-15T00:00:00Z"));
    // @ts-ignore
    window.globals = mockGlobals;
    vi.mocked(forgeGlobal).isForge = true;
    vi.mocked(forgeGlobal).forgeContext = { localId: "macro-abc" } as any;
    vi.mocked(getSessionReplayConfig).mockResolvedValue({
      percent: 0,
      source: "off",
    } as any);
  });

  afterEach(() => vi.mocked(Date.now).mockRestore());

  it("does NOT identify with the shared placeholder when the account id is unresolved", async () => {
    // @ts-ignore — the context has not resolved yet
    window.globals = { apWrapper: { getMacroData: vi.fn().mockResolvedValue({}) } };

    await _awaitableTrackAnalyticsEvent("viewer_source_opened", viewerEventProperties);

    expect(mixpanel.identify).not.toHaveBeenCalled();
    // ...and the event is still sent — never delayed, never dropped.
    expect(mixpanel.track).toHaveBeenCalledWith(
      "viewer_source_opened",
      expect.any(Object)
    );
  });

  it("labels the event with this build's product type, not a hard-coded default", async () => {
    // @ts-ignore
    window.globals = mockGlobals;

    await _awaitableTrackAnalyticsEvent("viewer_source_opened", {
      feature_area: "macro",
      surface: "viewer",
    });

    // Derived from the shared resolver rather than asserted as a literal, so an
    // asyncapi build (PRODUCT_TYPE=asyncapi) is required to report 'asyncapi'
    // instead of falling through to the 'full' default — issues #367, #416.
    expect(mixpanel.track).toHaveBeenCalledWith(
      "viewer_source_opened",
      expect.objectContaining({
        product_type: normalizeProductType(import.meta.env.PRODUCT_TYPE),
      })
    );
  });

  it("stamps the site's app page A/B half on Lite and Full events, so conversions split by it", async () => {
    // @ts-ignore
    window.globals = mockGlobals;
    vi.mocked(forgeGlobal).forgeContext = { localId: "macro-abc", cloudId: "cloud-a" } as any;

    await _awaitableTrackAnalyticsEvent("viewer_source_opened", { feature_area: "macro", surface: "viewer" });

    expect(mixpanel.track).toHaveBeenCalledWith(
      "viewer_source_opened",
      expect.objectContaining({ app_page_arm: appPageArm("cloud-a") })
    );
  });

  it("identifies once the account id resolves on a later event", async () => {
    // @ts-ignore
    window.globals = { apWrapper: { getMacroData: vi.fn().mockResolvedValue({}) } };
    await _awaitableTrackAnalyticsEvent("viewer_source_opened", viewerEventProperties);
    expect(mixpanel.identify).not.toHaveBeenCalled();

    // @ts-ignore — context resolves between events
    window.globals = mockGlobals;
    await _awaitableTrackAnalyticsEvent("viewer_source_copied", viewerEventProperties);

    expect(mixpanel.identify).toHaveBeenCalledTimes(1);
    expect(mixpanel.identify).toHaveBeenCalledWith("user-123");
  });

  it("SWR: reuses the cached account id so the FIRST event of a later iframe is attributed", async () => {
    // Iframe 1: context resolves, so the id is cached for this domain.
    await _awaitableTrackAnalyticsEvent("viewer_source_opened", viewerEventProperties);
    expect(mixpanel.identify).toHaveBeenCalledWith("user-123");

    // Iframe 2 (fresh module state, context not resolved yet) — the cache
    // makes its very first event correctly attributed instead of anonymous.
    _resetForTesting();
    vi.clearAllMocks();
    // @ts-ignore
    window.globals = { apWrapper: { getMacroData: vi.fn().mockResolvedValue({}) } };

    await _awaitableTrackAnalyticsEvent("viewer_source_opened", viewerEventProperties);

    expect(mixpanel.identify).toHaveBeenCalledWith("user-123");
  });

  it("SWR cache is domain-scoped — another tenant does not inherit the id", async () => {
    await _awaitableTrackAnalyticsEvent("viewer_source_opened", viewerEventProperties);
    expect(mixpanel.identify).toHaveBeenCalledWith("user-123");

    _resetForTesting();
    vi.clearAllMocks();
    vi.mocked(getClientDomain).mockReturnValue("other.atlassian.net");
    // @ts-ignore
    window.globals = { apWrapper: { getMacroData: vi.fn().mockResolvedValue({}) } };

    await _awaitableTrackAnalyticsEvent("viewer_source_opened", viewerEventProperties);

    expect(mixpanel.identify).not.toHaveBeenCalled();
  });

  it("identifies exactly once across many events", async () => {
    await _awaitableTrackAnalyticsEvent("viewer_source_opened", viewerEventProperties);
    await _awaitableTrackAnalyticsEvent("viewer_source_copied", viewerEventProperties);
    await _awaitableTrackAnalyticsEvent("fullscreen_opened", viewerEventProperties);

    expect(mixpanel.identify).toHaveBeenCalledTimes(1);
    expect(mixpanel.identify).toHaveBeenCalledWith("user-123");
  });
});

describe("trackAnalyticsEvent", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    _resetForTesting();
    // The license-notice replay gate remembers its day in localStorage; clear
    // only its keys (other cached state here is part of what tests assert).
    Object.keys(localStorage)
      .filter((k) => k.startsWith("zenuml.licenseNoticeReplayDay"))
      .forEach((k) => localStorage.removeItem(k));
    // Existing policy assertions below describe the behavior before the
    // October 2026 replay and event budgets, independent of the run date.
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-09-15T00:00:00Z"));
    // @ts-ignore
    window.globals = mockGlobals;
    vi.mocked(forgeGlobal).isForge = true;
    vi.mocked(forgeGlobal).forgeContext = {
      localId: "macro-abc",
      environmentType: "production",
    } as any;
    vi.mocked(getClientDomain).mockReturnValue("example.atlassian.net");
    vi.mocked(getSpaceKey).mockReturnValue("ENG");
    // Default: replay off. Tests that care about the rate override this.
    vi.mocked(getSessionReplayConfig).mockResolvedValue({
      percent: 0,
      source: "off",
    });
    vi.mocked(getCurrentPageMarkers).mockResolvedValue({ demo: false, sample: false });
  });

  afterEach(() => {
    vi.mocked(Date.now).mockRestore();
    if (vi.isMockFunction(Math.random)) vi.mocked(Math.random).mockRestore();
  });

  it('removes SDK URL fields from welcome events even on a page banner without affecting other events', async () => {
    vi.stubEnv('PRODUCT_TYPE', 'lite');
    vi.mocked(forgeGlobal).forgeContext = { moduleKey: 'zenuml-page-banner', extension: {} } as any;
    await _awaitableTrackAnalyticsEvent('welcome_dismissed', { feature_area: 'lite_welcome', surface: 'welcome_dialog', welcome_close_method: 'host_close' });
    const hook = vi.mocked(mixpanel.init).mock.calls[0][1]?.hooks?.before_send_events;
    vi.unstubAllEnvs();
    expect(hook).toBeTypeOf('function');
    const addresses = { $current_url: 'secret', $referrer: 'secret', $referring_domain: 'secret',
      $initial_referrer: 'secret', $initial_referring_domain: 'secret', $pathname: 'secret', $host: 'secret' };
    for (const event of ['welcome_dismissed', 'welcome_shown', 'welcome_tab_changed', 'welcome_gallery_clicked', 'welcome_gallery_viewed', 'welcome_example_opened']) {
      expect(hook!({ event, properties: { ...addresses, product_type: 'lite' } })?.properties).toEqual({ product_type: 'lite' });
    }
    expect(hook!({ event: 'other', properties: { ...addresses } })?.properties).toEqual(addresses);
  });

  it('records the mounted title-draft iframe at 100% without a Forge flag wait', async () => {
    vi.mocked(forgeGlobal).forgeContext = {
      localId: 'modal-abc', moduleKey: 'zenuml-page-banner',
      extension: { modal: { macroMode: 'title-draft', pageId: '100' } },
    } as any;
    vi.mocked(getSessionReplayConfig).mockImplementation(() => new Promise(() => {}));
    await _awaitableTrackAnalyticsEvent('title_draft_preview_mounted', { feature_area: 'title_draft', surface: 'modal', page_id: '100' });
    expect(getSessionReplayConfig).not.toHaveBeenCalled();
    expect(mixpanel.init).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      record_sessions_percent: 100, autocapture: false, record_network: true,
    }));
    expect(mixpanel.start_session_recording).toHaveBeenCalledTimes(1);
    expect(mixpanel.track).toHaveBeenCalledWith('title_draft_preview_mounted', expect.objectContaining({
      surface: 'modal', page_id: '100', session_replay_source: 'title_draft_preview',
      session_replay_percent: 100, session_replay_start_call_outcome: 'returned',
    }));
  });

  it('records the feedback modal iframe at 100% as feedback_dialog without a Forge flag wait', async () => {
    vi.mocked(forgeGlobal).forgeContext = {
      localId: 'modal-fb', moduleKey: 'zenuml-macro',
      extension: { modal: { macroMode: 'feedback' } },
    } as any;
    vi.mocked(getSessionReplayConfig).mockImplementation(() => new Promise(() => {}));
    await _awaitableTrackAnalyticsEvent('feedback_report_opened', { feature_area: 'feedback', surface: 'modal' });
    expect(getSessionReplayConfig).not.toHaveBeenCalled();
    expect(mixpanel.init).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ record_sessions_percent: 100 }));
    expect(mixpanel.register).toHaveBeenCalledWith(expect.objectContaining({
      session_replay_percent: 100, session_replay_source: 'feedback_dialog',
    }));
  });

  it('on the app page, waits at most APP_PAGE_REPLAY_CONFIG_TIMEOUT_MS for the replay flag, then sends the event', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    vi.mocked(forgeGlobal).forgeContext = { localId: 'app-page', moduleKey: 'zenuml-dashboard-page', extension: { type: 'confluence:globalPage' } } as any;
    vi.mocked(getSessionReplayConfig).mockImplementation(() => new Promise(() => {}));
    const sent = _awaitableTrackAnalyticsEvent('app_page_viewed', { feature_area: 'app_page', surface: 'dashboard' });
    await vi.advanceTimersByTimeAsync(APP_PAGE_REPLAY_CONFIG_TIMEOUT_MS);
    await sent;
    vi.useRealTimers();
    expect(APP_PAGE_REPLAY_CONFIG_TIMEOUT_MS).toBeLessThan(SESSION_REPLAY_CONFIG_TIMEOUT_MS);
    expect(mixpanel.track).toHaveBeenCalledWith('app_page_viewed', expect.objectContaining({ surface: 'dashboard' }));
    expect(mixpanel.register).toHaveBeenCalledWith(expect.objectContaining({ session_replay_source: 'timeout' }));
  });

  it('flushes the queued batch with sendBeacon on every pagehide and when the iframe turns hidden', async () => {
    await _awaitableTrackAnalyticsEvent('viewer_source_opened', viewerEventProperties);
    const flush = (mixpanel as any).request_batchers.events.flush as ReturnType<typeof vi.fn>;
    flush.mockClear();
    window.dispatchEvent(new Event('pagehide'));
    expect(flush).toHaveBeenCalledWith({ unloading: true });
    flush.mockClear();
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
    expect(flush).toHaveBeenCalledWith({ unloading: true });
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
  });

  it('points the async replay recorder at our bundled copy', async () => {
    vi.mocked(forgeGlobal).forgeContext = { localId: 'modal-fb', extension: { modal: { macroMode: 'feedback' } } } as any;
    await _awaitableTrackAnalyticsEvent('feedback_report_opened', { feature_area: 'feedback', surface: 'modal' });
    expect(mixpanel.init).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      recorder_src: 'https://app.test/assets/mixpanel-recorder.min.js',
    }));
  });

  it('registerAnalyticsSuperProperties waits for init then registers', async () => {
    vi.mocked(forgeGlobal).forgeContext = { localId: 'modal-fb', extension: { modal: { macroMode: 'feedback' } } } as any;
    await registerAnalyticsSuperProperties({ feedback_token: 't1', viewer_replay_id: 'r1' });
    expect(mixpanel.init).toHaveBeenCalled();
    expect(mixpanel.register).toHaveBeenCalledWith({ feedback_token: 't1', viewer_replay_id: 'r1' });
  });

  it('getSessionReplayId returns the id once the recorder has one, and undefined on timeout', async () => {
    vi.mocked(mixpanel.get_session_recording_properties)
      .mockReturnValueOnce({} as any)
      .mockReturnValue({ $mp_replay_id: 'replay-9' } as any);
    expect(await getSessionReplayId(500, 1)).toBe('replay-9');
    vi.mocked(mixpanel.get_session_recording_properties).mockReturnValue({} as any);
    expect(await getSessionReplayId(10, 1)).toBeUndefined();
    vi.mocked(mixpanel.get_session_recording_properties).mockImplementation(() => { throw new Error('x'); });
    expect(await getSessionReplayId(10, 1)).toBeUndefined();
  });

  it('keeps banner preview intent at zero replay without starting the recorder', async () => {
    vi.mocked(forgeGlobal).forgeContext = { localId: 'banner-abc', moduleKey: 'zenuml-page-banner' } as any;
    await _awaitableTrackAnalyticsEvent('title_draft_preview_opened', { feature_area: 'title_draft', surface: 'page_banner' });
    expect(mixpanel.init).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ record_sessions_percent: 0 }));
    expect(mixpanel.start_session_recording).not.toHaveBeenCalled();
  });

  it('still sends the title-draft mount when the recorder start throws', async () => {
    vi.mocked(forgeGlobal).forgeContext = {
      localId: 'modal-abc', extension: { modal: { macroMode: 'title-draft' } },
    } as any;
    vi.mocked(mixpanel.start_session_recording).mockImplementationOnce(() => { throw new Error('recorder unavailable'); });
    await _awaitableTrackAnalyticsEvent('title_draft_preview_mounted', { feature_area: 'title_draft', surface: 'modal', page_id: '100' });
    expect(mixpanel.track).toHaveBeenCalledWith('title_draft_preview_mounted', expect.objectContaining({
      surface: 'modal', page_id: '100', session_replay_start_call_outcome: 'threw',
    }));
  });

  describe("preview and CI builds (app version pr-N-<sha> or ci-<sha>-<variant>)", () => {
    // Every name a pr- or ci- build must not send through this path.
    const STOPPED = [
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
    ];
    const PREVIEW_VERSIONS = ["pr-1575-abc123", "ci-8b20dc0ca00679d15dc56a328bfeab219ebe15da-lite"];

    // rng 0 keeps every sampled name, so a name that is not sent was stopped.
    beforeEach(() => vi.spyOn(Math, "random").mockReturnValue(0));
    afterEach(() => vi.unstubAllEnvs());

    for (const version of PREVIEW_VERSIONS) {
      it.each(STOPPED)(`does not send %s from ${version}`, async (name) => {
        vi.stubEnv("VITE_APP_VERSION", version);
        await _awaitableTrackAnalyticsEvent(name as never, viewerEventProperties);
        expect(mixpanel.track).not.toHaveBeenCalled();
      });

      it(`still sends macro_viewed, snapshot_created and failures from ${version}`, async () => {
        vi.stubEnv("VITE_APP_VERSION", version);
        await _awaitableTrackAnalyticsEvent("macro_viewed", viewerEventProperties);
        await _awaitableTrackAnalyticsEvent("snapshot_created", { feature_area: "macro", surface: "editor" });
        await _awaitableTrackAnalyticsEvent("macro_save_failed", { feature_area: "macro", surface: "editor" });
        const sent = vi.mocked(mixpanel.track).mock.calls.map((c) => c[0]);
        expect(sent).toEqual(["macro_viewed", "snapshot_created", "macro_save_failed"]);
      });
    }

    it.each(STOPPED)("still sends %s from a release build", async (name) => {
      vi.stubEnv("VITE_APP_VERSION", "v2026.12.101450-lite");
      await _awaitableTrackAnalyticsEvent(name as never, viewerEventProperties);
      expect(mixpanel.track).toHaveBeenCalledWith(name, expect.any(Object));
    });
  });

  describe("October 2026 Replay budget", () => {
    beforeEach(() => {
      vi.mocked(Date.now).mockReturnValue(Date.parse("2026-10-12T00:00:00Z"));
    });

    afterEach(() => {
      if (vi.isMockFunction(Math.random)) vi.mocked(Math.random).mockRestore();
    });

    it.each([
      "2026-09-30T23:59:59.999Z",
      "2026-11-01T00:00:00.000Z",
    ])("restores the targeted baseline outside the budget at %s", async (time) => {
      vi.mocked(Date.now).mockReturnValue(Date.parse(time));
      vi.mocked(getSessionReplayConfig).mockResolvedValue({ percent: 100, source: "targeted" });
      await _awaitableTrackAnalyticsEvent("macro_viewed", {
        feature_area: "macro",
        surface: "viewer",
      });
      expect(mixpanel.init).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ record_sessions_percent: 100 }),
      );
      expect(mixpanel.register).toHaveBeenCalledWith({
        session_replay_percent: 100,
        session_replay_source: "targeted",
      });
    });

    it.each([
      {
        name: "targeted Forge flag",
        context: { moduleKey: "zenuml-sequence-macro" },
        event: "macro_viewed" as const,
        flag: { percent: 100, source: "targeted" as const },
      },
      {
        name: "plan and usage override",
        context: { moduleKey: "zenuml-plan-usage-page" },
        event: "plan_usage_viewed" as const,
        flag: { percent: 100, source: "targeted" as const },
      },
      {
        name: "fullscreen override",
        context: {
          moduleKey: "zenuml-sequence-macro",
          extension: { modal: { macroMode: "fullscreen" } },
        },
        event: "macro_viewed" as const,
        flag: { percent: 100, source: "targeted" as const },
      },
    ])("keeps $name baseline off while tracking the event", async ({ context, event, flag }) => {
      // A non-core event may be sampled in October; keep this occurrence so
      // the assertion tests replay initialization and its payload.
      vi.spyOn(Math, "random").mockReturnValue(0);
      vi.mocked(forgeGlobal).forgeContext = {
        localId: "macro-abc",
        environmentType: "production",
        ...context,
      } as any;
      vi.mocked(getSessionReplayConfig).mockResolvedValue(flag);

      await _awaitableTrackAnalyticsEvent(event, {
        feature_area: "macro",
        surface: "viewer",
      });

      expect(mixpanel.init).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ record_sessions_percent: 0 }),
      );
      expect(mixpanel.register).toHaveBeenCalledWith({
        session_replay_percent: 0,
        session_replay_source: "off",
      });
      expect(getSessionReplayConfig).not.toHaveBeenCalled();
      expect(mixpanel.start_session_recording).not.toHaveBeenCalled();
      expect(mixpanel.track).toHaveBeenCalledWith(event, expect.any(Object));
    });

    it("uses one 1% authoring draw across create and edit events in an iframe", async () => {
      const random = vi.spyOn(Math, "random").mockReturnValueOnce(0.009).mockReturnValue(0.99);
      await _awaitableTrackAnalyticsEvent("macro_create_started", {
        feature_area: "macro",
        surface: "editor",
      });
      await _awaitableTrackAnalyticsEvent("macro_edit_started", {
        feature_area: "macro",
        surface: "editor",
      });

      expect(random).toHaveBeenCalledOnce();
      // The SDK start call is idempotent; existing authoring behavior calls it
      // on both start events, while the sampling decision remains shared.
      expect(mixpanel.start_session_recording).toHaveBeenCalledTimes(2);
      expect(mixpanel.track).toHaveBeenCalledWith(
        "macro_create_started",
        expect.objectContaining({
          session_replay_source: "authoring",
          session_replay_percent: 100,
          session_replay_start_call_outcome: "returned",
        }),
      );
      expect(mixpanel.track).toHaveBeenCalledWith(
        "macro_edit_started",
        expect.objectContaining({
          session_replay_source: "authoring",
          session_replay_start_call_outcome: "returned",
        }),
      );
    });

    it("samples out authoring above 1% while still sending the event", async () => {
      vi.spyOn(Math, "random").mockReturnValue(0.01);
      await _awaitableTrackAnalyticsEvent("macro_create_started", {
        feature_area: "macro",
        surface: "editor",
      });

      expect(mixpanel.start_session_recording).not.toHaveBeenCalled();
      expect(mixpanel.track).toHaveBeenCalledWith(
        "macro_create_started",
        expect.objectContaining({ session_replay_start_call_outcome: "skipped_sampled" }),
      );
    });

    it.each([
      {
        first: "2026-09-30T23:59:59.999Z",
        second: "2026-10-01T00:00:00Z",
        firstOutcome: "returned",
        secondOutcome: "skipped_sampled",
      },
      {
        first: "2026-10-31T23:59:59.999Z",
        second: "2026-11-01T00:00:00Z",
        firstOutcome: "skipped_sampled",
        secondOutcome: "returned",
        draw: 0.03, // above October's 1%, inside November's 5%
      },
    ])("reuses one authoring draw across the policy boundary $second", async ({ first, second, firstOutcome, secondOutcome, draw = 0.3 }) => {
      const random = vi.spyOn(Math, "random").mockReturnValue(draw);
      vi.mocked(Date.now).mockReturnValue(Date.parse(first));
      await _awaitableTrackAnalyticsEvent("macro_create_started", {
        feature_area: "macro",
        surface: "editor",
      });
      vi.mocked(Date.now).mockReturnValue(Date.parse(second));
      await _awaitableTrackAnalyticsEvent("macro_edit_started", {
        feature_area: "macro",
        surface: "editor",
      });

      expect(random).toHaveBeenCalledOnce();
      expect(mixpanel.start_session_recording).toHaveBeenCalledOnce();
      expect(mixpanel.stop_session_recording).not.toHaveBeenCalled();
      expect(mixpanel.track).toHaveBeenCalledWith("macro_create_started", expect.objectContaining({
        session_replay_start_call_outcome: firstOutcome,
      }));
      expect(mixpanel.track).toHaveBeenCalledWith("macro_edit_started", expect.objectContaining({
        session_replay_start_call_outcome: secondOutcome,
      }));
    });

    it("keeps explicit feedback recording available with baseline replay off", async () => {
      await _awaitableTrackAnalyticsEvent("feedback_report_opened", {
        feature_area: "feedback",
        surface: "viewer",
      });

      expect(mixpanel.start_session_recording).toHaveBeenCalledOnce();
      expect(mixpanel.init).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ record_sessions_percent: 0 }),
      );
      expect(mixpanel.track).toHaveBeenLastCalledWith(
        "feedback_report_opened",
        expect.objectContaining({
          session_replay_source: "feedback",
          session_replay_percent: 100,
          session_replay_start_call_outcome: "returned",
        }),
      );
    });

    it("emits October macro_viewed under its unchanged name and schema without a sample stamp", async () => {
      const random = vi.spyOn(Math, "random").mockImplementation(() => {
        throw new Error("macro_viewed must not draw an event sample");
      });
      await _awaitableTrackAnalyticsEvent("macro_viewed", {
        feature_area: "macro",
        surface: "viewer",
        macro_type: "sequence",
        entry_point: "page_view",
      });
      const call = vi.mocked(mixpanel.track).mock.calls.find((entry) => entry[0] === "macro_viewed");
      expect(call).toBeTruthy();
      expect(call![0]).toBe("macro_viewed");
      expect(call![1]).toMatchObject({
        feature_area: "macro",
        surface: "viewer",
        macro_type: "sequence",
        entry_point: "page_view",
      });
      expect(call![1]).not.toHaveProperty("sample_rate");
      expect(random).not.toHaveBeenCalled();
    });
  });

  describe("event sampling", () => {
    it("emits October non-core events with the final absolute rate", async () => {
      vi.mocked(Date.now).mockReturnValue(Date.parse("2026-10-12T00:00:00Z"));
      const rnd = vi.spyOn(Math, "random").mockReturnValue(0.004);
      await _awaitableTrackAnalyticsEvent("diagram_attribution_shown", {
        feature_area: "diagram_impact",
        surface: "viewer",
      });
      expect(rnd).toHaveBeenCalledOnce();
      expect(mixpanel.track).toHaveBeenCalledWith(
        "diagram_attribution_shown",
        expect.objectContaining({ sample_rate: 0.005 }),
      );
      rnd.mockRestore();
    });

    it("drops a rate-0 event without initializing mixpanel", async () => {
      // No production event is currently rate-0 (the last two — renderer
      // prefetch's telemetry — were deleted 2026-09-02 along with their emit
      // call sites), but the mechanism must still work for whichever event
      // needs it next. Override a real AnalyticsEventName's rate rather than
      // depending on today's config.
      EVENT_SAMPLE_RATES.macro_viewed = 0;
      try {
        await _awaitableTrackAnalyticsEvent("macro_viewed", {
          feature_area: "system",
          surface: "viewer",
        });
        expect(mixpanel.track).not.toHaveBeenCalled();
        // Dropped before _initMixpanel, so no Forge-bridge round trip is paid.
        expect(mixpanel.init).not.toHaveBeenCalled();
      } finally {
        delete EVENT_SAMPLE_RATES.macro_viewed;
      }
    });

    it("stamps sample_rate on a down-sampled event when kept", async () => {
      const rnd = vi.spyOn(Math, "random").mockReturnValue(0.01); // < 0.1 → keep
      await _awaitableTrackAnalyticsEvent("space_admin_active", {
        feature_area: "upgrade",
        surface: "page_banner",
        is_space_admin: true,
      });
      expect(mixpanel.track).toHaveBeenCalledWith(
        "space_admin_active",
        expect.objectContaining({ sample_rate: 0.1 }),
      );
      rnd.mockRestore();
    });

    it("stamps the product when a caller-sampled event is also sampled by name", async () => {
      // Every emitted event carries its final keep probability: an emit-site
      // stage (0.1) times the name-level stage (0.1) is 0.01, never either alone.
      const rnd = vi.spyOn(Math, "random").mockReturnValue(0.01);
      await _awaitableTrackAnalyticsEvent("space_admin_active", {
        feature_area: "upgrade",
        surface: "page_banner",
        is_space_admin: true,
        sample_rate: 0.1,
      });
      const call = vi.mocked(mixpanel.track).mock.calls.find(([n]) => n === "space_admin_active");
      expect((call![1] as any).sample_rate).toBe(0.01);
      rnd.mockRestore();
    });

    it.each([
      "diagram_audience_registration_succeeded",
      "png_export_state_changed",
    ] as const)("December 2026: browser %s keeps 10%% of its current 10%% (final 0.01), failures untouched", async (name) => {
      vi.mocked(Date.now).mockReturnValue(Date.parse("2026-12-10T03:00:00Z"));
      const rnd = vi.spyOn(Math, "random");
      try {
        const props = { feature_area: "diagram_impact", surface: "viewer" } as any;
        // Both are at 10% today, so December keeps 1%.
        const expected = 0.01;
        rnd.mockReturnValue(expected - 0.0001);
        await _awaitableTrackAnalyticsEvent(name, props);
        const kept = vi.mocked(mixpanel.track).mock.calls.filter(([n]) => n === name);
        expect(kept).toHaveLength(1);
        expect((kept[0][1] as any).sample_rate).toBe(expected);
        rnd.mockReturnValue(expected);
        await _awaitableTrackAnalyticsEvent(name, props);
        expect(vi.mocked(mixpanel.track).mock.calls.filter(([n]) => n === name)).toHaveLength(1);
        // The failure events are never sampled: 0.999 still sends.
        rnd.mockReturnValue(0.999);
        await _awaitableTrackAnalyticsEvent("diagram_audience_registration_failed", props);
        const failed = vi.mocked(mixpanel.track).mock.calls.filter(([n]) => String(n).endsWith("_failed"));
        expect(failed).toHaveLength(1);
        for (const [, p] of failed) expect(p).not.toHaveProperty("sample_rate");
      } finally {
        rnd.mockRestore();
      }
    });

    it("keeps a caller-stamped sample_rate on a full-rate event (per-view sampling)", async () => {
      // fullscreen_zoom_summary samples per Fullscreen view in its own module
      // and stamps the rate itself; the table keeps it at 1 so all rows of a
      // kept view arrive. Enrichment must not drop or overwrite the stamp.
      const rnd = vi.spyOn(Math, "random").mockReturnValue(0.99);
      await _awaitableTrackAnalyticsEvent("fullscreen_zoom_summary", {
        feature_area: "macro",
        surface: "fullscreen",
        sample_rate: 0.1,
      });
      expect(mixpanel.track).toHaveBeenCalledWith(
        "fullscreen_zoom_summary",
        expect.objectContaining({ sample_rate: 0.1 }),
      );
      rnd.mockRestore();
    });

    it("does not stamp sample_rate on full-rate events", async () => {
      await _awaitableTrackAnalyticsEvent("macro_save_succeeded", {
        feature_area: "macro",
        surface: "editor",
      });
      const call = vi
        .mocked(mixpanel.track)
        .mock.calls.find((c) => c[0] === "macro_save_succeeded");
      expect(call).toBeTruthy();
      expect(call![1]).not.toHaveProperty("sample_rate");
    });
  });

  it("sends macro_viewed with correct event name to Mixpanel", async () => {
    await _awaitableTrackAnalyticsEvent("macro_viewed", {
      feature_area: "macro",
      surface: "viewer",
      macro_type: "sequence",
      entry_point: "page_view",
    });

    expect(mixpanel.track).toHaveBeenCalledWith(
      "macro_viewed",
      expect.objectContaining({
        feature_area: "macro",
        surface: "viewer",
        macro_type: "sequence",
        entry_point: "page_view",
      })
    );
  });

  it("auto-enriches user_account_id from window.globals", async () => {
    await _awaitableTrackAnalyticsEvent("macro_viewed", {
      feature_area: "macro",
      surface: "viewer",
    });

    expect(mixpanel.track).toHaveBeenCalledWith(
      "macro_viewed",
      expect.objectContaining({ user_account_id: "user-123" })
    );
  });

  it("auto-enriches client_domain from ContextParameters", async () => {
    await _awaitableTrackAnalyticsEvent("macro_viewed", {
      feature_area: "macro",
      surface: "viewer",
    });

    expect(mixpanel.track).toHaveBeenCalledWith(
      "macro_viewed",
      expect.objectContaining({ client_domain: "example.atlassian.net" })
    );
  });

  it("auto-enriches macro_uuid from Forge localId", async () => {
    await _awaitableTrackAnalyticsEvent("macro_viewed", {
      feature_area: "macro",
      surface: "viewer",
    });

    expect(mixpanel.track).toHaveBeenCalledWith(
      "macro_viewed",
      expect.objectContaining({ macro_uuid: "macro-abc" })
    );
  });

  it("adds the space admin count for macro_viewed", async () => {
    await _awaitableTrackAnalyticsEvent("macro_viewed", {
      feature_area: "macro",
      surface: "viewer",
    });

    expect(mockGlobals.apWrapper.getCurrentSpaceAdmins).toHaveBeenCalled();
    expect(mixpanel.track).toHaveBeenCalledWith(
      "macro_viewed",
      expect.objectContaining({ space_admin_count: 2 })
    );
  });

  it("auto-enriches page_id, content_id, custom_content_id, attachment_name from forgeContext", async () => {
    vi.mocked(forgeGlobal).forgeContext = {
      localId: "macro-abc",
      environmentType: "production",
      extension: {
        content: { id: "page-789" },
        config: { customContentId: "cc-456" },
      },
    } as any;

    await _awaitableTrackAnalyticsEvent("macro_viewed", {
      feature_area: "macro",
      surface: "viewer",
    });

    expect(mixpanel.track).toHaveBeenCalledWith(
      "macro_viewed",
      expect.objectContaining({
        page_id: "page-789",
        content_id: "cc-456",
        custom_content_id: "cc-456",
        attachment_name: "zenuml-cc-456.png",
      })
    );
  });

  // content_id has a legacy meaning across the codebase: customContentId, not pageId
  // (see forgeIndex.ts, forge-swagger-editor.ts, ForgeGraphEditor.vue). Auto-enrichment
  // must not alias content_id to page_id, or the dimension's meaning diverges by call path.
  it("does NOT populate content_id with page_id when only page context is available", async () => {
    vi.mocked(forgeGlobal).forgeContext = {
      localId: "macro-abc",
      environmentType: "production",
      extension: {
        content: { id: "page-789" },
      },
    } as any;

    await _awaitableTrackAnalyticsEvent("macro_viewed", {
      feature_area: "macro",
      surface: "viewer",
    });

    expect(mixpanel.track).toHaveBeenCalledWith(
      "macro_viewed",
      expect.objectContaining({
        page_id: "page-789",
        content_id: null,
        custom_content_id: null,
      })
    );
  });

  it("falls back to extension.modal.customContentId when extension.config is missing", async () => {
    vi.mocked(forgeGlobal).forgeContext = {
      localId: "macro-abc",
      environmentType: "production",
      extension: {
        content: { id: "page-789" },
        modal: { customContentId: "cc-from-modal" },
      },
    } as any;

    await _awaitableTrackAnalyticsEvent("macro_viewed", {
      feature_area: "macro",
      surface: "viewer",
    });

    expect(mixpanel.track).toHaveBeenCalledWith(
      "macro_viewed",
      expect.objectContaining({
        custom_content_id: "cc-from-modal",
        attachment_name: "zenuml-cc-from-modal.png",
      })
    );
  });

  // #561: a macro placed by pasting a typed deeplink (byline paste-to-place) has
  // no config at all; its id lives only in the autoConvert link. Reading config
  // and modal only left every macro_viewed from such a macro with an empty
  // custom_content_id, although the viewer rendered the diagram fine.
  it("resolves custom_content_id from a pasted autoConvert deeplink when config has no id", async () => {
    const cloudId = "bc8bb5b3-09d2-4932-b68c-9b56fab8e34a";
    vi.mocked(forgeGlobal).forgeContext = {
      localId: "macro-abc",
      environmentType: "production",
      cloudId,
      extension: {
        content: { id: "page-789" },
        parameters: {
          autoConvertLink: `https://confluence.zenuml.com/d/graph/${cloudId}/425987`,
        },
      },
    } as any;

    await _awaitableTrackAnalyticsEvent("macro_viewed", {
      feature_area: "macro",
      surface: "viewer",
      macro_type: "graph",
    });

    expect(mixpanel.track).toHaveBeenCalledWith(
      "macro_viewed",
      expect.objectContaining({
        content_id: "425987",
        custom_content_id: "425987",
        attachment_name: "zenuml-425987.png",
      })
    );
  });

  it("does not take a custom_content_id from a pasted deeplink that belongs to another site", async () => {
    vi.mocked(forgeGlobal).forgeContext = {
      localId: "macro-abc",
      environmentType: "production",
      cloudId: "bc8bb5b3-09d2-4932-b68c-9b56fab8e34a",
      extension: {
        parameters: {
          autoConvertLink:
            "https://confluence.zenuml.com/d/graph/11111111-2222-3333-4444-555555555555/425987",
        },
      },
    } as any;

    await _awaitableTrackAnalyticsEvent("macro_viewed", {
      feature_area: "macro",
      surface: "viewer",
    });

    expect(mixpanel.track).toHaveBeenCalledWith(
      "macro_viewed",
      expect.objectContaining({ custom_content_id: null })
    );
  });

  it("keeps the saved config id ahead of a pasted deeplink", async () => {
    const cloudId = "bc8bb5b3-09d2-4932-b68c-9b56fab8e34a";
    vi.mocked(forgeGlobal).forgeContext = {
      localId: "macro-abc",
      environmentType: "production",
      cloudId,
      extension: {
        config: { customContentId: "cc-456" },
        parameters: {
          autoConvertLink: `https://confluence.zenuml.com/d/graph/${cloudId}/425987`,
        },
      },
    } as any;

    await _awaitableTrackAnalyticsEvent("macro_viewed", {
      feature_area: "macro",
      surface: "viewer",
    });

    expect(mixpanel.track).toHaveBeenCalledWith(
      "macro_viewed",
      expect.objectContaining({ custom_content_id: "cc-456" })
    );
  });

  it("sets page_id, custom_content_id, attachment_name to null when forgeContext fields are missing", async () => {
    vi.mocked(forgeGlobal).forgeContext = {
      localId: "macro-abc",
      environmentType: "production",
    } as any;

    await _awaitableTrackAnalyticsEvent("macro_viewed", {
      feature_area: "macro",
      surface: "viewer",
    });

    expect(mixpanel.track).toHaveBeenCalledWith(
      "macro_viewed",
      expect.objectContaining({
        page_id: null,
        content_id: null,
        custom_content_id: null,
        attachment_name: null,
      })
    );
  });

  it("caller-supplied properties override auto-enriched values", async () => {
    await _awaitableTrackAnalyticsEvent("macro_viewed", {
      feature_area: "macro",
      surface: "viewer",
      client_domain: "override.atlassian.net",
      user_account_id: "caller-user",
    });

    expect(mixpanel.track).toHaveBeenCalledWith(
      "macro_viewed",
      expect.objectContaining({
        client_domain: "override.atlassian.net",
        user_account_id: "caller-user",
      })
    );
  });

  it("falls back to sentinel values when context is unavailable", async () => {
    // @ts-ignore
    window.globals = undefined;
    vi.mocked(getClientDomain).mockReturnValue(undefined as any);
    vi.mocked(getSpaceKey).mockReturnValue(undefined as any);
    vi.mocked(forgeGlobal).isForge = false;
    vi.mocked(forgeGlobal).forgeContext = null as any;

    await _awaitableTrackAnalyticsEvent("macro_viewed", {
      feature_area: "macro",
      surface: "viewer",
    });

    expect(mixpanel.track).toHaveBeenCalledWith(
      "macro_viewed",
      expect.objectContaining({
        client_domain: "unknown_atlassian_domain",
        user_account_id: "unknown_user_account_id",
        macro_uuid: "unknown_macro_uuid",
        confluence_space: "unknown_space",
      })
    );
  });

  it("never records the page-banner iframe and skips the flag fetch", async () => {
    vi.mocked(forgeGlobal).forgeContext = {
      localId: undefined,
      moduleKey: "zenuml-page-banner",
      environmentType: "production",
    } as any;
    // Even if the flag would say record, the banner short-circuits to 0.
    vi.mocked(getSessionReplayConfig).mockResolvedValue({
      percent: 100,
      source: "targeted",
    });

    await _awaitableTrackAnalyticsEvent("paywall_banner_shown", {
      feature_area: "upgrade",
      surface: "page_banner",
    });

    expect(getSessionReplayConfig).not.toHaveBeenCalled();
    expect(mixpanel.init).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ record_sessions_percent: 0 })
    );
    expect(mixpanel.register).toHaveBeenCalledWith({
      session_replay_percent: 0,
      session_replay_source: "off",
    });
  });

  it("always records the plan-usage page at 100% and skips the flag fetch", async () => {
    vi.mocked(forgeGlobal).forgeContext = {
      localId: undefined,
      moduleKey: "zenuml-plan-usage-page",
      environmentType: "production",
    } as any;
    // Even if the flag would say off, the plan-usage page short-circuits to 100.
    vi.mocked(getSessionReplayConfig).mockResolvedValue({
      percent: 0,
      source: "off",
    });

    await _awaitableTrackAnalyticsEvent("plan_usage_viewed", {
      feature_area: "upgrade",
      surface: "dashboard",
    });

    expect(getSessionReplayConfig).not.toHaveBeenCalled();
    expect(mixpanel.init).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ record_sessions_percent: 100 })
    );
    expect(mixpanel.register).toHaveBeenCalledWith({
      session_replay_percent: 100,
      session_replay_source: "plan_usage_page",
    });
  });

  describe("November 2026 replay budget", () => {
    const FULLSCREEN_CONTEXT = {
      localId: undefined,
      moduleKey: "zenuml-sequence-macro",
      environmentType: "production",
      extension: { modal: { macroMode: "fullscreen" } },
    };
    const trackFullscreenView = () =>
      _awaitableTrackAnalyticsEvent("macro_viewed", {
        feature_area: "macro",
        surface: "fullscreen",
        macro_type: "sequence",
      });

    beforeEach(() => {
      vi.mocked(Date.now).mockReturnValue(Date.parse("2026-11-12T00:00:00Z"));
    });

    afterEach(() => {
      if (vi.isMockFunction(Math.random)) vi.mocked(Math.random).mockRestore();
    });

    it.each([
      { draw: 0.04, outcome: "returned" },
      { draw: 0.06, outcome: "skipped_sampled" },
    ])("authoring draw $draw gives $outcome at the 5% rate", async ({ draw, outcome }) => {
      vi.spyOn(Math, "random").mockReturnValue(draw);
      await _awaitableTrackAnalyticsEvent("macro_create_started", {
        feature_area: "macro",
        surface: "editor",
      });

      expect(mixpanel.start_session_recording).toHaveBeenCalledTimes(
        outcome === "returned" ? 1 : 0,
      );
      expect(mixpanel.track).toHaveBeenCalledWith(
        "macro_create_started",
        expect.objectContaining({
          session_replay_start_call_outcome: outcome,
          ...(outcome === "returned" ? { session_replay_source: "authoring" } : {}),
        }),
      );
    });

    it("restores the 50% authoring rate from 2026-12-01 UTC", async () => {
      vi.mocked(Date.now).mockReturnValue(Date.parse("2026-12-01T00:00:00Z"));
      vi.spyOn(Math, "random").mockReturnValue(0.06);
      await _awaitableTrackAnalyticsEvent("macro_create_started", {
        feature_area: "macro",
        surface: "editor",
      });

      expect(mixpanel.start_session_recording).toHaveBeenCalledOnce();
      expect(mixpanel.track).toHaveBeenCalledWith(
        "macro_create_started",
        expect.objectContaining({
          session_replay_source: "authoring",
          session_replay_start_call_outcome: "returned",
        }),
      );
    });

    it("records a fullscreen iframe when the draw is inside 10%", async () => {
      vi.spyOn(Math, "random").mockReturnValue(0.05);
      vi.mocked(forgeGlobal).forgeContext = FULLSCREEN_CONTEXT as any;
      await trackFullscreenView();

      expect(getSessionReplayConfig).not.toHaveBeenCalled();
      expect(mixpanel.init).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ record_sessions_percent: 100 }),
      );
      expect(mixpanel.register).toHaveBeenCalledWith({
        session_replay_percent: 100,
        session_replay_source: "fullscreen",
      });
    });

    it("does not record a fullscreen iframe when the draw is outside 10%", async () => {
      vi.spyOn(Math, "random").mockReturnValue(0.5);
      vi.mocked(forgeGlobal).forgeContext = FULLSCREEN_CONTEXT as any;
      await trackFullscreenView();

      expect(getSessionReplayConfig).not.toHaveBeenCalled();
      expect(mixpanel.init).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ record_sessions_percent: 0 }),
      );
      expect(mixpanel.register).toHaveBeenCalledWith({
        session_replay_percent: 0,
        session_replay_source: "off",
      });
    });

    it("records fullscreen at 100% from 2026-12-01 UTC whatever the draw", async () => {
      vi.mocked(Date.now).mockReturnValue(Date.parse("2026-12-01T00:00:00Z"));
      vi.spyOn(Math, "random").mockReturnValue(0.5);
      vi.mocked(forgeGlobal).forgeContext = FULLSCREEN_CONTEXT as any;
      await trackFullscreenView();

      expect(mixpanel.init).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ record_sessions_percent: 100 }),
      );
      expect(mixpanel.register).toHaveBeenCalledWith({
        session_replay_percent: 100,
        session_replay_source: "fullscreen",
      });
    });

    it("keeps the forced, plan-usage and banner policies unchanged", async () => {
      vi.spyOn(Math, "random").mockReturnValue(0.5);
      vi.mocked(forgeGlobal).forgeContext = {
        localId: "p",
        moduleKey: "zenuml-plan-usage-page",
        environmentType: "production",
      } as any;
      await _awaitableTrackAnalyticsEvent("plan_usage_viewed", {
        feature_area: "macro",
        surface: "viewer",
      });
      expect(mixpanel.register).toHaveBeenCalledWith({
        session_replay_percent: 100,
        session_replay_source: "plan_usage_page",
      });
    });
  });

  // Fullscreen is the deliberate-intent surface: a user who opened it is
  // working on one diagram, so its sessions are worth watching in full. It is
  // NOT distinguishable by moduleKey — the modal loads the same macro resource
  // as the inline viewer — so the override keys on the modal context Forge
  // passes through openModal (forgeIndex.ts's 'fullscreen' handler).
  it("always records the fullscreen modal at 100% and skips the flag fetch", async () => {
    vi.mocked(forgeGlobal).forgeContext = {
      localId: undefined,
      moduleKey: "zenuml-sequence-macro",
      environmentType: "production",
      extension: { modal: { macroMode: "fullscreen" } },
    } as any;
    // Even if the flag would say off, fullscreen short-circuits to 100.
    vi.mocked(getSessionReplayConfig).mockResolvedValue({
      percent: 0,
      source: "off",
    });

    await _awaitableTrackAnalyticsEvent("macro_viewed", {
      feature_area: "macro",
      surface: "viewer",
      macro_type: "sequence",
    });

    expect(getSessionReplayConfig).not.toHaveBeenCalled();
    expect(mixpanel.init).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ record_sessions_percent: 100 })
    );
    expect(mixpanel.register).toHaveBeenCalledWith({
      session_replay_percent: 100,
      session_replay_source: "fullscreen",
    });
  });

  // The inline viewer is the same module with no modal context. It must stay on
  // the Forge-flag rate — the override must not leak to every macro render.
  it("leaves the inline viewer on the Forge flag rate", async () => {
    vi.mocked(forgeGlobal).forgeContext = {
      localId: undefined,
      moduleKey: "zenuml-sequence-macro",
      environmentType: "production",
      extension: {},
    } as any;
    vi.mocked(getSessionReplayConfig).mockResolvedValue({
      percent: 0,
      source: "off",
    });

    await _awaitableTrackAnalyticsEvent("macro_viewed", {
      feature_area: "macro",
      surface: "viewer",
      macro_type: "sequence",
    });

    expect(getSessionReplayConfig).toHaveBeenCalled();
    expect(mixpanel.init).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ record_sessions_percent: 0 })
    );
  });

  it("takes record_sessions_percent from the Forge flag config in a macro context", async () => {
    vi.mocked(forgeGlobal).forgeContext = {
      localId: undefined,
      moduleKey: "zenuml-sequence-macro",
      environmentType: "production",
    } as any;
    vi.mocked(getSessionReplayConfig).mockResolvedValue({
      percent: 100,
      source: "targeted",
    });

    await _awaitableTrackAnalyticsEvent("macro_viewed", {
      feature_area: "macro",
      surface: "viewer",
      macro_type: "sequence",
    });

    expect(mixpanel.init).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ record_sessions_percent: 100 })
    );
    expect(mixpanel.register).toHaveBeenCalledWith({
      session_replay_percent: 100,
      session_replay_source: "targeted",
    });
  });

  it("keeps viewer replay off when the flag config resolves off", async () => {
    vi.mocked(forgeGlobal).forgeContext = {
      localId: undefined,
      moduleKey: "zenuml-sequence-macro",
      environmentType: "production",
    } as any;
    vi.mocked(getSessionReplayConfig).mockResolvedValue({
      percent: 0,
      source: "off",
    });

    await _awaitableTrackAnalyticsEvent("macro_viewed", {
      feature_area: "macro",
      surface: "viewer",
      macro_type: "sequence",
    });

    expect(mixpanel.init).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ record_sessions_percent: 0 })
    );
    expect(mixpanel.start_session_recording).not.toHaveBeenCalled();
    const [, properties] = vi.mocked(mixpanel.track).mock.calls[0];
    expect(properties).not.toHaveProperty("session_replay_source", "authoring");
    expect(properties).not.toHaveProperty("session_replay_start_call_outcome");
  });

  // #707: the flag download is a bare Forge-bridge postMessage round trip with
  // no timeout. A call that never settles used to leave the memoised init
  // promise pending forever, so mixpanel.init never ran and every event for the
  // iframe was dropped without a log line.
  describe("session-replay config wait is bounded (#707)", () => {
    const macroContext = () => {
      vi.mocked(forgeGlobal).forgeContext = {
        localId: undefined,
        moduleKey: "zenuml-sequence-macro",
        environmentType: "production",
      } as any;
    };
    const viewerProps = {
      feature_area: "macro",
      surface: "viewer",
      macro_type: "sequence",
    } as const;

    beforeEach(() => {
      // jsdom queues a 0 ms storage-event timer for every localStorage write
      // that changes a value, and tracking caches the account id on first use.
      // Cache it here, before the clock is faked, so only product timers count
      // and test order cannot matter. The clear() makes a wrong key fail every
      // run instead of only when a test of this group happens to run first.
      localStorage.clear();
      localStorage.setItem("zenumlAccountId:example.atlassian.net", "user-123");
      vi.useFakeTimers();
      macroContext();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it("registers the first retained track-to-init duration once for concurrent and later events", async () => {
      let elapsed = 100;
      const clock = vi.spyOn(performance, "now").mockImplementation(() => elapsed);
      let resolveConfig!: (v: { percent: number; source: "off" }) => void;
      vi.mocked(getSessionReplayConfig).mockImplementation(
        () => new Promise((resolve) => (resolveConfig = resolve)),
      );
      vi.mocked(mixpanel.init).mockImplementationOnce(() => { elapsed += 5; });
      try {
        const first = _awaitableTrackAnalyticsEvent("macro_viewed", viewerProps);
        elapsed = 250;
        const concurrent = _awaitableTrackAnalyticsEvent("macro_viewed", viewerProps);
        elapsed = 350;
        resolveConfig({ percent: 0, source: "off" });
        await Promise.all([first, concurrent]);
        elapsed = 900;
        await _awaitableTrackAnalyticsEvent("macro_viewed", viewerProps);
        expect(mixpanel.register).toHaveBeenCalledWith({ analytics_init_ms: 255 });
        expect(vi.mocked(mixpanel.register).mock.calls.filter(
          ([props]) => "analytics_init_ms" in props,
        )).toHaveLength(1);
      } finally {
        clock.mockRestore();
      }
    });

    it("inits Mixpanel with replay off and still tracks when the config never settles", { timeout: 1000 }, async () => {
      vi.mocked(getSessionReplayConfig).mockImplementation(
        () => new Promise(() => {}),
      );

      const tracking = _awaitableTrackAnalyticsEvent("macro_viewed", viewerProps);
      await vi.advanceTimersByTimeAsync(SESSION_REPLAY_CONFIG_TIMEOUT_MS);
      await tracking;

      expect(mixpanel.init).toHaveBeenCalledTimes(1);
      expect(mixpanel.init).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ record_sessions_percent: 0 }),
      );
      expect(mixpanel.register).toHaveBeenCalledWith({
        session_replay_percent: 0,
        session_replay_source: "timeout",
      });
      expect(mixpanel.track).toHaveBeenCalledWith(
        "macro_viewed",
        expect.objectContaining({ macro_type: "sequence" }),
      );
    });

    it("reports the degradation exactly once, after init, with the reason and the timeout", { timeout: 1000 }, async () => {
      vi.mocked(getSessionReplayConfig).mockImplementation(
        () => new Promise(() => {}),
      );

      const first = _awaitableTrackAnalyticsEvent("macro_viewed", viewerProps);
      const second = _awaitableTrackAnalyticsEvent("macro_viewed", viewerProps);
      await vi.advanceTimersByTimeAsync(SESSION_REPLAY_CONFIG_TIMEOUT_MS);
      await Promise.all([first, second]);
      await vi.advanceTimersByTimeAsync(0);

      const degraded = vi
        .mocked(mixpanel.track)
        .mock.calls.filter(([name]) => name === "analytics_init_degraded");
      expect(degraded).toHaveLength(1);
      expect(degraded[0][1]).toEqual(
        expect.objectContaining({
          reason: "session_replay_config_timeout",
          timeout_ms: SESSION_REPLAY_CONFIG_TIMEOUT_MS,
        }),
      );
      // Sent AFTER init, so it actually leaves the iframe.
      const initOrder = vi.mocked(mixpanel.init).mock.invocationCallOrder[0];
      const degradedOrder = vi.mocked(mixpanel.track).mock.invocationCallOrder[
        vi
          .mocked(mixpanel.track)
          .mock.calls.findIndex(([name]) => name === "analytics_init_degraded")
      ];
      expect(initOrder).toBeLessThan(degradedOrder);
    });

    it("does not wait the full timeout when the config resolves promptly, and applies it", async () => {
      vi.mocked(getSessionReplayConfig).mockResolvedValue({
        percent: 100,
        source: "targeted",
      });

      await _awaitableTrackAnalyticsEvent("macro_viewed", viewerProps);

      expect(mixpanel.init).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ record_sessions_percent: 100 }),
      );
      expect(
        vi
          .mocked(mixpanel.track)
          .mock.calls.some(([name]) => name === "analytics_init_degraded"),
      ).toBe(false);
      // No dangling timer keeps the iframe or the test alive.
      expect(vi.getTimerCount()).toBe(0);
    });

    it("keeps replay off, reports nothing and leaves no timer when the config throws", async () => {
      vi.mocked(getSessionReplayConfig).mockRejectedValue(new Error("bridge"));

      await _awaitableTrackAnalyticsEvent("macro_viewed", viewerProps);

      expect(mixpanel.init).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ record_sessions_percent: 0 }),
      );
      expect(
        vi
          .mocked(mixpanel.track)
          .mock.calls.some(([name]) => name === "analytics_init_degraded"),
      ).toBe(false);
      expect(vi.getTimerCount()).toBe(0);
    });

    it("does not re-init when the config finally resolves after the timeout", async () => {
      let resolveConfig!: (v: { percent: number; source: "targeted" }) => void;
      vi.mocked(getSessionReplayConfig).mockImplementation(
        () => new Promise((resolve) => (resolveConfig = resolve)),
      );

      const tracking = _awaitableTrackAnalyticsEvent("macro_viewed", viewerProps);
      await vi.advanceTimersByTimeAsync(SESSION_REPLAY_CONFIG_TIMEOUT_MS);
      await tracking;
      resolveConfig({ percent: 100, source: "targeted" });
      await vi.advanceTimersByTimeAsync(0);

      expect(mixpanel.init).toHaveBeenCalledTimes(1);
      expect(mixpanel.init).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ record_sessions_percent: 0 }),
      );
    });
  });

  it("starts replay before tracking an opened feedback report even when baseline replay is off", async () => {
    vi.mocked(forgeGlobal).forgeContext = {
      localId: "macro-feedback",
      moduleKey: "zenuml-sequence-macro",
      environmentType: "production",
    } as any;
    vi.mocked(getSessionReplayConfig).mockResolvedValue({
      percent: 0,
      source: "off",
    });

    await _awaitableTrackAnalyticsEvent("feedback_report_opened", {
      feature_area: "feedback",
      surface: "viewer",
      macro_type: "sequence",
    });

    expect(mixpanel.start_session_recording).toHaveBeenCalledOnce();
    expect(
      vi.mocked(mixpanel.start_session_recording).mock.invocationCallOrder[0]
    ).toBeLessThan(vi.mocked(mixpanel.track).mock.invocationCallOrder[0]);
    expect(mixpanel.track).toHaveBeenCalledWith(
      "feedback_report_opened",
      expect.objectContaining({
        macro_uuid: "macro-feedback",
        session_replay_source: "feedback",
        session_replay_percent: 100,
        session_replay_start_call_outcome: "returned",
      })
    );
  });

  it("still tracks feedback opening when replay startup throws", async () => {
    vi.mocked(getSessionReplayConfig).mockResolvedValue({
      percent: 0,
      source: "off",
    });
    vi.mocked(mixpanel.start_session_recording).mockImplementationOnce(() => {
      throw new Error("recorder unavailable");
    });

    await _awaitableTrackAnalyticsEvent("feedback_report_opened", {
      feature_area: "feedback",
      surface: "viewer",
      macro_type: "sequence",
    });

    expect(mixpanel.track).toHaveBeenCalledWith(
      "feedback_report_opened",
      expect.objectContaining({
        session_replay_start_call_outcome: "threw",
      })
    );
    const [, properties] = vi.mocked(mixpanel.track).mock.calls[0];
    expect(properties).not.toHaveProperty("session_replay_source", "feedback");
    expect(properties).not.toHaveProperty("session_replay_percent", 100);
  });

  it("starts replay before tracking a shown license notice even when baseline replay is off", async () => {
    vi.spyOn(Math, "random").mockReturnValueOnce(0);
    vi.mocked(forgeGlobal).forgeContext = {
      localId: "macro-license-notice",
      moduleKey: "zenuml-sequence-macro",
      environmentType: "production",
    } as any;
    vi.mocked(getSessionReplayConfig).mockResolvedValue({
      percent: 0,
      source: "off",
    });

    await _awaitableTrackAnalyticsEvent("license_notice_shown", {
      feature_area: "license_notice",
      surface: "viewer",
      macro_type: "sequence",
    });

    expect(mixpanel.start_session_recording).toHaveBeenCalledOnce();
    expect(
      vi.mocked(mixpanel.start_session_recording).mock.invocationCallOrder[0]
    ).toBeLessThan(vi.mocked(mixpanel.track).mock.invocationCallOrder[0]);
    expect(mixpanel.register).toHaveBeenCalledWith({
      session_replay_percent: 100,
      session_replay_source: "license_notice",
    });
    expect(mixpanel.track).toHaveBeenCalledWith(
      "license_notice_shown",
      expect.objectContaining({
        session_replay_source: "license_notice",
        session_replay_percent: 100,
        session_replay_start_call_outcome: "returned",
      })
    );
  });

  // 2026-11-16: one enforced Lite site showed the notice 15,440 times to 285
  // users, and each macro iframe started its own forced recording: 20,888
  // replays in one day against a 20,000/month quota. One forced replay per
  // browser per site per UTC day keeps the evidence and bounds the cost.
  it("forces license-notice replay at most once per browser per site per UTC day", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0);
    const notice = {
      feature_area: "license_notice",
      surface: "viewer",
      macro_type: "sequence",
    } as const;
    vi.mocked(Date.now).mockReturnValue(Date.parse("2026-11-16T02:00:00Z"));

    // Three macro iframes on the same day: each has its own Mixpanel instance.
    for (let i = 0; i < 3; i++) {
      _resetForTesting();
      await _awaitableTrackAnalyticsEvent("license_notice_shown", notice);
    }

    expect(mixpanel.start_session_recording).toHaveBeenCalledOnce();
    const outcomes = vi
      .mocked(mixpanel.track)
      .mock.calls.filter(([name]) => name === "license_notice_shown")
      .map(([, props]) => (props as any).session_replay_start_call_outcome);
    expect(outcomes).toEqual(["returned", "skipped_daily_cap", "skipped_daily_cap"]);
    const [, skipped] = vi.mocked(mixpanel.track).mock.calls[1];
    expect(skipped).not.toHaveProperty("session_replay_source", "license_notice");

    // Another site in the same browser has its own allowance.
    _resetForTesting();
    vi.mocked(getClientDomain).mockReturnValue("other.atlassian.net");
    await _awaitableTrackAnalyticsEvent("license_notice_shown", notice);
    expect(mixpanel.start_session_recording).toHaveBeenCalledTimes(2);

    // The next UTC day starts a new allowance.
    _resetForTesting();
    vi.mocked(getClientDomain).mockReturnValue("example.atlassian.net");
    vi.mocked(Date.now).mockReturnValue(Date.parse("2026-11-17T00:00:01Z"));
    await _awaitableTrackAnalyticsEvent("license_notice_shown", notice);
    expect(mixpanel.start_session_recording).toHaveBeenCalledTimes(3);
  });

  it("skips the forced license-notice replay when the browser cannot remember the day", async () => {
    // Inside the 5% sample, so only the missing record can stop the replay.
    vi.spyOn(Math, "random").mockReturnValue(0);
    const getItem = vi
      .spyOn(Storage.prototype, "getItem")
      .mockImplementation(() => {
        throw new Error("storage blocked");
      });
    try {
      await _awaitableTrackAnalyticsEvent("license_notice_shown", {
        feature_area: "license_notice",
        surface: "viewer",
        macro_type: "sequence",
      });
    } finally {
      getItem.mockRestore();
    }

    expect(mixpanel.start_session_recording).not.toHaveBeenCalled();
    expect(mixpanel.track).toHaveBeenCalledWith(
      "license_notice_shown",
      expect.objectContaining({ session_replay_start_call_outcome: "skipped_daily_cap" })
    );
  });

  it("still tracks a shown license notice when replay startup throws", async () => {
    vi.spyOn(Math, "random").mockReturnValueOnce(0);
    vi.mocked(getSessionReplayConfig).mockResolvedValue({
      percent: 0,
      source: "off",
    });
    vi.mocked(mixpanel.start_session_recording).mockImplementationOnce(() => {
      throw new Error("recorder unavailable");
    });

    await _awaitableTrackAnalyticsEvent("license_notice_shown", {
      feature_area: "license_notice",
      surface: "viewer",
      macro_type: "sequence",
    });

    expect(mixpanel.track).toHaveBeenCalledWith(
      "license_notice_shown",
      expect.objectContaining({
        session_replay_start_call_outcome: "threw",
      })
    );
    const [, properties] = vi.mocked(mixpanel.track).mock.calls[0];
    expect(properties).not.toHaveProperty("session_replay_source", "license_notice");
  });

  describe("license-notice replay records 5% of browser-site-days", () => {
    const notice = {
      feature_area: "license_notice",
      surface: "viewer",
      macro_type: "sequence",
    } as const;
    // Every macro iframe has its own Mixpanel instance and module state.
    const showNoticeInNewIframe = async () => {
      _resetForTesting();
      await _awaitableTrackAnalyticsEvent("license_notice_shown", notice);
    };
    const noticeEvents = () =>
      vi
        .mocked(mixpanel.track)
        .mock.calls.filter(([name]) => name === "license_notice_shown")
        .map(([, props]) => props as Record<string, unknown>);
    const outcomes = () =>
      noticeEvents().map((props) => props.session_replay_start_call_outcome);

    it.each([
      [0, "returned", 1],
      [0.0499, "returned", 1],
      [0.05, "skipped_sampled", 0],
      [0.99, "skipped_sampled", 0],
    ])("draw %s gives %s", async (draw, outcome, starts) => {
      vi.spyOn(Math, "random").mockReturnValue(draw);

      await showNoticeInNewIframe();

      expect(outcomes()).toEqual([outcome]);
      expect(mixpanel.start_session_recording).toHaveBeenCalledTimes(starts);
    });

    it("gives later iframes no new chance on a day that lost the draw", async () => {
      vi.spyOn(Math, "random").mockReturnValueOnce(0.5).mockReturnValue(0);

      for (let i = 0; i < 20; i++) await showNoticeInNewIframe();

      expect(mixpanel.start_session_recording).not.toHaveBeenCalled();
      // The event itself is still sent every time.
      expect(outcomes()).toEqual(["skipped_sampled", ...Array(19).fill("skipped_daily_cap")]);
    });

    it("draws again on the next UTC day", async () => {
      vi.spyOn(Math, "random").mockReturnValueOnce(0.5).mockReturnValue(0);
      vi.mocked(Date.now).mockReturnValue(Date.parse("2026-12-26T23:59:59Z"));
      await showNoticeInNewIframe();
      await showNoticeInNewIframe();
      vi.mocked(Date.now).mockReturnValue(Date.parse("2026-12-27T00:00:00Z"));
      await showNoticeInNewIframe();

      expect(outcomes()).toEqual(["skipped_sampled", "skipped_daily_cap", "returned"]);
      expect(mixpanel.start_session_recording).toHaveBeenCalledOnce();
    });

    it("draws separately for each site in the same browser", async () => {
      vi.spyOn(Math, "random").mockReturnValueOnce(0.5).mockReturnValue(0);
      await showNoticeInNewIframe();
      vi.mocked(getClientDomain).mockReturnValue("other.atlassian.net");
      await showNoticeInNewIframe();
      vi.mocked(getClientDomain).mockReturnValue("example.atlassian.net");
      await showNoticeInNewIframe();

      expect(outcomes()).toEqual(["skipped_sampled", "returned", "skipped_daily_cap"]);
      expect(mixpanel.start_session_recording).toHaveBeenCalledOnce();
    });

    it("leaves a recording from another source running under its own label", async () => {
      vi.spyOn(Math, "random").mockReturnValue(0.5);
      vi.mocked(getSessionReplayConfig).mockResolvedValue({ percent: 100, source: "targeted" });

      await showNoticeInNewIframe();

      expect(vi.mocked(mixpanel.init).mock.calls[0][1]).toMatchObject({ record_sessions_percent: 100 });
      expect(mixpanel.register).toHaveBeenCalledWith({
        session_replay_percent: 100,
        session_replay_source: "targeted",
      });
      expect(mixpanel.register).not.toHaveBeenCalledWith(
        expect.objectContaining({ session_replay_source: "license_notice" })
      );
      expect(mixpanel.stop_session_recording).not.toHaveBeenCalled();
      const [props] = noticeEvents();
      expect(props.session_replay_start_call_outcome).toBe("skipped_sampled");
      // No event-level override: the registered `targeted` label applies.
      expect(props).not.toHaveProperty("session_replay_source");
      expect(props).not.toHaveProperty("session_replay_percent");
    });

    it("still records feedback in the same iframe after a lost draw", async () => {
      vi.spyOn(Math, "random").mockReturnValue(0.99);
      await showNoticeInNewIframe();
      expect(mixpanel.start_session_recording).not.toHaveBeenCalled();

      await _awaitableTrackAnalyticsEvent("feedback_report_opened", {
        feature_area: "feedback",
        surface: "viewer",
        macro_type: "sequence",
      });

      expect(mixpanel.start_session_recording).toHaveBeenCalledOnce();
      expect(mixpanel.track).toHaveBeenLastCalledWith(
        "feedback_report_opened",
        expect.objectContaining({
          session_replay_source: "feedback",
          session_replay_start_call_outcome: "returned",
        })
      );
    });
  });

  // item 236: the Lite licence-inactive macro notice reuses license_notice_shown
  // but must not force a replay. Those sites lose the app within days; the
  // replay quota is for the paywall and no-licence notices.
  it("does not force replay for the licence-inactive macro notice", async () => {
    vi.mocked(getSessionReplayConfig).mockResolvedValue({
      percent: 0,
      source: "off",
    });

    await _awaitableTrackAnalyticsEvent("license_notice_shown", {
      feature_area: "license_notice",
      surface: "viewer",
      license_notice_basis: "lite_licence_inactive",
      days_to_uninstall: 5,
    });

    expect(mixpanel.start_session_recording).not.toHaveBeenCalled();
    const [, properties] = vi.mocked(mixpanel.track).mock.calls[0];
    expect(properties).not.toHaveProperty("session_replay_source", "license_notice");
    expect(properties).not.toHaveProperty("session_replay_start_call_outcome", "skipped_daily_cap");
  });

  it("does not start replay for license notice clicks", async () => {
    vi.mocked(getSessionReplayConfig).mockResolvedValue({
      percent: 0,
      source: "off",
    });

    await _awaitableTrackAnalyticsEvent("license_notice_upgrade_clicked", {
      feature_area: "license_notice",
      surface: "viewer",
      macro_type: "sequence",
    });

    expect(mixpanel.start_session_recording).not.toHaveBeenCalled();
  });

  it("records the first authoring session when the gallery auto-opens on a new macro", async () => {
    // Sampling would leave a brand-new user's first editor session unrecorded
    // 19 times in 20: pin the authoring draw outside the rate to prove this is
    // not the sampled path.
    vi.spyOn(Math, "random").mockReturnValue(0.99);
    vi.mocked(getSessionReplayConfig).mockResolvedValue({ percent: 0, source: "off" });

    await _awaitableTrackAnalyticsEvent("editor_template_gallery_opened", {
      feature_area: "macro",
      surface: "editor",
      template_gallery_trigger: "auto_first_open",
    });

    expect(mixpanel.start_session_recording).toHaveBeenCalledOnce();
    expect(
      vi.mocked(mixpanel.start_session_recording).mock.invocationCallOrder[0]
    ).toBeLessThan(vi.mocked(mixpanel.track).mock.invocationCallOrder[0]);
    expect(mixpanel.register).toHaveBeenCalledWith({
      session_replay_percent: 100,
      session_replay_source: "first_authoring",
    });
    expect(mixpanel.track).toHaveBeenCalledWith(
      "editor_template_gallery_opened",
      expect.objectContaining({
        session_replay_source: "first_authoring",
        session_replay_percent: 100,
        session_replay_start_call_outcome: "returned",
      })
    );
  });

  it("does not force a replay when the gallery is opened manually", async () => {
    vi.mocked(getSessionReplayConfig).mockResolvedValue({ percent: 0, source: "off" });

    await _awaitableTrackAnalyticsEvent("editor_template_gallery_opened", {
      feature_area: "macro",
      surface: "editor",
      template_gallery_trigger: "manual",
    });

    expect(mixpanel.start_session_recording).not.toHaveBeenCalled();
    const [, properties] = vi.mocked(mixpanel.track).mock.calls[0];
    expect(properties).not.toHaveProperty("session_replay_source", "first_authoring");
  });

  it("still tracks the auto-opened gallery when first-authoring replay startup throws", async () => {
    vi.mocked(getSessionReplayConfig).mockResolvedValue({ percent: 0, source: "off" });
    vi.mocked(mixpanel.start_session_recording).mockImplementationOnce(() => {
      throw new Error("recorder unavailable");
    });

    await _awaitableTrackAnalyticsEvent("editor_template_gallery_opened", {
      feature_area: "macro",
      surface: "editor",
      template_gallery_trigger: "auto_first_open",
    });

    expect(mixpanel.track).toHaveBeenCalledWith(
      "editor_template_gallery_opened",
      expect.objectContaining({ session_replay_start_call_outcome: "threw" })
    );
    const [, properties] = vi.mocked(mixpanel.track).mock.calls[0];
    expect(properties).not.toHaveProperty("session_replay_source", "first_authoring");
  });

  it.each([
    { draw: 0.99, label: "outside" },
    { draw: 0, label: "inside" },
  ])(
    "keeps first_authoring on later authoring events when the draw is $label the rate",
    async ({ draw }) => {
      vi.spyOn(Math, "random").mockReturnValue(draw);
      vi.mocked(getSessionReplayConfig).mockResolvedValue({ percent: 0, source: "off" });

      await _awaitableTrackAnalyticsEvent("editor_template_gallery_opened", {
        feature_area: "macro",
        surface: "editor",
        template_gallery_trigger: "auto_first_open",
      });
      vi.mocked(mixpanel.register).mockClear();
      await _awaitableTrackAnalyticsEvent("macro_create_started", {
        feature_area: "macro",
        surface: "editor",
      });
      await _awaitableTrackAnalyticsEvent("macro_edit_started", {
        feature_area: "macro",
        surface: "editor",
      });

      expect(mixpanel.start_session_recording).toHaveBeenCalledOnce();
      expect(mixpanel.register).not.toHaveBeenCalled();
      for (const name of ["macro_create_started", "macro_edit_started"]) {
        expect(mixpanel.track).toHaveBeenCalledWith(
          name,
          expect.objectContaining({
            session_replay_source: "first_authoring",
            session_replay_percent: 100,
            session_replay_start_call_outcome: "returned",
          })
        );
      }
    }
  );

  it("forces replay when macro creation starts", async () => {
    // Authoring replay is sampled; pin the draw inside the rate so this test
    // asserts the recording path rather than the coin flip.
    vi.spyOn(Math, "random").mockReturnValue(0);
    trackAnalyticsEvent("macro_create_started", {
      feature_area: "macro",
      surface: "editor",
      macro_type: "sequence",
      entry_point: "page_editor",
    });

    await vi.waitFor(() => {
      expect(mixpanel.track).toHaveBeenCalledWith(
        "macro_create_started",
        expect.objectContaining({
          session_replay_source: "authoring",
          session_replay_percent: 100,
          session_replay_start_call_outcome: "returned",
        })
      );
    });
    expect(mixpanel.start_session_recording).toHaveBeenCalledOnce();
    expect(
      vi.mocked(mixpanel.start_session_recording).mock.invocationCallOrder[0]
    ).toBeLessThan(vi.mocked(mixpanel.track).mock.invocationCallOrder[0]);
    expect(mixpanel.register).toHaveBeenLastCalledWith({
      session_replay_percent: 100,
      session_replay_source: "authoring",
    });
  });

  it("forces replay when macro editing starts", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0);
    trackAnalyticsEvent("macro_edit_started", {
      feature_area: "macro",
      surface: "editor",
      macro_type: "openapi",
      entry_point: "macro_toolbar",
    });

    await vi.waitFor(() => {
      expect(mixpanel.track).toHaveBeenCalledWith(
        "macro_edit_started",
        expect.objectContaining({
          session_replay_source: "authoring",
          session_replay_percent: 100,
          session_replay_start_call_outcome: "returned",
        })
      );
    });
    expect(mixpanel.start_session_recording).toHaveBeenCalledOnce();
    expect(mixpanel.register).toHaveBeenLastCalledWith({
      session_replay_percent: 100,
      session_replay_source: "authoring",
    });
  });

  // Authoring replay is the dominant consumer of the 20k/month replay quota
  // (13,905 of 17,743 distinct replays in the 30 days to 2026-09-07), so it is
  // sampled rather than forced on every session. A session outside the sample
  // must leave the Forge-flag cohort's decision alone — not merely skip the
  // start call, but also avoid re-registering itself as `authoring`, which
  // would misattribute a flag-driven recording.
  it("leaves replay to the flag cohort when authoring is sampled out", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0.99);
    vi.mocked(getSessionReplayConfig).mockResolvedValue({
      percent: 0,
      source: "off",
    });

    trackAnalyticsEvent("macro_create_started", {
      feature_area: "macro",
      surface: "editor",
      macro_type: "sequence",
      entry_point: "page_editor",
    });

    await vi.waitFor(() => {
      expect(mixpanel.track).toHaveBeenCalledWith(
        "macro_create_started",
        expect.objectContaining({
          session_replay_start_call_outcome: "skipped_sampled",
        })
      );
    });
    expect(mixpanel.start_session_recording).not.toHaveBeenCalled();
    expect(mixpanel.register).not.toHaveBeenCalledWith({
      session_replay_percent: 100,
      session_replay_source: "authoring",
    });
  });

  // One decision per iframe. A user who creates a macro and then edits another
  // in the same session must get one whole recording or none — re-drawing per
  // event would start the recorder partway through, which is worse than not
  // recording at all for the save-failure investigations this exists for.
  it("draws the authoring sample once per session, not per event", async () => {
    const random = vi.spyOn(Math, "random");
    // A second draw, if one happened, would fall outside the rate.
    random.mockReturnValueOnce(0).mockReturnValue(0.99);

    trackAnalyticsEvent("macro_create_started", {
      feature_area: "macro",
      surface: "editor",
      macro_type: "sequence",
      entry_point: "page_editor",
    });
    await vi.waitFor(() => {
      expect(mixpanel.start_session_recording).toHaveBeenCalled();
    });

    trackAnalyticsEvent("macro_edit_started", {
      feature_area: "macro",
      surface: "editor",
      macro_type: "mermaid",
      entry_point: "macro_toolbar",
    });
    await vi.waitFor(() => {
      expect(mixpanel.track).toHaveBeenCalledWith(
        "macro_edit_started",
        expect.objectContaining({ session_replay_source: "authoring" })
      );
    });

    expect(random).toHaveBeenCalledOnce();
  });

  it("sends an authoring start event when optional demo-page enrichment stalls", async () => {
    // Pin the authoring sample so this asserts the stall handling, not the draw.
    vi.spyOn(Math, "random").mockReturnValue(0);
    vi.useFakeTimers();
    try {
      vi.mocked(forgeGlobal).forgeContext = {
        localId: "macro-abc",
        environmentType: "production",
        extension: { content: { id: "page-789" } },
      } as any;
      vi.mocked(getCurrentPageMarkers).mockImplementation(
        () => new Promise<{ demo: boolean; sample: boolean }>(() => {}),
      );

      const tracking = _awaitableTrackAnalyticsEvent("macro_edit_started", {
        feature_area: "macro",
        surface: "editor",
        macro_type: "sequence",
        entry_point: "macro_toolbar",
      });

      await vi.advanceTimersByTimeAsync(750);
      await tracking;

      expect(mixpanel.track).toHaveBeenCalledWith(
        "macro_edit_started",
        expect.objectContaining({
          session_replay_source: "authoring",
          session_replay_percent: 100,
        }),
      );
      const [, properties] = vi.mocked(mixpanel.track).mock.calls.at(-1)!;
      expect(properties).not.toHaveProperty("is_demo_page");
      expect(properties).not.toHaveProperty("is_sample_page");
    } finally {
      vi.useRealTimers();
    }
  });

  it.each(["macro_viewed", "macro_create_succeeded", "macro_save_succeeded"] as const)(
    "marks %s on the sample page with is_sample_page",
    async (eventName) => {
      vi.mocked(getCurrentPageMarkers).mockResolvedValue({ demo: false, sample: true });
      await _awaitableTrackAnalyticsEvent(eventName, { feature_area: "macro", surface: "viewer", macro_type: "sequence" } as any);
      const [, properties] = vi.mocked(mixpanel.track).mock.calls.at(-1)!;
      expect(properties).toMatchObject({ is_sample_page: true });
      expect(properties).not.toHaveProperty("is_demo_page");
    },
  );

  it("adds no sample-page property off the sample page or on non-macro events", async () => {
    vi.mocked(getCurrentPageMarkers).mockResolvedValue({ demo: true, sample: false });
    await _awaitableTrackAnalyticsEvent("macro_viewed", { feature_area: "macro", surface: "viewer", macro_type: "sequence" } as any);
    let [, properties] = vi.mocked(mixpanel.track).mock.calls.at(-1)!;
    expect(properties).toMatchObject({ is_demo_page: true });
    expect(properties).not.toHaveProperty("is_sample_page");

    vi.mocked(getCurrentPageMarkers).mockResolvedValue({ demo: false, sample: true });
    await _awaitableTrackAnalyticsEvent("sample_page_viewed", { feature_area: "sample_page", surface: "viewer", page_id: "p" } as any);
    [, properties] = vi.mocked(mixpanel.track).mock.calls.at(-1)!;
    expect(properties).not.toHaveProperty("is_sample_page");
  });

  it("still sends the authoring event when replay startup throws", async () => {
    // The throw path only exists inside the sample.
    vi.spyOn(Math, "random").mockReturnValue(0);
    vi.mocked(mixpanel.start_session_recording).mockImplementationOnce(() => {
      throw new Error("recorder unavailable");
    });

    trackAnalyticsEvent("macro_create_started", {
      feature_area: "macro",
      surface: "editor",
      macro_type: "graph",
      entry_point: "page_editor",
    });

    await vi.waitFor(() => {
      expect(mixpanel.track).toHaveBeenCalledWith(
        "macro_create_started",
        expect.objectContaining({
          session_replay_start_call_outcome: "threw",
        })
      );
    });
    const [, properties] = vi.mocked(mixpanel.track).mock.calls[0];
    expect(properties).not.toHaveProperty("session_replay_source", "authoring");
    expect(properties).not.toHaveProperty("session_replay_percent", 100);
    expect(mixpanel.register).toHaveBeenLastCalledWith({
      session_replay_percent: 0,
      session_replay_source: "off",
    });
  });

  // Registered ahead of implementation (catalog.ts's "Planned ahead of
  // implementation" block, 2026-07-09) for Tracks F/G/C — no production call
  // site exists yet. These smoke-test that the catalog.ts name + types.ts
  // property additions actually compile against AnalyticsProperties and are
  // accepted by the tracker at runtime, so the contract Track F/G/C build
  // against is verified now rather than discovered broken later.
  describe("planned agent_link_* events (F/G/C — no call site yet)", () => {
    it("accepts agent_link_first_feedback with ms_since_op_received", async () => {
      await _awaitableTrackAnalyticsEvent("agent_link_first_feedback", {
        feature_area: "agent_link",
        surface: "fullscreen",
        macro_type: "sequence",
        ms_since_op_received: 120,
      });
      expect(mixpanel.track).toHaveBeenCalledWith(
        "agent_link_first_feedback",
        expect.objectContaining({ macro_type: "sequence", ms_since_op_received: 120 })
      );
    });

    it("accepts agent_link_render_completed with render_ms/total_ms/render_outcome", async () => {
      await _awaitableTrackAnalyticsEvent("agent_link_render_completed", {
        feature_area: "agent_link",
        surface: "fullscreen",
        macro_type: "mermaid",
        render_ms: 80,
        total_ms: 950,
        render_outcome: "rendered",
      });
      expect(mixpanel.track).toHaveBeenCalledWith(
        "agent_link_render_completed",
        expect.objectContaining({ render_ms: 80, total_ms: 950, render_outcome: "rendered" })
      );
    });

    it("accepts agent_link_session_suspended with reason", async () => {
      await _awaitableTrackAnalyticsEvent("agent_link_session_suspended", {
        feature_area: "agent_link",
        surface: "fullscreen",
        macro_type: "sequence",
        reason: "fullscreen_closed",
      });
      expect(mixpanel.track).toHaveBeenCalledWith(
        "agent_link_session_suspended",
        expect.objectContaining({ reason: "fullscreen_closed" })
      );
    });

    it("accepts agent_link_session_resumed with reason + resume_latency_ms", async () => {
      await _awaitableTrackAnalyticsEvent("agent_link_session_resumed", {
        feature_area: "agent_link",
        surface: "fullscreen",
        macro_type: "sequence",
        reason: "fullscreen_closed",
        resume_latency_ms: 4200,
      });
      expect(mixpanel.track).toHaveBeenCalledWith(
        "agent_link_session_resumed",
        expect.objectContaining({ reason: "fullscreen_closed", resume_latency_ms: 4200 })
      );
    });

    // #314 events-first commit: registered ahead of the FSM/composable fix so
    // the fix's trackAnalyticsEvent call site (useAgentLinkSession.ts's
    // handleExpired()) is built against a reviewed name/property contract.
    it("accepts agent_link_session_expired with had_agent_connected/session_duration_ms/edits_count", async () => {
      await _awaitableTrackAnalyticsEvent("agent_link_session_expired", {
        feature_area: "agent_link",
        surface: "fullscreen",
        macro_type: "sequence",
        had_agent_connected: true,
        session_duration_ms: 600000,
        edits_count: 3,
      });
      expect(mixpanel.track).toHaveBeenCalledWith(
        "agent_link_session_expired",
        expect.objectContaining({
          had_agent_connected: true,
          session_duration_ms: 600000,
          edits_count: 3,
        })
      );
    });
  });

  // A caller that navigates immediately after tracking (the load-failed
  // panel's "Try again" reloads the iframe) loses a plain XHR-transported
  // event: production emitted 1 load_failed_retry_resolved and 0
  // load_failed_retry_clicked on 2026-08-23, because the reload aborted the
  // in-flight request. sendBeacon is the transport that survives unload.
  describe("trackAnalyticsEventBeforeUnload", () => {
    it("bypasses batching and sends immediately with the sendBeacon transport", async () => {
      await trackAnalyticsEventBeforeUnload("load_failed_retry_clicked", {
        feature_area: "macro",
        surface: "viewer",
        retry_attempt: 1,
      });

      expect(mixpanel.track).toHaveBeenCalledWith(
        "load_failed_retry_clicked",
        expect.objectContaining({ retry_attempt: 1 }),
        { transport: "sendBeacon", send_immediately: true }
      );
    });

    it("resolves only after the event has been handed to mixpanel", async () => {
      const order: string[] = [];
      vi.mocked(mixpanel.track).mockImplementation(() => {
        order.push("track");
      });

      await trackAnalyticsEventBeforeUnload("load_failed_retry_clicked", {
        feature_area: "macro",
        surface: "viewer",
      });
      order.push("await-resolved");

      expect(order).toEqual(["track", "await-resolved"]);
    });

    it("does not throw when mixpanel.track throws", async () => {
      vi.mocked(mixpanel.track).mockImplementation(() => {
        throw new Error("mixpanel down");
      });

      await expect(
        trackAnalyticsEventBeforeUnload("load_failed_retry_clicked", {
          feature_area: "macro",
          surface: "viewer",
        })
      ).resolves.not.toThrow();
    });
  });

  // #112: diagram_sync_deferred, fired just before view.submit, never reached
  // Mixpanel on a create; the default batch queue (5 s flush) died with the
  // iframe.
  describe("trackBeforeCommit", () => {
    it("sends with the sendBeacon transport, unbatched", async () => {
      vi.mocked(mixpanel.track).mockReset();
      await trackBeforeCommit("diagram_sync_deferred", { feature_area: "macro", surface: "editor" });
      expect(mixpanel.track).toHaveBeenCalledWith(
        "diagram_sync_deferred",
        expect.any(Object),
        { transport: "sendBeacon", send_immediately: true }
      );
    });
  });

  it("keeps the default transport and batching for ordinary events", async () => {
    vi.mocked(mixpanel.track).mockReset();
    await _awaitableTrackAnalyticsEvent("upgrade_modal_shown", {
      feature_area: "upgrade",
      surface: "modal",
    });

    expect(mixpanel.track).toHaveBeenCalledWith(
      "upgrade_modal_shown",
      expect.any(Object)
    );
    expect(vi.mocked(mixpanel.track).mock.calls[0]).toHaveLength(2);
  });

  it("does not throw when mixpanel.track throws", async () => {
    vi.mocked(mixpanel.track).mockImplementation(() => {
      throw new Error("mixpanel down");
    });

    await expect(
      _awaitableTrackAnalyticsEvent("upgrade_modal_shown", {
        feature_area: "upgrade",
        surface: "modal",
      })
    ).resolves.not.toThrow();
  });
});

describe("trackAnalyticsEvent — Clarity replay super-properties", () => {
  // Tests here set a resolved value; restore the never-settling default so it
  // cannot reach later tests (clearAllMocks keeps implementations).
  afterEach(() => {
    vi.mocked(startClarityReplay).mockReset().mockImplementation(() => new Promise(() => {}));
  });
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    _resetForTesting();
    // @ts-ignore
    window.globals = mockGlobals;
    vi.mocked(forgeGlobal).isForge = true;
    vi.mocked(forgeGlobal).forgeContext = { localId: "macro-abc" } as any;
    vi.mocked(getSessionReplayConfig).mockResolvedValue({ percent: 0, source: "off" } as any);
  });

  it.each([
    [{ outcome: "started", sessionId: "s1" }, { clarity_replay_outcome: "started", clarity_session_id: "s1" }],
    [{ outcome: "skipped_geo" }, { clarity_replay_outcome: "skipped_geo" }],
  ])("registers %j as %j", async (result, expected) => {
    vi.mocked(startClarityReplay).mockResolvedValue(result as any);
    await _awaitableTrackAnalyticsEvent("macro_viewed", { feature_area: "macro", surface: "viewer" });
    await vi.waitFor(() => expect(mixpanel.register).toHaveBeenCalledWith(expected, { persistent: false }));
  });

  it("reports the run a host asked for, not the earlier skipped_surface answer", async () => {
    // First call (init) resolves skipped_surface; by the time it settles the
    // banner has asked for its surface, so the re-read returns that run.
    vi.mocked(startClarityReplay)
      .mockResolvedValueOnce({ outcome: "skipped_surface" } as any)
      .mockResolvedValue({ outcome: "started", sessionId: "s2" } as any);
    await _awaitableTrackAnalyticsEvent("insert_hint_shown", { feature_area: "insert_hint", surface: "page_banner" } as any);
    await vi.waitFor(() =>
      expect(mixpanel.register).toHaveBeenCalledWith({ clarity_replay_outcome: "started", clarity_session_id: "s2" }, { persistent: false }),
    );
    expect(mixpanel.register).not.toHaveBeenCalledWith({ clarity_replay_outcome: "skipped_surface" }, { persistent: false });
  });

  it("registers the player link of a started recording", async () => {
    const url = "https://clarity.microsoft.com/player/zg2ym7yzjh/u1/s9/";
    vi.mocked(startClarityReplay).mockResolvedValue({ outcome: "started", sessionId: "s9", replayUrl: url } as any);
    await _awaitableTrackAnalyticsEvent("macro_viewed", { feature_area: "macro", surface: "viewer" });
    await vi.waitFor(() =>
      expect(mixpanel.register).toHaveBeenCalledWith({
        clarity_replay_outcome: "started",
        clarity_session_id: "s9",
        clarity_replay_url: url,
      }, { persistent: false }),
    );
  });

  it("drops a recording id left by another iframe when this one does not record", async () => {
    // Super-properties persist per origin, so a skipped iframe would otherwise
    // carry the editor's earlier session id.
    vi.mocked(startClarityReplay).mockResolvedValue({ outcome: "skipped_surface" } as any);
    await _awaitableTrackAnalyticsEvent("macro_viewed", { feature_area: "macro", surface: "viewer" });
    await vi.waitFor(() => expect(mixpanel.unregister).toHaveBeenCalledWith("clarity_session_id"));
    expect(mixpanel.unregister).toHaveBeenCalledWith("clarity_replay_url");
    expect(mixpanel.unregister).toHaveBeenCalledWith("clarity_replay_outcome");
  });

  it("startClarityReplayFor asks for the surface and registers its outcome", async () => {
    vi.mocked(startClarityReplay).mockResolvedValue({ outcome: "started", sessionId: "s3" } as any);
    startClarityReplayFor("insert_hint");
    await vi.waitFor(() =>
      expect(mixpanel.register).toHaveBeenCalledWith({ clarity_replay_outcome: "started", clarity_session_id: "s3" }, { persistent: false }),
    );
    expect(startClarityReplay).toHaveBeenCalledWith({ surface: "insert_hint" });
  });
});

// Test builds ship the production Mixpanel token, so outside production the
// browser stays silent unless a test run opts in (browserAnalyticsGate.ts).
describe("trackAnalyticsEvent — non-production Forge environments", () => {
  const original = forgeGlobal.forgeContext;
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    _resetForTesting();
    // @ts-ignore
    window.globals = mockGlobals;
    vi.mocked(getSessionReplayConfig).mockResolvedValue({ percent: 0, source: "off" } as never);
    vi.mocked(getCurrentPageMarkers).mockResolvedValue({ demo: false, sample: false } as never);
  });
  afterEach(() => { (forgeGlobal as any).forgeContext = original; localStorage.clear(); });

  const inEnvironment = (environmentType: string | undefined) => {
    (forgeGlobal as any).forgeContext = { localId: "macro-abc", environmentType };
  };

  it.each(["STAGING", "DEVELOPMENT"])("neither initializes nor sends in %s", async (environmentType) => {
    inEnvironment(environmentType);
    await _awaitableTrackAnalyticsEvent("macro_viewed", viewerEventProperties);
    await registerAnalyticsSuperProperties({ feedback_token: "t" });
    expect(mixpanel.init).not.toHaveBeenCalled();
    expect(mixpanel.track).not.toHaveBeenCalled();
  });

  it.each(["PRODUCTION", undefined])("sends when the environment is %s", async (environmentType) => {
    inEnvironment(environmentType);
    await _awaitableTrackAnalyticsEvent("macro_viewed", viewerEventProperties);
    expect(mixpanel.track).toHaveBeenCalledWith("macro_viewed", expect.any(Object));
  });

  it("sends in staging when a test run opted in", async () => {
    inEnvironment("STAGING");
    localStorage.setItem("zenuml.analyticsInNonProduction", "on");
    await _awaitableTrackAnalyticsEvent("macro_viewed", viewerEventProperties);
    expect(mixpanel.track).toHaveBeenCalledWith("macro_viewed", expect.any(Object));
  });
});
