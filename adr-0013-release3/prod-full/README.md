# ADR-0013 release 3 · Full production

Full production build `v2026.12.122052-full` (`d2b98c084`). On 2026-12-14 at 00:42:27.714 UTC, the Forge flag `local-first-sync-enabled` was enabled for production under the Everyone rule. The audit record reads “‘Everyone’ applied environments changed from development, staging to development, staging, production.”

[Console before](01-before-production-off.png) · [Console after reload](02-after-reload-production-on.png) · [Activity](03-activity.png)

Production verification used the internal ZenUML sandbox site and the Full code macro, with a fresh Playwright headless context for each pass at 1440 × 900. The E2E interception acknowledged Mixpanel requests locally. The Forge iframe had no local flag override.

| Check | Observed |
|---|---|
| Normal Publish | At 00:45:32 UTC the Confluence create returned 201. At 00:45:36 the editor closed. Published page ADF guest parameters held a `draftKey` and `customContentId`. No cloud icon in the author view. [Video](normal-publish.mp4) |
| Forced Publish | Context-level routes returned the Confluence v2 404 envelope for the create POST and its page-operation probes, starting with one Publish click. At 00:46:37 UTC the editor closed. Published page ADF had a `draftKey` without `customContentId`. The author view showed `not_synced` and tooltip “Not synced yet / This diagram is saved in this browser. Will retry later.” There was exactly one local copy for that key. [Video](forced-failure-and-retry.mp4) · [Tooltip](not-synced.png) |
| Author view after retry interval | The same author view reopened once after the 5-minute retry interval. The background create returned 201 at 00:52:22 UTC. The diagram rendered with the cloud icon gone, and the local copy cleared. [Video](forced-failure-and-retry.mp4) · [Synced author view](after-retry.png) |
| Cleanup | Normal publish page: trash 204, purge 204, GET 404. Forced publish page: trash 204, purge 204, GET 404. The first harness attempt stopped at the macro picker before Publish. Its draft DELETE returned 204 and its final GET returned 404. |

Recordings are excerpts of the headless sessions. The retry recording cuts the wait between the two author views. Images and recordings omit unrelated parts of the sandbox.

[Full baseline and per-day counts](baseline.txt)
