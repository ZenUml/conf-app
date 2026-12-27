# PR 1794: focus after the paste toast's Undo

- BEFORE: `main` at 95e7bc83d. AFTER: 0109f7e11.
- Storybook story `Editor/Diagram/WorkspaceNewDiagram` (lite), headless Chromium and Firefox (Playwright 1.59), 1440x850, real Ctrl+C / Ctrl+V, made-up text.
- `repro.cjs <chromium|firefox> <before|after>` (port 6322) produces the screenshots; `video.cjs` the recording. `results-after-*.txt`: observed results.
- Not covered: Confluence, Safari.
