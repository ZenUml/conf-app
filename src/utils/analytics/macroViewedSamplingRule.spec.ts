// RULE: macro_viewed takes no sampling beyond its per-day dedupe.
//
// macro_viewed is already reduced to one full-rate event per browser x macro x
// surface x UTC day (macroViewOfDay.ts); later renders that day go out at
// MACRO_VIEWED_REPEAT_SAMPLE_RATE. That dedupe is the only sampling it may take.
// No budget window, user cohort, name-keyed rate or emergency factor may cut it
// further: the first view of the day is the unit every per-site, per-user and
// per-macro report counts. Owner ruling, 2026-12-04; the repeat rate was set
// to 0.01 by the owner the same day (was 0.1 since 2026-11-06).
//
// If a Mixpanel budget needs a cut, cut another event.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { trackRenderTime } from "./trackRenderTime";
import { trackAnalyticsEvent } from "./trackAnalyticsEvent";
import {
  EVENT_SAMPLE_RATES,
  DATED_SAMPLE_RATES,
  OCTOBER_REDUCED_EVENTS,
  OCTOBER_STOP_EVENTS,
  MACRO_VIEWED_REPEAT_SAMPLE_RATE,
  sampleRateFor,
} from "./eventSampling";
import { DECEMBER_EMERGENCY_EVENTS, isUserInSampleCohort, USER_COHORT_RATE } from "@/lib/decemberEmergencySampling.js";
import forgeGlobal from "@/model/globals/forgeGlobal";

vi.mock("./trackAnalyticsEvent", () => ({ trackAnalyticsEvent: vi.fn() }));
vi.mock("@/utils/prefetch/throttle", () => ({ isPrefetchDue: vi.fn(() => false) }));
vi.mock("@/utils/prefetch/rendererPrefetch", () => ({ runRendererPrefetchIfDue: vi.fn(async () => undefined) }));

// One date inside every budget window the code has had, plus one after them.
const DATES = {
  october_budget: "2026-10-15T03:00:00Z",
  november: "2026-11-20T03:00:00Z",
  december_emergency: "2026-12-10T03:00:00Z",
  last_ms_of_december: "2026-12-31T23:59:59.000Z",
  after: "2027-02-01T03:00:00Z",
};

// Accounts on both sides of any user cohort.
const ACCOUNTS = ["712020:acct-0", "712020:acct-11", undefined];

describe("RULE macro_viewed: no sampling beyond the per-day dedupe", () => {
  it("is not listed in any name-keyed sampling table", () => {
    expect(EVENT_SAMPLE_RATES).not.toHaveProperty("macro_viewed");
    expect(DATED_SAMPLE_RATES).not.toHaveProperty("macro_viewed");
    expect(OCTOBER_REDUCED_EVENTS.has("macro_viewed")).toBe(false);
    expect(OCTOBER_STOP_EVENTS.has("macro_viewed")).toBe(false);
    expect(DECEMBER_EMERGENCY_EVENTS.has("macro_viewed")).toBe(false);
  });

  it("has a name-keyed rate of 1 on every date", () => {
    for (const [label, iso] of Object.entries(DATES)) {
      expect({ label, rate: sampleRateFor("macro_viewed", Date.parse(iso)) }).toEqual({ label, rate: 1 });
    }
  });

  it("keeps the repeat rate at 0.01, no lower", () => {
    expect(MACRO_VIEWED_REPEAT_SAMPLE_RATE).toBe(0.01);
  });

  describe("trackRenderTime", () => {
    const originalContext = forgeGlobal.forgeContext;

    beforeEach(() => {
      vi.clearAllMocks();
      localStorage.clear();
      window.__macroLoadStart = performance.now();
    });

    afterEach(() => {
      delete (window as { __macroLoadStart?: number }).__macroLoadStart;
      forgeGlobal.forgeContext = originalContext;
      vi.restoreAllMocks();
    });

    it("the fixture covers accounts on both sides of the user cohort", () => {
      expect(ACCOUNTS.filter((a) => a && isUserInSampleCohort(a, USER_COHORT_RATE))).toHaveLength(1);
      expect(ACCOUNTS.filter((a) => a && !isUserInSampleCohort(a, USER_COHORT_RATE))).toHaveLength(1);
    });

    for (const [label, iso] of Object.entries(DATES)) {
      for (const accountId of ACCOUNTS) {
        it(`${label}, account ${accountId ?? "none"}: first view sent unsampled, kept repeat stamped 0.01`, () => {
          vi.spyOn(Date, "now").mockReturnValue(Date.parse(iso));
          // Math.random just under the repeat rate: the dedupe keeps the repeat,
          // and any extra per-occurrence cut at <= 0.009 would still drop it.
          vi.spyOn(Math, "random").mockReturnValue(0.0095);
          forgeGlobal.forgeContext = { ...originalContext, accountId, localId: "m-rule" };

          trackRenderTime("mermaid", true);
          trackRenderTime("mermaid", true);

          const calls = vi.mocked(trackAnalyticsEvent).mock.calls.filter(([n]) => n === "macro_viewed");
          expect(calls).toHaveLength(2);
          expect(calls[0][1]).toEqual(expect.objectContaining({ view_of_day: "first" }));
          expect(calls[0][1]).not.toHaveProperty("sample_rate");
          expect(calls[1][1]).toEqual(expect.objectContaining({ view_of_day: "repeat", sample_rate: 0.01 }));
        });
      }
    }
  });
});
