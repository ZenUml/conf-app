// Paths whose change alters how PR E2E scope is selected. A candidate that
// changes them cannot reproduce the trusted controller's resolution with its
// own code; it plans from the controller's resolution, and the replay check
// in PR checks (pr-replay.mjs) proves it selects no less than the trusted one.
const SELECTOR_PATHS = [/^scripts\/test-selection\//, /^scripts\/e2e-select\.mjs$/, /^tests\/e2e-tests\/config\//];
export const isSelectorPath = path => SELECTOR_PATHS.some(pattern => pattern.test(path));
export const touchesSelector = paths => Array.isArray(paths) && paths.some(isSelectorPath);
