# PR #1418 evidence: silent retry for the bare-404 save failure

Captured 2026-12-05 from the real product with agent-browser (its own Chrome, robot test account), viewport 1440x900 (stills also 1728x1117).

| | Build | Where |
|---|---|---|
| BEFORE | main (lite-stg staging Lite; bundle checked: contains "publish it first", not the new line) | lite-stg, space SD, draft page |
| AFTER | PR head 2bdc7533b, retry delays 2/4/8 s (bundle checked: contains the new line and the delays `2e3,4e3,8e3`) | whimet6 test site, app "Lite - pr-1418 (Dev)" |

## How the failure is forced

`scripts/force.js` patches `window.fetch` in the Confluence host page (Forge `requestConfluence` calls go through it). It answers:

- `POST/PUT /wiki/api/v2/custom-content` with HTTP 404 and `{"errors":[{"status":404,"code":"NOT_FOUND","title":"Not Found","detail":null}]}` (the production bare Not Found);
- `GET /wiki/api/v2/pages/{pageId}?include-operations=true` (and `&get-draft=true`) with the same 404, so the probe reports `page_unreachable`.

`failWrites=N` lets write N+1 and later through to real Confluence (transient case). Every other request is real.

## Videos (real screenshots at about 2 fps; caption shows real elapsed time and playback speed)

| File | Scenario | Observed |
|---|---|---|
| before-fail.mp4 / .gif | main, Publish clicked 3 times | Each click fails at once. 3 toasts "Failed to save: Confluence could not find this page for your account. If the page is an unpublished draft, publish it first, then try again." present together (DOM count 1, 2, 3). 9 forced calls. |
| after-fail.mp4 / .gif | PR, Publish at 3 s, again at 6 s (button disabled, ignored), again at 32 s and 34 s | Button shows "Publishing…" for about 15 s (4 attempts, pauses 2, 4, 8 s, plus the requests and probes). Then one line "Couldn't sync to Confluence right now. Your changes are kept in this browser." for 8 s; editor stays open, Publish enabled. Second cycle the same. Toast count never above 1. 24 forced calls (2 cycles x 4 attempts x 3). Draft key `new:diagram:page:<id>` present in localStorage. |
| after-transient.mp4 / .gif | PR, failWrites=2 | Attempts 1 and 2 forced to 404; attempt 3 (2nd retry) reached Confluence and saved about 10 s after Publish. No message shown; the editor closed and the macro is on the page. |

## Stills

- `stills/before-*` and `stills/after-*`: editor (code, new), graph editor (new), fullscreen editor (edit of existing diagram), at 1440 and 1728.
- `after-fullscreen-code-edit-*` (captured on 77d890c34, the earlier 15/20/25 s delays): the line was logged by a MutationObserver at about 66 s (16 forced calls: PUT + create fallback POST + 2 probes, x4), but the toast had gone by the time of the still.
- Full and Diagramly variants: NOT RUN (no per-PR deployment of those variants).

## Scripts

`scripts/rec.sh` (frame capture with timed actions), `scripts/act-*.sh` (actions), `scripts/mkvid.py` (captioned MP4/GIF from the frames; `uv run --with pillow`).

Baseline main at capture: dae5de236. Candidate: 2bdc7533b for the videos and `after-line`/`after-transient` stills; the other AFTER stills were captured on 77d890c34, which differs only in the retry delays.
