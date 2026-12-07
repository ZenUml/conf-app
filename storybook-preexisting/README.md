# Evidence: three pre-existing Storybook failures (found while reviewing #1443)

Base `main` @ f555c03eb (Storybook 10.6.10). Fix commit on branch `fix/storybook-preexisting-errors`. Lite (`PRODUCT_TYPE=lite`), Chromium via Playwright, 1280x800, story fixtures only.

| File | What |
|---|---|
| `results/static-{before,after}.json/.txt` | `storybook build` output, every story (398) and docs page (10) loaded via `iframe.html`. Per entry: Storybook state, play phase, error message, page errors, every same-origin HTTP >= 400, and module scripts served as images |
| `results/dev-{before,after}.json/.txt` | Same probe against `storybook dev` |
| `results/mermaid-static-{before,after}.json` | The 38 stories that fetched a missing `/vendor/mermaid` before: Mermaid SVGs (`svg[aria-roledescription]`) present after render |
| `results/unit-red.txt`, `unit-green.txt` | `tests/unit/storybookConfig.spec.ts` on main's files (5 failed) and on the fix (5 passed) |
| `scripts/` | `sb-all.mjs` (full probe), `mermaid-check.mjs`, `shot.mjs` |
| `screenshots/` | before/after for each issue |

Before: static 397/398 stories ok + 38 Mermaid stories 404 on `/vendor/mermaid`; dev 388/398 stories ok, 9/10 docs ok.
After: static and dev both 398/398 stories ok, 10/10 docs ok, 0 `/vendor` failures, 37/38 Mermaid stories show a Mermaid SVG (the 38th, "Undo returns paste to Sequence tab", ends on the Sequence tab by design).
