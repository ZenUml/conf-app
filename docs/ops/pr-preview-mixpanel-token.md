# PR preview builds and the production Mixpanel token

Assessment only, 2026-12-11. No token is changed. A change needs agreement from
the owner of the cross-product internal-traffic exclusion rules first, who has
asked that `macro_viewed` stays as it is.

## Current state

- `.github/workflows/pr-dev-environment.yml` builds each PR's Forge environment
  `pr-N` (site whimet6) with `VITE_MIXPANEL_TOKEN: ${{ vars.VITE_MIXPANEL_TOKEN }}`,
  the production project token, and `VITE_APP_VERSION: pr-N-<sha>`.
- The Forge variable `MIXPANEL_DISABLED=true` reaches only Forge Node code, not
  the browser bundle. So every browser event from a preview lands in the
  production project.
- whimet6 matches the internal-domain filter (`whimet`), so reports that apply
  `is_internal_client_domain` already leave these events out.
- PR #1602 stopped three events (`report_macro_metrics`,
  `magic_layout_feedback_prompt_shown`, `diagram_comment_thread_opened`) from
  `pr-` builds. The PR that adds this file stops the metrics-cache 403 at its
  source (the preview build no longer calls the metrics cache).
- 2026-12-11 (Conf App division decision, option D below for named events):
  the same stop set, `PREVIEW_BUILD_STOP_EVENTS` in
  `src/utils/analytics/eventSampling.ts`, now also holds 12 interaction events
  and applies to `ci-` (staging) builds as well as `pr-` builds. `macro_viewed`,
  other error events and every release-build event still send. `ci-` builds no
  longer send `report_macro_metrics` (about 21 error events per 30 days); test
  failures there are read from CI output.

## Measured volume (Raw Export, deduped by `$insert_id`)

| Window | `pr-` events | Notes |
|---|---|---|
| 2026-12-10 UTC, to 20:18 | 8,744 | 6,115 are the three events #1602 stops |
| same day, the rest | 2,629 | `macro_viewed` 1,466 is the largest |
| 2026-12-08 to 2026-12-10 (project days) | 9,070 | 2 users, all `client_domain` whimet6 |
| same window, session replays | 41 distinct `$mp_replay_id` | sources: `authoring`, `first_authoring`, `fullscreen` |

The 41 replays count against the 20,000-a-month replay quota. At the 12-10
rate that is roughly 400 a month (about 2%), more on a heavy review day.
Monthly event quota share was not measured.

## Options

| Option | What changes | Effect on production data | Effect on preview testing | Cost |
|---|---|---|---|---|
| A. Keep the production token (now) | nothing | ~2.6k internal events on a busy day; ~2% of the replay quota; a new noisy event repeats the #1602 incident until someone stops it | previews are checked in the same project and dashboards as production | none |
| B. A separate dev Mixpanel project for `pr-` builds | one repo variable, `pr-dev-environment.yml:107` | none from previews | testers check a different project; no production dashboards there | create the project and token; queries that compare preview and production need two projects |
| C. No token in `pr-` builds | `pr-dev-environment.yml:107` set to empty | none from previews | no analytics evidence from a preview at all | none |
| D. Keep the token, extend the `pr-` stop list | `eventSampling.ts` | less, case by case | the stopped events are invisible in previews | conflicts with "keep `macro_viewed` as it is" if `macro_viewed` is added |

Staging builds (`ci-<ref>-<variant>`) also send to the production project.
Any decision for previews should cover staging at the same time.

## Recommendation

Keep A for now, and bring B to the exclusion owner as the proposed next step,
for `pr-` and staging builds together.

Update 2026-12-11: D was applied for the named interaction events only (see
Current state); `macro_viewed` is unchanged. B stays the proposed next step.

- A is safe today: the internal-domain filter already excludes whimet6, and
  after #1602 and the metrics-cache fix the remaining volume is real usage
  events from two internal users.
- The remaining risk is a new noisy event or a forced-replay source in a
  preview build. B removes that risk class for good, but it moves
  `macro_viewed` from previews out of the production project, which is the
  owner's decision.
- C and D lose evidence that reviewers use, and D cuts into `macro_viewed`.
