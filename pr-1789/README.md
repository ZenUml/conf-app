# PR 1789: Export PNG after zoom or pan

- BEFORE: main 48296fc94. AFTER: f3902d5a5.
- Storybook on localhost, Chromium (Playwright), viewport 900x420, synthetic diagrams only.
- Steps per story: Export PNG at rest; Zoom in until disabled or four times; drag; Export PNG again.
- `repro.mjs <before|after>` runs the steps and saves the downloaded PNGs.
- Result BEFORE: the zoomed export differs from the export at rest for all three. AFTER: byte-identical for all three, and the export at rest is byte-identical before and after.
- Not covered: Confluence (Forge tunnel or staging).

## Confluence (PR dev environment, commit f3902d5a)

Synthetic diagrams, 1280x800, Fullscreen: Export PNG, then zoom in five times and drag, Export PNG again.
The PNG was read from the blob the export handed to the download.

| Diagram | Size | MD5 at rest | MD5 zoomed |
|---|---|---|---|
| Sequence | 1000x1459 | e3e50542a950dc2cb95b86b24739e5e8 | same |
| Mermaid | 1230x540 | 778405a60202d1b5c83c91389e0b738b | same |
| Graph | 1228x84 | 4b29bbfc0bc3f4a5dc3c46929d9df0cb | same |

## Multi-page Graph: turn the page after a zoom, then export

- BEFORE: f3902d5a (`ForgeGraphViewer.vue` of that commit). AFTER: the same checkout with this change.
- Storybook, Chromium (Playwright headless), viewport 900x420, synthetic two-page graph (`multipage.stories.ts`), driven by `multipage.mjs`.
- Zoom in on page 1, then reach page 2 with the Next page button, or with the "Go to page 2" link inside the diagram. Export PNG, Download.

| Run | Size | MD5 |
|---|---|---|
| at rest (BEFORE and AFTER) | 848x62 | 46dff7028143e3a551f18bbf5b56c566 |
| BEFORE, button and link | 850x74 | dffb4e9cf75960a0d9ddcf6acd084eec |
| AFTER, button and link | 848x62 | 46dff7028143e3a551f18bbf5b56c566 |

Not covered: Confluence was not re-run for this change.
