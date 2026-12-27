# PR 1791: pasted Mermaid diagram replaces the untouched example

- BEFORE: `main` at d59bbd132. AFTER: 744b253a9.
- Storybook story `Editor/Diagram/WorkspaceNewDiagram` (lite), headless Chromium and Firefox (Playwright 1.59), 1440x850, real Ctrl+C / Ctrl+V, made-up text.
- `run.cjs`: before Storybook on port 6321, after on 6322; `cross-origin-host.html` served on 127.0.0.1:6330 for the iframe case. Run `node run.cjs <chromium|firefox> <before|after>` from a checkout with dependencies installed.
- `results-*.json`: observed result per scenario.
- Not covered: Confluence, right-click Paste, Safari.
