import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { isBrowserAnalyticsMuted, NON_PRODUCTION_ANALYTICS_KEY } from "./browserAnalyticsGate";

describe("isBrowserAnalyticsMuted", () => {
  afterEach(() => localStorage.clear());

  it.each([
    ["STAGING", true], ["DEVELOPMENT", true], ["development", true],
    ["PRODUCTION", false], ["production", false], [undefined, false],
  ])("environment %s is muted: %s", (environmentType, muted) => {
    expect(isBrowserAnalyticsMuted(environmentType)).toBe(muted);
  });

  it("lets E2E opt in with the key its Mixpanel interception writes", () => {
    expect(readFileSync("tests/mixpanel-isolation.ts", "utf8"))
      .toContain(`NON_PRODUCTION_ANALYTICS_KEY = '${NON_PRODUCTION_ANALYTICS_KEY}'`);
    localStorage.setItem(NON_PRODUCTION_ANALYTICS_KEY, "on");
    expect(isBrowserAnalyticsMuted("STAGING")).toBe(false);
  });
});
