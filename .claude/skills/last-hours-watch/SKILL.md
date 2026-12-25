---
name: last-hours-watch
description: Check the Conf App error events of the Mixpanel "Last hours" board for a lookback window and compare each error signature with a catalog of known errors. Reports signatures never seen before and known signatures running above 3x their baseline. Use for "any new errors", "check the Last hours board", "error spike?", or a scheduled error watch.
---

# Last hours watch

Read-only. Mixpanel project 3373228, board "Last hours" (id 11235796).

## Run

```bash
S=~/workspaces/zenuml/conf-app/.claude/skills/last-hours-watch/scripts   # main checkout
python3 $S/check.py              # last 24 h
python3 $S/check.py --hours 6
python3 $S/check.py --hours 168 --all        # add stats for every signature
python3 $S/check.py --save-raw /tmp/x.json   # keep raw rows (names tenants: keep private)
python3 $S/check.py --input /tmp/x.json --now 2026-12-04T12:00:00Z --hours 24   # offline
python3 -m unittest discover -s .claude/skills/last-hours-watch/scripts -p 'test_*.py'   # tests, from the repo root
```

## Data: private/

The catalog and the run state name real tenants, so they are not in this public repo. They live in
the private submodule, in `private/operations/last-hours-watch/`:

| File | In git | Content |
|---|---|---|
| `known_errors.json` | yes (conf-app-private) | the catalog, see below |
| `reports/2026-12-04-classification.md` | yes (conf-app-private) | the A/B/C classification the catalog was built from |
| `state.json` | no (gitignored) | the scheduled watch's run state, rewritten each run |

The scripts find this directory from their own location, not from the cwd: `<checkout that holds
the script>/private/operations/last-hours-watch`. A worktree usually has no `private/`; run from
the main checkout, or set `LAST_HOURS_WATCH_DATA` to the directory. If `known_errors.json` is not
there, the scripts exit non-zero with a message naming the path. `--catalog FILE` replaces only the catalog.

Auth: `MIXPANEL_SA_USER` + `MIXPANEL_SA_SECRET` from the environment,
else `~/workspaces/zenuml/conf-app/.env.mixpanel`. Exit code is non-zero only on an error.

## Data sources (2026-12-07)

| Source | When | Cost |
|---|---|---|
| Raw Export API (`data.mixpanel.com/api/2.0/export`) | every online run | about 20 s for 24 h |

The output field `source` says which one answered (`export` or `input`). Online runs do not
probe JQL or fall back from another source. `--source auto` and `--source export` are retained
as compatibility parameters; both select Raw Export. `--input` remains the offline path and
does not make a network request.

## Scope

| Rule | Value |
|---|---|
| Events | the board's "Error Events (hourly)" report (bookmark 90479608): `save_failed`, `update_custom_content_error`, `save_existence_check_failed`, `load_macro`, `load_custom_content`, `render_failed`, `customcontent_orphan_observed`, `load_custom_content_v2_missing`, `attachment_upload_failed`; plus `viewer_load_failed` (the board's "Viewer load failures" link) |
| Products | `product_type` in lite / full / diagramly / asyncapi, or untagged without `product`. `render_failed` from `mini-sites` is out. |
| Internal sites | `client_domain` contains zenuml, whimet, full-stg, lite-stg, lite-dev, dia-stg, diagramly, d4c-forge |
| Counts | weighted by `1 / sample_rate` (`customcontent_orphan_observed` is sent at 0.1). `events_received` is the raw count. |

## Signature

`signature()` in `scripts/check.py`. Ids and numbers never enter it.

| Event | Signature fields |
|---|---|
| attachment_upload_failed | error_name, http_status, confluence_error_class |
| load_custom_content_v2_missing | load_status, http_status |
| customcontent_orphan_observed | direct_fetch_status, recoverable |
| viewer_load_failed | macro_type, failure_stage, kind of failure_reason (`diagram_syntax_error`, `chunk_load_failed`, or the first 50 characters) |
| save_failed | http_status, error_shape (else the first 40 characters of error_message) |
| others | event_label (numbers replaced), http_status |

If you change `signature()`, rebuild the catalog keys: old entries will stop matching and show as `new_unknown`.

## Output

```json
{"generated_at": "...", "window_hours": 24, "window_from": "...",
 "totals": {"signatures": 17, "events": 640.0, "new_unknown": 0, "known_spiking": 1, "known_ok": 16},
 "new_unknown": [...], "known_spiking": [...], "known_ok": [...]}
```

Each item: `signature`, `events` (weighted), `events_received`, `per_day`, `users`, `sites`,
`top_sites` (3), `top_versions` (3), `platforms` (all), `first_in_window`, `last_in_window`.

`platforms` counts events received per `$os / browser`. Only the main browsers are named:
Chrome, Edge, Safari (incl. Mobile Safari), Firefox. Everything else is `other` (owner
2026-12-06: ToB, do not chase niche browsers). Viewer share, 30 days to 12-06, unique users of
`macro_viewed` (10,968 total): Windows 5,330 (Chrome 2,855, Edge 2,549, Firefox 79), Mac 5,117
(Chrome 4,436, Edge 349, Safari 268, Firefox 121), Linux 597, iOS 112, Android 54.
A signature where one platform holds most events but has a small viewer share (e.g. Mac Safari,
~2.4% of viewers) points at a browser-specific cause; say so in the report. Known items add
`class`, `baseline_per_day`, `ratio`, `cause`, `next_step`.

| List | Rule | What to do |
|---|---|---|
| `new_unknown` | signature not in `known_errors.json` (any count) | Find the emit site (`grep` the event name in conf-app `src/`, `functions/`), classify A/B/C, add an entry. A new signature on today's `app_version` points at today's release. |
| `known_spiking` | `per_day` > 3 x `baseline_per_day`, and >= 5 weighted and >= 3 received events. Baseline 0 counts as 1/7 per day. | Look at `top_sites` and `top_versions`: one site = that tenant (check customer-followup); a new version = release regression. Class B spiking still matters if it is one user retrying. |
| `known_ok` | everything else | Nothing. |

`viewer_load_failed` signatures that are not a syntax or chunk error carry the first 50 characters
of the message, so almost every new Mermaid message shows up once as `new_unknown`. Most are
class B user content: add them to the catalog and move on.

Short windows are noisy: 6 h x 3 = a 3-event burst can fire on a 2/day baseline. Prefer 24 h.

## Catalog: known_errors.json

One entry per signature: `signature`, `class` (A fix is clear / B no fix needed / C cause or fix
unclear), `cause`, `baseline_per_day`, `count_7d`, `count_30d`, `owner`, `next_step`, `reference`.
Built 2026-12-04 from 30 days of data; `baseline_per_day` = median of the 29 daily (24 h)
weighted counts before the last 24 h, so a rise in progress is not baked into the baseline.
A median of 0 means the signature fires on fewer than half of the days.
Update an entry by hand when a fix ships (set the baseline to the new normal) or when a cause is
found. Real tenant names appear only in `cause` notes and in the output; this file stays in
private/ (`private/operations/last-hours-watch/`), never in the public conf-app repo.

## Scheduled watch with backoff (owner, 2026-12-04)

`python3 ~/workspaces/zenuml/conf-app/.claude/skills/last-hours-watch/scripts/watch.py` is run by an Orca automation every 8 h.
State in `private/operations/last-hours-watch/state.json` (untracked): `interval_h` (8 → 16 → 24 after each clean check, back to 8 on any finding), `last_check`, `last_spiking`.
- `status: skip` — not due yet; say nothing (NO_REPLY).
- `status: ok` — checked, nothing new; say nothing (NO_REPLY).
- `status: finding` — `paid_new` is non-empty (see "Paid sites" below), or a signature not in `known_errors.json` (`new_unknown`) or a known signature newly above 3x baseline (`new_spiking`). Investigate each read-only (code, events-catalog, IMPACT-MAP), classify A/B/C as in `private/operations/last-hours-watch/reports/2026-12-04-classification.md`, add new signatures to `known_errors.json` with class and cause, and report in Chinese: what is new, sites/users/versions, likely cause (guesses marked), proposed next step. Never change product code or settings from this run.
`--force` runs a check regardless of the interval.

### Paid sites: no Lite limit prompts

Every run also calls `scripts/paid_prompts.py`. It takes the paid and trial Full sites from the live
Marketplace export (not from the list the app reads) and reports:

| `paid_new` key | Meaning | First thing to check |
|---|---|---|
| `site:<name>` | that site saw a Lite limit prompt more than 24 h after its Full licence started (`paid.sites`: counts, dates, versions) | a licence under 48 h old may only be waiting for the daily list; otherwise it is a bug |
| `missing:<name>` | licensed for 48 h, not in `paywall:full-marketplace:v1` | `conf-first-touch` Worker logs: "coverage refresh failed" |
| `snapshot_stale` / `snapshot_unreadable` | the daily list was not written for 30 h, or KV could not be read | the Worker's cron; `npx wrangler login` on this machine |
| `paid_check_failed` | the check itself failed twice in a row (`paid.error`) | Marketplace or Mixpanel credentials |

Report these in the same Chinese message, under their own heading, with site, users, licence start
and versions. They do not go into `known_errors.json`, and the run changes no list or setting.
A key is reported again after 7 days if it is still true. For 7 days after PR #1663 went live, old
open pages are listed in `stale_page_sites` and are not a finding.
History: `python3 $S/paid_prompts.py --from 2026-12-01 --to 2026-12-22` (output names tenants).

## Night-duty boundary (owner, 2026-12-06)

A scheduled run is unattended. It may:
- read Mixpanel, code, docs, IMPACT-MAP, customer-followup;
- edit `known_errors.json` and `state.json` (both in `private/operations/last-hours-watch/`);
- report findings in Chinese; open an Orca item for a class A finding with the fix it proposes.

It must not:
- change product code, settings, feature flags or Forge deployments; a fix goes through a normal
  worker and PR, and the normal release gates (CI, staging, Diagramly → Lite → Full, Lite soak);
- fix an error by adding a feature or a new user-visible behaviour; a fix only removes the error;
- write to customers, reply to tickets, or make commitments; name the customer and stop;
- merge, release, or roll back. A rollback need goes to the owner as Needs you.

When unsure whether an action is inside this list, report and stop.
