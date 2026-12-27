# PR 1796: cursor after a paste moves to the Mermaid tab

- BEFORE: `main` at d0517be18. AFTER: 20265a712.
- Storybook story `Editor/Diagram/WorkspaceNewDiagram` (lite), Playwright 1.59, 1440x850, real Ctrl+C / Ctrl+V, a made-up 61-line flowchart.
- `move.cjs <chromium|firefox> <tag> <outdir>` (Storybook on port 6322). `results-*.txt`: observed results.
- Not covered: Confluence, Safari.
