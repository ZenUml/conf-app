# Review and discard document changes

PR #1637 compares the merge base `17b03ba6bdee7d324e833c7aa97e0b1a38125de9` with `cc3834e90a87cb5322ff0b15e8e0cda2b9ba7505`. The candidate tree is `2f45c5a8b393650288dd0d0c321a2eea2d250eb5`. The separate change on the base branch since the merge base updates only an ADR.

## Reproduce the UI comparison

Use Storybook with the synthetic examples in the candidate. The baseline used an archive of the merge base with the same documents supplied through the story setup, omitting the new component props. No baseline product source changed. All inline screenshots use synthetic data.

1. At 1440×900 in Chromium, render Editor / Diagram / DocumentChanges / Four Tabs. Both editors show the changed Mermaid source. Only the candidate exposes six sections across four tabs. Open Review and advance to the next edit. Change the selected source, open Discard, choose Keep changes, then restore just Mermaid and finally all remaining edits. Verify preview, title, active source, count, original code and draft removal.
2. Start from No Changes. Edit Sequence, PlantUML, Markdown and Mermaid through CodeMirror. Confirm 4 → 3 after restoring only Sequence, 3 → 2 on Markdown undo, then 2 → 0 and no draft after reload. Long Source was also checked for synchronized scrolling and visible controls.
3. At 1370×825 in Chromium, open Editor / Diagram / SwaggerEditor / Saved Document and Saved JSON. Replace Orders with Updated and 1.0.0 with 2.0.0. Review shows one changed block, with the saved text on the left. Escape returns to editing. Confirm Keep changes, then Discard. Check source, title, draft and undo. Cover invalid YAML, the most recent keystroke and a new document.

## Verification

The lint, full unit and type checks ran against the exact tree above. The Diagramly build also ran after commit. These local checks do not certify the CI deployment. See [results](results.txt) and [sanitized UI observations](tunnel.json).

On the Diagramly development tunnel, the authenticated iframe loaded the local Vite client and served the expected revision. At 1440×900 and 1728×1117, add one temporary comment in each of four DSL buffers, including one inside the editable PlantUML body. Check all four saved and edited panes. Cancel once, discard only PlantUML, then discard everything else. Reopen without publishing. In OpenAPI, add one YAML comment, review, keep it, go back, then discard it. Both documents returned to the saved state. The new properties only describe the interaction. No document text, participant data or account information is included in the observations.

The shared fullscreen editor and OpenAPI editor were exercised in the live development host. Native page editing, other variants, real publishes, concurrency conflicts and error injection were not run on those fixtures. Storybook, unit tests and CI remain separate signals. See the PR for CI progress and the live matrix.
