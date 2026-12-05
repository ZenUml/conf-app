# PR #1443 evidence: Storybook 10.4.1 -> 10.6.10

BEFORE: `main` @ d511e5eda (Storybook 10.4.1). AFTER: bae18d6f2 (Storybook 10.6.10). Lite variant (`PRODUCT_TYPE=lite`), Chromium via Playwright, viewport 1280x800, story fixtures only (no live data).

| Folder / file | What |
|---|---|
| `stories-before.json`, `stories-after.json` | Every story (389) from `storybook build`, loaded as `iframe.html?id=…`; state = Storybook body class (`ok` / `error`). Script: `scripts/render-stories.mjs` |
| `static-before/`, `static-after/` | 6 editor/viewer stories from the static build. The static build has no `/vendor/mermaid`, so Mermaid stories show a module-fetch error on both sides (pre-existing, not from this PR) |
| `dev-check-before.json`, `dev-check-after.json` | `storybook dev` (the server the advisories patch): manager page, 6 editor stories, 10 docs pages. Script: `scripts/dev-check.mjs` |
| `dev-before/`, `dev-after/` | Screenshots from the dev-server check; Mermaid renders here |
| `audit-summary.json` | `pnpm audit` counts and the storybook advisories, before and after |

Results: static build 388/389 ok on both sides (same one story errors on both: `homepage-feed-homepagefeedcard--action-clickable`). Dev server: same ok state, SVG counts, console-error counts and docs ArgsTable rows on both sides. Screenshot pixel diffs are only the debug-bar branch label and the server port in an error string.
