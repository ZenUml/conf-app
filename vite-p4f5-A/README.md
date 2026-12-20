BEFORE 84c78f4e0 → AFTER 38c23e611. macOS, Node 24, local processes. Screenshot shows filtered test and audit output.

## Persisted data changes

None.

## Summary

- Align forge-console and local-crm with root Vite 8.3.8, replacing 8.0.12 and Rolldown 1.0.0 with 1.2.19. [Advisory](https://github.com/advisories/GHSA-p4f5-76q4-ffq7) and [changelog](https://github.com/vitejs/vite/blob/v8.3.8/packages/vite/CHANGELOG.md). No major change or affected deprecated config. Root bundle unchanged.
- #1642 targets 8.1.7. Its four unit shards passed. [Missing decision](https://github.com/ZenUml/conf-app/actions/runs/49910778422/job/153823248551), [Forge login](https://github.com/ZenUml/conf-app/actions/runs/49910778206/job/153823063236) and [Cloudflare token](https://github.com/ZenUml/conf-app/actions/runs/49910781102/job/153823974169) blocked validation. This branch can run normal collaborator CI and adds regression coverage without changing Dependabot permissions or its branch.

## Test plan

- Copy scripts/ci/vite-dev-server.node-test.mjs to baseline, run node --test scripts/ci/vite-dev-server.node-test.mjs on both. Both failed then passed. pnpm audit Critical 8 → 7, High 122 → 121. Vitest's 5.4.21 remains for a separate PR.
- pnpm build passed in both projects. pnpm test with one worker passed 29 CRM tests. forge-console has no test files and exits 1. No application coverage claim for the Node dependency checks.
- Before/after strict-port Vite starts returned HTTP 200 on [::1] port 3457 and 127.0.0.1 port 7331. Manifest tunnel targets root 8080 only. No CI forwarding of either tool found. Other external forwarding unknown. Advisory concerns exposed dev servers, not deployed static files.
- IMPACT-MAP has no Confluence pair for these standalone tools. Keep smoke floor. CI pending.
