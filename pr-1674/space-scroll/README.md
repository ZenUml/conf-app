# Welcome title Space regression

Baseline `02909bf24809518f89bc7c41aedc7a8c8f68b22a`, candidate `d7d29a09485362622bd407188c658bd4673a4634`.

The screenshots show the exact Forge PR preview after Space on its focused heading. A browser fixture sets the dialog to 478.1875 px of content inside a 950 × 460 px iframe, matching the measured CI case. Both screenshots contain only the dialog. The assignment and claim were fixtures and analytics requests were blocked. On the old revision, scrollY went from 0 to 18 and the preview's top went from 140 to 122. On the candidate, scrollY stayed 0, the tab row and preview stayed at 78.5 and 140, and no scroll event fired. The old revision recorded 11 px during the animation; the exact cross-tab sampling sequence from the first CI failure was not independently reproduced.

The new Playwright regression failed on the baseline for that scroll and preview movement. At the candidate head the new test and the original preview-position assertion both passed ten serial runs with one worker and no retries. The complete local welcome spec also passed all 12 tests. Storybook confirms the same overflow case.

In the deployed preview, forward and reverse Tab stayed reachable. Escape still closed the modal. Both Space and Enter still activated X and the gallery button when each had focus. The heading retains its native heading semantics and programmatic focus. No screen reader was run.
