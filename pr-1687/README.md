# PR 1687 evidence

- `page.png`: the diagram as the viewer shows it.
- `before.png`: the PNG that Export PNG downloads, before the fix.

Environment: production build of tag `v2026.12.230024-lite` (0b1f3fed6), Lite, opened locally in headless Chromium at 1300x900, device scale 2. `src/model/captureBlob.ts` is identical to `main` at c38990abc. The Forge bridge is the repository stub and all external hosts, Mixpanel included, are blocked. This is not a Confluence site.

Input: the repository's `seq-fullscreen` sample, with `PurchaseService.createPO(order)` replaced by `validate(order)` to get a self-call.

No picture of the final fix is here yet.
