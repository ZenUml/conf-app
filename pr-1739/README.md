# PR #1739: Full app page diagram count

- BEFORE: `56cad894b` (main). AFTER: `a3f4e639b`. Real Full production builds, headless Chromium, 1200x620, fictional data only.
- The page runs in an iframe with a fake Forge bridge. `/api/plan-usage` is the real handler of each commit, bundled with esbuild, with a Full token context and a synthetic store: Lite 1,090 and Full 77 for the same site.
- `before.png`: old page, old handler. `released-page-new-backend.png`: old page, new handler (a Full version that is already installed). `after.png`: new page, new handler.
- `observed.jsonl`: the subtitle, the answers of the endpoint, the store keys it read, and page errors.
- To repeat: build Full at both commits into `full-before` and `full-after`, bundle `functions/api/plan-usage.ts` into `api-before.mjs` and `api-after.mjs`, then run `CONF_APP=<checkout> CHROME=<headless Chromium> node shot.mjs`.
- Limit: not run inside Confluence.
