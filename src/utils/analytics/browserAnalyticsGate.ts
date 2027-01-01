/**
 * Staging and tunnel builds ship the same VITE_MIXPANEL_TOKEN as production,
 * and MIXPANEL_DISABLED only reaches the backend. So the browser stays silent
 * in a Forge environment it knows is not production. An unknown environment
 * still sends: losing production events is the worse failure.
 *
 * Decided at runtime, not at build time: a staging build of main carries the
 * same kind of version tag as a release.
 *
 * PR preview builds (pr-dev-environment.yml) are the exception. They never hold
 * the production token, and VITE_MIXPANEL_DEV_PROJECT says what they hold:
 * "true", the dev project's token, so they send; "false", a placeholder, so
 * they stay silent in every environment, an unknown one included.
 */
export const NON_PRODUCTION_ANALYTICS_KEY = "zenuml.analyticsInNonProduction";

export function isBrowserAnalyticsMuted(environmentType: unknown): boolean {
  const devProject = import.meta.env.VITE_MIXPANEL_DEV_PROJECT;
  if (devProject === "true") return false;
  const environment = String(environmentType ?? "").toUpperCase();
  if (devProject !== "false" && environment !== "STAGING" && environment !== "DEVELOPMENT") return false;
  try {
    // E2E sets this together with a route that answers every Mixpanel request
    // (tests/mixpanel-isolation.ts), so it can still assert on payloads.
    return localStorage.getItem(NON_PRODUCTION_ANALYTICS_KEY) !== "on";
  } catch {
    return true;
  }
}
