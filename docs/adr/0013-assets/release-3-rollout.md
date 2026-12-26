# ADR-0013 release 3 — rollout plan for `local-first-sync-enabled`

Status: **Step 1 done: Diagramly production ON since 2026-12-07 00:55:36 UTC. Step 2 done: Lite production ON since 2026-12-09 07:15:12 UTC. Step 3 done: Full production ON since 2026-12-14 00:42:27.714 UTC.** The Diagramly and Lite watches found no stop signal. Watch Full (§3). No Full release before 2026-12-14 08:42:27.714 UTC. Record: §8.

Code: #1434 (`38d7d51e5`, merged 2026-12-05). What the flag gates and what ships ungated: ADR-0013 §5.8 and the #1434 PR body ("Rollout order"); #1447 (`b1a594516`) moved every release-3 UX change behind the flag. Failure copy: ADR-0013 §5.9, #1453.

```
 release 38d7d51e5+ (flag OFF)        flag ON in production, one variant at a time
 ─────────────────────────────►  Diagramly ──24 h──► Lite ──48 h──► Full
   Diagramly → Lite → Full          │                 │               │
   (release-app, normal gates)      └── watch ────────┴── watch ──────┴── watch (§3)
                                    any stop signal (§4) ⇒ flag OFF on that variant
```

## 1. Preconditions (all must hold before the first flag change)

| # | Precondition | How to check |
|---|---|---|
| P1 | A build that contains `38d7d51e5` is released on the variant **and** serves its production views | Mixpanel `macro_viewed`, breakdown `app_version`, last 24 h, external domains, measured as the **sum of `event_weight`** (repeat views are sampled at 1 %, so a plain count over-weights first views): ≥ 95 % on a tag at or after the release. The reader code (draftKey lookup, render-or-nothing) must be everywhere **before** any flagged macro exists. |
| P2 | Staging E2E with the flag ON is green for that variant | Full + Diagramly: main staging validation of `38d7d51e5` (flag ON in development + staging). Lite: no flag yet; see P4. |
| P3 | Real recordings on staging are reviewed | `docs/adr/0013-assets/` release-3 staging recordings (Full, Diagramly). |
| P4 | **Lite only:** a free flag slot | Lite is at 10/10. #1444 fixes the `ai-chat-repair-enabled` code gate to false. After #1444 is released to Lite production and P1 holds for it, the division deletes `ai-chat-repair-enabled` in the Console and creates `local-first-sync-enabled` (ID type `installContext`, Everyone → development + staging, production off). Then one Lite staging E2E run with the flag ON. |
| P5 | A build that contains the release-3 failure copy (#1453) is released on the variant | Copy decided 2026-12-06: the four states of Figma 03.09 (ADR-0013 §5.9). Check P1's way with the #1453 merge commit in place of `38d7d51e5`. |

## 2. Order and per-variant enable

| Step | Variant | Change in the Developer Console | Then wait | Why this order |
|---|---|---|---|---|
| 1 | **Diagramly** | `local-first-sync-enabled` → production ON (Everyone rule, production chip) | 24 h | Smallest blast radius. External production use is near zero (28 days to 2026-12-04: 2 creates outside internal sites), so this mainly proves the production build and the internal site. |
| 2 | **Lite** | same, after P4 | 48 h | Biggest volume: 4,700 creates, 3,582 edits, 73 `save_failed` in 28 days (external). This is where the failures happen. |
| 3 | **Full** | same | — | 843 creates, 694 edits, 4 `save_failed` in 28 days. Paying customers; last. |

Rules:

- One variant per step; never two flag changes on the same day.
- Do not combine a flag change with a release of the same variant within 8 hours (otherwise a regression cannot be attributed).
- The flag is read once per iframe load and cached for that iframe; editors prime it at open, Publish waits at most 1.5 s. A change applies at the **next editor open / page view**, not to editors already open.
- Env chips in the Console are toggles: change only the production chip of this flag, and re-read the flag detail page after the change.

## 3. What to watch in Mixpanel

The stop thresholds below are **proposals** for the owner to confirm. Volumes are small (Lite: about 18 `save_failed` a week), so read them as counts, not rates, and look at the replays behind any spike.

Project `3373228`, filter `product_type = <variant>`, exclude internal domains (`zenuml`, `whimet`, `-stg`, `lite-dev`, `diagramly`). None of these events is sampled (census counts).

| Event | Meaning | Expected after ON | Stop signal |
|---|---|---|---|
| `save_failed` | Publish failed after the silent retries (exists today) | **unchanged** count (release 3 does not change how often a write fails) | > 2× the 7-day baseline before the change |
| `diagram_sync_deferred` | Publish committed although the write failed; local copy kept | ≈ `save_failed` count for create/edit Publishes (they were "editor stuck open" before) | — (it is the success of release 3) |
| `diagram_sync_started` | a background sync attempt began | ≥ `diagram_sync_deferred` | — |
| `diagram_sync_succeeded` | Confluence holds the content; copy cleared | most deferred diagrams within 24 h: `succeeded / deferred` ≥ 0.8 after 48 h | < 0.5 after 48 h |
| `diagram_sync_failed` | an attempt failed (Not synced yet, or Failed = E1) | small; repeats per diagram ≤ once / 5 min / browser | rising daily for 2 days, or > 10 per diagram |
| `diagram_sync_conflict_detected` | someone published a newer version; nothing overwritten | rare | any spike (> 5 / day) |
| `diagram_draft_key_bound` | a flagged macro got its content id written back | follows reopen of flagged macros | — |
| `local_copy_write_failed` | Publish could not keep even a local copy (P3 interruption) | ~0 | **any** external occurrence: read the replay |
| also from the review round | `diagram_sync_superseded`, `diagram_sync_conflict_resolved`, `diagram_draft_key_lookup_failed` | lookup failures near 0 | `diagram_draft_key_lookup_failed` > 5 a day, or more than `diagram_sync_deferred` in the same window (no event marks a view of a flagged macro, so there is no exact denominator) |

Also watch:

- `macro_create_succeeded` + `macro_save_succeeded` per day: must not drop (> 20 % below the same weekday last week = stop and look).
- Error radar (`error-radar` skill) for the variant: no new signature from `src/model/sync/*`.
- Support queue: a "diagram missing" or "duplicate diagram" ticket = stop and look.

Health queries: the `health-check` skill covers `save_failed`, creates and edits; add the seven `diagram_sync_*` / `local_copy_write_failed` events by hand until a saved report exists.

## 4. Rollback

| Situation | Action | Effect |
|---|---|---|
| Any stop signal in §3 | Console: `local-first-sync-enabled` production chip OFF on that variant | Release 2 behaviour for every new Publish at the next editor open: failed write keeps the editor open with the neutral line. |
| Already committed flagged macros | nothing | The reader code is ungated: they still render for the author from the local copy and for others once synced; existing local copies still sync. Nothing is stranded. |
| Bug in the ungated reader code | normal code revert + release | The flag cannot turn it off; that is why P1 waits for the build first. |

Rollback is reversible (two-way door). Do not delete the flag during the rollout.

## 5. After full rollout

- Keep the flag ON for 4 weeks with no stop signal, then remove the code gate (fixed to `true`) in a PR, release, and only then delete the flag in the Console (same order as #1444).
- Issue #1440 (orphan cleanup) and ADR-0013 §6 gaps stay open.

## 6. Open items for the owner

1. Settled: #1447 put the conflict mark, conflict banner and keystroke P3 behind the flag, so flag OFF ships release-2 behaviour only.
2. Settled 2026-12-06: Conflict, Refused and both P3 states use the Figma 03.09 copy (ADR-0013 §5.9, #1453), with two decided differences: the R2 tooltip points to copy or feedback instead of "publish it again" (R1 already says republishing will not help), and the conflict banner keeps the shared "5 mins ago" wording.

## 7. Evidence gathered on staging (2026-12-05, build `38d7d51e5`)

| Check | Full staging | Diagramly staging | Lite |
|---|---|---|---|
| Full regression E2E, real flag ON (staging validation run 47556239545, mode `all`) | 97 passed, 22 skipped, 0 flaky, 0 failed | 97 / 22 / 0 / 0 | lite-dev, override ON (honoured: new macro config carries `draftKey`), every spec tagged publishing / create-diagram / editing / draft-recovery or `@smoke`, plus writeback-gate and byline-create: 81 passed, 1 skipped by design (`draft-only-binding-samepage` phase B), 1 failed (`graph-edit:7`, a pre-existing race independent of the flag; fixed in #1445, then 5 of 5) |
| Recording: Publish fails → closes → icon/tooltip → Syncing… → synced → failed edit | [MP4](https://github.com/ZenUml/conf-app/blob/713d6b93858adb85177db7bcd31abe25e21266c8/adr-0013-release3/video/stg-full-code-fail-close-sync-edit.mp4) | [MP4](https://github.com/ZenUml/conf-app/blob/713d6b93858adb85177db7bcd31abe25e21266c8/adr-0013-release3/video/stg-dia-code-fail-close-sync-edit.mp4) | earlier PR-env recordings in #1434 |
| Another account before / after | [MP4](https://github.com/ZenUml/conf-app/blob/713d6b93858adb85177db7bcd31abe25e21266c8/adr-0013-release3/video/stg-full-other-account.mp4) | [MP4](https://github.com/ZenUml/conf-app/blob/713d6b93858adb85177db7bcd31abe25e21266c8/adr-0013-release3/video/stg-dia-other-account.mp4) | #1434 |
| Graph editor | [MP4](https://github.com/ZenUml/conf-app/blob/713d6b93858adb85177db7bcd31abe25e21266c8/adr-0013-release3/video/stg-full-graph-fail-close-sync.mp4) | [MP4](https://github.com/ZenUml/conf-app/blob/713d6b93858adb85177db7bcd31abe25e21266c8/adr-0013-release3/video/stg-dia-graph-fail-close-sync.mp4) | #1434 |
| Conflict | [MP4](https://github.com/ZenUml/conf-app/blob/713d6b93858adb85177db7bcd31abe25e21266c8/adr-0013-release3/video/stg-full-conflict.mp4) | [MP4](https://github.com/ZenUml/conf-app/blob/713d6b93858adb85177db7bcd31abe25e21266c8/adr-0013-release3/video/stg-dia-conflict.mp4) | #1434 |
| E1 | [MP4](https://github.com/ZenUml/conf-app/blob/713d6b93858adb85177db7bcd31abe25e21266c8/adr-0013-release3/video/stg-full-e1.mp4) | [MP4](https://github.com/ZenUml/conf-app/blob/713d6b93858adb85177db7bcd31abe25e21266c8/adr-0013-release3/video/stg-dia-e1.mp4) | #1434 |
| Anonymous reader | SKIPPED: login redirect, no anonymous access | SKIPPED: same | — |
| Forge tunnel stage | SKIPPED: the code is merged and CI-deployed; the tunnel would run the same build that the staging recordings test | same | — |

Flag ON was proven, not assumed: no override in the iframes (`null`), editor closes after a forced failure, and new macro configs carry `draftKey`. Bundle: [713d6b93858adb85177db7bcd31abe25e21266c8/adr-0013-release3](https://github.com/ZenUml/conf-app/blob/713d6b93858adb85177db7bcd31abe25e21266c8/adr-0013-release3/README.md).

## 8. Status and evidence

### Step 1: Diagramly, production ON (2026-12-07)

**Change:** Developer Console, Diagramly app, `local-first-sync-enabled`, rule `Everyone`: production chip ON, by the division (support@zenuml.com). Activity tab: `Updated`, 2026-12-07 00:55 UTC. Forge API history: `2026-12-07T00:55:36.852Z`, "applied environments changed from development, staging to development, staging, production". After a reload, all three chips show ✓. The Full flag history still shows only `CREATED` (2026-12-05). Lite has no flag. Screens: [console](https://github.com/ZenUml/conf-app/tree/5a4dee7acc415d13fe84b6e19dfa55ebf4236dd5/adr-0013-release3/prod-diagramly/console).

**Preconditions, checked 2026-12-07 00:49–00:55 UTC:**

| # | Result |
|---|---|
| P1 | **Mixpanel denominator 0; install-version evidence: 46/46 on major 4.** External `macro_viewed`, `product_type = diagramly`, `is_internal_client_domain = "false"`, sum of `event_weight`, 2026-12-06..07: **0**, so the 95 % test is 0/0. Over 7 days, external views were 20 (weighted), all before 12-06 and on older tags. Substitute evidence: `forge install list` shows 46 of 46 production installs on major 4 (Latest, Up-to-date). The release is a minor deploy, so it reaches every install. Internal production views since the release: 2 of 2 (weighted) on `v2026.12.061816-diagramly`. The coordinator accepted this as meeting P1's purpose, which is that the reader code is on every install before a flagged macro can exist. |
| P2 | Staging validation run [47556239545](https://github.com/ZenUml/conf-app/actions/runs/47556239545) on `38d7d51e5`, flag ON: success (§7). |
| P3 | Diagramly staging recordings in §7 (bundle `713d6b9`). |
| P5 | Same as P1: `v2026.12.061816-diagramly` was built from `dd80748c1`, which is the #1453 merge commit. Mixpanel denominator 0; install-version evidence: 46/46 on major 4. |
| 8 h rule | The last Diagramly release, `v2026.12.061816-diagramly`, was published 2026-12-06 08:29 UTC, 16 h 26 min before the change. Do not release Diagramly before 2026-12-07 08:55 UTC. |
| One change a day | The flag's Activity tab showed only `Created` (2026-12-05). The Forge API history shows no other Diagramly flag change on 2026-12-06 or 2026-12-07. |

**Production verification:** done 2026-12-07 00:57–01:07 UTC on zenuml.atlassian.net, our internal site, where Diagramly has its production install. Build `v2026.12.061816-diagramly`, read from the Diagramly iframe bundle. No override: `zenuml.localFirstSync` is `null` in every iframe. Method: request override (`forced-failure-recording.md`), script `rec5.mjs`. Details: [README](https://github.com/ZenUml/conf-app/blob/5a4dee7acc415d13fe84b6e19dfa55ebf4236dd5/adr-0013-release3/prod-diagramly/README.md).

| Run | Result | Recording |
|---|---|---|
| Normal Publish | The create POST succeeded and the editor closed. No sync icon. The macro config carries `draftKey` and `customContentId`, which shows the flag is ON. | [MP4](https://github.com/ZenUml/conf-app/blob/5a4dee7acc415d13fe84b6e19dfa55ebf4236dd5/adr-0013-release3/prod-diagramly/prod-dia-normal-publish.mp4) |
| Forced failure (create POST and page probe answer 404) | The editor **closed**. The cloud icon shows `not_synced`, with the tooltip "Not synced yet / This diagram is saved in this browser. Will retry later." in both the page editor and the published view. The config holds `draftKey` only, and one local copy exists. | [MP4](https://github.com/ZenUml/conf-app/blob/5a4dee7acc415d13fe84b6e19dfa55ebf4236dd5/adr-0013-release3/prod-diagramly/prod-dia-forced-fail-close-icon.mp4) |
| Author view after 5 min, no override | The background sync's create POST succeeded. The icon is gone and no local copy is left. The "Syncing…" state ended before the first screenshot. | [MP4](https://github.com/ZenUml/conf-app/blob/5a4dee7acc415d13fe84b6e19dfa55ebf4236dd5/adr-0013-release3/prod-diagramly/prod-dia-author-view-synced.mp4) |

Both test pages were purged (GET 404 after).

**Baseline for §3:** Mixpanel `3373228`, `product_type = diagramly`, `app_version` not `ci-*`, totals (census). The window is 2026-11-30..2026-12-06 in the project timezone (UTC+11; the hourly views line up with the release time on that offset). This is the last 7 full days before the change.

| Event | External | Internal (production) |
|---|---|---|
| `save_failed` | 0 | 1 |
| `diagram_sync_deferred`, `_started`, `_succeeded`, `_failed`, `_conflict_detected`, `_superseded`, `_conflict_resolved` | 0 | 0 |
| `diagram_draft_key_bound`, `diagram_draft_key_lookup_failed`, `local_copy_write_failed` | 0 | 0 |
| `macro_create_succeeded` | 2 | 7 |
| `macro_save_succeeded` | 0 | 0 |

With an external `save_failed` baseline of 0, the "> 2× baseline" stop signal cannot trigger. For Diagramly, read the counts directly: any external `save_failed`, `local_copy_write_failed` or `diagram_draft_key_lookup_failed` means stop and look. Internal events between 2026-12-07 00:57 and 01:07 UTC (creates, one deferred and one succeeded sync) come from the verification runs above, not from users.


### Step 1 check: Diagramly after 24 h (2026-12-08 01:00 UTC)

**Verdict: no stop signal.** Diagramly stays ON.

Mixpanel `3373228`, `product_type = diagramly`, `is_internal_client_domain = "false"`, census counts. The window is project days 2026-12-07..12-08 (UTC+11), so it starts 2026-12-06 13:00 UTC and covers all time since the change.

| Signal (§3) | External since the change | Stop rule | Result |
|---|---|---|---|
| `save_failed` | 0 | any (baseline 0) | pass |
| `diagram_sync_*` (all seven) | 0 | see §3 | pass |
| `local_copy_write_failed` | 0 | any | pass |
| `diagram_draft_key_lookup_failed` | 0 | any | pass |
| `macro_create_succeeded` + `macro_save_succeeded` | 0 + 0 | > 20 % drop | not measurable: the baseline is 2 creates a week |
| All external Diagramly events | 14, from 3 sites: views, insert hint, home feed, icon, search, entry point | — | no event from the sync path |

- Internal production (zenuml): `save_failed` 1 and `diagram_sync_failed` 1, both in the hour of the 2026-12-07 verification runs (00:57–01:07 UTC). No internal failure after that hour.
- Error radar for UTC 2026-12-07: two alerts, both `report_macro_metrics` on Lite (a context-token error on one site; HTTP 500 on 12 sites). Neither comes from `src/model/sync/*`. Nothing for Diagramly.
- ZEN queue: no ticket created since 2026-12-06. No "diagram missing" or "duplicate diagram" ticket.
- **Watch gap:** the internal production verification on 2026-12-07 forced one deferred Publish, but Mixpanel has no `diagram_sync_deferred` from zenuml (the `diagram_sync_started` and `diagram_sync_succeeded` events did arrive). Cause found (item 112, PR #1496, merged `a2227ab` 2026-12-08): the event was fire-and-forget into Mixpanel's batch queue (5 s flush), and `view.submit` destroyed the editor iframe first. Every create-path `diagram_sync_deferred` was lost on all sites (0 of 11 create syncs since 2026-11-25); the staging events that did arrive were edits (`view.close`). PR #1496 sends it, and the published-copy and `diagram_draft_key_bound` events, by `sendBeacon` before the commit (bounded 1 s wait); on the CI-deployed PR build on lite-dev a forced create failure delivered `diagram_sync_deferred` to Mixpanel. Builds before the release that contains `a2227ab` still under-report `diagram_sync_deferred` on creates: until then count `diagram_sync_started` as well when reading §3.

### Step 2: Lite (2026-12-08): P4 done, production change on hold

**P4**

| Step | Result |
|---|---|
| #1444 in Lite production | Yes. #1444 (`a34728d82`) is in every Lite release from `v2026.12.061816-lite` (published 2026-12-06 08:41 UTC) to `v2026.12.080734-lite`. P1 holds for it (see P1 below). |
| Delete `ai-chat-repair-enabled` | Already done by someone else: Forge API history `DELETED` 2026-12-07T12:26:49Z. The Console list then showed 9 of 10 flags. |
| Create `local-first-sync-enabled` | Done by support@zenuml.com in the Console. Forge API history: `CREATED` 2026-12-08T01:13:08.083Z. ID type `installContext` (same as `src/apis/aiTitleFeatureFlag.ts`), rule `Everyone`, 100 % pass, chips development ✓ staging ✓ production ○. Screens: [after create](https://github.com/ZenUml/conf-app/blob/05cd3ecf10f3e55b01cad0c824fc594985b10b58/adr-0013-release3/lite-step2/lite-flag-after-create.png), [Activity](https://github.com/ZenUml/conf-app/blob/05cd3ecf10f3e55b01cad0c824fc594985b10b58/adr-0013-release3/lite-step2/lite-flag-activity.png). |
| Flag ON on Lite staging, shown in data | Yes. On lite-stg, macros created at 01:15 UTC carry `draft-key` and `custom-content-id` in their guest params. Macros created at 01:02 UTC, before the flag, carry no `draft-key`. |
| Lite staging E2E with the flag ON | **72 passed, 2 skipped, 0 failed, 0 flaky** (17.7 min, 01:14:53 UTC; [per-test result](https://github.com/ZenUml/conf-app/blob/05cd3ecf10f3e55b01cad0c824fc594985b10b58/adr-0013-release3/lite-step2/e2e-lite-stg-flag-on.json)). Build `4b6363ac3` on staging, unchanged during the run. Selection: `@feature:publishing`, `@feature:create-diagram`, `@feature:editing`, `@feature:draft-recovery` or `@smoke`, `@status:retired` excluded, `APP=zenuml-lite@stg`, 74 tests. The two skips are by design: `draft-only-binding-samepage` phase B and the AsyncAPI smoke test, which does not apply to Lite. |

**Preconditions, checked 2026-12-08 01:00–01:35 UTC**

| # | Result |
|---|---|
| P1 | **99.8 %.** External `macro_viewed`, `product_type = lite`, sum of `event_weight`, project days 2026-12-07..08: 14,261 of 14,290 on `v2026.12.061816-lite` or later (061816: 9,872; 071954: 1,743; 072242: 2,314; 080734: 332). All of those builds contain `38d7d51e5`. |
| P2 | The Lite staging E2E above. |
| P3 | **Partial.** No Lite staging recording exists. Lite has only the PR-environment recordings in #1434 (§7); the forced-failure recording on a Lite production site (step 5) closes this gap. |
| P5 | Same as P1: `v2026.12.061816-lite` was built from `dd80748c1`, which is the #1453 merge commit. |
| 8 h rule | The last Lite release, `v2026.12.080734-lite`, was published 2026-12-07 22:02:22 UTC, so the earliest change is 2026-12-08 06:03 UTC. Three Lite drafts exist (`081020`, `081033`, `081056`); publishing one moves this time. |
| One change a day | **Fails for 2026-12-08.** `insert-hint-enabled` on Lite changed at 2026-12-08 00:15:30 and 00:18:14 UTC. The 00:18 change created Rule 4, which applies to **production only** (development ○, staging ○, production ✓; condition `insertHintAuto` is any of `new-install`, pass 100 %); both changes also updated Rule 2, the production site list. Screens: [Rule 4](https://github.com/ZenUml/conf-app/blob/05cd3ecf10f3e55b01cad0c824fc594985b10b58/adr-0013-release3/lite-step2/ih-rule4.png), [Activity](https://github.com/ZenUml/conf-app/blob/05cd3ecf10f3e55b01cad0c824fc594985b10b58/adr-0013-release3/lite-step2/ih-activity.png). That flag also changes the editor's create path, which §3 watches through creates, so the effects of the two changes could not be told apart. |

**Lite production chip: OFF on 2026-12-08; turned ON 2026-12-09 (next section).** Planned earliest change was 2026-12-09 UTC, on a day with no other Lite flag change and at least 8 h after the last Lite release. Before the change, re-check both rules and re-read the Lite flag list.

**Baseline for §3 (Lite), recorded 2026-12-08.** Superseded by the baseline taken at the switch (next section). Mixpanel `3373228`, `product_type = lite`, `is_internal_client_domain = "false"`, census counts, project days 2026-12-01..12-07 (UTC+11).

| Event | External |
|---|---|
| `save_failed` | 42 (daily: 0, 6, 0, 33, 3, 0, 0) |
| `diagram_sync_*` (seven), `diagram_draft_key_bound`, `diagram_draft_key_lookup_failed`, `local_copy_write_failed` | 0 |
| `macro_create_succeeded` | 1,012 |
| `macro_save_succeeded` | 729 |

Lite `save_failed` comes in bursts (33 on 12-04), so "> 2× the 7-day baseline" means more than 84 in 7 days. A single day above 33 is not a stop signal by itself; read the replays behind it.

### Step 2: Lite, production ON (2026-12-09)

**Change:** Developer Console, Lite app, `local-first-sync-enabled`, rule `Everyone`: production chip ON, then Update, by support@zenuml.com (account menu checked before the change). Forge API history: `2026-12-09T07:15:12.399Z` UPDATED, "'Everyone' applied environments changed from development, staging to development, staging, production". After a reload all three chips show ✓; the Activity tab shows the change. Screens: [console](https://github.com/ZenUml/conf-app/tree/557a21de9df729fbe6e059b84f1d54026c513d6f/adr-0013-release3/prod-lite/console).

**Rule overrides and decisions, recorded 2026-12-09**

| Rule (§2) | State at the change | Decision |
|---|---|---|
| No flag change within 8 h of a release of the same variant | **Broken by owner decision.** The last Lite release, `v2026.12.091207-lite` (`08077fc91`), was published 2026-12-09 02:40 UTC and finished 02:46 UTC; the change came 4 h 29 min after that finish. | Owner, in chat, 2026-12-09 about 07:10 UTC: "现在就全打开吧，把 Lite" (turn Lite on for all sites now). Consequence: do not release Lite before **2026-12-09 15:15 UTC** (8 h after the change), so a regression in the next 8 h can be attributed to the flag or to `091207`, not to a new build. |
| One flag change a day | **Holds.** Re-read at 07:13 UTC: the Forge API history for every Lite flag key and the Console list (10 flags) show no Lite flag change on 2026-12-09 UTC before this one. The last other change was `insert-hint-enabled` at 2026-12-08 02:02:41 UTC. | Division decision: adding new sites to the `insert-hint-enabled` site list (the insert-hint whitelist) does **not** count toward "one flag change a day". Any other rule, environment or percentage change still counts. |

**Production verification**, 2026-12-09 07:17–07:51 UTC, zenuml.atlassian.net (our internal site, Lite production install), build `v2026.12.091207-lite`, which contains #1496 (`a2227ab`). Method: request override (`forced-failure-recording.md`), headless Playwright, author support@zenuml.com. The browser profile holds `zenuml.localFirstSync = "on"` from earlier staging work; the code ignores that override outside development and staging (`readLocalFirstSyncFlag` in `src/apis/aiTitleFeatureFlag.ts`), so the production flag decided. Details: [README](https://github.com/ZenUml/conf-app/blob/557a21de9df729fbe6e059b84f1d54026c513d6f/adr-0013-release3/prod-lite/README.md).

| Run | Result | Recording |
|---|---|---|
| Forced failure (create POST and page probe answer 404) | The editor **closed** after the silent retries. The cloud icon shows `not_synced`, tooltip "Not synced yet / This diagram is saved in this browser. Will retry later.", in the page editor and the published view. The macro config holds `draftKey` only. | [MP4](https://github.com/ZenUml/conf-app/blob/557a21de9df729fbe6e059b84f1d54026c513d6f/adr-0013-release3/prod-lite/prod-lite-forced-fail-close-icon.mp4) |
| Forced failure, then background save in the same browser | Editor closed (07:42:14), icon `not_synced`. After the 5-minute window, with writes allowed: icon `Syncing…`, the create POST passed (07:48:17), the icon is gone and the local copy is cleared. Confluence holds the content (`3218997287`). | [MP4](https://github.com/ZenUml/conf-app/blob/557a21de9df729fbe6e059b84f1d54026c513d6f/adr-0013-release3/prod-lite/prod-lite-forced-fail-close-sync.mp4) (the wait plays at 40×) |
| First page, later author view | The background create POST passed at 07:49:20; content `3218997289`. | [log](https://github.com/ZenUml/conf-app/blob/557a21de9df729fbe6e059b84f1d54026c513d6f/adr-0013-release3/prod-lite/logs/view-sync-first-page.log) |

`diagram_sync_deferred` reaches Mixpanel on the create path: Raw Export, `client_domain = zenuml`, 12 rows, 12 unique `$insert_id`. Both forced Publishes sent `diagram_sync_deferred` (07:18:26, 07:42:14), and both diagrams ended with `diagram_sync_succeeded`, `sync_outcome = created` (07:48:18, 07:49:20). This closes the step-1 watch gap for Lite builds from `091207`. Rows: [TSV](https://github.com/ZenUml/conf-app/blob/557a21de9df729fbe6e059b84f1d54026c513d6f/adr-0013-release3/prod-lite/mixpanel/sync-events-zenuml-2026-12-09.tsv). Both test pages were purged (GET 404 after).

Harness note: three author views between 07:24 and 07:40 neither showed the icon nor synced, because another agent's browser was running on the same browser profile at the same time. The background-save run therefore used a private copy of the profile, where the first page's local copy was intact. This is not a product signal.

**Baseline for §3 (Lite), at the switch.** Mixpanel `3373228`, `product_type = lite`, `is_internal_client_domain = "false"`, census counts, project days 2026-12-02..12-08 (UTC+11), that is 2026-12-01 13:00 to 2026-12-08 13:00 UTC: the last 7 full days before the change.

| Event | External, 7 days | Daily (12-02 .. 12-08) |
|---|---|---|
| `save_failed` | **42** | 6, 0, 33, 3, 0, 0, 0 |
| `macro_create_succeeded` | **1,007** | 245, 166, 199, 51, 27, 170, 149 |
| `macro_save_succeeded` | **655** | 135, 174, 132, 31, 5, 89, 89 |

Stop line for `save_failed`: more than 84 in 7 days (> 2× baseline). For creates + saves, compare each day with the same weekday above (> 20 % drop = stop and look). On project day 12-09 up to 07:41 UTC (query time), external Lite had 0 `save_failed`, 0 `diagram_sync_*`, 0 `local_copy_write_failed`, 0 `diagram_draft_key_lookup_failed`; creates were flowing (28 in the 07 UTC hour).

**Next:** 48 h watch (§3) until 2026-12-11 07:15 UTC. Full (step 3) after that, with its own preconditions.

### Step 3: Full, production ON (2026-12-14)

**Change:** Developer Console, Full app, `local-first-sync-enabled`, rule `Everyone`. Enabled the production chip and selected Update as support@zenuml.com. Forge API history records `UPDATED` at **2026-12-14T00:42:27.714Z** and shows the rule's applied environments changed from development and staging to development, staging and production. Reloading the detail page showed all three chips checked. [Before](https://github.com/ZenUml/conf-app/blob/e6be20ba0c1d2fe72a2082e91e0deb6e20909841/adr-0013-release3/prod-full/01-before-production-off.png) · [After reload](https://github.com/ZenUml/conf-app/blob/e6be20ba0c1d2fe72a2082e91e0deb6e20909841/adr-0013-release3/prod-full/02-after-reload-production-on.png) · [Activity](https://github.com/ZenUml/conf-app/blob/e6be20ba0c1d2fe72a2082e91e0deb6e20909841/adr-0013-release3/prod-full/03-activity.png)

**Preconditions, checked 2026-12-14 00:39–00:42 UTC**

| # | Result |
|---|---|
| P1 | **100% (360 of 360 weighted external views)** on `v2026.12.122052-full` (`d2b98c084`), which contains `38d7d51e5`. Mixpanel `macro_viewed`, `product_type = full`, 2026-12-13 00:41:35 to 2026-12-14 00:41:35 UTC. Raw Export has no computed `event_weight`. Applied the same weight as the saved property, `1 / sample_rate` with a default of 1. All 360 external rows had weight 1. Supplemental weekend check from `forge install list`: all 131 production installs on latest major 2, Up-to-date. |
| P2 | Full staging validation with the flag ON, build `38d7d51e5`: 97 passed, 22 skipped, 0 flaky, 0 failed (§7). [Run 47556239545](https://github.com/ZenUml/conf-app/actions/runs/47556239545) |
| P3 | Reviewed the §7 Full staging recordings for the forced failure and retry, other account, graph editor, conflict and E1 cases. [Full staging recordings](https://github.com/ZenUml/conf-app/tree/713d6b93858adb85177db7bcd31abe25e21266c8/adr-0013-release3/video) |
| P4 | Applies to Lite only. |
| P5 | **100%**, same view check as P1. The serving tag contains the #1453 merge commit `dd80748c1`. |
| Lite watch | 4.7 days since step 2 with no stop signal, as recorded on division item 112 on 2026-12-14. |
| Eight-hour separation | The last published Full release was `v2026.12.122052-full`, published 2026-12-12 21:43:36 UTC, about 27 hours before the switch. [Published release](https://github.com/ZenUml/conf-app/releases/tag/v2026.12.122052-full) |
| One flag change per day | The Full Console listed five flags. Forge API histories for all five showed no changes on December 13 or 14 UTC before this switch. A follow-up audit of 25 keys from the code and remote branches also found no other change. The latest prior Full flag change was `diagram-comments-enabled` on 2026-12-09 18:10:43.933 UTC. |

**Production verification**, 2026-12-14, internal `zenuml.atlassian.net` Full install. Headless Playwright with the E2E Mixpanel interception. The editor and viewer used the deployed Full bundle from `v2026.12.122052-full`. The forced failure used the `create404` and page probe override from [the recording procedure](forced-failure-recording.md). [Evidence bundle](https://github.com/ZenUml/conf-app/blob/e6be20ba0c1d2fe72a2082e91e0deb6e20909841/adr-0013-release3/prod-full/README.md)

| Run | Result | Recording |
|---|---|---|
| Normal Publish | Editor closed, Confluence returned 201, and the saved macro config carried `draftKey` and `customContentId`. | [MP4](https://github.com/ZenUml/conf-app/blob/e6be20ba0c1d2fe72a2082e91e0deb6e20909841/adr-0013-release3/prod-full/normal-publish.mp4) |
| Forced failure | Editor closed after the retries. The author saw the cloud icon in state `not_synced` and the “Not synced yet” tooltip. The saved macro config carried `draftKey` without `customContentId`, and the browser held exactly one local copy for that key. | [MP4](https://github.com/ZenUml/conf-app/blob/e6be20ba0c1d2fe72a2082e91e0deb6e20909841/adr-0013-release3/prod-full/forced-failure-and-retry.mp4) · [Tooltip](https://github.com/ZenUml/conf-app/blob/e6be20ba0c1d2fe72a2082e91e0deb6e20909841/adr-0013-release3/prod-full/not-synced.png) |
| Author view after retry interval | The next author view triggered background sync. Confluence returned 201 at 00:52:22 UTC. The cloud icon disappeared and the local copy cleared. | [MP4](https://github.com/ZenUml/conf-app/blob/e6be20ba0c1d2fe72a2082e91e0deb6e20909841/adr-0013-release3/prod-full/forced-failure-and-retry.mp4) · [Synced](https://github.com/ZenUml/conf-app/blob/e6be20ba0c1d2fe72a2082e91e0deb6e20909841/adr-0013-release3/prod-full/after-retry.png) |
| Cleanup | Both published test pages were trashed and purged, and final GETs returned 404. A setup-only draft was also deleted and returned 404. | [Run record](https://github.com/ZenUml/conf-app/blob/e6be20ba0c1d2fe72a2082e91e0deb6e20909841/adr-0013-release3/prod-full/README.md) |

**Baseline for §3 (Full), at the switch.** Mixpanel project `3373228`, `product_type = full`, Raw Export deduplicated by `$insert_id`. The last seven complete project days were December 7–13 (UTC+11), from December 6 at 13:00 UTC to December 13 at 13:00 UTC. Read the event counts directly. Full historically sees about one `save_failed` a week. Any external `local_copy_write_failed` or a cluster of `save_failed` means stop and look. Compare daily creates and saves against the same weekday in the baseline. [Daily counts](https://github.com/ZenUml/conf-app/blob/e6be20ba0c1d2fe72a2082e91e0deb6e20909841/adr-0013-release3/prod-full/baseline.txt)

| Event | External, 7 days | Internal, 7 days |
|---|---:|---:|
| `save_failed` | 0 | 3 |
| `diagram_sync_deferred` | 0 | 2 |
| `diagram_sync_started` | 0 | 2 |
| `diagram_sync_succeeded` | 0 | 0 |
| `diagram_sync_failed` | 0 | 2 |
| `diagram_sync_conflict_detected` | 0 | 0 |
| `diagram_sync_superseded` | 0 | 0 |
| `diagram_sync_conflict_resolved` | 0 | 0 |
| `diagram_draft_key_bound` | 0 | 0 |
| `diagram_draft_key_lookup_failed` | 0 | 0 |
| `local_copy_write_failed` | 0 | 0 |
| `macro_create_succeeded` | 238 | 6 |
| `macro_save_succeeded` | 190 | 15 |

**Next:** Watch Full against §3. No Full release before **2026-12-14 08:42:27.714 UTC**.
