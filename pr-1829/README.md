# PR 1829: team-reply notice on slow pages

All data is synthetic. Local browser run at 1440 x 300, not staging and not Confluence.

- BEFORE: `f518a0cdc`. AFTER: `e4fa3b3ad`.
- Real code: `CsatBanner.vue`, `pageBanner.ts`, `csatFollowupTransport.ts`, `functions/api/csat-followup.ts` and migration 0046 in SQLite. The Forge bridge, analytics transport, context and other banners are stubs, and a short entry script replaces the host in `forgeIndex.ts`.
- `*-slow.webm`: four page visits, GET 1600 ms and PUT 1600 ms. The `*-1000ms.png` and `*-2500ms.png` files are the first visit at those times.
- `before.json`, `after.json`: shown and counted per visit for four delay pairs.
- `regression-before.txt`, `regression-after.txt`: results of `src/routes/csatReplyNotice.spec.ts` on each commit.
- Rerun: `node capture.mjs <repo root> BEFORE|AFTER <output directory>` with Node 24.
