# AI Repair review for PR #1671

Compare aa8a2fa2166b79ae480677888909a9903eaa3bc3 with 93b25580ed416ce6b4c4994c905e0a426e66c333. All PNGs use the same fictional Mermaid sequence with a missing colon on line 7. The editor is on the left. The right side starts with the last valid rendering. Captures are from Storybook, Chromium, 1440 × 900, Lite build settings. The Forge job is stubbed. The actual application renders the result.

## Reproduce the screenshots

1. Make an isolated source export of the baseline with its dependencies. Run `node fixture.cjs /path/to/export` from the candidate root. This installs the same test story in the export only. It mounts the original RepairSuggestion in the right pane when the old Workspace would do so. It does not edit the product components. Do not point this helper at a working checkout.
2. Serve Storybook with PRODUCT_TYPE=lite on 127.0.0.1 using port 6021 for the export and 6018 for the candidate. Run the two servers in sequence if they share a Vite cache.
3. With @playwright/test available, use `node compare.cjs before`, then `node compare.cjs after`. These capture the idle, failed, ready and changes screens. Additional candidate captures show the two dismissal paths and full-size preview. The script also verifies recovery via Retry, hover, click, switching, Apply and Undo.

## Observations

- Dismiss preserves the line diagnostic, typed source and automatic repair switch. With the error bar minimized, only the error icon remains. Retry recovers independently.
- The reminder stayed open beyond four seconds. After dismissal, hover reopened the thumbnail. Leaving the thumbnail hid it. Clicking Preview opened the large review dialog. Switching between the rendered candidate and code worked in either direction.
- The baseline displayed the suggested fix in the diagram pane and the review dialog had a Back to editing button. The candidate keeps the current diagram in place. The close icon returns to editing.
- Lint and the Diagramly build passed. The typecheck ratchet found no increase per file. Testing found and fixed a keyboard focus issue in the shared comparison modal. See results.txt for unit summary and a redacted live UI transcript.

These screenshots cover the shared interface in a fixture. See the PR description for live coverage, skipped cells and the current CI status. No live account or customer screenshots are included.
