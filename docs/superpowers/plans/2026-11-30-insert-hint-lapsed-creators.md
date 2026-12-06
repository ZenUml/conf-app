# Insert hint for lapsed creators: implementation plan (2026-11-30)

Design agreed by the owner on 2026-11-30 in Figma, [Conf App · Explore · H.4](https://www.figma.com/design/xyLOTL0IvXNszqFCKCdAp0/Conf-App?node-id=729-6939). Context and data: [docs/features/insert-hint.md](../../features/insert-hint.md), sections "Baseline without the banner" and "Proposal".

## What changes

| Viewer | Today | After |
|---|---|---|
| Never created a diagram of this app on this site | Banner, 3 impressions ever, dismiss is permanent | Banner, 3 impressions per 30 days, dismiss hides it for 30 days |
| Last created more than 30 days ago (lapsed) | No banner | Same banner, same rules |
| Created in the last 30 days (active) | No banner | No banner; checked again when their newest diagram turns 30 days old |

The banner itself does not change. Sites stay controlled by the `insert-hint-enabled` flag (no new flag; Lite is near its 10-flag cap).

## Spike result (done 2026-11-30)

One CQL search classifies the viewer. Run as the Forge CLI account against two staging sites:

| Site | `creator = currentUser()` | `... and created >= now("-30d")` | `... and created < now("-30d")` |
|---|---|---|---|
| lite-stg | 299 | 38 | 261 |
| lite-dev | 194 | 44 | 150 |

`... order by created desc` with `limit=1&expand=content.history` returns the newest diagram's `content.history.createdDate` (for example `2026-11-29T07:23:51.995Z`). So the gate stays one request: no result means never-creator; `createdDate` older than 30 days means lapsed; otherwise active.

## Steps (one branch, one PR: `feat/insert-hint-lapsed-creators`)

1. **Analytics first commit.** No new event. Add to `src/utils/analytics/types.ts`: `insert_hint_audience?: 'never_creator' | 'lapsed_creator'`, sent on all four `insert_hint_*` events. Update the catalog comment in `catalog.ts`. `eventSampling.ts` is unchanged (full rate). Volume: on the 21 whitelisted sites about 7,000 eligible people a month, at most about 4 events each, about 28,000 events a month (under 3% of the 1M cap); not a forced session-replay source.
2. **Gate, `src/utils/insertHintEligibility.ts`.** Search `(<types>) and creator = currentUser() order by created desc`, `limit=1&expand=content.history`. Result `{ status: 'eligible', audience }`, `'active-creator'`, `'flag-off'` or `'unknown'`. A result without `createdDate` is `unknown` (do not show). Keep the 4xx-envelope rule (`results` not an array is `unknown`).
3. **State, `src/utils/insertHint.ts`.** Per account per site: `cycleStart`, `impressions` (reset when the cycle is 30 days old), `dismissedAt` (hides for 30 days, then a new cycle), `activeUntil` (newest diagram date + 30 days; skip the search until then). Legacy `creator: true` without a date: ignore it and search again. Constant `INSERT_HINT_CYCLE_DAYS = 30`.
4. **Host, `InsertHintPageBanner.vue`.** Pass `audience` into every tracked event. `insert_hint_shown` stays once per cycle (first impression of the cycle).
5. **Tests first (TDD), in this order:**
   - `insertHint.spec.ts`: a 31-day-old cycle resets impressions; a dismissal 29 days ago hides, 31 days ago shows; a legacy `creator: true` triggers a new search; `activeUntil` in the future skips the search.
   - `insertHintEligibility.spec.ts`: no results gives `never_creator`; `createdDate` 31 days ago gives `lapsed_creator`; 5 days ago gives `active-creator` and stores `activeUntil`; missing `createdDate` and a 400 envelope give `unknown`.
   - `InsertHintPageBanner.spec.ts`: `insert_hint_audience` is on all four events.
6. **Docs.** Update the "Who sees it" table in `docs/features/insert-hint.md` and move the proposal to "Agreed".

## Validation (CLAUDE.md order)

| Stage | What | Note |
|---|---|---|
| Storybook | N/A | The banner's look does not change; the change is who sees it, which needs a real Confluence search |
| Forge tunnel (lite-dev, CLI account) | This account has diagrams from the last 30 days, so: no banner, `activeUntil` stored, no `insert_hint_*` event. The lapsed path cannot be faked here (the search reads real creation dates), so it is checked on staging | Screenshot + `localStorage` dump |
| CI staging | A lapsed account (newest Lite diagram older than 30 days) on a staging site sees the banner, and events carry `insert_hint_audience: 'lapsed_creator'` | Find the account with the CQL in the spike; Mixpanel event as evidence |

## Measurement after release

- Start date = Lite production release of this change. Lapsed creators: any diagram within 7 days of their first `insert_hint_shown` in a cycle. Never-creators: first diagram within 7 days.
- Effect = (whitelisted sites after − before) − (other Lite sites in the same segments after − before), per group and per site. Baseline before (same sites): never-creators 0.74%, lapsed creators 7.0%.

## Persisted data

Browser `localStorage` only (`insert_hint_state-<site>`), with a backward-compatible shape. Nothing in Confluence, D1, KV or R2. Revert is safe: the old code reads `impressions`/`dismissedAt` and ignores the new fields; people whose impressions reset in the new code may see the banner once more under the old code.

## Open risks

- People dismissed on 2026-11-29/30 see the banner again from about 2026-12-29: intended by the 30-day rule.
- The search runs once per editor load for eligible people until they are classified; same cost as today.
