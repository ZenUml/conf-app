import { beforeEach, describe, expect, it, vi } from "vitest";

const { track, forge } = vi.hoisted(() => ({
  track: vi.fn(),
  forge: { forgeContext: { extension: { content: { id: "page-1" } } } as any },
}));
vi.mock("./trackAnalyticsEvent", () => ({ trackAnalyticsEvent: track }));
vi.mock("@/model/globals/forgeGlobal", () => ({ default: forge }));

import { _resetSamplePageViewed, trackSamplePageViewed } from "./samplePageViewed";

const DAY1 = Date.parse("2026-12-07T10:00:00Z");
const DAY2 = Date.parse("2026-12-08T10:00:00Z");

beforeEach(() => {
  track.mockReset();
  localStorage.clear();
  _resetSamplePageViewed();
  forge.forgeContext = { extension: { content: { id: "page-1" } } };
});

describe("trackSamplePageViewed", () => {
  it("sends once per page per day across the page's macros", () => {
    expect(trackSamplePageViewed({ samplePageId: "page-1" }, true, DAY1)).toBe(true);
    expect(trackSamplePageViewed({ samplePageId: "page-1" }, true, DAY1)).toBe(false);
    _resetSamplePageViewed(); // another iframe of the same origin
    expect(trackSamplePageViewed({ samplePageId: "page-1" }, true, DAY1)).toBe(false);
    expect(trackSamplePageViewed({ samplePageId: "page-1" }, true, DAY2)).toBe(true);
    expect(track).toHaveBeenCalledTimes(2);
    expect(track).toHaveBeenCalledWith("sample_page_viewed", {
      feature_area: "sample_page",
      surface: "viewer",
      page_id: "page-1",
    });
  });

  it("ignores diagrams that are not on the sample page", () => {
    expect(trackSamplePageViewed({}, true, DAY1)).toBe(false);
    expect(trackSamplePageViewed(undefined, true, DAY1)).toBe(false);
    // A sample diagram copied onto another page keeps the field.
    forge.forgeContext = { extension: { content: { id: "page-2" } } };
    expect(trackSamplePageViewed({ samplePageId: "page-1" }, true, DAY1)).toBe(false);
    expect(track).not.toHaveBeenCalled();
  });
});
