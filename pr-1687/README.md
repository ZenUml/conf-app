# PR 1687 evidence

All pictures show the same fictional diagram, taken from the same local dev server of the PR worktree.

| File | What it is |
|---|---|
| `page.png` | The diagram in the fullscreen viewer |
| `before.png` | The file that Export PNG downloads with `captureBlob.ts` from `main` (c38990abc) |
| `after.png` | The file that Export PNG downloads at 6c0d55860 |
| `after-core-4.15.3.png` | As `after.png`, with only the main `@zenuml/core` entry replaced by the published 4.15.3 |

Environment: Vite dev server, default (Full) variant, headless Chromium at 1300x900, device scale 2. The Forge bridge is the repository stub and all external hosts, Mixpanel included, are blocked. This is not a Confluence site.

Input: the repository's `seq-fullscreen` sample, with `PurchaseService.createPO(order)` replaced by `validate(order)` to get a self-call.
