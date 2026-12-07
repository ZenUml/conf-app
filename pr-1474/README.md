# PR #1474 evidence: Mermaid 12 flowchart inline edit (issue #1299)

- BEFORE (baseline): `8413016fa` (main, merge-base). AFTER (candidate): `a768ff858`.
- Surface: local Storybook dev server (`storybook dev`, PRODUCT_TYPE=lite), story group `Editor/Diagram/MermaidInlineEdit`, fictional fixture diagrams from `MermaidInlineEdit.stories.ts`. Browser: agent-browser (Chrome for Testing), viewport 1600x1100.
- Mermaid versions: 11.17.2 (pinned) and 12.4.1 (installed temporarily in the worktree the way the weekly `Mermaid seq-loc sync` job does: `build.mjs --fetch 12.4.1`, build, `pnpm add -w mermaid@12.4.1 --ignore-scripts --config.allow-unused-patches=true`; reverted afterwards, not committed).
- The version the preview actually loaded was read inside the Storybook preview from the vendored module (`mermaidAPI.getDiagramFromText('info')` -> `db.getVersion()`) together with the effective `layout`.
- BEFORE on 12.4.1 = candidate tree with the single `layout: 'dagre'` line commented out (identical to main's config); storybook story runs in `m12-before/` came from main's code before the fix was written.

## Results

| Check | 12.4.1 BEFORE | 12.4.1 AFTER | 11.17.2 AFTER |
|---|---|---|---|
| Preview Mermaid version / layout | 12.4.1 / `elk` | 12.4.1 / `dagre` | 11.17.2 / `dagre` |
| Play stories (12 with play) | 6 flowchart FAIL, 6 sequence PASS | 12 PASS | 12 PASS |
| By hand: caret in `Decide` outlines the node | no ring | ring | ring |
| By hand: double-click `Stadium` opens edit layer | no (diagram not editable) | yes | yes |
| `vitest src/features/mermaidInlineEdit/sourcemap` | 51 failed / 1853 passed | 1907 passed | (in the row below) |
| `vitest src/features/mermaidInlineEdit src/utils/mermaid` | - | 2555 passed, 2 failed (`edgePointsEncoding.spec.ts`, see below) | 2557 passed |

`edgePointsEncoding.spec.ts` fails on 12.4.1 with and without this PR: it checks the `patches/mermaid@11.17.2.patch` edge-points fix, which pnpm does not apply to 12.4.1. It is upgrade work, not part of this fix.

## Files

- `m12-before/`, `m12-after/`, `m11-after/`: one screenshot per play story (Interactions panel shows PASS/FAIL) plus `byhand-caret-decide.png` and `byhand-dblclick-stadium.png` (FlowchartTryByHand, preview iframe).
- `logs/`: story PASS/FAIL lists and vitest output.
- `sbrun.sh`, `byhand.sh`: the capture scripts (Storybook on port 6016).

## Limits

- No Forge tunnel or staging check: the owner asked for Storybook-only validation on 2026-12-07. CI E2E on the PR runs separately.
- 12.4.1 was only checked for what this PR touches (inline edit, source caret). Other Mermaid 12 differences are out of scope.
