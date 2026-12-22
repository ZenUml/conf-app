# PR 1681 · Lite Fullscreen access request

Open Fullscreen from an ordinary test Sequence diagram in Confluence. A browser-scoped fixture supplies the unpaid decision, the 100-diagram limit and a user with no existing request. It does not submit an access request.

| Viewport | Before | After |
| --- | --- | --- |
| 1440 × 900 | [before-1440.png](before-1440.png) | [after-1440.png](after-1440.png) |
| 800 × 900 | [before-800.png](before-800.png) | [after-800.png](after-800.png) |

The before images come from the [isolated Lite pr-1652 build](https://github.com/ZenUml/conf-app/actions/runs/50482388366), head `c4bcfad8ec4cf8edcf5c6951a709118d6cd30e3d`. Its Fullscreen recovery components match the PR base `0b1f3fed614062123f4d6ce0b59dd03f1f55980b`. The installed development build skips the metrics cache, so the browser uses its existing count override and intercepts the paid and recovery lookups.

The after images are unchanged files from the [Lite E2E screenshot artifact](https://github.com/ZenUml/conf-app/actions/runs/51076182866/artifacts/17553499111) for PR candidate merge `5ecb03bc53e7b7c02783d868b6ad1293d1cdf221`, head `2f9efa7377bde361e3fd3cc7427e4455db7dc927`. The tested spec verifies the exact title and two lines of copy, all four choices, the buttons, fit and separation from the controls, and returning to the inline diagram. No clipping or overlap is visible in either screenshot.
