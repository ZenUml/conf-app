# PR 1725 evidence

- BEFORE: `a8d4d5ada` (the tests on top of main `02d13355f`, Mermaid patch unchanged). AFTER: `6f6fdc0d8`.
- macOS, headless, Playwright 1.59.1: WebKit 26.4 and Chromium 147. Viewport 640 x 640. Synthetic diagrams only.
- The page mounts the real `Mermaid.vue` from a local Vite server, which loads `vendor/mermaid` (the esm.min build).
- `cases.png`, `all-together.png`: the viewer. Red text marks a render that failed with that error; nothing was drawn.
- `before.txt`, `after.txt`: `pnpm test:mermaid-engines` at each commit, stack traces removed.
- `svg-compare.txt`: full SVG of 14 diagrams without a failing blank line, before and after, both builds. The class diagram has random stroke noise in every run.
- `capture.spec.ts`: the capture script. Copy it to `tests/e2e-tests/mermaid-engines/` and set `EVIDENCE_OUT`.
- Not covered: Safari inside a Confluence page.
