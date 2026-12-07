import { beforeEach, describe, expect, it, vi } from "vitest";

const { forgeRequest } = vi.hoisted(() => ({ forgeRequest: vi.fn() }));
vi.mock("@/utils/requestUtil", () => ({ forgeRequest }));
vi.mock("@/model/globals/forgeGlobal", () => ({
  default: { forgeContext: { extension: { content: { id: "page-1" } } } },
}));

import { _resetDemoPageStatusCache, getCurrentPageMarkers, isCurrentPageDemoPage } from "./demoPageStatus";

const prop = (key: string, value: unknown) => ({ key, value });

describe("page markers", () => {
  beforeEach(() => {
    _resetDemoPageStatusCache();
    forgeRequest.mockReset();
  });

  it("reads the sample-page and demo-page markers from one properties request per page", async () => {
    forgeRequest.mockResolvedValue({
      results: [prop("page-title-property-published", {}), prop("zenuml-sample-page", { samplePage: true })],
    });
    await expect(getCurrentPageMarkers()).resolves.toEqual({ demo: false, sample: true });
    await expect(isCurrentPageDemoPage()).resolves.toBe(false);
    expect(forgeRequest).toHaveBeenCalledTimes(1);
    expect(forgeRequest.mock.calls[0][0]).toBe("/wiki/api/v2/pages/page-1/properties?limit=50");
  });

  it("still recognises a demo page", async () => {
    forgeRequest.mockResolvedValue({ results: [prop("diagramly-demo-page", { isDemoPage: true })] });
    await expect(getCurrentPageMarkers()).resolves.toEqual({ demo: true, sample: false });
  });

  it("treats a failed lookup as neither", async () => {
    forgeRequest.mockRejectedValue(new Error("403"));
    await expect(getCurrentPageMarkers()).resolves.toEqual({ demo: false, sample: false });
  });
});
