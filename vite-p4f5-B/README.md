Stacked on #1658. BEFORE 38c23e611 → AFTER 21f0e01d8. The original failing test ran on 84c78f4e0, with the same Vitest 2.1.9 → Vite 5.4.21 path as #1658. macOS, Node 24, pnpm 10.34.5. Screenshot shows filtered test and audit output.

## Persisted data changes

None.

## Summary

- Upgrade Vitest across root, forge-console and local-crm together with root coverage-v8 from 2.1.9 to 3.2.7. Resolve Vite 7.3.8 in their supported range, including vite-node and mocker. No override. Root direct Vite stays 8.3.8. [Advisory](https://github.com/advisories/GHSA-p4f5-76q4-ffq7) concerns exposed dev servers. No production server change.
- #101 covers only forge-console and leaves the other two paths. [#1367 breaks all four shards](https://github.com/ZenUml/conf-app/actions/runs/48192740388/job/147927106743) because Vitest 4 removed the moduleCache shape required by shared-graph-reset. Vitest 3 is the smallest compatible major. [Migration notes](https://v3.vitest.dev/guide/migration.html) cover spy reuse, mock reset, timer defaults and coverage. Two sampling tests failed when restoring Date.now twice. Reuse the existing spy and let afterEach restore it. All assertions retained.
- Audit Critical 7 → 3 and High 121 → 119 versus #1658. Both target ranges absent. No new High or Critical advisory. Existing minimist and tinypool 1.1.1 findings remain out of scope. Vitest 3 still depends on tinypool 1.x.

## Test plan

- pnpm install --frozen-lockfile --ignore-scripts, pnpm -r why vite, pnpm audit --json, node --test scripts/ci/vitest-vite.node-test.mjs scripts/ci/vite-dev-server.node-test.mjs. All five version checks pass.
- Local migration run on 2c4f153e1 passed 152 analytics tests with V8 coverage (96.62% lines for trackAnalyticsEvent.ts). CRM passed 29 tests. Console has no test files and exits 1. Both tools, MCP and AsyncAPI built. Final stacked rerun and CI pending.
- No product source or Confluence UI changed. IMPACT-MAP smoke floor only. No manual storage writes. Tools bound loopback, manifest tunnel points to root 8080. CI runs local Vite for previews. External port forwarding unknown.
