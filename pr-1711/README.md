# PR 1711: @zenuml/core 4.13.1 to 4.15.3

BEFORE: b37bca0d3 with Core 4.13.1. AFTER: the same commit with Core 4.15.3. Same Storybook harness (`scripts/ZzCoreEval.stories.ts`, not committed), headless Chromium from Playwright 1.59.1, 1200x900, synthetic diagrams only, Mixpanel requests answered locally.

- `1`..`5`: 4.13.1 on the left, 4.15.3 on the right. `6`: the editor on 4.15.3 after the text that crashes 4.13.1.
- `surface-diff.txt`: 38 diagrams on page, fullscreen, editor, version history and PNG export; compares participants, messages, texts and sizes.
- `typing-steps.txt`: real key presses, and the key at which 4.13.1 crashes (512 MB heap).
- `regression-tests-*.log`: the two new specs on both versions.
- `7`, `8`: Lite code of commit d03a1d1ba served through the Forge tunnel to an internal test site, 1440x900 and 1728x1117, signed in as a site user, synthetic diagrams. Cropped to the app; the author name is painted out in `8`. In the PDF and Word exports, the images come from the PNG attachments that the tunnelled viewer wrote; the export function itself is the deployed development build.
