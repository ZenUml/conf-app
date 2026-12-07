# ADR-0013 release 3 — Diagramly production, flag ON (rollout step 1)

- **Change:** Developer Console, app Diagramly For Confluence (`01ede8b1-…`), flag `local-first-sync-enabled`, rule `Everyone`: production chip ON. Activity row `2026-12-07 00:55 UTC`, API history `2026-12-07T00:55:36.852Z` ("applied environments changed from development, staging to development, staging, production"). Account: support@zenuml.com. Full and Lite flags untouched (Full history still only `CREATED 2026-12-05`). Screens: [console/](console/).
- **Build in production:** `v2026.12.061816-diagramly` (`dd80748c1`, contains `38d7d51e5` and #1453), read from the Diagramly iframe bundle (`index-B-la6CqF.js`) on 2026-12-07 00:58 UTC.
- **Site:** zenuml.atlassian.net (our internal site, Diagramly production install), space ZS; author support@zenuml.com (persistent agent-browser profile, headless Playwright). The macro was picked by the description "Diagramly for Confluence" (Full is installed on the same site with the same macro name); the Publish requests went to the Diagramly iframe (`01ede8b1-…`).
- **No override:** `localStorage['zenuml.localFirstSync']` in every macro iframe = `null` in both runs. Proof the real flag reads ON: new macro configs carry `draftKey`, and the editor closes after a forced failure.
- **Forcing:** request override of `docs/adr/0013-assets/forced-failure-recording.md`, script [`../scripts/rec5.mjs`](../scripts/rec5.mjs) (`rec4.mjs` + author profile, a `normal` scenario and bundle/flag logging). Every hit is in [logs/](logs/).

| Run (UTC) | What happened | Evidence |
|---|---|---|
| 00:57–00:58 normal Publish | real create POST passed; editor closed; no sync icon; page config `{draftKey, customContentId: 3213295877}` | [MP4](prod-dia-normal-publish.mp4), [log](logs/normal.log), `shots/normal-*` |
| 00:59 forced failure | 4 create POSTs + probes answered 404; editor **closed** (00:59:34); cloud icon `not_synced`; tooltip "Not synced yet / This diagram is saved in this browser. Will retry later." in the page editor and in the published view; config `{draftKey}` only; one local copy `zenuml.sync.<cloudId>.dk:<draftKey>` | [MP4](prod-dia-forced-fail-close-icon.mp4), [log](logs/create-fail.log), `shots/fail-*` |
| 01:05 author view, no override | background sync's create POST passed; icon gone; local copies `[]` (the "Syncing…" state was over before the first hover, so it is not on the recording) | [MP4](prod-dia-author-view-synced.mp4), [log](logs/view.log), `shots/view-*` |
| 01:07 cleanup | both pages trashed and purged, GET 404 after | [log](logs/cleanup.log) |
