# PR 1694: viewer comparison

- BEFORE: swagger-ui 5.32.1, DOMPurify 3.3.3 and 2.5.8, immutable 3.8.2 (as on `main` c38990abc). AFTER: commit c89c46844.
- `OpenApiViewer.vue` and `AsyncApiMacroViewer.vue` mounted by a local Vite dev server with Forge stubs, Chromium 1217 headless, 1440 px wide. This is not a Confluence page.
- Same synthetic input on both sides. Images on `example.com` are replaced by a small test image. The `data:` image in the sample is deliberately incomplete.
- `openapi` and `asyncapi`: the sample description. `ctor`: a response field named `constructor`.
- `scan-before.txt` / `scan-after.txt`: library versions found in the Lite build that CI deployed to the PR slot, before this PR and at c89c46844. `scan.mjs` made them.
