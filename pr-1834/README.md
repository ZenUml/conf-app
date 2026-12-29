# Evidence: note on version 1 of a converted diagram

BEFORE: `main` at `41bb0368f`. AFTER: `8957080d8`. Storybook, story `Viewer/VersionHistory/ConvertedFromLite`, headless Chromium, 1280x760 and 700x760. Synthetic diagram and people. BEFORE uses the same story file with only the shape of the author lookup adapted.

| File | Shows |
|---|---|
| before.png, before-narrow.png | Version 1 shows the app's name and no reason |
| after.png, after-narrow.png | The note under version 1, wrapped |
| after-restore.png | After "Restore" on version 1: version 5 names the person who restored it, the note stays |

Without `white-space: normal` on comments the story's check fails: the row needs 404 px and has 399 px.
