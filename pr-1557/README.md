# PR #1557 evidence: macro_save_failed on a failed Publish (local-first-sync-enabled ON)

Both runs: headless Playwright Chromium (`capture.mjs`), robot test account, new page, insert a new Diagram macro, apply a starter template, type one line, then Publish with the create `POST /wiki/api/v2/custom-content` answered 404 (`create404` override from `docs/adr/0013-assets/forced-failure-recording.md`). Flag forced on by `localStorage['zenuml.localFirstSync']='on'` (init script, all frames). Every POST to Mixpanel from every frame is logged with the event names it carried. Test pages deleted afterwards (DELETE 204).

| | BEFORE | AFTER |
|---|---|---|
| Site / build | full-stg, CI-deployed staging `ci-5f1d1b064d5a…-full` (main) | whimet6, CI-deployed PR dev environment `pr-1557-5820189b…` (this PR) |
| Time (UTC) | 2026-12-09 06:51 | 2026-12-09 07:06 |
| `macro_save_failed` request before the editor closed | **none** | **beacon** (`failure_reason: http_404`, `operation_mode: create`) |
| `diagram_sync_deferred`, `macro_authoring_ended` (`had_input: true`), `save_failed` | sent | sent |

Logs: [before](before-mixpanel-requests.log), [after](after-mixpanel-requests.log). Space keys and cloud ids are redacted.
