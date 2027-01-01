# Mixpanel quota check

A runbook for answering "are we going to blow the Mixpanel caps this month, and
which policy is spending them". Written for a scheduled agent with the Mixpanel
MCP connector, but a person can follow it by hand.

Project `3373228`. PR preview builds send to a separate dev project, [`4096362`](pr-preview-mixpanel-token.md). Call `Get-Business-Context` first — the project is shared by
three products, and conf-app is the one whose events carry **no** `product`
property.

## The two caps are unrelated, and they fail differently

The org is on a Growth plan. Both caps reset at the end of the calendar month.

| Cap | Limit | What happens when it is exceeded |
|---|---:|---|
| Session Replay | 20,000 replays | **Recording stops.** No overage billing. The rest of the month has no replays at all. |
| Tracked events | 1,000,000 | **Billed** at $0.28 per thousand. Nothing stops. |

That asymmetry decides which one to worry about. Going over on events costs
tens of dollars; going over on replays costs the back third of the month's
session data, which is the part you need when a customer reports a problem.

Read the live counters at **Settings → Org → Plan Details & Billing → Data
Usage**. That page is the only exact source; everything below is derived from
event data and is an estimate.

## What counts against the event cap

`$mp_session_record` is **not** billed as a tracked event. It is by far the
highest-volume event in the project (355,879 in the 7 days to 2026-09-06,
55% of all events), and counting it produces a projection roughly double the
real one. Replay checkpoints are billed under the replay cap instead.

So: **billable events = every event whose name does not start with `$`.**

## Procedure

For the separate temporary October 2026 **event-volume** policy, see
[`mixpanel-october-event-budget.md`](mixpanel-october-event-budget.md). Replay
sampling and billable event sampling have distinct transports and rates.

### 1. Confirm which replay policies are live

Three hardcoded overrides in `_initMixpanel` (`src/utils/analytics/trackAnalyticsEvent.ts`)
and the authoring and license-notice decisions in `_startExplicitReplay` decide who records,
independently of the Forge flags:

| Surface | Rate | Where |
|---|---|---|
| Page banner | 0% | `moduleKey === 'zenuml-page-banner'` |
| Plan & usage page | 100% | `moduleKey === 'zenuml-plan-usage-page'` |
| Fullscreen modal | 100% | `extension.modal.macroMode === 'fullscreen'` |
| Authoring (create/edit) | `AUTHORING_REPLAY_RATE` | `_startExplicitReplay` |
| License notice (`license_notice_shown`) | `LICENSE_NOTICE_REPLAY_RATE` (5%) of browser x site x UTC days, at most one a day | `_startExplicitReplay` |

The license-notice draw is made once, when the first notice of the day claims
the day in `localStorage`. A day that loses the draw gets no forced
license-notice replay from any macro iframe in that browser and site. The first
notice reports `returned` or `skipped_sampled`; later ones that day report
`skipped_daily_cap`. Builds before late December 2026 recorded every such day.
The notice with basis `lite_licence_inactive` never starts a replay. Other
sources are not affected: a lost draw does not stop or relabel a recording that
another source started.

**Temporary October 2026 budget:** From `2026-10-01T00:00:00Z` up to but not
including `2026-11-01T00:00:00Z`, automatic baseline sampling is 0% in every
iframe, including targeted/sampled Forge cohorts, fullscreen, and Plan & usage.
The legacy `trackEvent` initializer makes the SDK's implicit baseline explicit
at 0%. Create/edit authoring uses a 1% threshold with one random draw per
iframe. Explicit feedback recording remains available. Ordinary analytics
events, including `macro_viewed`, continue to track. New iframes after the
deadline return to the rates in the table and their existing Forge flags; an
iframe already initialized keeps its init-time SDK setting until it closes.
`session_replay_source=off` and `session_replay_percent=0` describe the
automatic baseline. Explicit starts stamp `authoring` or `feedback` if their
SDK start call returns. A returned call
is not proof that a replay uploaded. The SDK may continue or resume an existing,
nonexpired recording across a reload despite the 0% new-sampling setting. This
budget reduces new automatic replay starts; it does not stop all uploads or act
as an ingestion kill switch.

The authoring draw is reused, but eligibility is recomputed against the rate
on each authoring start event. Within one policy window it is stable. If an
iframe spans a UTC policy boundary, a later create/edit event may switch from
eligible to ineligible or vice versa without drawing again. The code does not
stop a recording that already began. `skipped_sampled` means no authoring (or
license-notice) start call was made **for that event**; it does not prove the
recorder is inactive.

**Temporary November 2026 replay budget:** From `2026-11-01T00:00:00Z` up to but
not including `2026-12-01T00:00:00Z`, two rates drop (quota was 13,198/20,000
on 2026-11-12): authoring replay from `AUTHORING_REPLAY_RATE` (0.5) to 0.05,
and the fullscreen modal from 100% to 10%. Fullscreen uses one random draw at
init: recording iframes get `fullscreen`/100, the rest `off`/0. From
2026-12-01 UTC the normal rates return with no deploy. Unchanged: forced
sources (feedback, license notice, title-draft preview), the title-draft 100%
init branch, Plan & usage 100%, page banner 0%, and the Forge-flag baseline
for ordinary viewer iframes. Live rate checks: the `skipped_sampled` share of
`session_replay_start_call_outcome` on authoring events, and the `fullscreen`
vs `off` share of `session_replay_source` on `surface='fullscreen'` events.

Read `AUTHORING_REPLAY_RATE` on the branch being measured. If it differs from
what the numbers below assume, say so before interpreting anything — a rate
change is the single biggest lever on replay volume.

### 2. Measure replays

Distinct count of the `$mp_replay_id` property on the `$mp_session_record`
event, per day and for the period to date. This is the billing unit. Do **not**
count `$mp_session_record` events themselves: it is a per-checkpoint event that
fires repeatedly during one recording, so raw counts conflate session count
with session length.

Then attribute, using distinct `$mp_replay_id` broken down by
`session_replay_source`:

- `macro_create_started` + `macro_edit_started` where source is `authoring` —
  the authoring policy's own consumption.
- `macro_viewed` where source is `targeted` — the `session-replay-full`
  Forge-flag inspection. Rows with `sampled` predate the retirement of the
  `session-replay` flag (December 2026).
- `editor_template_gallery_opened` where source is `first_authoring` — always
  recorded, once per browser per site per diagram type, on the first empty new
  macro (`template_gallery_trigger = auto_first_open`). Estimated ~663 events
  per 14 days fleet-wide, so ~1.4k replays a month. Not rate-limited by the
  authoring sampling; a manual gallery open never starts one.

These two plus a residual should reconcile to the total. The residual is real
and belongs to authoring: events emitted before `start_session_recording()`
keep the pre-override `source`, so source-based counting **undercounts**
authoring. On 2026-09-07 the split was authoring 13,905 and flag-driven 3,838,
summing exactly to 17,743.

### 3. Measure billable events

Sum every non-`$` event over the period. The MCP connector cannot break "All
Events" down by name — that query returns empty. Two ways round it:

- `.claude/skills/mixpanel/scripts/mp_quota.py`, which reads the event names and
  their daily totals from the Query API (last 31 days only). It needs a Mixpanel
  service account: see the `mixpanel` skill's `references/read-only-cli.md`.
- Otherwise query the top events individually and treat the total as a floor.
  The top 10 were ~70% of billable volume on 2026-09-07.

### 4. Project and compare

Weight by weekday: weekday volume runs 4-5x weekend volume, so a straight-line
projection from a window containing a weekend understates the month. Count the
remaining weekdays and weekend days separately.

## Baseline, 2026-09-07 (day 7 of the September period)

Use these to judge whether a later reading improved or regressed.

| Measure | Value |
|---|---:|
| Replays spent | 6,139 of 20,000 (30.7%) |
| Replay run-rate | ~877/day against a 667/day ceiling |
| Projected exhaustion | ~23 Sep |
| Billable events, 7d | 292,156 |
| Projected month | ~1.25M (~25% over, ~$70 overage) |

Top billable events, 7 days to 2026-09-06:

| Event | Count | Share of billable |
|---|---:|---:|
| `macro_viewed` | 74,954 | 25.7% |
| `copy_for_ai_impression` | 56,595 | 19.4% |
| `diagram_attribution_shown` | 16,431 | 5.6% |
| `diagram_audience_registration_succeeded` | 12,728 | 4.4% |
| `cohorts_refreshed` | 11,631 | 4.0% |

`copy_for_ai_impression` is the notable one: an impression event costing ~19% of
the event bill, for a feature whose demand test was not passing. Sampling or
removing it is the cheapest single reduction available.

## Reporting

Lead with the two numbers that decide anything: replays spent against 20,000,
and projected billable events against 1,000,000. Then the attribution, so the
reader knows which policy to turn down. State plainly if a policy under test
never merged — an unchanged baseline is a valid and useful answer.

## Agent rules (moved from root CLAUDE.md, 2026-12-04)

## Plan Mixpanel events before implementing any feature

Before writing code for any new feature, define the analytics events first. For each event specify: name, trigger (what user action or system transition fires it), and the key properties (e.g. `feature_area`, `surface`, `macro_type`, outcome fields). Add them to `src/utils/analytics/catalog.ts` and `src/utils/analytics/types.ts` as the first commit of the feature branch.

**Why:** events retrofitted after the fact miss edge cases (e.g. "accepted vs modified" required understanding the full UX flow before implementation). Planning events up front forces clarity on what "success" looks like before the code is written.

## Estimate Mixpanel cost and quota before adding events or session replay

Before a change adds an event, raises a sampling rate, adds a forced session-replay source, or shows an existing forced-replay event to a wider audience, estimate its monthly volume against the two caps and state the estimate in the PR. The caps: 1,000,000 tracked events (billed above that) and 20,000 session replays (recording stops for the rest of the month above that). Count per occurrence, not per user: an event sent on mount fires once per macro iframe per page view. Measure the current rate with `.claude/skills/mixpanel/scripts/mp_quota.py`. Sampling sets are in `src/utils/analytics/eventSampling.ts`; forced replay sources are `FORCED_REPLAY_SOURCES` in `src/utils/analytics/trackAnalyticsEvent.ts`; caps and policy are in [docs/ops/mixpanel-quota-check.md](mixpanel-quota-check.md).

**Why (2026-11-17):** the Lite site-policy license notice began to reuse `license_notice_shown`, a forced-replay event sized for a handful of Full sites. About 20,000 replays were then recorded in one day, as many as the monthly replay cap.

