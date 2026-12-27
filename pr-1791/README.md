# PR 1791: pasted Mermaid diagram replaces the untouched example

- BEFORE: `main` at d59bbd132. AFTER: 07a32089c.
- Storybook story `Editor/Diagram/WorkspaceNewDiagram` (lite), headless Chromium and Firefox (Playwright 1.59), 1440x850, real Ctrl+C / Ctrl+V, made-up text.
- `run.cjs`: paste behaviour. Before Storybook on port 6321, after on 6322; `cross-origin-host.html` served on 127.0.0.1:6330 for the iframe case. Run `node run.cjs <chromium|firefox> <before|after>` from a checkout with dependencies installed.
- `title.cjs`: title and toast behaviour (after only, port 6322). `node title.cjs <chromium|firefox>`. Titles come from the staging title service the story calls, so wording differs between runs.
- `results-*.json`: observed result per scenario.
- Not covered: Confluence, right-click Paste, Safari.
