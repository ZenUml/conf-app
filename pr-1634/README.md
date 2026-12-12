# PR #1634 — Connect MCP button: "Use with AI" for everyone

- Baseline: `8a35aace` (main, still running the button test)
- Candidate: `ba9eba19` (feat/mcp-button-use-with-ai-for-all)
- Environment: local Storybook (`PRODUCT_TYPE=lite`), story iframe, 800×600 viewport, Chrome-based in-app browser.
- Fixtures: the stories' fictional Mermaid diagram "Login flow"; Confluence's page permission check is stubbed.

| File | Story | Observed |
|---|---|---|
| before-control-at-rest.jpg | baseline `connect-mcp-test-control` | header hidden at rest; button `MCP`, `data-mcp-variant=control`, opacity 0 |
| before-control-hover.jpg | same, pointer over the macro | `MCP` mid-row, between Source and Edit |
| after-editor-at-rest.jpg | candidate `connect-mcp-editor-at-rest` (can edit) | `Use with AI` at the right end, pinned, opacity 1, no `data-mcp-variant`, title "Connect an AI agent (MCP)" |
| after-reader-at-rest.jpg | candidate `connect-mcp-reader-at-rest` (cannot edit) | header hidden at rest, button opacity 0, not pinned |
| after-reader-hover.jpg | same, pointer over the macro | `Use with AI` at the right end, after Fullscreen |

Limitations: Storybook only. Forge Tunnel and CI staging stages are not part of this evidence.
