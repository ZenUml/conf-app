BEFORE 84c78f4e0 → AFTER a06ed8711. Standalone npm install on macOS, Node 24. Headless Chrome, local requests only, synthetic fixtures. Screenshot shows filtered command output.

## Persisted data changes

None.

## Summary

- Fix [GHSA-p4f5-76q4-ffq7](https://github.com/advisories/GHSA-p4f5-76q4-ffq7) in the standalone core benchmark. Fresh install resolved Vite 5.4.21. Require 6.4.6 and record the npm lock. No renderer alias changes.
- [Vite 6 migration](https://v6.vite.dev/guide/migration) changes resolution conditions and CSS defaults. This tool configures only a port and logging. No Sass or custom resolution migration needed. Only a development server is affected. Observed loopback [::1] on 5599. No configured Forge tunnel to this port. External forwarding outside this checkout is unknown.

## Test plan

- Run npm install, node check-vite.mjs and npm audit in tools/perf/core-bench. Copy the check into the baseline. For pnpm audit, import each generated npm lock in a separate temporary directory with pnpm import. Critical 1 → 0. High 1 → 0. Root workspace unaffected.
- Vite build --target esnext passed. With npm run serve, run REPS=2 N=3 node tools/perf/core-bench/run-bench.mjs from root. All six cases completed before and after. diff-output.mjs on candidate reported 3/3 identical. No statistical performance claim.
- Known gap: compat-check.mjs timed out waiting for COMPAT_DONE on both revisions. No benchmark coverage provider. No Confluence product pair in IMPACT-MAP. CI smoke floor and independent checks pending. No live staging edits or UI change.
