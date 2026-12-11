# PR #1608 preview evidence

- Candidate: PR head `de6fa0427`, deployed by PR validation run 48690182957 to Forge env `pr` on lite-dev. Bundle `index-BWJsD3GF.js`; it contains `headerSpill` (#1601 re-applied) and none of `headerOverflow`, `headerOverflowRestart`, `headerObservedWidth` (the per-frame loop removed).
- Baseline: main `7e87fb385` on lite-stg (Forge env `staging`), bundle `index-D2-OUMMD.js` (no `headerSpill`).
- Headless Chromium (Playwright), test user robot1, viewport 1440x1000 (iframe 221 px in a 3-column layout, 760 px for the embed) and 836x1000 (iframe 199 px).
- Recorder: an init script in the macro iframe samples the header after each paint (rAF, then MessageChannel) for 6 s from the first frame with a header. Each sample stores stage, spill, visible buttons, their x, controls past the iframe edge, and whether Edit is the element hit at its centre.
- Fixtures: API-created pages with fictional content (Order Service demo, a two-page DrawIO graph). Deleted after capture.
- Screenshots are cropped to the header and diagram top.
