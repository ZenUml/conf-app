# PR 1797: the code editor follows the cursor

- BEFORE: `main` at 555cf1454. AFTER: the PR's fix commit 5effd3212.
- A production build (`vite build`) mounted through `mount-root` with split panes on, via the temporary page `zz-scroll-harness.html` / `zzScrollHarness.ts` (not committed; Forge bridge stubbed in the scripts). Served on 127.0.0.1:6331.
- `prod.cjs <chromium|firefox> <outdir>` (env `H` = window height): cursor visibility per action. `layout.cjs`: pane, wrap width, gutters, error panel, split drag.
- Not covered: Confluence, Safari.
