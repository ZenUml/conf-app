# CSAT review fixes

Comparison uses PR head `f85d7ae9ecfcefea2f8fb9d043016011816dc79d` before the fixes and `ad3de78c16526bfa3f1dab41433bc063346c5f06` after them.

## Headless Storybook

At 1440 × 800 with Mixpanel requests blocked, select 5/5, enter “The export took several tries.” and send with an injected conversation save failure. The original Lite banner stayed on the form and displayed a save error. The fixed Lite and Diagramly banners displayed Thanks. A separate 2/5 submission in the fixed Lite banner stayed on the form, preserved the comment, and displayed the retry error.

- [Before on Lite](before-lite.png)
- [After on Lite](after-lite.png)
- [After on Diagramly](after-diagramly.png)
- [2/5 retry on Lite](after-lite-low-score.png)

Use `storybook.mjs` with Storybook on 6087 (before, Lite), 6088 (after, Lite), and 6089 (after, Diagramly). Copy the candidate CSAT story fixture into the baseline checkout to reproduce the same injected failure. The script takes a screenshot output directory as its only argument. [Browser output](storybook.log)

## Automated regressions

The focused regression run found nine failures against the original behavior and passed all 70 tests against the fix. Each run set Vitest minimum and maximum workers to one. The focused suites cover the operator send attempt, failed rating submission, delayed and detached reservations, stale replies, the three-impression cap, and the newest 50 messages. [Original failures](targeted-red.log) · [Candidate output](targeted-green.log)
