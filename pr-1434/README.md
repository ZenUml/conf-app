# PR #1434 evidence — ADR-0013 release 3 (local-first saving)

- **BEFORE:** `main` `c9f7c8496` (release 2: retries, then the editor stays open with a neutral line). Recorded in ADR-0013 §5.0 (`docs/adr/0013-assets/release2-after-fail.gif`).
- **AFTER:** PR head `40eed2b87` (all scenarios) and `7329d5339` (Graph tooltip re-shot after the left-anchored tooltip fix; no other runtime change).
- **Where:** real Confluence, real editors, robot test account.
  - `whimet6.atlassian.net` — Forge env `pr-1434` (PR dev environment), space `WHIMET6`. The extra page banners and byline items are other PRs' dev installs on the same site.
  - `lite-dev.atlassian.net` — PR validation slot (Forge env `pr`, run 47496251839 deployed `40eed2b`), space `SD`. Used for the second account (an org-admin account, separate browser), which is not a member of whimet6.
- **Browser:** Playwright headless Chromium 1440×900, never the daily Chrome.
- **Failure forcing:** the request override of `docs/adr/0013-assets/forced-failure-recording.md`, from a context-level route: `POST /wiki/api/v2/custom-content` and/or `PUT /wiki/api/v2/custom-content/<id>` answer the production signature (HTTP 404 `{"errors":[{"status":404,"code":"NOT_FOUND","title":"Not Found"}]}`); the save-failure probe `GET /pages/<id>?include-operations=true` answers 404 (transient shape) or, for E1, a readable page whose operations lack create. Every override hit is in `logs/*.log`.
- **Real time:** captions say which part of the recording a segment is; the only cut is the 5-minute wait (background sync runs at most once per 5 minutes per diagram per browser). To make **Syncing…** visible, the successful create was delayed 4 s by the route (not failed).
- **Cleanup:** every page created here was deleted and purged (and drafts deleted); its custom content returns 404 afterwards (`logs` end of run / PR comment).

| Scenario | Video | Key shots |
|---|---|---|
| Code editor: Publish with forced failure → closes → icon → tooltip; 5 min later override off → Syncing… → icon gone | `video/r3-code-create-fail-sync.{gif,mp4}` | `shots/code-0*.png` |
| Another browser (same account, no local copy) before / after sync | — | `shots/code-05…`, `shots/code-08…` |
| Another **account** before / after sync (lite-dev) | `video/r3-other-account.{gif,mp4}` + author side `video/r3-other-account-author-side.*` | `shots/other-account-0*.png` |
| Failed edit of an existing diagram (PUT + POST 404) | `video/r3-code-failed-edit.*` | `shots/edit-0*.png` |
| Transient failure that succeeds within the retries (2 × 404, then real) | `video/r3-transient-no-icon.*` | `shots/transient-01…` |
| E1: at Publish (editor stays open, cause named); background attempt → Failed tooltip | `video/r3-e1-permission.*` | `shots/e1-0*.png` |
| Graph (draw.io) editor, title left empty (auto-named) | `video/r3-graph-create-fail-sync.*` | `shots/graph-0*.png` |
| Storybook: every icon state, hovered | — | `shots/sb-*.png` |
| **Bound**: flagged macro found by draftKey, opened from the page editor and published; ADF config before `{draftKey, updatedAt}`, after `{draftKey, customContentId, updatedAt}` (`logs/bind.log`) — build `fcd5a2a` | `video/r3-bind.*` | `shots/bind-0*.png` |
| Failed edit of a Bound diagram → Fullscreen shows the icon → 5 min later the view PUTs the edit, reloads with the new version; another browser sees the new version — build `fcd5a2a` | `video/r3-edit-sync.*` | `shots/editsync-0*.png`, `shots/fullscreen-01…` |

Scripts: `scripts/rec3.mjs` (driver: `flow`, `transient`, `e1`, `cleanup`), `scripts/cut.py` + `scripts/caps.mjs` (cut + caption).

Not covered by a recording: the conflict banner — unit tests only (`editorSeed.spec.ts`, `restoreOffer.spec.ts`).
