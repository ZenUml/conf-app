# Lite welcome skip diagnostics

Candidate 42716d00c62386522a984f757f945aa52ed202f8, tested merge tree 2aeb084b43c08c9fd7e63c7a1639d37f4c4545a0.

These are the screenshots and sanitized request observations attached by the four successful cases in the [PR environment E2E run](https://github.com/ZenUml/conf-app/actions/runs/51016478136), Lite shard 1. The fixture uses the actual deployed frontend in an isolated headless context. It intercepts the existing Forge responses to supply an assignment, tests an existing creation, holds a creator request past its existing deadline, or returns a service error. It holds the iframe close in those denial cases so its independent Mixpanel beacon is observable. The annotation in each denial screenshot is populated only after the real SDK sends the intercepted event. No analytics upload reaches the collector.

| Condition | Observed SDK event | Capture |
| --- | --- | --- |
| Viewer has previously created a diagram | welcome_skipped, already_created | [Screenshot](already_created.png) |
| Creator request times out | welcome_skipped, creator_timeout | [Screenshot](creator_timeout.png) |
| Creator request returns an error | welcome_skipped, creator_failed | [Screenshot](creator_failed.png) |
| Normal dialog opens | welcome_shown only | [Screenshot](shown.png) |

[Sanitized request evidence](intercepted-events.json). The normal capture shows the opened dialog at the impression check. The preview image is still loading in that frame.
