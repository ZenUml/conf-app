# Version history header divider · PR #1761

The baseline is `6c32e7e4916ed36548d2e01feedbbc3ece8f33d8`. The candidate is `226a2b35daa4e45c4ff07e1d41104c010bf87afa`. Local checks used the candidate component before commit. Its Git blob is `8c293b4b1096e39b72679a6b81af228c6e9d1f53`.

## What to compare

The screenshots show the Lite Storybook Markdown (page entry) and Editor (fullscreen entry) fixtures in Chromium with a simulated 70 px host header. At 1440×900 and 1728×1117 the original top row contains just the vertical divider's endpoint when the panel is open. The candidate paints one complete row in the same color as the original bottom edge. Both headers remain 56 px high. The visual checks cover both panel positions.

## Reproduce

1. Run Lite Storybook with `PRODUCT_TYPE=lite pnpm exec storybook dev --host 127.0.0.1 -p 16136 --no-open --ci` at each revision.
2. With Playwright CLI open on a blank tab, use `run-code --filename=before-local.js` on the baseline and `run-code --filename=after.js` on the candidate from the repository root. Keep the capture scripts under `output/playwright/divider` and provide their paths to the CLI. They use dummy application chrome above the real story iframe.
3. Put `verify.cjs` in the same directory as the PNG files and run it with Node and the repository's sharp dependency. The [pixel counts](pixels.txt) are for the two matching stories shown here. The after script also covers the FromPage and Unavailable stories.

## Live checks

Lite Forge Tunnel, 1536×731 native viewport. The history iframe loaded the candidate's Vite stylesheet. With the panel expanded and collapsed, the page entry showed a single continuous line across all 1536 CSS pixels. The fullscreen entry matched its lower divider across the available 1530 CSS pixels beside the scrollbar. The back button returned to the fullscreen viewer. Cross-origin iframe sizes did not match the two emulated viewports, so the live observations above apply only to native size. The bundle contains only fixture images.

## Local checks

Lint passed with warnings, Lite built, all 48 history tests and 6 impact map tests passed. The pre-build suite passed 13,013 tests, including two from the saved build's route file, and skipped five. The additional post-build check in `src/utils/prefetch/builtManifest.spec.ts` failed on both revisions with the same initial preloads, `samplePageContent-fKJBe0SJ.js` and `pilot-BxaZ2CBI.js`. Neither chunk is changed by this patch.
