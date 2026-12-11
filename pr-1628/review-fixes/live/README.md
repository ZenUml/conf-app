# CSAT review fixes in CI-deployed Lite

The feature commit was `ad3de78c16526bfa3f1dab41433bc063346c5f06`. [PR validation](https://github.com/ZenUml/conf-app/actions/runs/48901175286) deployed the PR merge candidate `ff01f86eac16e28d0a8ec12d5038b8532607250f`. [Lite staging deploy](https://github.com/ZenUml/conf-app/actions/runs/48901712593) used the feature commit directly. The browser checked the Pages version and Forge client commit marker before exercising either site.

Headless Chromium used the staging robot at 1440 × 900 with Mixpanel blocked. It armed the existing local rating marker on the test page and intercepted the Forge relay to return HTTP 503 for the CSAT conversation POST.

1. Submit 5/5 and “The export took several tries.” The banner shows Thanks.
2. In a fresh context, submit 2/5 with the same comment. The banner keeps the form and the comment. Restoring the POST and retrying opens a conversation.
3. Send a synthetic team reply twice with the same attempt ID. D1 contains one team message. Hold the successful reservation response open in the browser. The rating appears and D1 stays at zero. Release the response and wait for the reservation to expire.
4. Reload and display the reply on three consecutive loads. D1 counts each mount once. Reply in the thread and retry the original team attempt. The thread stays open. Send identical team text with a new attempt ID and check that D1 records a second team message and resets the count.
5. Resolve the conversation and confirm eligibility clears. On staging, hold a second tab's successful pending lookup, resolve in the first tab, and release the lookup. Verify the reservation returns no reply and the second tab shows the rating.

| State | PR slot | Lite staging |
|---|---|---|
| 5/5 reaches Thanks after 503 | [PR slot](pr-5-thanks.png) | [Staging](staging-5-thanks.png) |
| 2/5 stays retryable after 503 | [PR slot](pr-2-error.png) | [Staging](staging-2-error.png) |
| Rating appears while reply reservation is delayed | [PR slot](pr-slow-claim-rating.png) | [Staging](staging-slow-claim-rating.png) |
| A mounted reply counts against the budget | [PR slot](pr-mounted-reply.png) | [Staging](staging-mounted-reply.png) |

[PR slot results](pr.log) · [Lite staging results](staging.log)
