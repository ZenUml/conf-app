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
| The viewer has created no diagram **of this app** on this site, or their newest one is more than 30 days old (lapsed creator) | One CQL search `type in (<this app's types>) and creator = currentUser() order by created desc`, `limit=1&expand=content.history`; `results[0].content.history.createdDate` | No result = `never_creator`; older than 30 days = `lapsed_creator`; newer = active, not shown. A missing date or an error envelope = unknown, not shown. See below |
| Not in a 30-day dismissal window, fewer than 3 impressions in this 30-day cycle, not inside `activeUntil` | `localStorage` key `insert_hint_state-<site>`, per account: `cycleStart`, `impressions`, `dismissedAt`, `activeUntil` | Third view in a cycle is the last one; a dismissal hides it 30 days; a new cycle then starts. `activeUntil` = newest diagram date + 30 days: no search until then. A legacy `creator: true` without a date is ignored |

When a condition fails, the frame closes at 0 px and no impression is counted.

A site passes the flag condition in one of two ways (`resolveInsertHintRollout`, `src/apis/aiTitleFeatureFlag.ts`); every `insert_hint_*` event says which in `insert_hint_rollout`:

| `insert_hint_rollout` | How | Example |
|---|---|---|
| `site_rule` | The site's `installContext` is on a hand-kept rule (Lite Rule 2, Rule 3; Diagramly Rule 2). Checked first. | A 12-07 treatment site |
| `new_install` | Not on a site rule, but the first-touch worker enabled it (KV `insert-hint:site:<subdomain>` lists this product) and the flag, asked again with the attribute `insertHintAuto = new-install`, passes on Lite Rule 4. See "New installs" below. | A Lite site installed on 2026-12-09 |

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

First reading (2026-11-30, Lite customer sites, 2026-11-29..30): 2 of 334 viewers started a diagram within 24 hours (0.6%), below the floor; the last day's 24-hour windows were still open. Dismissals: 143, none under 1 s, 64 after 30 s or more (`insert_hint_visible_ms` is time since shown, not attention time), 127 on the first impression. Manual tab switches 11 people, replays 4.

Second reading (2026-12-02 06:08 UTC; corrected the same day: first published as 4 / 322 = 1.2% without the 131 unlabelled viewers, Lite customer sites, since production resumed 2026-11-30 09:34 UTC): 1,036 viewers (729 never-creators, 176 lapsed creators, 131 without an audience value). The 131 were all first shown between 11-30 09:34 and 12-01 03:02 by the previous release, which had no `insert_hint_audience` property and showed the banner to never-creators only, so they count as never-creators below.

| Group | 24-hour start, people with a full 24 hours | Started at any time | Saved at any time |
|---|---|---|---|
| Never-creator (incl. the 131) | 4 / 453 = 0.9% | 8 / 860 | 5 / 860 = 0.58% |
| Lapsed creator | 0 / 83 | 1 / 176 | 1 / 176 |

- Still below the 2% floor. By the rule above: change the banner before widening the rollout; keep the current sites running.
- 4 of the 8 never-creator starters began within 3 minutes of the banner (a fifth within 8 minutes).
- 0.9% is not a clear rise from the first reading (0.6%): the counts are 4 and 2.
- 4 of the 8 are on one site, so one site can move the total.
- The 0.58% saved is not comparable with baseline A's 0.74%: baseline A indexes people who published a page, the banner indexes people who opened the editor, and the banner sites already created at 4× the rate of other Lite sites before the banner.
- No-banner control on the same index: `page_editor_opened` (released 2026-12-01, both arms) supplies it. **December 2026:** `page_editor_opened` is sent only for a stable 10% user cohort (both arms, same cohort); restrict the banner-side events to the same users with `.claude/skills/mixpanel/scripts/user_cohort.py` so both arms share one denominator. See `docs/analytics/events-catalog.md`, "December 2026 emergency sampling". A slash-menu signal per person does not exist: the macro-icon log has no account, and matching it to people by site, browser, OS and city gave the same lift for banner viewers and control editors (1.6× at 2 minutes), so it cannot show whether viewers tried the slash menu without opening the editor.
- Why the icon log cannot answer it (spike, 2026-12-02, lite-stg plus a read-only production tail): a macro-icon request means one of our rows was drawn in an insert list (slash menu, "+" search, "View more" search). It fires while typing unrelated commands (`/sta` on the way to `/status` lists our Graph and OpenAPI rows), repeats after a gap of about 30 s, and is not sent when the macro is chosen (the editor reuses the loaded icon). The request comes straight from the browser, with only the site origin as Referer, no cookie, and no account. A per-person link would need a new beacon from the page-banner iframe plus a hashed IP, which needs a privacy ruling; it was not built.

Decision (owner, 2026-11-30): release the lapsed-creator audience anyway and treat lapsed creators as a separate test group with its own floor. The floor and target above apply to never-creators only. The lapsed group's floor is set once its no-banner 24-hour start rate is measured on the same sites (its 7-day create rate without the banner is 7.0%, see below). Split every reading by `insert_hint_audience`.

Interaction events (tab switch, replay, dismiss timing) diagnose whether the banner is noticed; they do not measure effect, because control sites have no banner. A hover event was considered and not added: the strip sits between the top bar and the editor toolbar, so the pointer crosses it on the way elsewhere. Use Clarity `insert_hint` replays to see attention.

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

## Agreed 2026-11-30: widen the audience to lapsed creators

Agreed by the owner on 2026-11-30 ([Figma H.4](https://www.figma.com/design/xyLOTL0IvXNszqFCKCdAp0/Conf-App?node-id=729-6939)); lapsed creators see the same banner. Plan: `docs/superpowers/plans/2026-11-30-insert-hint-lapsed-creators.md`. All four `insert_hint_*` events carry `insert_hint_audience` (`never_creator` or `lapsed_creator`); `insert_hint_shown` is sent once per 30-day cycle.

Idea (owner): people who used the product before are reminded by the banner and come back. That adds creators too, by a different path.

| Group | Show the banner? | Content | Metric |
|---|---|---|---|
| Never-creator | Yes | Current "how to insert" animation | First diagram within 7 days |
| Lapsed creator (last create more than 30 days ago) | Yes | Same banner as never-creators | Any diagram within 7 days |
| Active creator (created in the last 30 days) | No | — | — |

- Frequency: at most 3 impressions per 30 days; a dismiss hides it for 30 days; the counter resets every 30 days (today: 3 impressions ever, dismiss is permanent).
- Control (owner, 2026-11-30): no per-person holdout. The whitelisted sites are the test group and the other Lite sites in the same editor-share segments are the control. Effect = (whitelisted after − whitelisted before) − (control after − control before), per group (never-creator, lapsed creator). Report per site as well, because one large site can move the total. A raw count alone cannot be attributed: lapsed creators already create at 7% without the banner. Detecting 7% to 10% needs about 1,350 exposed people.
- If the site comparison is too noisy, a rule's Pass/Fail percentage in the Forge flag can split the audience. Whether it splits per person or per site depends on the flag's ID type (`accountId` or `installContext`), not yet checked for `insert-hint-enabled`.
- Gate change (decided): the CQL orders by `created desc` and expands `content.history`, so one request returns the newest diagram's `createdDate`.
- Event volume (estimate): on the 21 sites about 7,000 eligible people a month, at most about 4 `insert_hint_*` events each, so about 28,000 events a month (under 3% of the 1M cap). `insert_hint_*` is not a forced Mixpanel session-replay source.
- Same banner for every shown group (owner, 2026-11-30): a different design would lose familiarity, and the "how to insert" animation does not confuse people who already created diagrams. The audience and frequency rules are agreed in the [Conf App Figma file](https://www.figma.com/design/xyLOTL0IvXNszqFCKCdAp0/Conf-App?node-id=729-6939) (Explore page, H.4) before any code.

Report: Mixpanel board `11677832`, first row.

## Strip redesign (direction A), released 2026-12-02

Released in `v2026.12.021938-lite` (PR #1387, owner chose direction A in [Figma H.5](https://www.figma.com/design/xyLOTL0IvXNszqFCKCdAp0/Conf-App?node-id=778-7055)). The banner is now a 64 px strip: `Type [/] [mermaid] in your page. Press Enter.`, with draw.io and Swagger links that swap the word, `Show me` (expands the earlier animation, 256 px) and `×`. No auto-play.

- Events: new `insert_hint_expanded` ("Show me"); every insert-hint event from the strip has `insert_hint_design: strip`. Events without the property come from the animated banner. Hide sends nothing; link swaps send `insert_hint_tab_changed`.
- Same audience, frequency and flag. The iframe height in the "Checking it" section is now 64 px (strip) or 256 px (expanded), not 192 px.
- Read the effect by `insert_hint_design`: 24-hour start of never-creators, strip against the animated banner's 0.9%, with `page_editor_opened` as the no-banner control.
- First production events: 3 `insert_hint_shown` with `design=strip` from customer sites within 5 minutes of the release (2026-12-02 10:13-10:15 UTC).

## 2026-12-03: two large sites added, and a regional split

- Whitelist: Rule 2 went from 21 to 23 sites at 02:25 UTC. Selection rule (owner): large sites with a high switching cost (a large diagram inventory spread over many spaces), which lowers the uninstall risk. The two added sites hold about 4,000 and 1,900 diagrams and have about 1,170 and 1,590 page editors in 30 days. Large sites with under about 800 diagrams were left out.
- Reading at 2026-12-03 01:48 UTC, Lite customer sites: animated banner, never-creators with a full 24 hours: 6 / 910 = 0.66% started. Strip, first 15.6 hours: 191 viewers, 0 started, 19 dismissed (10%), 3 clicked "Show me", 1 link swap. At a 6-hour horizon the animated banner had 8 / 1,117, so about 1 start was expected from the strip's 138; zero is not yet evidence.
- By region, for the large whitelisted sites (both designs, starts at any time after the first view): four European and US sites 471 viewers, 2 started, 0 saved; four Asian sites 903 viewers, 9 started, 5 saved. The Asian sites also have a higher share of creators among editors, so region and penetration cannot be separated. Report later readings with this split.
- Whitelist, later on 2026-12-03 (11:45 UTC): Rule 2 went from 23 to 28 sites (owner approved five more). Selection rule: a site qualifies on the uninstall-risk gate (high switching cost, as above). Partner billing status is not a veto; an inactive or unpaid licence does not exclude a site. One of the five was added by owner decision although its licence is inactive. Existing entries were left unchanged; the Console Activity tab records the update ('Rule 2' updated, no environment change).

- Whitelist, 2026-12-03 22:55 UTC (2026-12-04 Melbourne): Rule 2 went from 28 to 29 sites. The owner re-added one of the two large sites removed on 2026-11-29 22:13 UTC to limit the blast radius. The other of those two had already been re-added earlier on 2026-12-03. No other entry and no environment changed; the Console Activity tab records the update ('Rule 2' updated). In the Mixpanel site-group property (`insert_hint_site_group`) the site moved from the closed group to segment A (2026-11-22..29: adoption 28%, exposure 84%).

## 2026-12-07: Diagramly production, first customer sites

Owner approved on 2026-12-07. Until then Diagramly's `insert-hint-enabled` had no production selected, and Mixpanel showed 3 `insert_hint_shown` from Diagramly in 2026-11-28..12-07, all from internal sites.

- Change: 2026-12-07 11:03 UTC, Console, Diagramly app (`01ede8b1-…`). Rule 2 (`installContext is any of`, values in the form `ari:cloud:confluence::site/<cloudId>`) went from 2 internal sites to 4 entries, and production was selected on Rule 2. Rule 2 had no development or staging chip before and still has none; the Everyone rule (development + staging, Pass 100%) was not changed. No other Diagramly flag and no Lite or Full flag was touched. Activity tab: "'Everyone' has been updated, 'Rule 2' has been updated" (the Console logs Everyone on every save; its chips read unchanged after a reload).
- Selection: the Lite uninstall-risk gate, applied to Diagramly: more than 100 seats, at least 1 author or 5 viewers in 30 days (`product_type = diagramly`), an active Diagramly licence, not in the paywall banner programme, not internal or test. Only 3 Diagramly production sites have more than 100 seats; 2 passed and both were added (about 150 to 220 seats, 15 to 30 diagrams, 17 to 26 page editors in 30 days). The third (about 400 seats) had no diagram views or saves in 30 days and was left out. The list and the data are in the private ops repo (`operations/insert-hint/diagramly-2026-12-07.json`).
- Swagger in the hint: Diagramly ships the OpenAPI / Swagger macro (only the AsyncAPI macros are removed from its manifest), so the strip's Swagger link points at a macro that exists. The owner kept the hint unchanged for Diagramly.
- Small reach: about 43 page editors in 30 days across both sites, and only never-creators and lapsed creators see the banner. Expect few events; this rollout checks that the banner works on Diagramly customer sites, it cannot measure an effect.
- First customer event: `insert_hint_shown` with `product_type = diagramly` at 2026-12-07 12:34:20 UTC, from one of the two sites, about 1.5 hours after the change (`insert_hint_audience = never_creator`, `insert_hint_design = strip`, app version `v2026.12.072143-diagramly`).
- Rollback: unselect production on Rule 2 of Diagramly's `insert-hint-enabled`, then confirm on the Activity tab.

## 2026-12-08: page_editor_opened first week, and strip against animation

Basis: Mixpanel MCP (Insights and Funnels), project 3373228, `is_internal_client_domain = "false"`, 2026-12-01..07 UTC (12-07 is a partial day at the time of the run). No JQL credentials were available in the scheduled container, so nothing below is per (site, account) pair or first-shown-timestamp exact. D1 for step 3 (conf-zenuml-prod).

### page_editor_opened, first week

- Events sent: 16,536. Mixpanel unique users (`distinct_id`; the event has no separate account id property, so a person who was anonymous and then identified can count twice): 14,544. Sites: several hundred distinct `client_domain` values (the breakdown listed roughly 490; not counted exactly). Distinct (site, account) pairs: not available through the MCP.
- Daily events: 12-01 4,475; 12-02 5,204; 12-03 3,613; 12-04 1,732; 12-05 1,115; 12-06 217; 12-07 180 (partial).
- **The drop from 12-04 is mostly the December sampling (PR #1401), not a falling rate.** 1,865 of the 16,536 events carry `sample_rate = 0.1`; 14,671 are unsampled. Weighted by 1/sample_rate the week is about 33,300 events (14,671 + 1,865 x 10). Before sampling the rate was still falling (12-02 to 12-03: -31%).
- Volume against 42,000-52,000 a month: not confirmed either way. Week one, weighted, is about 33,300 and includes everyone whose 30-day cycle began at release; the rate was still falling on the last unsampled day. Events actually sent now are about 200 a day (10% cohort), so billable volume is far below the estimate.

### Openers per publisher

- D1 `page_updated` (addonKey like `%8ad26115%`), distinct `userAccountId || clientDomain`: 14,667 for 2026-12-01..03 (the unsampled days); 19,088 for 12-01..07. D1 includes internal sites.
- Openers on the same three days: 13,070 (sum of daily unique users; opens are once per 30 days, so days barely overlap). Ratio about **0.89**, below the plan's 1.2-1.5. The full-week ratio is not valid because openers are sampled from 12-04 (14,544 / 19,088 = 0.76 would be an artefact). Caveats: distinct_id vs pair, D1 includes internal sites (pushes the ratio down), and some publishers' first open may be before release.

### Strip against animated banner (first shown 2026-11-30..12-06, 24-hour window)

Basis: Funnels `insert_hint_shown` to `macro_create_started` to `macro_create_succeeded`, 24 h conversion window, unique users, date range 11-30..12-06, breakdown by `insert_hint_design` and `insert_hint_audience`. Approximation: people first shown in the last two hours of 12-06 do not have a full 24 hours (small), and a person is one entry per breakdown value. Animated viewers without an audience value count as never_creator.

| Design / audience | Saw it | Started within 24 h | Rate | Succeeded within 24 h |
|---|---|---|---|---|
| Animated, never-creator (844 + 311 without audience) | 1,155 | 11 | 0.95% | 6 |
| Animated, lapsed creator | 199 | 1 | 0.50% | 1 |
| Animated, all | 1,336 | 11 | 0.82% | 7 |
| Strip, never-creator | 1,382 | 6 | 0.43% | 3 |
| Strip, lapsed creator | 274 | 7 | 2.55% | 7 |
| Strip, all | 1,656 | 13 | 0.79% | 10 |

- Strip, 2026-12-02..06: 1,660 viewers, 26 expanded (1.6%), 174 dismissed (10.5%).
- **The strip's never-creator start rate (6 of 1,382, 0.43%) does not beat the animated banner (11 of 1,155, 0.95%) and is under the 2% floor.** The counts are 6 and 11, so the difference is within noise; the strip is not shown to be better, and may be worse. Lapsed creators: 7 of 274 on the strip against 1 of 199 animated, also tiny counts, and the lapsed floor is not set.
- Control (first `page_editor_opened` on Lite sites where `insert_hint_shown` never fired): **not done**. It needs per-person JQL, and since 12-04 `page_editor_opened` is only sent for a 10% user cohort. Never-creator status of control people is not known in any case.

### Regional split (Asian sites against the rest, and sites first shown on or after 2026-12-03 02:25 UTC)

**Not done.** `.claude/skills/marketplace` needs Marketplace credentials, which this container does not have, and the MCP has no per-site country. No split is reported rather than guessing. It needs a run with Marketplace credentials and JQL.

## New installs: enabled automatically (2026-12-08)

Owner decision 2026-12-08: every new Lite or Diagramly install gets the hint, enabled when the first-touch worker (`workers/first-touch`) welcomes the site. New installs are their own group, not part of the 2026-12-21 treatment/control readout.

```
first-touch (daily 23:00 UTC)                      page banner (edit mode)
  new licence, not excluded                          flag insert-hint-enabled (Rule 2/3)?  yes -> site_rule
    -> KV insert-hint:site:<subdomain>                no -> GET /feature-flags?features=INSERT_HINT_AUTO
       { products: [lite], enabled_at, ... }               lists this product?  no -> off
    -> summary email: "insert hint: enabled"               yes -> flag again with insertHintAuto=new-install
                                                              Rule 4 passes?  yes -> new_install, else off
```

Why this mechanism: a Forge condition holds at most 100 values and the Console has no write API, so a per-site Console list can neither scale nor be written by a Cloudflare worker. KV is already where the worker keeps its ledger, and the `/feature-flags` endpoint already serves per-site KV values to the frontend. The KV record alone never shows the hint: the Forge flag decides, so pausing stays in one place.

| Case | Hint |
|---|---|
| New Lite install, customer site | Enabled |
| New Diagramly install | Enabled; shows only after a Diagramly rule on `insertHintAuto` is added in production (not added on 2026-12-08: no Diagramly new installs in the last 14 days) |
| New Full install | Skipped: Full has the hint in production only on 2 internal sites (Rule 2), so no customer site |
| Internal host, bug-bounty host, licence not active | Skipped |
| A customer's dev, test or sandbox site (welcomed since PR #1491) | Enabled |
| A 2026-12-07 control site (cloudId hash in `insertHint.ts`) | Skipped until the readout |
| Site in the paywall banner programme (KV `CUSTOMER_SUCCESS_SERVICE`), or the list cannot be read | Skipped |
| Only the email is skipped (existing customer of another app, no contact, Gmail thread) | Still enabled |

- The uninstall-risk gate used for the hand-picked expansions (over 100 seats, prior activity) would refuse every new install, so only its veto lists apply here. `PAYWALL_EXEMPTIONS` is not a veto (owner, 2026-12-07).
- Kill switch: unselect production on Lite Rule 4 (`insertHintAuto is any of new-install`, Pass 100%, production only, created 2026-12-08 00:18 UTC). That stops every auto-enabled site and leaves the hand-kept rules alone. Disabling the flag stops everything.
- Remove one site: delete its KV key `insert-hint:site:<subdomain>` in the production `KV_FEATURE_FLAGS`.
- Checked 2026-12-08 from a Lite staging macro: `initFeatureFlags` with `environment: production` returned `insert-hint-enabled` true (rule 4) with `insertHintAuto = new-install`, and false (default) without it or with another value.
- Analysis: split by `insert_hint_rollout`. The three new sites enabled by hand on 2026-12-08 (before the worker change) are on Rule 2 and therefore report `site_rule`; the private ops record lists them.

## Sites with an inactive licence: enabled automatically (off until the switch)

Owner decision 2026-12-08: a Lite site whose licence is inactive while the app is still installed gets the hint. Atlassian removes the app about 60 days after the licence ends. Until the switch, a person adds these sites to Lite Rule 3 in the Console. The first-touch worker (`workers/first-touch/riskHint.ts`) does the same with the KV record of a new install, because nothing outside the Console can change a flag rule.

`RISK_HINT_SINCE` in `workers/first-touch/wrangler.toml` is the switch and the border between the two writers:

| `RISK_HINT_SINCE` | Licence ended | Result |
|---|---|---|
| Empty | Any day | Counted in the log, nothing written |
| `2027-01-10` | 2027-01-09 or earlier | Not written: it belongs to Rule 3 |
| `2027-01-10` | 2027-01-10 or later | Written, `source: uninstall-risk` |

| Case | Hint |
|---|---|
| The site already has a record for Lite | Nothing changes |
| The site has a record for Diagramly only | Lite is added and `source` becomes `uninstall-risk`, so the welcome pilot does not take the site for a new Lite install |
| The stored record is damaged, has an unknown product, or has no or another cloudId | Skipped and counted as `badRecord`; the record is not changed |
| Internal or bug-bounty host, a 2026-12-07 control site, a site in the paywall banner programme | Skipped |
| A site in the welcome pilot | Skipped: the pilot reads the record as proof of a new install |
| The install list, the licence export or the paywall list is not complete | Nothing is written in this run |
| More than 10 new sites in one run | Nothing is written in this run |
| The licence becomes active again, or the app is uninstalled | The record stays, as the sites stay on Rule 3 |

- Each run logs one line with numbers only: `{"event":"uninstall_risk_hint","write":false,"atRisk":23,"add":22,...}`. With an empty date, `add` includes the sites on Rule 3, because the worker cannot read the rules.
- Switch on: stop the change of Rule 3 by hand, compare the sites at risk with the record of Rule 3, set the date to the first day that Rule 3 does not cover, and deploy.
- Switch off: set the date to empty and deploy. The records stay. To remove them, delete the `insert-hint:site:` keys that have `source: uninstall-risk` and no product other than Lite.
- Pausing Lite Rule 4 stops these sites and the new installs.
- Analysis: these sites report `insert_hint_rollout = new_install`. `source` in the KV record separates them.
