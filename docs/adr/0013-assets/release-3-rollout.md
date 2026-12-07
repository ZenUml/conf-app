# ADR-0013 release 3 — rollout plan for `local-first-sync-enabled`

Status: **step 1 done: Diagramly production ON since 2026-12-07 00:55:36 UTC.** Lite and Full stay OFF in production. Watch Diagramly until 2026-12-08 00:55 UTC at the earliest (§2), then step 2 (Lite) after P4. Record: §8.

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

