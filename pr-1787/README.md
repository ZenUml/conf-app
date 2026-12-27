# PR 1787 evidence

BEFORE: main a2b610125 (src/components/Byline is unchanged since release v2026.12.261914-full).
AFTER: c1b41c3b1 (product code).

- before-production-panel.png: the live panel on an internal Confluence site, read-only, cropped to the panel.
- other before-*/after-*: Storybook stories in src/components/Byline/BylineDiagrams.stories.ts, lite build, 618x529, fixture data.
  BEFORE shots used the same stories on the unchanged component.
- saved-copy-failed: navigator.clipboard.writeText rejects and document.execCommand returns false (request override).

Capture: PRODUCT_TYPE=lite pnpm exec storybook dev -p 6137, then shoot.sh.

Not covered: the editor opening with the example inside Confluence.

## Live checks in Confluence (PR dev environment, Lite, fictional test page)

`live.sh` opens the panel, picks a type, clicks "Draw one like this" or "Start from scratch", and takes a screenshot. Nothing is published.

- `live-<Type>-example.png` and `live-{Sequence,Graph,AsyncAPI}-blank.png`: build of `5a45908e8`.
- `live-{Flowchart,OpenAPI}-blank-beforefix.png`: build of `5a45908e8`, false syntax error bar.
- `live-{Flowchart,OpenAPI}-blank.png`: build of `a258985fe`, after the fix.

## Blank PlantUML tab after "Start from scratch"

- BEFORE: e047bf004 (`PlantUml.vue` of that commit). AFTER: 22ee0ce2c.
- Storybook, lite build, Chromium (Playwright headless), 1200x600. `blank.stories.ts` mounts the Workspace with the document a new Flowchart gets from "Start from scratch"; `blank.mjs` opens the PlantUML tab.
- BEFORE: the newline is drawn and plantuml.com's "Welcome to PlantUML!" picture shows. AFTER: the "Start with PlantUML" empty state.
- The square above the heading is an emoji the capture machine has no font for.
- Not covered: Confluence.
