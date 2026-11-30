# Insert hint (page banner)

An edit-mode `confluence:pageBanner` strip that shows how to insert a Mermaid, draw.io or Swagger diagram: a mock editor types the slash command, the menu picks our macro, the preview appears. Shipped in Lite, Full and Diagramly on 2026-11-29 (PR #1353, which also changed the three macro icons).

Code: `src/components/InsertHint/`, `src/utils/insertHint.ts` (synchronous gate), `src/utils/insertHintEligibility.ts` (async gate), `src/routes/pageBanner.ts` (slot order: after `unplaced`, before `whats-new`).

## Who sees it

All conditions must hold:

| Condition | Where | Example |
|---|---|---|
| Page is in edit mode | `isEditLocation` (`/edit-v2/` or `/edit/` in the location) | Viewing `/pages/123` shows nothing; `/pages/edit-v2/123` can show it |
| Variant is Lite, Full or Diagramly | `insertHint.ts` | AsyncAPI never shows it |
| Forge flag `insert-hint-enabled` is on for the site | `isInsertHintEnabled` (fail closed) | Production: **paused 2026-11-30 03:08 UTC** (Rule 2 has no environment selected; about 200 people saw the banner and 1 started a create). The whitelist of 2 internal + 19 Lite customer sites is kept in the Console; select production on Rule 2 to resume. Sites are picked to give each editor-share segment about 400 non-author editors a week and to keep any one site under a fifth of the exposure. The daily add-new-installs job is stopped while paused |
| The viewer has created no diagram **of this app** on this site | CQL `type in (<this app's types>) and creator = currentUser()` | See below |
| Not dismissed, fewer than 3 impressions, not known as a creator | `localStorage` key `insert_hint_state-<site>`, per account | Third view is the last one |

When a condition fails, the frame closes at 0 px and no impression is counted.

## "Created a diagram" is per app (decision, 2026-11-29)

The CQL uses only the custom-content types of the app that renders the banner (`getMacroContentTypes()`, prefix from `ApWrapper2.getCustomContentTypePrefix()`):

| App | Types searched |
|---|---|
| Lite | `ac:com.zenuml.confluence-addon-lite:*` |
| Full | `ac:com.zenuml.confluence-addon:*` |
| Diagramly | `ac:gptdock-confluence:*` |

Consequence: on a site with several of our apps installed, a person who created diagrams only with Full or Diagramly still sees the Lite banner. Observed on an internal dev site: an account with 12 Diagramly and 2 Full diagrams and no Lite diagram saw the Lite banner. The owner chose to keep the per-app rule; customer sites normally have one app installed.

Do not simply add the other apps' types to the CQL: a type that is not registered on the site makes the search return 400, which the gate reads as `unknown` and closes the banner.

## Checking it

- Reset the impression count in the banner iframe: `localStorage.setItem('insert_hint_state-<site>', JSON.stringify({users: {'<accountId>': {impressions: 0}}}))`.
- The iframe height tells the state from the parent page: 192 px shown, 0 px closed.

## Target (set 2026-11-30)

Measure: of the people who saw the banner, the share who start a diagram (`macro_create_started`) within 24 hours of their first `insert_hint_shown`. Counted per person, not per impression.

| Level | Share | Meaning |
|---|---|---|
| Floor | 2% | Below it, change the banner; do not widen the rollout |
| Target | 5% | Reach it, then widen the rollout |
| Stretch | 8% | |

How 5% was set: the result target is 6% of viewers creating a diagram within 7 days. 64% of people who start a diagram finish it (49 of 77, measured November 2026), so about 9.4% must start within 7 days. Assuming 55% of those start on the first day gives about 5%. The 55% is an assumption; replace it with the measured share after one week of data.

Read the number together with the dismiss rate. The rate at which the same people start a diagram without a banner is not measured yet, so the target is not yet net of it.

## Baseline without the banner (measured 2026-11-30)

The owner's effect metric: the same person creates their first diagram within 7 days of their first `insert_hint_shown`. The banner is a slow reminder, so a create the next day counts.

Baseline A: the same 21 whitelisted customer sites, before the banner. Index = a person's first `page_updated` (D1 `AnalyticsEventFact`) between 2026-11-01 and 2026-11-21. Creator history = Mixpanel `macro_create_succeeded` / `create_macro_end` on that site.

| Editor group | People | Created a diagram within 7 days | Rate |
|---|---|---|---|
| Never created a diagram (today's banner audience) | 4,620 | 34 | 0.74% |
| Lapsed creator: created before, none in the 30 days before the index | 430 | 30 | 7.0% |
| Active creator: created in the 30 days before the index | 279 | 85 | 30.5% |

- By week of the index for never-creators: 0.91%, 0.49%, 0.41%. Over 30 days: 64 of 4,620 (1.4%).
- Half of the 34 first creates happen within 2 days of the index; the slowest took 6.9 days.
- Limits: baseline people *saved* an edit; banner viewers only *opened* the editor. Mixpanel create history is complete only from 2026-08 for the lapsed/active split.
- Exposure before the pause (production resumed 2026-11-30 09:34 UTC): 208 customer viewers, 1 first create within 7 days so far (window closes 2026-12-07 03:08 UTC). Expected without the banner: about 1.5. Detecting a doubling (0.74% to 1.5%) needs about 3,000 viewers per group.
- Baseline B (same week 2026-11-29 to 12-06, non-whitelisted Lite sites in the same editor-share segments) is computed after 2026-12-07.

## Proposal: widen the audience to lapsed creators (not agreed, 2026-11-30)

Idea (owner): people who used the product before are reminded by the banner and come back. That adds creators too, by a different path.

| Group | Show the banner? | Content | Metric |
|---|---|---|---|
| Never-creator | Yes | Current "how to insert" animation | First diagram within 7 days |
| Lapsed creator (last create more than 30 days ago) | Yes | Same banner as never-creators | Any diagram within 7 days |
| Active creator (created in the last 30 days) | No | — | — |

- Frequency: at most 3 impressions per 30 days; a dismiss hides it for 30 days; the counter resets every 30 days (today: 3 impressions ever, dismiss is permanent).
- Control (owner, 2026-11-30): no per-person holdout. The whitelisted sites are the test group and the other Lite sites in the same editor-share segments are the control. Effect = (whitelisted after − whitelisted before) − (control after − control before), per group (never-creator, lapsed creator). Report per site as well, because one large site can move the total. A raw count alone cannot be attributed: lapsed creators already create at 7% without the banner. Detecting 7% to 10% needs about 1,350 exposed people.
- If the site comparison is too noisy, a rule's Pass/Fail percentage in the Forge flag can split the audience. Whether it splits per person or per site depends on the flag's ID type (`accountId` or `installContext`), not yet checked for `insert-hint-enabled`.
- Gate change: the CQL only answers "ever created". Telling lapsed from active needs the last create date (CQL `created` order or our own data); design decision open.
- Event volume (estimate): on the 21 sites about 7,000 eligible people a month, at most about 4 `insert_hint_*` events each, so about 28,000 events a month (under 3% of the 1M cap). `insert_hint_*` is not a forced Mixpanel session-replay source.
- Same banner for every shown group (owner, 2026-11-30): a different design would lose familiarity, and the "how to insert" animation does not confuse people who already created diagrams. The audience and frequency rules are agreed in the [Conf App Figma file](https://www.figma.com/design/xyLOTL0IvXNszqFCKCdAp0/Conf-App?node-id=729-6939) (Explore page, H.4) before any code.

Report: Mixpanel board `11677832`, first row.
