// src/utils/analytics/trackAnalyticsEvent.ts

import mixpanel, { MIXPANEL_RECORDER_SRC } from "./mixpanelClient";
import { isBrowserAnalyticsMuted } from "./browserAnalyticsGate";
import {
  getClientDomain,
  getSpaceKey,
} from "@/utils/ContextParameters/ContextParameters";
import forgeGlobal from "@/model/globals/forgeGlobal";
import type { AnalyticsEventName, SessionReplayEventSource } from "./catalog";
import type { AnalyticsProperties } from "./types";
import type { SpaceAdmin } from "@/model/SpaceAdmin";
import { getCurrentPageMarkers } from "./demoPageStatus";
import { getSessionReplayConfig } from "./sessionReplayFlags";
import { startClarityReplay, type ClarityReplayResult, type ClarityReplaySurface } from "./clarityReplay";
import { decideSample, isStoppedInPreviewBuild } from "./eventSampling";
import { roundSampleRate } from "@/lib/decemberEmergencySampling.js";
import { normalizeProductType } from "./productType";
import { currentAppPageArm } from "@/utils/appPageArm";
import {
  isNovemberReplayBudgetActive,
  isOctoberReplayBudgetActive,
} from "./octoberReplayBudget";
import { resolveEffectiveCustomContentId } from "@/utils/effectiveCustomContentId";
import { withDeadline } from "@/lib/withTimeout";

// Singleton init promise: the first tracked event per iframe resolves the
// session-replay flag (one Forge bridge round-trip) and inits Mixpanel;
// concurrent early events all await the same promise instead of racing into a
// second init.
let _initPromise: Promise<void> | null = null;
let _identified = false;

type ExplicitReplayProperties = Pick<
  AnalyticsProperties,
  | "session_replay_source"
  | "session_replay_percent"
  | "session_replay_start_call_outcome"
>;

// `is_demo_page` is useful segmentation, but it is never allowed to hold an
// analytics event hostage. In particular, an editor iframe can be torn down
// soon after it opens; if the optional page-property request stalls, losing
// `macro_*_started` also loses the replay-to-event join for that session.
const DEMO_PAGE_TELEMETRY_TIMEOUT_MS = 750;
const DEMO_PAGE_TELEMETRY_TIMED_OUT = Symbol("demo_page_telemetry_timed_out");

// Upper bound on how long the FIRST event of an iframe waits for the Forge
// feature-flag download (getSessionReplayConfig -> FeatureFlags.initialize, a
// bare bridge postMessage round trip that @forge/bridge never times out). That
// flag only chooses the replay sampling rate, so a late answer must never cost
// the iframe its events (#707: a hung call left the memoised init promise
// pending forever, so mixpanel.init never ran and every event was dropped
// silently). 3s sits well above the normal bridge round trip (tens to a few
// hundred ms) so ordinary iframes keep their flag-driven replay, and well below
// the point where an iframe is likely to be torn down.
export const SESSION_REPLAY_CONFIG_TIMEOUT_MS = 3000;
// The app's own page (Apps menu) and the admin Get Started page wait less:
// their first events are the A/B test's denominator, sent in the first second
// of a visit, and a visitor who leaves for Plan and usage within 3 s used to
// take them along (2026-12-20). A late flag only costs that iframe its replay.
export const APP_PAGE_REPLAY_CONFIG_TIMEOUT_MS = 500;
const SESSION_REPLAY_CONFIG_TIMED_OUT = Symbol("session_replay_config_timed_out");
const REPLAY_OFF = { percent: 0, source: "off" as const };
// Distinct from REPLAY_OFF so session_replay_source separates "the flag said
// off" from "the flag wait was cut short" (#707).
const REPLAY_TIMEOUT = { percent: 0, source: "timeout" as const };

// Resolve the replay config with a bounded wait. Never rejects and never
// hangs: a throw falls back to replay off (source 'off') and a timeout to replay off
// with source 'timeout', and the timer is
// cleared on every path. If the real answer arrives after the timeout it is
// ignored (no re-init), so replay for that iframe stays off.
async function _resolveSessionReplayConfig(timeoutMs: number = SESSION_REPLAY_CONFIG_TIMEOUT_MS): Promise<{
  config: Awaited<ReturnType<typeof getSessionReplayConfig>>;
  timedOut: boolean;
}> {
  try {
    const config = await withDeadline(
      getSessionReplayConfig(),
      timeoutMs,
      SESSION_REPLAY_CONFIG_TIMED_OUT,
    );
    if (config === SESSION_REPLAY_CONFIG_TIMED_OUT) {
      return { config: REPLAY_TIMEOUT, timedOut: true };
    }
    return { config, timedOut: false };
  } catch (error) {
    console.debug("[session-replay] off: config lookup threw", error);
    return { config: REPLAY_OFF, timedOut: false };
  }
}

// Share of authoring sessions that record. Authoring replay used to be forced
// on every create/edit; measured over the 30 days to 2026-09-07 that was 13,905
// of 17,743 distinct replays — 78% of a 20,000/month quota consumed by one
// policy, which exhausted the quota before month end and left the last week of
// each month with no recordings at all.
//
// The rate is derived, not picked: the flag-driven viewer baseline is ~3,838
// replays/month and the fullscreen surface adds ~4,108, so ~7,946 are spoken
// for. Half of authoring (~6,950) brings the month to ~14,900 — about 500/day
// against a 667/day ceiling, leaving a quarter of the quota as headroom for
// growth and for targeted inspections.
//
// Not a Forge flag: Lite is at its 10-flag cap, and the cohort system buckets
// by install/account rather than by session, which is the wrong axis for this.
// Re-derive from the same two numbers if the quota or the fullscreen volume
// changes.
const AUTHORING_REPLAY_RATE = 0.5;
const OCTOBER_AUTHORING_REPLAY_RATE = 0.01;

// November 2026 replay budget (2026-11-01 up to but not including 2026-12-01
// UTC). The 20,000/month quota stood at 13,198 on 2026-11-12, with ~1,400-1,900
// replays per weekday; month-to-date attribution was authoring 3,604 and
// fullscreen 1,734 distinct replays. Both rates drop until the month ends, then
// the normal rates (0.5 and 100%) return on their own.
const NOVEMBER_AUTHORING_REPLAY_RATE = 0.05;
const NOVEMBER_FULLSCREEN_REPLAY_RATE = 0.1;

// Draw once per iframe, not per event. Eligibility is stable while the same
// rate applies. At the UTC budget boundary, compare the saved draw with the
// new rate; this can change whether a later authoring event requests a start.
// We never stop an already-running recording at that boundary.
let _authoringReplayDraw: number | null = null;

// Set once a first_authoring recording has started in this iframe. Later
// authoring events must then neither report skipped_sampled (95% of first
// sessions would read as "no replay") nor re-register `authoring` (5% would be
// relabelled), or the first_authoring source could not be measured.
let _firstAuthoringReplayStarted = false;

function _shouldRecordAuthoring(): boolean {
  if (_authoringReplayDraw === null) {
    _authoringReplayDraw = Math.random();
  }
  const rate = isOctoberReplayBudgetActive()
    ? OCTOBER_AUTHORING_REPLAY_RATE
    : isNovemberReplayBudgetActive()
    ? NOVEMBER_AUTHORING_REPLAY_RATE
    : AUTHORING_REPLAY_RATE;
  return _authoringReplayDraw < rate;
}

// Fullscreen records every iframe, except during the November 2026 budget
// window, when one random draw at init keeps NOVEMBER_FULLSCREEN_REPLAY_RATE.
// A separate draw from the authoring one: the two decisions are independent.
function _fullscreenReplayConfig() {
  if (
    isNovemberReplayBudgetActive() &&
    Math.random() >= NOVEMBER_FULLSCREEN_REPLAY_RATE
  ) {
    return { percent: 0, source: "off" as const };
  }
  return { percent: 100, source: "fullscreen" as const };
}

// Events that start a recording themselves, whatever the baseline cohort decided.
//
// `license_notice_shown`: the Full "No active license" notice (gated by the
// `no-license-notice-enabled` Forge flag) and the Lite site-policy notice (per
// site enforcement policy). It records at most once per browser per site per UTC
// day, not per notice (_claimLicenseNoticeReplayOfDay below), and only for
// LICENSE_NOTICE_REPLAY_RATE of those days. Hardcoded rather than a new Forge
// flag: the notice gates already scope who sees it.
const FORCED_REPLAY_SOURCES: Partial<
  Record<AnalyticsEventName, SessionReplayEventSource>
> = {
  feedback_report_opened: "feedback",
  license_notice_shown: "license_notice",
  title_draft_preview_mounted: "title_draft_preview",
};

// The license notice forces at most one replay per browser per site per UTC
// day. The notice is mounted in every macro iframe, and each iframe has its own
// Mixpanel instance, so a per-event force meant one recording per diagram view.
// Only the first notice of the day can record.
//
// The day lives in localStorage, shared by every macro iframe of the app. Two
// iframes claiming at the same instant can both win; that errs toward one
// extra draw. A browser that cannot remember the day does not record:
// without the record every iframe would record again.
const LICENSE_NOTICE_REPLAY_DAY_KEY = "zenuml.licenseNoticeReplayDay";

// Share of those browser-site-days that record. There are enough recordings of
// the notice, so the replay budget goes to feedback and authoring instead. The
// draw happens once, after the day is claimed, so a day that loses stays without
// a forced license-notice replay however many macro iframes show the notice.
const LICENSE_NOTICE_REPLAY_RATE = 0.05;

function _claimLicenseNoticeReplayOfDay(): boolean {
  try {
    const key = `${LICENSE_NOTICE_REPLAY_DAY_KEY}:${getClientDomain() || "-"}`;
    const today = new Date(Date.now()).toISOString().slice(0, 10);
    if (window.localStorage.getItem(key) === today) return false;
    window.localStorage.setItem(key, today);
    return window.localStorage.getItem(key) === today;
  } catch {
    return false;
  }
}

// Forced by the event's properties rather than its name alone: the editor opens
// the template gallery by itself once per browser per site per diagram type, on
// the first empty new macro (autoOpenMarker.ts). A brand-new user's first
// editor session would otherwise have no replay 19 times in 20 (5% authoring
// sampling in November 2026). A manual gallery open must not force one.
// Bound: an estimated 663 auto-first-open events per 14 days fleet-wide (from
// 78 raw events sampled at 10%, so a rough figure), about 1.4k replays a month
// against the 20,000 a month replay quota.
function _forcedReplaySource(
  eventName: AnalyticsEventName,
  callerProps: Partial<AnalyticsProperties>
): SessionReplayEventSource | undefined {
  if (
    eventName === "editor_template_gallery_opened" &&
    callerProps.template_gallery_trigger === "auto_first_open"
  ) {
    return "first_authoring";
  }
  // The Lite licence-inactive macro notice (item 236) reuses
  // license_notice_shown but never forces a replay: it shows on every macro of
  // a site about to lose the app, and the forced-replay budget is for the
  // paywall and no-licence notices.
  if (
    eventName === "license_notice_shown" &&
    callerProps.license_notice_basis === "lite_licence_inactive"
  ) {
    return undefined;
  }
  return FORCED_REPLAY_SOURCES[eventName];
}

function _startExplicitReplay(
  eventName: AnalyticsEventName,
  callerProps: Partial<AnalyticsProperties> = {}
): Partial<ExplicitReplayProperties> {
  const forcedSource = _forcedReplaySource(eventName, callerProps);
  if (forcedSource) {
    if (forcedSource === "license_notice") {
      if (!_claimLicenseNoticeReplayOfDay()) {
        return { session_replay_start_call_outcome: "skipped_daily_cap" };
      }
      if (Math.random() >= LICENSE_NOTICE_REPLAY_RATE) {
        return { session_replay_start_call_outcome: "skipped_sampled" };
      }
    }
    try {
      mixpanel.start_session_recording();
      const replayProperties: ExplicitReplayProperties = {
        session_replay_source: forcedSource,
        session_replay_percent: 100,
        session_replay_start_call_outcome: "returned",
      };
      mixpanel.register({
        session_replay_percent: replayProperties.session_replay_percent,
        session_replay_source: replayProperties.session_replay_source,
      });
      if (forcedSource === "first_authoring") {
        _firstAuthoringReplayStarted = true;
      }
      return replayProperties;
    } catch (error) {
      console.error(
        `[session-replay] ${forcedSource} start call threw`,
        error instanceof Error ? error.name : "unknown"
      );
      return { session_replay_start_call_outcome: "threw" };
    }
  }

  if (
    eventName !== "macro_create_started" &&
    eventName !== "macro_edit_started"
  ) {
    return {};
  }

  if (_firstAuthoringReplayStarted) {
    return {
      session_replay_source: "first_authoring",
      session_replay_percent: 100,
      session_replay_start_call_outcome: "returned",
    };
  }

  // Outside the sample: leave the Forge-flag cohort's decision untouched. Not
  // re-registering matters as much as not starting — stamping `authoring` here
  // would misattribute a flag-driven recording to this policy and corrupt the
  // measurement the rate is tuned from.
  if (!_shouldRecordAuthoring()) {
    return { session_replay_start_call_outcome: "skipped_sampled" };
  }

  try {
    // Authoring replay is an explicit product policy, independent of the
    // baseline Forge-flag cohort resolved by _initMixpanel. The SDK call is
    // idempotent when baseline sampling already started a recording.
    mixpanel.start_session_recording();
    const replayProperties: ExplicitReplayProperties = {
      session_replay_source: "authoring",
      session_replay_percent: 100,
      session_replay_start_call_outcome: "returned",
    };
    mixpanel.register({
      session_replay_percent: replayProperties.session_replay_percent,
      session_replay_source: replayProperties.session_replay_source,
    });
    return replayProperties;
  } catch (error) {
    console.error(
      "[session-replay] authoring start call threw",
      error instanceof Error ? error.name : "unknown"
    );
    return { session_replay_start_call_outcome: "threw" };
  }
}

// mixpanel-browser sends its queued batch with sendBeacon when the document
// turns hidden, and on `pagehide` only when the page goes into the back/forward
// cache (ev.persisted). A Forge iframe that Confluence removes (the user opens
// another page or app) can unload without either, and its last ~5 s of queued
// events stayed in localStorage until that iframe origin loaded again. Flush on
// every pagehide too. Best-effort: the batcher is internal API, so any shape
// change makes this a no-op rather than an error.
let _pageHideFlushInstalled = false;
function _flushQueueOnPageHide(): void {
  if (_pageHideFlushInstalled || typeof window === "undefined") return;
  _pageHideFlushInstalled = true;
  const flush = () => {
    try {
      (mixpanel as any).request_batchers?.events?.flush?.({ unloading: true });
    } catch {
      // telemetry only
    }
  };
  window.addEventListener("pagehide", flush);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flush();
  });
}

const _isMuted = () => isBrowserAnalyticsMuted(forgeGlobal.forgeContext?.environmentType);

function _initMixpanel(): Promise<void> {
  // No init, so no session recording either. Not memoized: the Forge context
  // may still be resolving.
  if (_isMuted()) return Promise.resolve();
  if (!_initPromise) {
    const startedAt = performance.now();
    _initPromise = (async () => {
      // The page-banner iframe is short-lived and has no macro context — session
      // replay there adds noise without value, so it never records and we skip
      // the flag fetch entirely. During the October 2026 UTC budget window,
      // every iframe's automatic baseline is off before any override or Forge
      // flag is considered. Outside that window, other iframe rates come from
      // the overrides below or the Forge Developer Console.
      //
      // The Plan-and-usage page is the opposite override: it's a brand-new,
      // low-traffic funnel (paywall banner -> usage -> Request Full) we want
      // fully observed while it's new, and per-page targeting isn't something
      // the Forge-flag cohort system supports (it buckets by install/account,
      // not by moduleKey) — so this is hardcoded here rather than attempted as
      // a flag. Revisit (drop back to the flag-driven rate) once the funnel has
      // enough real traffic that 100% capture stops being worth the review cost.
      //
      // The fullscreen modal is the third override, and the only one that is
      // not a moduleKey: it loads the same macro resource as the inline
      // viewer, and is told apart by the modal context forgeIndex.ts passes to
      // openModal. It records at 100% because it is the deliberate-intent
      // viewer surface — a user who opened fullscreen is working on ONE
      // diagram, so the session is worth watching end to end, where an inline
      // render is usually incidental to reading a page. Like the plan-usage
      // page, per-surface targeting is not something the Forge-flag cohort
      // system can express (it buckets by install/account), so this is
      // hardcoded rather than attempted as a flag.
      //
      // Cost, measured 2026-09-07: ~4.1k fullscreen opens/month across all
      // variants (3.4k of them Lite), against ~17.7k distinct replays in the
      // trailing 30 days — roughly a 23% increase in recorded sessions.
      // Revisit if the replay quota becomes the binding constraint. It did:
      // during the November 2026 budget window fullscreen records 10% of
      // iframes (one draw at init), and 100% again from 2026-12-01 UTC.
      const forgeContext = forgeGlobal.forgeContext as any;
      const moduleKey = forgeContext?.moduleKey;
      const isPageBanner = moduleKey === "zenuml-page-banner";
      const isGallery = import.meta.env.PRODUCT_TYPE === "lite" && moduleKey === "zenuml-diagram-gallery-page";
      const isWelcomeModal = import.meta.env.PRODUCT_TYPE === "lite" && forgeContext?.extension?.modal?.macroMode === "lite-welcome";
      const isPlanUsagePage = moduleKey === "zenuml-plan-usage-page";
      const isFullscreen =
        forgeContext?.extension?.modal?.macroMode === "fullscreen";
      const isTitleDraftPreview =
        forgeContext?.extension?.modal?.macroMode === "title-draft";
      const isFeedbackDialog =
        forgeContext?.extension?.modal?.macroMode === "feedback";
      const extensionType = forgeContext?.extension?.type;
      const isAppPage =
        (extensionType === "confluence:globalPage" && !isPlanUsagePage) ||
        extensionType === "confluence:globalSettings";
      const replayTimeoutMs = isAppPage ? APP_PAGE_REPLAY_CONFIG_TIMEOUT_MS : SESSION_REPLAY_CONFIG_TIMEOUT_MS;
      let replayConfigTimedOut = false;
      // NOTE (#707): this short-circuit runs before _resolveSessionReplayConfig,
      // so the bounded flag wait below is inactive while the October budget
      // branch is taken. It has been live since 2026-11-01 UTC for ordinary
      // viewer iframes; fullscreen and the other overrides never wait on it.
      // A title draft is a deliberate preview in its own iframe. Initialize
      // there immediately at 100%, without delaying for the baseline flag.
      // The feedback dialog is likewise a deliberate, short-lived modal iframe;
      // record it at 100% without waiting on the flag (same placement).
      const { percent, source } = isTitleDraftPreview
        ? { percent: 100, source: "title_draft_preview" as const }
        : isFeedbackDialog
        ? { percent: 100, source: "feedback_dialog" as const }
        : isOctoberReplayBudgetActive()
        ? { percent: 0, source: "off" as const }
        : isPageBanner || isGallery || isWelcomeModal
        ? { percent: 0, source: "off" as const }
        : isPlanUsagePage
        ? { percent: 100, source: "plan_usage_page" as const }
        : isFullscreen
        ? _fullscreenReplayConfig()
        : await _resolveSessionReplayConfig(replayTimeoutMs).then((resolved) => {
            replayConfigTimedOut = resolved.timedOut;
            return resolved.config;
          });

      mixpanel.init(import.meta.env.VITE_MIXPANEL_TOKEN, {
        debug: true,
        track_pageview: false,
        autocapture: false,
        persistence: "localStorage",
        ignore_dnt: true,
        // SDK enrichment runs after track(), including on native banner close.
        hooks: import.meta.env.PRODUCT_TYPE === "lite" ? {
          before_send_events(payload) {
            if (payload.event.startsWith('welcome_')) {
              for (const key of Object.keys(payload.properties)) {
                if (/^\$(current_url|(?:initial_)?referr(?:er|ing_domain)|pathname|host)$/.test(key)) {
                  delete payload.properties[key];
                }
              }
            }
            return payload;
          },
        } : {},
        record_sessions_percent: percent,
        // Replay console + network telemetry. Console is the SDK default (kept
        // explicit; see docs/superpowers/specs/2026-08-21-authoring-session-replay-design.md
        // for the accepted trade-off). Network capture needs mixpanel-browser
        // >= 2.76 (added 2026-03-18; this repo was on 2.73 until 2026-09-11), so
        // replays recorded before that upgrade have an empty Network tab. The
        // plugin defaults record URL, method, status and timing only — no
        // headers, no bodies — so diagram content never enters the recording.
        record_console: true,
        record_network: true,
        // Load the replay recorder from our bundle, and only when a recording
        // starts (see mixpanelClient.ts).
        recorder_src: MIXPANEL_RECORDER_SRC,
      });
      // Remove replay fields persisted by earlier builds before the first event.
      mixpanel.unregister("clarity_replay_outcome");
      mixpanel.unregister("clarity_session_id");
      mixpanel.unregister("clarity_replay_url");
      mixpanel.register({ analytics_init_ms: performance.now() - startedAt });
      _flushQueueOnPageHide();
      // Stamp every event with the resolved rate + why, so the throttle and
      // targeting can be confirmed live in Mixpanel.
      mixpanel.register({
        session_replay_percent: percent,
        session_replay_source: source,
      });
      // Clarity replay (editor + fullscreen, variant- and geo-gated). Not awaited:
      // its geo check must not delay Mixpanel. Events sent before it
      // settles carry no clarity_* property.
      // Re-read after it settles: a host may have asked for a surface
      // meanwhile (startClarityReplayFor), and its run is the one to report.
      void startClarityReplay()
        .then(() => startClarityReplay())
        .then(_registerClarityOutcome);
      if (replayConfigTimedOut) {
        // Fired after init so it actually leaves; not awaited because it
        // awaits this very promise.
        void _awaitableTrackAnalyticsEvent("analytics_init_degraded", {
          feature_area: "system",
          surface: "iframe_bootstrap",
          module_key: moduleKey,
          reason: "session_replay_config_timeout",
          timeout_ms: replayTimeoutMs,
        });
      }
    })();
  }
  return _initPromise;
}

// A single constant shared by EVERY user, returned whenever the Forge context
// has not resolved yet. It must never reach mixpanel.identify() — see _identify.
const UNKNOWN_USER_ACCOUNT_ID = "unknown_user_account_id";

// SWR account-id cache. Same discipline as the cohort marker
// (utils/cohorts/userCohorts.ts): a localStorage marker written by whichever
// iframe has a resolved Forge context and read synchronously by the next one,
// **scoped by clientDomain** so one tenant can never inherit another's id.
//
// Why: the anonymous fallback in _identify only merges an iframe's early events
// AFTER the context resolves. The cache removes the gap entirely — the very
// first event of every subsequent iframe is attributed immediately, with no
// wait and no dependence on Mixpanel's ID-merge mode.
//
// Residual risk, accepted: two Atlassian accounts sharing one browser profile
// on the same site. The stale id would mis-attribute that iframe's first events
// until the real one resolves, at which point the cache is corrected. localStorage
// is per-browser ≈ per-user (the same assumption userCohorts.ts already makes),
// and the alternative — staying anonymous — mis-attributes 100% of first events
// rather than a rare few.
function _accountIdCacheKey(): string {
  return `zenumlAccountId:${getClientDomain() || "unknown"}`;
}

function _readCachedAccountId(): string | undefined {
  try {
    return localStorage.getItem(_accountIdCacheKey()) || undefined;
  } catch {
    return undefined;
  }
}

function _cacheAccountId(id: string): void {
  try {
    if (localStorage.getItem(_accountIdCacheKey()) !== id) {
      localStorage.setItem(_accountIdCacheKey(), id);
    }
  } catch {
    /* private mode / storage disabled — degrade to the anonymous path */
  }
}

function _getCurrentUserAccountId(): string {
  const live =
    // @ts-ignore — globals set by Forge bridge at runtime
    window.globals?.apWrapper?.currentUser?.atlassianAccountId as
      | string
      | undefined;
  if (live) {
    // Write-through: also corrects a stale entry after an account switch.
    _cacheAccountId(live);
    return live;
  }
  return _readCachedAccountId() || UNKNOWN_USER_ACCOUNT_ID;
}

async function _getMacroUuid(): Promise<string> {
  if (forgeGlobal.isForge && forgeGlobal.forgeContext?.localId) {
    return forgeGlobal.forgeContext.localId;
  }
  try {
    // @ts-ignore
    const macroData = await window.globals?.apWrapper?.getMacroData();
    return macroData?.uuid || "unknown_macro_uuid";
  } catch {
    return "unknown_macro_uuid";
  }
}

function _identify(authoritativeId?: string) {
  if (_identified) return;
  const id = authoritativeId ?? _getCurrentUserAccountId();
  // Never identify as the placeholder. It is one constant shared by every user,
  // so identifying with it permanently pins the event to a single bogus profile
  // — the events cannot be merged into the real user later, because that id is
  // not an anonymous alias, it is a legitimate distinct_id belonging to no one.
  // Measured 2026-07-26 (30d): the loss is confined to events that fire before
  // the context resolves — ai_aide_route_accessed 100%, renderer_prefetch_*
  // 35-37%, legacy_content_property_load_failed 30% (fleet-wide only 0.06%,
  // because every high-volume event fires after resolution).
  //
  // Returning early leaves the event on Mixpanel's own per-device anonymous
  // distinct_id, which the later identify() merges into the real user. Chosen
  // over waiting for the context: a bounded wait would delay every first event
  // and lose it outright if the iframe unmounts first — a mis-attributed event
  // is bad, a missing one is worse.
  if (id === UNKNOWN_USER_ACCOUNT_ID) return;
  try {
    mixpanel.identify(id);
    _identified = true;
  } catch (e) {
    console.error("mixpanel.identify error", e);
  }
}

async function _getSpaceAdminTelemetry(
  eventName: AnalyticsEventName
): Promise<Pick<AnalyticsProperties, "space_admin_count">> {
  if (eventName !== "macro_viewed") {
    return {};
  }

  try {
    // @ts-ignore — globals set by Forge bridge at runtime
    const admins = await window.globals?.apWrapper?.getCurrentSpaceAdmins?.() as
      | SpaceAdmin[]
      | undefined;

    if (!admins) {
      return {};
    }

    return { space_admin_count: admins.length };
  } catch (e) {
    console.warn("[macro_viewed] failed to resolve space admins", e);
    return {};
  }
}

function _getContentIdentifiers(): {
  page_id: string | null;
  custom_content_id: string | null;
  attachment_name: string | null;
} {
  const extension = forgeGlobal.forgeContext?.extension as any;
  const pageId = extension?.content?.id ?? null;
  // The id the viewer actually loaded: config, then modal, then a pasted typed
  // deeplink. A macro placed by autoConvert has no config, so reading config and
  // modal alone left every event from it (macro_viewed included) with an empty
  // custom_content_id although the diagram rendered (#561).
  const customContentId =
    resolveEffectiveCustomContentId(forgeGlobal.forgeContext) ?? null;
  const attachmentName = customContentId ? `zenuml-${customContentId}.png` : null;
  return {
    page_id: pageId,
    custom_content_id: customContentId,
    attachment_name: attachmentName,
  };
}

// Enriches macro_* events with `is_demo_page: true` when the current macro
// lives on a Diagramly demo page, and `is_sample_page: true` when it lives on
// the sample page created at install (both tagged via page property). The
// lookup is one Confluence REST hit per page id, cached; later macro events on
// the same page reuse it.
async function _getDemoPageTelemetry(
  eventName: AnalyticsEventName
): Promise<Pick<AnalyticsProperties, "is_demo_page" | "is_sample_page">> {
  if (!eventName.startsWith("macro_")) {
    return {};
  }

  try {
    const markers = await withDeadline(
      getCurrentPageMarkers(),
      DEMO_PAGE_TELEMETRY_TIMEOUT_MS,
      DEMO_PAGE_TELEMETRY_TIMED_OUT,
    );
    if (markers === DEMO_PAGE_TELEMETRY_TIMED_OUT) {
      return {};
    }
    return {
      ...(markers.demo ? { is_demo_page: true } : {}),
      ...(markers.sample ? { is_sample_page: true } : {}),
    };
  } catch {
    return {};
  }
}

/**
 * Extra options handed straight to mixpanel.track for unload-safe delivery.
 */
interface TrackTransportOptions {
  transport: "sendBeacon";
  send_immediately: true;
}

// The app page A/B half of this site (utils/appPageExperiment.ts), on every
// Lite and Full event, so conversions that happen elsewhere (a macro created
// in the editor, a Bundle checkout) split by the half too. A pure function of
// the cloudId: no lookup, and the same on every iframe of the site.
function appPageArmProps(callerProps: AnalyticsProperties): Pick<AnalyticsProperties, "app_page_arm"> {
  if (callerProps.app_page_arm) return { app_page_arm: callerProps.app_page_arm };
  const product = normalizeProductType(import.meta.env.PRODUCT_TYPE);
  if (product !== "lite" && product !== "full") return {};
  const arm = currentAppPageArm();
  return arm ? { app_page_arm: arm } : {};
}

export async function _awaitableTrackAnalyticsEvent(
  eventName: AnalyticsEventName,
  callerProps: AnalyticsProperties,
  options?: TrackTransportOptions
): Promise<void> {
  try {
    // Volume sampling first: a dropped event must not pay the init cost — the
    // first tracked event per iframe otherwise triggers a Forge-bridge round
    // trip (session-replay flag) inside _initMixpanel.
    if (isStoppedInPreviewBuild(eventName) || _isMuted()) return;
    const sample = decideSample(eventName);
    if (!sample.keep) return;

    await _initMixpanel();
    const isWelcome = import.meta.env.PRODUCT_TYPE === "lite" && callerProps.feature_area === "lite_welcome";
    _identify(isWelcome ? callerProps.user_account_id : undefined);
    const explicitReplayProperties = _startExplicitReplay(
      eventName,
      callerProps
    );

    const contentIds = _getContentIdentifiers();

    // Final keep probability = emit-site stage (caller's sample_rate) x the
    // name-level stage, so a count always extrapolates as sum(1 / sample_rate).
    const callerRate = typeof callerProps.sample_rate === "number" ? callerProps.sample_rate : 1;
    const finalRate = roundSampleRate(callerRate * sample.rate);
    const enriched: Record<string, unknown> = {
      ...callerProps,
      ...(finalRate < 1 ? { sample_rate: finalRate } : {}),
      user_account_id:
        callerProps.user_account_id ?? _getCurrentUserAccountId(),
      client_domain:
        callerProps.client_domain ??
        getClientDomain() ??
        "unknown_atlassian_domain",
      confluence_space:
        callerProps.confluence_space ?? getSpaceKey() ?? "unknown_space",
      macro_uuid: callerProps.macro_uuid ?? (await _getMacroUuid()),
      product_type: callerProps.product_type ?? normalizeProductType(import.meta.env.PRODUCT_TYPE),
      ...appPageArmProps(callerProps),
      environment_type:
        callerProps.environment_type ??
        forgeGlobal.forgeContext?.environmentType ??
        "unknown_environment_type",
      app_version: callerProps.app_version ?? import.meta.env.VITE_APP_VERSION,
      app_commit: callerProps.app_commit ?? import.meta.env.VITE_APP_COMMIT,
      ...(!isWelcome ? {
        page_id: callerProps.page_id ?? contentIds.page_id,
        content_id: callerProps.content_id ?? contentIds.custom_content_id,
        custom_content_id: callerProps.custom_content_id ?? contentIds.custom_content_id,
        attachment_name: callerProps.attachment_name ?? contentIds.attachment_name,
      } : {}),
      ...(await _getSpaceAdminTelemetry(eventName)),
      ...(await _getDemoPageTelemetry(eventName)),
      ...explicitReplayProperties,
    };

    if (options) {
      mixpanel.track(eventName, enriched, options);
    } else {
      mixpanel.track(eventName, enriched);
    }
  } catch (e) {
    console.error("[analytics] trackAnalyticsEvent failed", e);
  }
}

function _registerClarityOutcome({ outcome, sessionId, replayUrl }: ClarityReplayResult): void {
  const iframeOnly = { persistent: false };
  if (!sessionId) mixpanel.unregister("clarity_session_id", iframeOnly);
  if (!replayUrl) mixpanel.unregister("clarity_replay_url", iframeOnly);
  mixpanel.register({
    clarity_replay_outcome: outcome,
    ...(sessionId ? { clarity_session_id: sessionId } : {}),
    ...(replayUrl ? { clarity_replay_url: replayUrl } : {}),
  }, iframeOnly);
}

/**
 * Asks for a Clarity recording of an iframe that is not recorded by default
 * (the insert hint or Lite welcome). Same flag and geo gates; never throws.
 */
export function startClarityReplayFor(surface: ClarityReplaySurface, signal?: AbortSignal): void {
  void startClarityReplay({ surface, signal })
    .then(async (result) => {
      if (_isMuted()) return;
      await _initMixpanel();
      _registerClarityOutcome(result);
    })
    .catch((e) => console.debug("[analytics] clarity replay registration failed", e));
}

export function trackAnalyticsEvent(
  eventName: AnalyticsEventName,
  properties: AnalyticsProperties
): void {
  void _awaitableTrackAnalyticsEvent(eventName, properties);
}

/**
 * For a caller that navigates away immediately after tracking — the load-failed
 * panel's "Try again" reloads the iframe on the next line. The default XHR
 * transport is aborted by that navigation, so the event never arrives:
 * production recorded 1 `load_failed_retry_resolved` and 0
 * `load_failed_retry_clicked` on 2026-08-23. sendBeacon is queued by the
 * browser and survives unload. Mixpanel still batches beacon events unless
 * send_immediately bypasses its queue, so both options are required here.
 *
 * Await it: the enrichment itself is async (Mixpanel init, macro uuid, space
 * telemetry), so firing and navigating would lose the event before it ever
 * reaches the transport.
 */
export async function trackAnalyticsEventBeforeUnload(
  eventName: AnalyticsEventName,
  properties: AnalyticsProperties
): Promise<void> {
  await _awaitableTrackAnalyticsEvent(eventName, properties, {
    transport: "sendBeacon",
    send_immediately: true,
  });
}

/**
 * For an event tracked right before view.submit / view.close: the commit can
 * destroy the iframe at once, so an event still being enriched or waiting in
 * Mixpanel's batch queue (flushed every 5 s) never leaves (#112: on
 * 2026-12-07 every create-path diagram_sync_deferred was lost while the viewer
 * events of the same diagram arrived). Hands the event to sendBeacon and
 * resolves; never rejects, and gives up waiting after `timeoutMs` so a slow
 * analytics init cannot hold Publish.
 */
export const TRACK_BEFORE_COMMIT_TIMEOUT_MS = 1000;

export async function trackBeforeCommit(
  eventName: AnalyticsEventName,
  properties: AnalyticsProperties,
  timeoutMs = TRACK_BEFORE_COMMIT_TIMEOUT_MS
): Promise<void> {
  try {
    await withDeadline(trackAnalyticsEventBeforeUnload(eventName, properties), timeoutMs, undefined);
  } catch {
    // telemetry only
  }
}

/**
 * Replay id of this iframe's current recording, or undefined when it is not
 * recording. The recorder starts inside the first tracked event (after init),
 * so this waits for init and then polls briefly for the id to appear. Never
 * rejects; bounded so callers (e.g. opening a modal) are not held hostage.
 */
export async function getSessionReplayId(
  timeoutMs = 500,
  intervalMs = 50
): Promise<string | undefined> {
  const read = (): string | undefined => {
    try {
      const props = mixpanel.get_session_recording_properties?.() as
        | { $mp_replay_id?: string }
        | undefined;
      const id = props?.$mp_replay_id;
      return typeof id === "string" && id ? id : undefined;
    } catch {
      return undefined;
    }
  };
  try {
    if (_initPromise) await _initPromise;
    let id = read();
    for (let waited = 0; !id && waited < timeoutMs; waited += intervalMs) {
      await new Promise((resolve) => setTimeout(resolve, intervalMs));
      id = read();
    }
    return id;
  } catch {
    return undefined;
  }
}

/**
 * Register super-properties (stamped on every later event of this iframe).
 * Awaits init so the registration is not lost before mixpanel.init runs.
 */
export async function registerAnalyticsSuperProperties(
  properties: Pick<AnalyticsProperties, "feedback_token" | "viewer_replay_id">
): Promise<void> {
  try {
    if (_isMuted()) return;
    await _initMixpanel();
    mixpanel.register(properties);
  } catch (e) {
    console.error("[analytics] registerAnalyticsSuperProperties failed", e);
  }
}

export function _resetForTesting(): void {
  _initPromise = null;
  _pageHideFlushInstalled = false;
  _identified = false;
  _authoringReplayDraw = null;
  _firstAuthoringReplayStarted = false;
}
