# Lite welcome exposure timing

Baseline 8267c6e8f798cca640dea8d77ec8e424cfefe5c0. Candidate 73bd9b260cf44a0580362232222a3d2ae6bcdb87.

The cross-origin Forge fixture uses the real Vue modal and a synthetic bridge in a 1100×760 browser viewport. Every Mixpanel and Clarity upload is intercepted. A fixture-only badge in the outer page shows the number of actual intercepted welcome impressions at capture time.

| Chromium phase | Baseline | Candidate |
| --- | --- | --- |
| Host transparent | [One impression](before-transparent.png) | [Zero impressions](after-transparent.png) |
| Host visible | [One impression](before-visible.png) | [One impression](after-visible.png) |

The [per-browser comparison](comparison.json) includes an initially visible dialog, a 650 ms transparent interval followed by a 200 ms synthetic fade, Escape before reveal and a background-to-foreground tab. Chromium 159 waits for its visibility confirmation. Firefox 148 and WebKit 26.4 emit once on geometric intersection because the browser gives the iframe no visibility observation for the cross-origin host. All three preserve the Escape impression/dismissal pair. The visibility signal does not resolve the first partially visible frame.

The [two failing baseline assertions](regression-before.log) show the early impression. Apply only the candidate's changes to the Chromium browser test file on the baseline to reproduce the red checks. To rerun the comparison, start the [Vite fixture server](serve.mjs) for the baseline at 6327 and the candidate at 6328. From the candidate checkout run the [browser probe](three-browsers.cjs) with `REVIEW_RUN=chromium`, `firefox` or `webkit`. Install those Playwright browser engines using the development environment's standard browser setup.
