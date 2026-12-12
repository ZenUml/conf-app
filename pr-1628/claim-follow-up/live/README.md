# CI-deployed Lite

[PR validation](https://github.com/ZenUml/conf-app/actions/runs/48904117034) deployed merge candidate `bb5fa00dddfa266d892666395f2e2ba893868ccb`. [Lite staging CI](https://github.com/ZenUml/conf-app/actions/runs/48904054123) deployed head `28bf844b41e8ab618e5d78cf763e207ba06db68f`. The browser checked the Pages version and the Forge client commit marker before each run.

Headless Chromium used the staging robot at 1440 × 900 and blocked Mixpanel.

1. Submit 5/5 with a comment and hold the conversation POST. The banner shows Thanks before the POST completes.
2. In a fresh context, submit 2/5 and inject a POST 503. The comment stays in the form and the UI offers a retry. The real POST opens a conversation when retried.
3. Add a team reply to the synthetic conversation. Hold the successful PUT response until the rating appears. D1 records one showing. On the next two loads, the preview mounts. D1 records three total claims, and the next lookup finds no eligible preview.
4. Seed 52 alternating synthetic messages in this thread, ending with a team message. The returned 50 messages start at the later user reply marked “Synthetic message 3.” That reply carries no score. Resolve the fixture and check that lookup returns no pending preview.

| State | PR slot | Lite staging |
|---|---|---|
| Thanks while POST is pending | [PR slot](pr-slow-post.png) | [Lite staging](staging-slow-post.png) |
| 2/5 retry after HTTP 503 | [PR slot](pr-2-error.png) | [Lite staging](staging-2-error.png) |
| Rating remains visible when the claim is late | [PR slot](pr-late-claim.png) | [Lite staging](staging-late-claim.png) |
| Later user reply at the top of the thread | [PR slot](pr-long-thread.png) | [Lite staging](staging-long-thread.png) |

[PR slot results](pr.log) · [Lite staging results](staging.log)
