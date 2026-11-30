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

Report: Mixpanel board `11677832`, first row.
