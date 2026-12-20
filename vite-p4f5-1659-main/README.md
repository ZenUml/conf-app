BEFORE [main f15ff3a16](https://github.com/ZenUml/conf-app/commit/f15ff3a16c0c3c2a7b4947be074e84973257b458) → AFTER [55c78c05a](https://github.com/ZenUml/conf-app/commit/55c78c05aedb38e3bfd872fb65c30a8b714ee3c0). Both #1658 and #1657 are ancestors. GitHub candidate 744d2b2de has the same tree as the head, f1f2c9a44. The screenshot contains filtered local command output on macOS with Node 24 and pnpm 10.34.5.

## Persisted data changes

None.

## Summary

- Move Vitest in root, forge-console and local-crm plus root coverage-v8 from 2.1.9 to 3.2.7. Their Vite moves from 5.4.21 to supported 7.3.8 without overrides. All direct Vite versions stay at 8.3.8. Neither affected range of [GHSA-p4f5-76q4-ffq7](https://github.com/advisories/GHSA-p4f5-76q4-ffq7) remains.
- #101 covers one project. [#1367 broke shared module reset](https://github.com/ZenUml/conf-app/actions/runs/48192740388/job/147927106743) on Vitest 4. The [Vitest 3 migration guide](https://v3.vitest.dev/guide/migration.html) documents spy reuse. Reuse the suite's Date.now spy and restore it once. Three full-corpus Mermaid tests took [6–7s](https://github.com/ZenUml/conf-app/actions/runs/50687438670/job/156406769667) and [8s](https://github.com/ZenUml/conf-app/actions/runs/50687734595/job/156407785408) under CI. Only those three get 20s. All fixtures and assertions remain.
- No production or UI changes. The advisory concerns reachable dev servers. Observed only loopback on ports 3457, 7331, 8080 and 5599. The Forge tunnel targets root 8080. External forwarding is unknown.

## Test plan

- Frozen install with scripts disabled. Copy the candidate's vitest-vite.node-test.mjs to the baseline and run both version tests with node --test. Same five checks on both revisions. Direct paths pass on both, all three Vitest paths fail before and pass after. pnpm -r why vite and pnpm audit --json show Critical 7 → 3 and High 121 → 119. No new High or Critical advisory. Existing minimist and tinypool 1.1.1 findings remain.
- pnpm test:unit --shard=N/4 with one worker per sequential shard passed 12,142 tests, 3 skipped. V8 coverage on trackAnalyticsEvent.ts was 96.62% lines across 152 analytics tests. Both tool builds, MCP and AsyncAPI builds passed. Three local starts returned 200. CRM passed 29 tests. forge-console reports no test files.
- [Current decision](https://github.com/ZenUml/conf-app/pull/1659#issuecomment-7896071555) selected the mandatory smoke floor only. The changed test tooling and test-only adjustments introduce no IMPACT-MAP product pair. [Unit and build checks](https://github.com/ZenUml/conf-app/actions/runs/50690478540) and [PR validation](https://github.com/ZenUml/conf-app/actions/runs/50690478392) track this candidate.

### Independent core-bench compatibility

#1657 is already in main. Compared its pre-merge parent 1ac838e39 (no lock, fresh npm install) with 55c78c05a (npm ci). The benchmark aliases and compatibility script are unchanged. Separate pnpm import and pnpm audit in each temporary directory show Critical 1 → 0. npm audit also has no remaining finding on 6.4.6. Headless Chrome blocked off-host requests. REPS=2 N=3 completed all six modes and versions. diff-output reported 3/3 identical synthetic outputs.

The compatibility probe still times out. On both Vite 5.4.21 and 6.4.6 the same read-only breakpoints in compat.js showed core-new 3.50.1 returning from plantuml-wrapper, entering block-comment and reporting a parser mismatch on the initial slash. Neither the continuation nor catch ran in 65 seconds. No COMPAT_DONE or window.__compat appeared. This identifies the same blocked render on both builds. It does not establish why the renderer stays pending, whether it would eventually return, or how later cases or core-v4 would behave in this script.
