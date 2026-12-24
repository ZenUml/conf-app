# PR #1739: Full app page diagram count

- BEFORE: `839375b122f2cbadf46818cd6fb7223a211e76b4` (main). AFTER: `81aa4ae8df82357b7a13975fa0e4d5993bb9ee6a`. Real Full production builds, headless Chromium, 1200x620, fictional data only.
- The page runs in an iframe with a fake Forge bridge. `/api/plan-usage` is the real handler of each commit, bundled with esbuild, with a Full token context and a synthetic store: Lite 1,090 and Full 77 for the same site.
- `before.png`: old page, old handler. `released-page-new-backend.png`: old page, new handler (a Full version that is already installed). `after.png`: new page, new handler.
- `observed.jsonl`: the subtitle, the answers of the endpoint, the store keys it read, and page errors.
- To repeat: build Full at both commits into `full-before` and `full-after`, bundle `functions/api/plan-usage.ts` into `api-before.mjs` and `api-after.mjs`, then run `CONF_APP=<checkout> CHROME=<headless Chromium> node shot.mjs`.
- Limit: not run inside Confluence.

## Regression checks

- On the baseline, run the candidate endpoint and AppPage specs in their original directories. Five non-Lite or absent product IDs returned 200 instead of 403. The Full subtitle showed 1,284 diagrams instead of the fixed text. Six failures and 21 passes.
- On the candidate, all 223 tests in 19 files passed with `pnpm exec vitest --run functions/api/plan-usage.spec.ts functions/metrics-cache src/components/AppPage src/components/PlanUsage src/routes src/apis/planUsage.spec.ts src/utils/analytics/appPage.spec.ts src/utils/planUsage`.
- Storybook screenshots show the Full and Lite within-limit stories under Get Started / AppPage with fictional fixtures. The Full header has no count and Lite shows the usage panel. These are local browser checks. No Forge Tunnel or shared staging verification.
