# Mermaid module recovery in PR 1874

Baseline a31fca9d70569115f6f5e421fa1c9e8b71df50f9. Candidate 6b7cdf9cdf88486671af378c8b34d5e7e78adfdd. Both ran with the same patched Mermaid 12.4.1 files. The local test used the candidate's module-retry HTTP harness with each revision's renderer and import map.

1. Start the module-retry/manual.mjs harness from tests/e2e-tests/mermaid-engines under the repository root with Node. To compare another revision, put the same module-retry fixture in that checkout, set MODULE_RETRY_ROOT to its absolute path and use its matching dependencies.
2. Visit each origin from Chrome and Safari. The harness sends only the first 923 of 2020 bytes of a static module or the first 15735 of 42423 bytes of a lazy module with a cacheable 200 response. It also tests a temporary 503 and a repeated truncation. Record initial render and a second page load.
3. The two screenshots show a separate capture of the static case, 680 × 235, headless Google Chrome on macOS. The host displays the returned SVG or mounts the real MermaidRenderNotice with describeRenderFailure after a rendering exception. Input follows.

```mermaid
flowchart LR
 A[Draft] --> B{Review} -->|Approved| C[Publish]
```

In both browsers the baseline failed on both visits with one incomplete file. The candidate drew on both visits. Both visits failed as expected if both copies were incomplete. A normal response rendered and invalid syntax still gave a parse error. The CSV shows the two attempts and server request count for each affected filename across both loads. It excludes syntax controls.

These are synthetic browser tests with the actual render path. They do not cover a deployed Forge page, a real CDN, or the reason a file became truncated.
