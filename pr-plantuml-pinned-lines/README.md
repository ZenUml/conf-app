# PlantUML pinned lines

BEFORE: 9c6f7688d (main). AFTER: 067b887ee. Local Storybook, Playwright Chromium 1440x850, real key presses; paste is a synthetic ClipboardEvent.

Script: tests/ui-details/editor-plantuml-pinned-lines.spec.ts on the PR branch.
Steps: new diagram, PlantUML tab, Ctrl+End, Backspace, type "note". BEFORE leaves only the last letter in the body.
