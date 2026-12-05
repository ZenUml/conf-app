# PR 1437 evidence: update_diagram data-loss guard

- BEFORE: `c9f7c8496` (main, merge-base). AFTER: `923647248` (PR head).
- Probe: `probe.spec.ts`, copied to `functions/agent-link/__probe.spec.ts` in each checkout and run with `pnpm exec vitest --run functions/agent-link/__probe.spec.ts`. It calls `guardUpdateDiagram` with the same three Mermaid inputs (fictional data). Output: one JSON line per case.
- The BEFORE checkout ignores the third argument, which it does not have.

| Case | BEFORE | AFTER |
|---|---|---|
| Small flowchart (260 chars), styling and comment removed, 28% kept, 163 non-ws removed | refused, `data_loss` | **saved** (under the 300-character removal floor) |
| Large flowchart (3644 chars) cut to 38% | refused, old message | refused, new message |
| Same cut with `confirmLargeRemoval: true` | refused | **saved**, `overridden: true` |

Raw output: `probe-before.jsonl`, `probe-after.jsonl`.

Not covered here: a live MCP call against a deployed environment (the headless path is exercised by `functions/agent-link/oauth/headlessWrite.spec.ts` and `headlessPages.spec.ts` through the real RPC handler with a fake Confluence).
