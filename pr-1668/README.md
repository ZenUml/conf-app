# Review changes in the diagram and OpenAPI editors

Baseline `d514edb6cff2497fd36f4075c2102fa075e2d618` and candidate `bfa60f1b90304f26667c98663d32f6b7f398ec3b`. The baseline archive uses the two candidate story definitions for identical fictional inputs. Both runs use Lite Storybook in desktop Chrome at 1440 × 900. Candidate Vite reloaded the final editor code after startup. Its startup build label predates the editor history fix. Storybook logged missing service mocks for analytics and space status. These observations cover editor behavior only.

## Repeat the comparison

Use a baseline Storybook on port 6106 and the candidate on port 6006. For each phase (`before`, `after`) and scenario (`diagram`, `properties`, `markers`, `openapi`), replace the uppercase placeholders in [capture.template](capture.template) and pass the function to Playwright CLI run-code in a Chrome session with a writable `captures` directory. Use a clean story on each load.

- In DocumentChanges / FourTabs open Review. Open Discard changes, verify Mermaid is the default, cancel, then choose the edit on line 6 and the deletion of saved line 10. The original writes immediately. The candidate shows two pending rows until Confirm changes. The confirmed state is in confirmed-after.png.
- In DocumentChanges / TypeOnly inspect the 48 px editor header. The old page counts the type switch, the new one shows No changes. In DocumentProperties the combined count drops from eight to seven.
- In DocumentChanges and SwaggerEditor / ScrollbarMarkers hover the second marker. Click it to bring line 36 or 44 into view. In the candidate the left and right scroll offsets match (1015 and 1287 pixels respectively). The markers represent contiguous differences. Row selection still operates per line.
- [Validation observations](validation.txt) include tests of removal scope, raw source recovery and marker jumps on a development Forge tunnel. Only synthetic screenshots are published here. There is no capture of tenant content.

## Limits

Review does not publish. Undo selections are pending until confirmation. The new review has no immediate reapply button. No production release, analytics ingestion check or customer experiment is part of this comparison. The PR links to CI for current staging validation.
