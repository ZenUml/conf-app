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

## Confluence sites, fffc53b89

A different fictional diagram with a self-call, a group and REF, on our own test sites. Test pages were deleted after the run. Mixpanel was intercepted and no feedback was sent.

| File | What it is |
|---|---|
| `site-*.png` | whimet6, build deployed by CI (`pr-1687-fffc53b89...`), environment `pr-1687`, Lite, headless Chromium, 1440x1000, device scale 2 |
| `site-page.png` / `site-backup.png` | The macro on the page / the PNG backup this build saved |
| `site-white.png` / `site-transparent.png` / `site-clipboard.png` | Export PNG on white / on transparent / Copy image, original files |
| `site-feedback.png` | The capture shown in the feedback dialog |
| `site-pdf-page.png` / `site-word-image.png` | Page 1 of the PDF export / the image inside the Word export |
| `site-white-scrollbar.png` | Export PNG on white at 9e0cfe034, before the scrollbar fix |
| `tunnel-*.png` | diagramly, Forge Tunnel, `development` environment, Lite, macro served by local Vite, headless Chrome |
| `tunnel-backup.png` | Saved by the first page view of that run, before the browser was restarted with a uniform device scale |
| `storybook-white.png` | Story `SequenceFullscreenExportFidelity`, Export PNG |
