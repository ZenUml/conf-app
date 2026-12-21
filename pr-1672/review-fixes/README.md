# PR 1672 review fixes

Reviewed baseline: `7e1ab78ba98dbea043c2898803c0ec8f8ed64df0`. Follow-up PR head: `293528567f96bdd8dc2901ee01767cdf67972b98`. Live Lite candidate: `6515e81afebe69f6736e82a12fef28f67a8c732f`, verified in the Pages version marker and [PR-slot CI](https://github.com/ZenUml/conf-app/actions/runs/50761145291).

## SQLite regression and query cost

The old schema's legacy Fact writer could surface a row carrying the dashboard source string. The regression uses a synthetic legacy row and asserts that both the dashboard reader and the first verified watermark ignore it on the candidate. The new ingest test checks a single prepared statement per batch, the 50-item ceiling, HTTP 204 with no D1 access when write capture is disabled, and HTTP 500 on a D1 failure. The reader test checks HTTP 503 with no D1 access when its secret is missing. The full local Vitest run passed 12,230 tests, with 5 skipped.

The [query-cost results](sqlite-steps.json) use SQLite's progress handler with a one-instruction interval, so each count is the number of VM steps on the same input. Both plans and values are recorded. Run [the probe](sqlite-steps.py) from the candidate repository root with `python3 <path>/sqlite-steps.py before` and `python3 <path>/sqlite-steps.py after`. The older SQL is read from the reviewed Git commit. The million Lite rows share the exact same timestamp, so the deep-page case requires a direct row-ID seek inside the same timestamp.

## Live 100-macro probe

Two internal Lite test pages were built from the same Sequence sample. Each page held 100 distinct macro instance IDs. The single-column run warmed the application from one existing fixture before navigation. The three-column run used the same browser and candidate. The large viewports made most of the fixture immediately accessible while Chrome mounted the real Forge iframes. Mixpanel was intercepted. Forge Remote and the staging D1 database ran live.

The sanitized [browser timings and matched D1 counts](benchmark.json) and [benchmark screenshot](100-macro-benchmark.png) show 100 unique rows per fixture, matched to the exact browser idempotency keys with bounded date-range queries. No account or cloud IDs are included. [Rendered fixture macro](fixture-render.png).

The browser observed the macros becoming ready in two waves on each page. One small batch drained after the debounce in the first wave, and the next wave produced one full batch and one remainder. The actual page therefore made three dashboard POSTs, with each body capped at 50 receipts. The deterministic test delivers all 100 renders inside one window and emits two POSTs. The live runs establish request reduction and batch size, with an additional POST when rendering spans multiple windows. They do not establish production throughput headroom or an across-wave total cap.
