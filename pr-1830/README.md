# PR 1830 evidence

All diagrams, names and accounts are synthetic or test accounts.

## 1. Real conversion output, in-memory Confluence

Branch head `cb04d0525`; BEFORE is `main` at `a5bb39889`. Headless Chromium runs the real app code: the conversion tick makes the Full copies, then the real viewers and editors open them. Replaced: the Forge bridge, the Forge API, the job queue answer and Confluence itself (`tests/fakeConfluence.ts`). Every backend call answers 404. Source: `harness/`. Its scripts use fixed local paths; read them as a record, not as a tool.

| File | Shows |
|---|---|
| inline-before-after.png | The four converted diagrams on the page. `main` names the app, this PR names the original maker |
| fullscreen.png | The same four in fullscreen |
| embed.png | The same four through the Embed macro on another page |
| edit-*.png, saved.png | Each diagram changed in its real editor, then the page after Publish |
| restore.png, restored.png | Version 1 restored through Version history, then the viewer |

Result of one conversion job over two pages that hold the same four diagrams:

| Page draft | `main` | This PR |
|---|---|---|
| One empty paragraph after the last macro | skipped | 4 macros converted |
| A sentence that is not published | skipped | skipped; page unchanged, 0 copies |

`main` skips the first page, so the BEFORE picture uses that page with a clean draft.

## 2. Hand-made fixtures on test sites

Commit `c2df5f5a5` (CI build `ci-a1c108680`, merged with `a5bb39889`). The product code of this PR has not changed since.

| File | Shows |
|---|---|
| before-full-converted.png | A copy made by the real Full conversion on the production build before this PR. The line names the app |
| before-lite-stg.png | `main` build on Lite staging, a copy written through the REST API with a `liteSource`. The line ignores it |
| after-lite-dev.png | This PR on lite-dev, the same kind of REST fixture. The line names the recorded author. "Chat Notifications" is a stand-in account |

The last two are not output of the conversion.

## Not covered

A conversion by a deployed Full app with this code. Steps: [live-test.md](live-test.md).
