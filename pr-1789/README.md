# PR 1789: Export PNG after zoom or pan

- BEFORE: main 48296fc94. AFTER: f3902d5a5.
- Storybook on localhost, Chromium (Playwright), viewport 900x420, synthetic diagrams only.
- Steps per story: Export PNG at rest; Zoom in until disabled or four times; drag; Export PNG again.
- `repro.mjs <before|after>` runs the steps and saves the downloaded PNGs.
- Result BEFORE: the zoomed export differs from the export at rest for all three. AFTER: byte-identical for all three, and the export at rest is byte-identical before and after.
- Not covered: Confluence (Forge tunnel or staging).
