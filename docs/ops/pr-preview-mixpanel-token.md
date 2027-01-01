# PR preview builds report to a dev Mixpanel project

Decision, 2027-01-01 (owner): option B below. PR preview (`pr-`) builds send
their browser events to a separate dev Mixpanel project: `Conf App Dev`,
`4096362` (US data, time zone Australia/Melbourne, as production). Staging (`ci-`)
builds, whimet4 and releases keep the production project, `3373228`.

## How it works now

| Build | Version label | Token in the browser bundle | Browser sends? |
|---|---|---|---|
| PR preview: Forge `pr-N`, site whimet6 (`pr-dev-environment.yml`) | `pr-N-<sha>` | repository variable `VITE_MIXPANEL_TOKEN_DEV` | yes, to the dev project |
| The same, if that variable is ever unset | `pr-N-<sha>` | placeholder `pr-preview-token-not-set` | no |
| Staging, daily regression, deploy benchmark (`staging-deploy.yml`) | `ci-<sha>-<variant>` | production | no: muted by `browserAnalyticsGate.ts` |
| PR validation E2E: Forge `pr`, site lite-dev (`pr-validation.yml` → `staging-deploy.yml`) | `ci-<sha>-lite` | production | no: same gate |
| whimet4 (`deploy-whimet4.yml`) | `<branch>-<sha>` | production | no: same gate |
| Release | `v<version>-<variant>` | production | yes, to production |

- Since 2026-12-28 (#1793) the browser sends nothing when the Forge environment
  is `STAGING` or `DEVELOPMENT`. Preview builds were silent from then until this
  change. `VITE_MIXPANEL_DEV_PROJECT=true`, set by `pr-dev-environment.yml` only
  together with a dev token, lifts that for preview builds.
- **Nothing falls back to production.** If `VITE_MIXPANEL_TOKEN_DEV` is unset, or
  holds the production token by mistake, the build gets the placeholder and
  `VITE_MIXPANEL_DEV_PROJECT=false`, and sends nothing in any environment.
  The placeholder is not empty because the SDK cannot start without a token, and
  the Cloud Spot Check reads the build version from an intercepted event.
- Preview `macro_viewed` is therefore no longer in the production project.
  **Look for preview analytics evidence in `4096362`**, filtered by
  `app_version` starting with `pr-N-`. Reports in `3373228` cannot show it.
- `PREVIEW_BUILD_STOP_EVENTS` (`src/utils/analytics/eventSampling.ts`) is
  unchanged: those events are not sent from `pr-` builds to the dev project
  either. The normal sampling rates apply too.

## Setup

The project and the repository variable `VITE_MIXPANEL_TOKEN_DEV` were created
on 2027-01-01. Each PR uses them from its next preview build (a push, or a rerun
of `PR dev environment`) after this change is on `main`. No app release is
needed.

Mixpanel bills events
[across all projects of an organization](https://docs.mixpanel.com/docs/pricing),
so a project in the same organization keeps production **data** clean but still
uses the same monthly event allowance.

## Everything a preview could send to Mixpanel

| Path | Goes to | Why |
|---|---|---|
| Browser events (`trackAnalyticsEvent`, legacy `trackEvent`, the Lite welcome skip beacon) | dev project | one token, one gate |
| Session replay | dev project | the recorder belongs to the SDK instance, so it uses the same token |
| Forge functions (`src/export.js`, `src/sample-page-analytics.js`) | nowhere | the workflow sets `MIXPANEL_DISABLED=true` on the environment and never sets `MIXPANEL_TOKEN` |
| Pages Functions, `conf-stg-lite` (the preview's backend) | nowhere | `MIXPANEL_DISABLED` in `wrangler-stg.toml`, checked in `functions/service/mixpanelService.ts` |
| Render MCP Worker preview | nowhere | its deploy fails if the preview has a `MIXPANEL_TOKEN` |

Not checked: what the Diagramly service records for AI requests. It is a
separate code base.

## Expected volume in the dev project

From the measurements below: at most about 2,600 events on a busy day and about
400 replays a month, before the 12 events stopped on 2026-12-11. If the dev
project shares the organization, that is roughly 6% of the 1,000,000 events a
month at 22 busy days. Whether replays of a second project count against the
same 20,000 is not confirmed; if they do, it is about 2%.

Measured before the gate existed (Raw Export, deduped by `$insert_id`):

| Window | `pr-` events | Notes |
|---|---|---|
| 2026-12-10 UTC, to 20:18 | 8,744 | 6,115 are the three events #1602 stops |
| same day, the rest | 2,629 | `macro_viewed` 1,466 is the largest |
| 2026-12-08 to 2026-12-10 (project days) | 9,070 | 2 users, all `client_domain` whimet6 |
| same window, session replays | 41 distinct `$mp_replay_id` | sources: `authoring`, `first_authoring`, `fullscreen` |

## History

- #1602 (December 2026) stopped three noisy events from `pr-` builds.
- 2026-12-11: the stop list grew to 15 names and covered `ci-` builds (#1611);
  preview builds stopped calling the metrics cache (#1603). This file compared
  four options: A keep the production token, B a separate dev project, C no
  token, D a longer stop list. B was proposed for `pr-` and staging together.
- 2026-12-28: the browser gate silenced all non-production environments (#1793).
- 2027-01-01: the owner chose B for previews and kept staging in production.
