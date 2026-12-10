# PR #1575 Part 2: network capture after merging main (#1602, #1603)

- Build: bundle `index-ieHFP7xx.js`, version `pr-1575-81d9dfdae5e8e3e2eb945b8afde1676ff29a939d` (PR dev environment, internal site whimet6, Forge env `pr-1575`).
- Session: 2026-12-10 22:19:49Z to 22:23:19Z, headless Chromium, robot1 storage state. 12,899 requests.
- Triggers reached (steps.json):
  1. 22:20:11Z page 264732673 loaded, 6 macros.
  2. 22:21:37Z Magic layout feedback prompt shown, page 264700083 macro 1 (magic-prompt.png).
  3. 22:23:11Z comment thread opened, page 264634571 macro 0.

| Item | Expected | Observed |
|---|---|---|
| `report_macro_metrics` sent | 0 | 0 |
| `magic_layout_feedback_prompt_shown` sent | 0 | 0 |
| `diagram_comment_thread_opened` sent | 0 | 0 |
| `macro_viewed` sent | >= 1 | 5 (all carry app version pr-1575-81d9dfd...) |
| HTTP 403 responses | 0 | 0 |
| Remote calls (inside Forge GraphQL) answering 403 | 0 | 0 |
| metrics-cache calls (`/metrics-cache/*`) | 0 | 0 |

Remote calls seen through invokeRemote, inner status from the GraphQL body: targeted-survey 63x200, diagram-impact 19x200, space-status 19x200, forge-user-behavior 7x200, diagram-impact/view 7x200, user-cohorts 1x200.

All Mixpanel track posts: 5, all HTTP 200; event names `macro_viewed` 5, `$identify` 1.

Files: `session.har` (full HAR), `requests.json` (request log with GraphQL response bodies), `steps.json`, `counts.json` (from `netcount.py`), `magic-prompt.png`.
