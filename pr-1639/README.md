# Single-change undo in Review changes · PR #1639

Baseline `e746f28b61534e8d35ce6df9846dd3da13d24256` and candidate `9e98b85ae56c9f87fdabf1f31f818cb347fa3c87`. The reviewed candidate is byte-for-byte the patch tested before commit (Git diff SHA-256 `e872e85ffec798a6a8284be95aeeb1ec290ab535e315394f61b9baaf4c25a3f0`).

## Reproduce the screenshots

Use Storybook in desktop Chrome, 1440 × 900. The baseline runs an archive of the base revision with only the candidate's DocumentChanges.stories.ts fixture to make the two inputs identical. All screenshots show fictional data.

1. Open Editor / Diagram / DocumentChanges / MultiLineChange, then Review. Hover the third aligned row of the first change in the left pane. Compare [before](before-dsl.png) and [after](dsl-hover.png). The new block-level action is hidden at rest. Undo restores the saved pair of lines, leaving the other five changes. [See the footer and remaining changes](dsl-undone.png). Press Enter while Redo has focus to restore the four edited lines.
2. In SwaggerEditor / SavedDocument, change info.title to New Orders. Replace the comment immediately before paths with `# Revision 2.0.0`. Review and hover the first changed line. [Before](before-yaml.png) has no single-change command. [After Undo](yaml-partial.png) restores the title and preserves the comment.
3. In SwaggerEditor / SavedJson, make the same title edit and set paths to an object with one entry `"/v2.0.0": {}`. Use two-space JSON indentation. Compare [before](before-json.png) with [after title Undo](json-partial.png). Redo restores the exact edits in both formats.

## Test notes

- Both 1440 × 900 and 1728 × 1117. Storybook showed six changes in four tabs, five after Undo and six after Redo. Sequence, PlantUML and Markdown tabs with only one change disappeared after Undo and returned after Redo. YAML and JSON both showed 2 → 1 → 2 → 1 → 0.
- Diagramly development tunnel. The embedded editor loaded the Vite client and local source. PlantUML at 1728 × 1117 and OpenAPI at 1440 × 900 each had two unrelated changes. Undo removed only the first test marker from the local draft. Focus moved to Redo and Enter restored both. Undoing both left No changes and no draft for the test document. OpenAPI returned exactly to the initial 801-character source.
- The component tests cover restore failure without losing another window's draft, scope, focus visibility, and event properties. No customer content or account information is included.
- Lint, typecheck ratchet and Diagramly build passed. Unit tests with seed 1797246802672 passed (12056 passed, 3 skipped). Seed 1797246923624 failed in five GenericViewer tests on both the unchanged base and the feature branch.
- The PR description tracks CI, the live variant matrix and untested cases. No production release is part of this change.
