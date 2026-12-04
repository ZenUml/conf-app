# PR #1403 evidence: editor feedback button

- BEFORE: `main` at d6def5ed7 (same FeedbackHost as the reported version). AFTER: `daa109c92`.
- Storybook: `Editor/Diagram/FeedbackOverEditors` (real bundled draw.io and Workspace), viewport 1728x1000 (the reporting user's screen class is 1728x1117), Chrome via agent-browser.
- Forge tunnel: Lite `development` environment on an internal test site, signed in as the Forge CLI account; the macro iframes load from `localhost:8000` (tunnel), i.e. local code. Editor modal viewport 1728x930.
- Fixtures: generic sample diagrams (Login/Dashboard graph, Client/Service flow, Sample API spec). No customer data.

| File | What it shows |
|---|---|
| before-graph-diagram-hover.png | main: right-edge tab expanded over the draw.io Format panel (Opacity/Effects) when the pointer reaches those controls |
| before-graph-arrange.png | main: tab over the Group button on the Arrange tab |
| before-graph-repro.gif | main: reproduction recording |
| before-mermaid.png | main: tab over the preview's right edge in the code editors |
| after-graph-diagram-hover.png | Storybook: round button in draw.io's footer strip, tooltip on hover; Format panel clear |
| after-graph-board.png | Storybook: Board mode, button above the zoom bar |
| after-sequence-card.png / after-sequence-nocard.png | Storybook: code editor, button above the MCP card, then in the corner after the card is dismissed |
| tunnel-graph-diagram.png | Confluence (tunnel): graph editor, Diagram mode |
| tunnel-graph-board-hover.png | Confluence (tunnel): Board mode with tooltip |
| tunnel-feedback-dialog.png | Confluence (tunnel): button opens the existing feedback dialog (not submitted) |
| tunnel-openapi.png | Confluence (tunnel): OpenAPI editor, button above the MCP card |

Not covered here: AsyncAPI editor (ships only in the AsyncAPI variant; uses the same EditorMcpPromo lift).

| staging-pr-slot-graph-diagram.png | CI-deployed PR slot (Lite `pr` environment), graph editor Diagram mode, robot test account; iframe served from the Forge CDN; `feedback-edge round` at (1644,898) |
