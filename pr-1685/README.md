# OpenAPI editor Storybook comparison

- Before: `27989f5a206fce958e9b8741f21977c30b62fcd5`
- After: `5fd8bec5829b4fd762ac497926392692321c9710`
- Storybook 10.6.10, Playwright 1.59.1 Chromium headless, desktop viewport 1440 × 900, device scale factor 1, en-US. Both builds used the same installed dependencies. The fixtures are fictional. Browser requests were restricted to the local Storybook origin.

Start Storybook with `CI=1 STORYBOOK_DISABLE_TELEMETRY=1 pnpm exec storybook dev -p <port> --host 127.0.0.1 --ci --no-open` from each revision. Use separate Vite caches when running both servers concurrently, or run them sequentially. Open `/iframe.html?id=editor-diagram-swaggereditor--<story>&viewMode=story`.

| Story | Reproduction and observed result | Screenshots |
| --- | --- | --- |
| `code-panel` | Open the default Sample API and wait for the source and preview. The same YAML and `GET /users` preview render in both versions. The candidate displays the shared header's AI Chat entry, the New OpenAPI document status, and the Generate with AI (MCP) prompt. | [Before](openapi-editor-before.png) · [After](openapi-editor-after.png) |
| `with-error-bar` | Open the fixture with a duplicate `paths` key and wait for the bottom Syntax error bar. Both versions show the YAML warning, the Swagger parser error with a link to line 25, the bottom error bar with Copy error and Copy for AI, and a disabled Publish button. The candidate's bottom error reports `Invalid JSON/YAML syntax: duplicated mapping key (25:1)`. The interface abbreviates it in the bottom bar and the Swagger panel displays the parser error separately. | [Before](openapi-error-bar-before.png) · [After](openapi-error-bar-after.png) |
| `saved-document` | Confirm the fixture starts with `Orders API` and contains `# Public routes`. Replace the header title with `Fulfillment API` and move focus away. The header, YAML title, and Swagger preview update in both versions. The baseline removes the comment, while the candidate preserves it on line 5. | [Before](openapi-title-before.png) · [After](openapi-title-after.png) |

Scope is local Storybook. These screenshots include no Publish action, AI request, Forge tunnel, or deployed staging run.
