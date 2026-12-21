# Review changes in diagrams, OpenAPI and AI Repair

These images use fictional Storybook inputs. No live document or account is shown.

- The diagram and OpenAPI comparison starts at 8601344b7. The AI Repair comparison starts at e96e22fdb, before the right-edge map fix. The PR base moved to 87e8e8f28 during review.
- All after images use 3465164b16ed9e92c09962adb51ed46d3f00e82a. The only change since 608f3d44a is a browser test locator.
- Run the Storybook dev server and open the story in an isolated browser context. The Playwright function in capture.template uses the placeholders PORT, DIR and WHICH (before or after) to capture the first three pairs.

## Steps

1. In Editor / Diagram / DocumentChanges / Four Tabs, open Review changes, choose Sequence and revert its only change. The original text reappears, the active tab remains visible at zero and the total drops from six changes to five. Confirm changes is still available.
2. In SwaggerEditor / Saved Document, add the four comment lines from the template at the top. Review them as one block. Drag over the two middle lines and revert those two lines. Only the outer lines remain in the preview.
3. In SyntaxErrorBox / Preview Dialog, choose View changes. The line 7 marker is visible even when the full source fits. Preview hides the map and returning restores it.
4. In SyntaxErrorBox / Long Repair Diff, click the second marker to center line 42. Wheel, drag and keyboard navigation move both panes together.
