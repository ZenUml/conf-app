# CI GitHub API budget: measurements and plan (2026-12-09)

Status: Conf App division decision 2026-12-09 approved phases 1, 2 and 4; phase 3 (GitHub App) is on hold. Implementation PRs are listed in [2.4](#24-implementation-status). The probe branch `draft/ci-api-budget-probe` was deleted after the last probe (2026-12-10). Conf App division decision 2026-12-10: no read-only GitHub App for now; cut the remaining decision-sync repeats (B) and observe hourly use for a week (A).
Scope: `ZenUml/conf-app` GitHub Actions calls to the GitHub REST API with `GITHUB_TOKEN`.
Requirement (relayed by the Conf App division lead, 2026-12-09): do not solve it by queueing everything serially, and no more batch failures; with about 30 PRs moving at once, use at most half of the limit; only the E2E step that shares one Forge test environment keeps a queue. Target set by the Conf App division on 2026-12-09: ≤ 500 calls/hour; a measured use over 2,500/hour after phases 1–2 is reported to the division (Conf App division decision 2026-12-09).

## Summary

- **After phases 1–2 (measured 2026-12-10):** **728** and **405** calls in the two hours with PR traffic, with 3–4 PRs active (2,463 quiet hour before). Projected to 30 PRs: about **2,900 calls/hour** (estimate), down from ~7,150 but **over 2,500**. The main cost is now the push itself, about 60 calls per push against 37 expected. See [Measured after phases 1–2](#measured-after-phases-12-2026-12-10).
- **Measured limit is 5,000/hour, not 1,000.** A `GITHUB_TOKEN` probe read `limit=5000`, fixed hourly window (resets ~hh:01). A quiet hour (04:01–05:01, 3 pushes, 6 PR E2E) used **2,463**. See [Probe](#probe-what-the-limit-really-is).
- **Budget runs out at peak.** On 2026-12-09 00:00–02:00 UTC (37 active PR branches, 46 pushes in hour 00), 10 of 10 sampled `PR test decision` failures and the sampled `PR validation`, `Run recovery`, `Render MCP Worker` and `Export modal` failures ended with `gh: API rate limit exceeded for installation`. By completion time, runs failed 00:52–00:59 and 01:36–02:01, each time until the hourly reset at hh:01.
- **Demand, not one bad script.** At the hour-00 activity level, estimated demand is about **7,150 calls/hour** (01:01–01:36 the window emptied at a rate of ~8,500/hour) (table in [Budget estimate](#budget-estimate-30-prs-at-once)). The four largest consumers:

  | # | Consumer | Calls/hour at peak | Why |
  |---|---|---|---|
  | 1 | `PR test decision` sync | ~2,600 | 13–14 calls per run, ~4.8 runs per push (every label event re-runs it) |
  | 2 | PR-side decision re-checks (`PR checks`, `Export modal`, `PR validation`) | ~2,200 | the same 10-call `pr-decision.mjs check` runs 3–4 times per push |
  | 3 | `main` pipeline (wait loops + staging child) | ~1,200 | probe: 24–35 calls/min while a `main` run is active; 5-second poll in `wait-for-e2e.mjs` |
  | 4 | PR E2E (parent wait + child) | ~840 | probe: 105–160 per E2E × 6/hour; same 5-second poll; every shard re-runs the 10-call check |

- **An App token alone is not enough.** Moving all reads to a GitHub App token gives a separate bucket of 5,000/hour, but ~7,150 calls/hour does not fit in it either. Cut the waste first (phases 1–2), then move the remaining reads to the App token (phase 3).
- **Projected result:** phases 1–2 alone: ~2,000/hour at 30 PRs, under half of the observed 5,000 limit (no App needed). For the Conf App division's target of ≤ 500 (half of the documented 1,000), add phase 3: `GITHUB_TOKEN` then carries only writes, about **220 calls/hour**; the App bucket carries about 1,800 reads/hour (36% of 5,000).
- **Queueing:** phase 4 (only `Deploy: Lite` + `E2E validation` in `conf-app-pr-slot`) is **not done**: the Conf App division chose C on 2026-12-09, because it would add ~500 calls/hour at peak. Re-raise it only with one week of measured queue time after phases 1–2 merge ([2.5](#25-phase-4-not-done-conf-app-division-decision-c-2026-12-09)).

```
  today (per push)                                after phase 1-3 (per push)
  ┌──────────────────────────────┐                ┌──────────────────────────────┐
  │ decision sync  4.8 x 13.5    │  ~65           │ decision sync 2.2 x writes   │ ~5  GITHUB_TOKEN
  │ checks/export/validation     │  ~55           │ reads on App token           │ ~37 App bucket
  │ dedupe                       │   ~4           │                              │
  └──────────────────────────────┘                └──────────────────────────────┘
  + per PR E2E ~140, per main run ~600            + per PR E2E ~1 (+~29 App), main ~3 (+~145 App)
```

## Measured after phases 1–2 (2026-12-10)

Probe: run 48439095070 on `draft/ci-api-budget-probe` (deleted after the run). `gh api rate_limit` every 20 s, 00:22–03:44 UTC, 600 samples ([samples](ci-api-budget-evidence/probe-rate-limit-samples-2026-12-10.txt)). The window is not fixed at hh:01: it starts at the first call after a reset, so this time it ran hh:25–hh:25. With no calls, `used` stays 0 and `reset` moves along with the clock (02:26–03:44: 0 calls, 0 runs started).

**Measured** (all runs started after `c1111f675` merged at 00:21:02; all 32 executed `PR checks` and `Export modal` runs used the new gate `pr-decision.mjs gate`, from their logs, [list](ci-api-budget-evidence/gate-class-2026-12-10.tsv); [run timeline](ci-api-budget-evidence/runs-timeline-2026-12-10.tsv)):

| Window (UTC) | Calls used | PRs with runs | New head SHAs | Decision syncs that ran | `PR validation` that ran | PR E2E | `main` |
|---|---|---|---|---|---|---|---|
| 00:25:44–01:25:49 | **728** | 4 | 6 | 18 (12 push/label, 6 decision comment) | 7 | 5 | tail of one run (to 00:31) |
| 01:25:49–02:25:57 (traffic stopped at 02:00) | **405** | 3 | 2 (+1 merge) | 7 | 4 | 3 | 1 run, failed after 11 min |
| 02:25:57–03:44 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |

Before, for comparison: 2,463 in a quiet hour (3 pushes, 6 PR E2E) and ~7,150/hour demand at 37 PRs.

**Per unit (estimated from 5-minute buckets of the samples, not measured one by one):**

| Unit | Before | Expected after 1–2 | Seen now | Evidence |
|---|---|---|---|---|
| One push (decision syncs, `PR checks`, `Export modal`, `PR validation` gate and select, dedupe) | ~125 | ~37 | **~45–80, about 60** | push bursts: 00:56–01:05 (2 pushes) ~128; 01:16–01:25 (2 pushes, 1 E2E) ~132; 00:25–00:35 (4 pushes, end of a `main` run) ~212 |
| One PR E2E (parent wait + child) | 105–160 | ~30 | **~5–15** | 00:50–00:55 and 01:05–01:10, with only an E2E running: 5 and 12 |
| Idle (no run) | — | 0 | **0** | 01:10–01:15, 01:35–01:40, 02:00 onwards |
| One `main` run | ~600 | ~150 | not measured | the only run failed after 11 min (flaky unit test) |

**Projected to 30 PRs at once (estimate)**, same inputs as [Budget estimate](#budget-estimate-30-prs-at-once): 40 pushes × 60 = 2,400; 6 E2E × 15 = 90; 2 `main` runs × 150 (not measured) = 300; Run recovery 30 × 2 = 60; other ~20. Total **~2,870/hour**, range about 2,400–3,300 (per push 50–70). That is 57% of the 5,000 limit, down from ~143%. ⚠ **It is over 2,500** (the reporting line set by the Conf App division, 2026-12-09).

**What still uses the budget (by estimated share at 30 PRs):**

1. **Decision syncs, 3 per push** (~40 per push, ~1,600/hour). Expected 2.2: each push runs the sync for `synchronize` and once more for the decision comment, and label events still start some. Calls per sync (13–14) were not measured again.
2. **The PR-side decision reads: `PR checks` 1.8 and `Export modal` 2.0 executed runs per push** (~20 per push, ~800/hour). Re-pushes and label events run them twice; cancelled duplicates are cheap.
3. **`main` runs** (~300/hour if a run costs ~150; not measured, the only run failed early).
4. **PR E2E** is no longer a top item (~90/hour).

**Not measured:** a full `main` run, and calls per run for each workflow. Only 3–4 PRs were active, so the 30-PR figure is a linear projection from push bursts.

## How the numbers were obtained

| Kind | Method | Label in tables |
|---|---|---|
| Calls per script run | Ran the read-only parts of each script locally against live PRs with a counting wrapper (a `gh` shim, a `fetch` preload; writes were intercepted and not sent). Personal token, not `GITHUB_TOKEN`; the call sequence is the same. | **measured (local)** |
| Calls per poll loop | Step duration from the jobs API divided by the loop period (5 s + ~0.5 s `gh` start-up). | **derived** |
| Runs per hour | `GET /actions/runs?created=<hour>` for 2026-12-09 00:00–04:00 UTC (hour 00 hit the 1,000-row search cap at 00:05, so it is a lower bound). | **measured** |
| Calls in actions (`checkout`, `setup-node`, `cache`, `upload-artifact`) | Logs: `setup-node` reports `Found in cache @ /opt/hostedtoolcache/node/24.22.3`; cache and artifact uploads use the Actions service, not REST. Cross-run `download-artifact` with `run-id` + `github-token` uses REST (about 2 calls). | **from logs / action docs** |
| Rate limit value and live consumption | Draft-branch probe workflow (no PR) samples `GET /rate_limit` with `GITHUB_TOKEN` every 20 s for 60 min. `/rate_limit` itself does not count. | **measured (CI)** |

Evidence in [`ci-api-budget-evidence/`](ci-api-budget-evidence/): probe samples, `count-fetch.mjs`, `dry-sync.mjs`, decision runs by completion time; the counting method is reproducible with the commands in [Appendix](#appendix-reproduce-the-call-counts).

## 1. Calls per trigger

### 1.1 Script call counts (measured, local)

| Script / mode | Calls | Breakdown (live PRs #1527, #1541, #1506, #1433) |
|---|---|---|
| `pr-decision.mjs check` | **10–11** | `pulls/N` ×3, `git/ref/heads/main` ×3, `pulls/N/files` ×1, `issues/N/comments` ×1, `collaborators/<login>/permission` ×1, `git/commits/<sha>` ×1, `compare` ×0–1 |
| `pr-decision.mjs sync` (dry run, check-run POST intercepted) | **13–14** | `readContext` 5, `findDecision` 2–3, `synchronize` re-read 2, issue labels 1, repo labels 2 pages (105 labels), check-run POST 1; +1 per label added or removed |
| `pr-decision.mjs draft` | 5–16 | 5 when already Draft; ~16 when it converts (two full re-reads + GraphQL) |
| `pr-basic-scope.mjs` | **3** | `pulls/N`, `pulls/N/files`, `pulls/N` |
| `pr-head-current.mjs` | **1** | `pulls/N` |
| `pr-run-covered.mjs` | **1–4** | runs listing 1; + comments 1 + jobs 1 per earlier green run of the same head |
| `pr-run-dedupe.mjs` | **2** + 2 per cancel | `pulls/N`, pending-runs listing; `runs/<id>` + `cancel` per cancel |
| `api-plan.mjs plan` | **6** (code) | `git/commits`, `git/trees?recursive=1`, 4 × `git/blobs` |
| `wait-for-e2e.mjs` dispatch + wait | **2 + 1 per 5 s** (derived) | dispatch 1, discovery listing ≥1 (100 runs, ~1.3 MB a page), then `actions/runs/<id>` every 5 s until done; cleanup 1–2 |
| `wait-for-e2e.mjs --verify-parent` | **3–4** (code) | parent run 1, parent jobs 1, `gh run download` (list + download) ≥2; ×6 on retry |
| `e2e-rerun.yml` (Run recovery) | **2–4** (code) | jobs listing 1, `phase-recovery.mjs` root 1 (+2 per main phase), `gh run rerun` 1 when it re-runs |

### 1.2 Per workflow and job, per trigger

PR push = `pull_request synchronize`. "Run" = the job runs its API step for that event.

| Workflow | Job | Push | Label (non-`test:run`) | `test:run` label | PR comment | Calls each | Replace with payload / local git? |
|---|---|---|---|---|---|---|---|
| `pr-test-decision.yml` (`pull_request_target` + `issue_comment`) | `decision` | run | **run** | run | run | 13–14 | Partly: PR head/base/draft/node_id are in `github.event.pull_request` (not for `issue_comment`). The 2-page repo label listing is not needed: adding a missing label to an issue creates it. |
| | `draft` | when unresolved | same | same | same | 5–16 | — |
| `pr-checks.yml` | `basic-scope` | run | — | — | — | 3 | **Yes**: `git diff --name-status HEAD^1 HEAD` on the checked-out merge commit gives the same file list. |
| | `authorize-preview` | run | — | run | — | 10 | Yes, mostly: read the `PR test decision` check run on the head (1 call) instead of recomputing. |
| `export-modal-nightly.yml` | `authorize` | run | — | run | — | 10 | Same as `authorize-preview`. |
| `pr-validation.yml` | `gate` | run | — (own group, 0 calls) | run | — | 3–6 | **Yes** for the `pulls/$PR` call on `pull_request` events: state, head and merge SHA are in `github.event.pull_request`. |
| | `select` | run if gate passes | — | run | — | 10–11 | Deliberate control (authoritative check before deploy). Identity re-reads can use `git ls-remote` (see 1.3). |
| | `E2E validation` (parent wait) | when slot reached | — | when slot reached | — | 2 + 1 per 5 s (≈ **76** for a 7-minute child) + cleanup 2 | **Yes**: dispatch now returns `workflow_run_id` (no discovery listing); poll every 30 s with `If-None-Match` (a 304 does not count). |
| `pr-agent-e2e-validation.yml` (child) | `parent` | — | — | — | — | verify 3–4 + check 10 + api-plan 6 | api-plan: **yes**, read the 5 files from a checkout of the immutable candidate SHA. |
| | `plan` ×2 (lite, render) | | | | | check 10 + 2 cross-run downloads (~4) | Re-check is a deliberate control; see 2.2. |
| | shard ×7–11 (measured: 7, 8, 10 + render 1) | | | | | check 10 + auth download ~2 | Re-check is a deliberate control; see 2.2. |
| | aggregate evidence ×1–2 | | | | | 1 | — |
| `pr-validation-dedupe.yml` | `dedupe` | run | — | run | — | 2 + 2/cancel | — |
| `e2e-rerun.yml` | `rerun` | on any failed `PR checks` / `PR validation` / main run | | | | 2–4 | `github.event.workflow_run` carries run, not jobs. Skip it for `PR checks` failures whose failed job is an authorization job. |
| `render-mcp-deploy.yml` | `select` (push to a branch) | 1 | | | | 1 | — |
| `pr-body.yml`, `agent-text.yml`, `block-external-prs.yml` | | 0 (payload only) | | | | 0 | already payload-only |
| `pr-dev-environment.yml` | deploy / cleanup | 0 / sweep on close | | | | 0 / small | — |

### 1.3 Totals per trigger (today)

| Trigger | Calls | Of which pure waste (removable, no control changes) |
|---|---|---|
| One push with a decision already in place | ~**125**: decision syncs 4.8 × 13.5 ≈ 65, `PR checks` 1.76 runs × (3 + 10) ≈ 21, `Export modal` 1.65 × 10 ≈ 17, `PR validation` ~1.5 × 12 ≈ 18, dedupe ~4 | label-driven syncs (~35), basic-scope (3), gate `pulls` (1–2), repo label pages (~10) |
| One PR E2E (7 min child, 9 shards) | ~**255** by code (probe-measured 105–160): parent wait ~85, child ~170 (shard re-checks ~110) | parent poll ~70, discovery listing, api-plan 6 |
| One `main` run (3 phases) | ~**330** by code (probe-measured ~600: 24–35/min for ~25 min): `Staging validation` wait 22 min ≈ 245, `Build preparation` 3 min ≈ 33, `Draft preparation` ≈ 7–60, verify-parent 3 × ~4, draft artifact downloads 6 × 2 | most of the polling |
| One Run recovery | 2–4 | — |

Ratios per push come from hour 00. The label part is checked against issue timelines of PRs #1506, #1523, #1527 and #1541 (since 2026-12-08 22:00): 57 user-token `labeled`/`unlabeled` events of labels other than `test:run` over 24 pushes = **2.4 per push**, plus 0.75 `test:run` events per push. Labels changed by `github-actions[bot]` start no runs.

Ratios per push come from hour 00 (46 head SHAs): 224 `PR test decision` runs (4.8/push), 81 `PR checks` runs that ran jobs (1.76/push), 76 `Export modal` runs that ran `authorize` (1.65/push).

### 1.4 Not caused by the rate limit

Do not count these as rate-limit failures:

- `Authorize preview tests` / `Authorize export tests` fail with `E2E blocked: missing-or-stale-decision` on every push that comes before its decision (seen 03:57 on PR #1506's runs). Each also starts a Run recovery run (2–4 calls).
- `E2E: Viewer preview` test failures (assertion errors, 03:07).
- The 100-pending-runs cap of a concurrency group (2026-12-08 23:34Z) is a third, separate failure mode; #1538 and dedupe address it.

## Probe: what the limit really is

Draft branch `draft/ci-api-budget-probe` (no PR), run [48226885508](https://github.com/ZenUml/conf-app/actions/runs/48226885508): `GET /rate_limit` with `GITHUB_TOKEN` every 20 s, 04:13:56–05:14:38 UTC, 180 samples.

| Time (UTC) | limit | used | reset |
|---|---|---|---|
| 04:13:56 | **5000** | 452 | 05:01:24 |
| 04:32:14 | 5000 | 1,378 | 05:01:24 |
| 04:59:43 | 5000 | 2,463 | 05:01:24 |
| 05:02:46 | 5000 | 37 | 06:01:28 |
| 05:14:38 | 5000 | 560 | 06:01:28 |

Findings:

- **The real `GITHUB_TOKEN` core limit for this repository is 5,000/hour**, not the documented 1,000 (the docs page and `scripts/ci/pr-run-dedupe.mjs` say 1,000). The limit is a fixed window that resets at about hh:01. GitHub may enforce the documented 1,000 at any time; plan against 1,000 and treat 5,000 as today's observed value.
- **Measured use, quiet hour:** 2,463 calls in 04:01–05:01 (3 pushes, 16 decision syncs, 6 PR E2E, 2 `main` runs). Rate during E2E-only periods: ~40 calls/minute.
- **E2E cost, measured from the probe:** the `used` delta during a PR E2E child minus the rate in the minutes just before and after it (a `main` staging validation ran through both): 04:28:30–04:35:40 +357 in 7.2 min vs 35/min before → ~105 extra; 04:45:20–04:55:10 +393 in 9.8 min vs 24/min after → ~157 extra. **Measured: ~105–160 calls per PR E2E**, below the code model's ~255 (section 1). Tables below use **140**.
- **`main` cost, measured:** with no PR E2E and few pushes, a running `main` pipeline (root wait loops + `Staging validation` child) used **24–35 calls/minute**; a `main` run is active ~25 min, so **~600 per run**, above the code model's ~330. Tables below use **600**.
- **Reconciliation, 04:01–05:01:** 6 PR E2E × 140 (840) + 16 syncs × 13.5 (216) + ~45 min of `main` activity × 24 (1,080) + PR checks/export/validation (~80) + Run recovery and render (~15) ≈ **2,230** vs measured **2,463** (−9%).
- **Exhaustion timing:** by completion time (not creation time: decision runs wait in a per-PR queue), `PR test decision` failures cluster at 00:52–00:59 and 01:36–02:01, ending exactly at the 01:01 and 02:01 resets (`pr-test-decision-runs-by-completion.tsv`). In 01:01–01:36 the 5,000 window emptied in 35 minutes, a rate of ~8,500/hour.
- Consequence for the target: half of the observed limit is 2,500/hour. Phases 1–2 alone (~2,000/hour) meet that without an App. The Conf App division's target (≤ 500/hour, half of 1,000; 2026-12-09) still needs phase 3.


### Git transport is not counted (phase 2c precondition)

Same probe branch, run [48235459644](https://github.com/ZenUml/conf-app/actions/runs/48235459644), 2026-12-09 05:23 UTC, `GITHUB_TOKEN`. Three rounds of: 60 s idle, 200 × `git ls-remote origin refs/heads/main refs/pull/1527/head` (with the checkout's token, so authenticated), 50 × REST `GET pulls/1527`. Raw lines: [`probe-ls-remote.txt`](ci-api-budget-evidence/probe-ls-remote.txt).

| Block | Round 1 | Round 2 | Round 3 | What it shows |
|---|---|---|---|---|
| idle, 60 s | +35 | +45 | +17 | background from other runs |
| 200 × `git ls-remote`, ~46 s | +41 | +32 | +9 | within background: **not counted** |
| 50 × REST GET, 22 s | +69 | +54 | +68 | ~50 + background: counted |

**Measured:** authenticated `git ls-remote` does not use the REST rate limit. Phase 2c sends `GH_TOKEN` the same way (an extra header through `GIT_CONFIG_*` env), so CI calls match what was measured and avoid the per-IP limits of anonymous git on shared runners. No GitHub document states this, so it can change; a git failure fails closed.

Conditional requests: ten `If-None-Match` GETs of `commits/{sha}/check-runs` answered 304 and moved `used` by +0; the one 200 moved it +1 (user token, 2026-12-09; [`etag.mjs`](ci-api-budget-evidence/etag.mjs), [`etag.out.txt`](ci-api-budget-evidence/etag.out.txt)). Phase 1a and 2b rely on this.

## 2. Plan

### 2.1 Principles

- Remove waste first. A change that weakens a deliberate control (decision re-checks, identity re-reads) needs a Conf App division decision and keeps an equivalent check.
- Writes stay on `GITHUB_TOKEN`. Reads move to the App token only in phase 3.
- Each phase is a separate small PR with its own measurement (probe numbers before and after).

### 2.2 Changes

| Phase | Change | Files | Saves | Control impact |
|---|---|---|---|---|
| **1a** | `wait-for-e2e.mjs`: use `workflow_run_id` from the dispatch response (200 body; **doc-only, unverified**: the docs page lists it, live behaviour not tested) and drop the discovery listing; poll every 30 s with `If-None-Match` (**unverified** whether an in-progress run's ETag stays stable between job updates); keep cleanup discovery as fallback when the id is missing | `scripts/ci/wait-for-e2e.mjs` (+ test) | PR E2E −70, main run −270 | none (timing only; up to 30 s later result) |
| **1b** | `pr-test-decision.yml`: stop running on `labeled`/`unlabeled` of labels other than `test:run` (and on `unlabeled` `test:run`), and on `edited` without `changes.base` | `.github/workflows/pr-test-decision.yml`, `scripts/ci/pr-test-decision.node-test.mjs` | ~2.6 syncs/push ≈ −35/push | Label tampering is no longer repaired at once. The authoritative gate is the check run and `select`'s re-check, both unaffected. |
| **1c** | `synchronize`: drop the 2-page repo label listing; add labels directly (GitHub creates a missing one) | `scripts/test-selection/pr-decision.mjs` | −2 per sync | none (label colour of a new label becomes default; one-time) |
| **1d** | `pr-basic-scope.mjs` → local `git diff --name-status HEAD^1 HEAD` with `fetch-depth: 2` | `pr-checks.yml`, `scripts/ci/pr-basic-scope.mjs` | −3/push | none |
| **1e** | gate: on `pull_request`, take state/head/merge SHA from the payload | `pr-validation.yml` | −1 per gate | none (payload is the event's own snapshot; `pr-head-current` still checks freshness) |
| **1f** | `api-plan.mjs`: read the 5 files from `git show <sha>:<path>` of the immutable candidate | `scripts/test-selection/api-plan.mjs`, `pr-agent-e2e-validation.yml` | −6 per E2E | none: content is addressed by the same commit SHA |
| **1g** | Run recovery: skip when the failed run is `PR checks` and its failed jobs are authorization jobs (`if:` on `workflow_run.name` + a cheap check), or limit to `PR validation` + main | `.github/workflows/e2e-rerun.yml` | ~−60/hour at peak | none |
| **2a** | `Authorize preview/export`: read the `PR test decision` check run for the head SHA (1 call) instead of a full `check` | `pr-checks.yml`, `export-modal-nightly.yml`, small reader in `scripts/test-selection/` | −9 × ~3.4 runs/push ≈ −30/push | **Conf App division decision, 2026-12-09.** These jobs hold no secrets; they only save runner time. A same-repo branch could forge a check run, but only collaborators can push branches (fork PRs are closed by `block-external-prs.yml`). |
| **2b** | Child E2E: one full `check` in `parent`, then a 1-call "still current" probe per plan/shard job (head unchanged via `git ls-remote`, no decision comment newer than the dispatch) | `e2e-test.yml`, `pr-agent-e2e-validation.yml`, `pr-decision.mjs` (new `recheck-light`) | −9 per shard/plan ≈ −100 per E2E | **Conf App division decision, 2026-12-09.** Same failure condition (superseded decision or moved head) is still detected; the files/permission re-read is not repeated per shard. |
| **2c** | `readContext` / `readPull` identity re-reads via `git ls-remote origin refs/heads/<base> refs/pull/N/head` (git protocol) | `pr-decision.mjs` | check 10 → ~5, sync 13 → ~8 | **Conf App division decision, 2026-12-09** (probe first). Precondition verified: the probe shows git transport is not counted ([Git transport](#git-transport-is-not-counted-phase-2c-precondition)). |
| **3** | GitHub App token for reads (section 3) | the workflows above + one composite action | moves all remaining reads off `GITHUB_TOKEN` | see section 3 risks |
| **4** | Slot scope: move `gate` and `select` out of the locked run. **Not done** (Conf App division decision C, [2.5](#25-phase-4-not-done-conf-app-division-decision-c-2026-12-09)) | `pr-validation.yml` split | **+500/hour at peak** (runs now cancelled in the queue would run `gate` and `select`); removes the queue for non-slot work | Only `Deploy: Lite` + `E2E validation` (and its child) hold `conf-app-pr-slot` |

All phase-1 items are independent and can merge one by one. 2a/2b/2c each needed a Conf App division decision (given 2026-12-09). Phase 3 needs the App first. Phase 4 is not done (Conf App division decision C, 2026-12-09).

### 2.4 Implementation status

The Conf App division's phase labels swap this document's 2a and 2b: the division's **2a** is the per-shard light recheck (row 2b above) and the division's **2b** is the preview/export check-run read (row 2a above). The PRs use the division's labels.

| Division label | PR | Before → after per unit | Kind |
|---|---|---|---|
| 1a | [#1549](https://github.com/ZenUml/conf-app/pull/1549) | parent wait for a 7-min child: ~85 → ≤ 17 | after locked by test |
| 1b | [#1550](https://github.com/ZenUml/conf-app/pull/1550) | decision syncs per push: 4.8 → ~2.2 | derived from hour-00 event mix |
| 1d | [#1551](https://github.com/ZenUml/conf-app/pull/1551) | basic-scope: 3 → 0 | locked by test |
| 1e | [#1552](https://github.com/ZenUml/conf-app/pull/1552) | gate on `pull_request`: 1–2 → 0 | locked by test |
| 1f | [#1553](https://github.com/ZenUml/conf-app/pull/1553) | api-plan: 6 → 0 | locked by test |
| 2a | [#1554](https://github.com/ZenUml/conf-app/pull/1554) | plan/shard recheck: 10–11 → ≤ 2 | after locked by test |
| 2b | [#1555](https://github.com/ZenUml/conf-app/pull/1555) (part 1: `gate` command); part 2 (workflow switch, `checks: read`, 10-min timeout) is pushed as branch `MrCoder/ci-budget-gate-switch` (885383fca, no PR) and opens after #1555 is on `main` | preview/export gate: 10–11 → 1 when the check run is there; ~3 expected | 1 measured on a runner; ~3 derived from the replay |
| 2c | [#1556](https://github.com/ZenUml/conf-app/pull/1556) | `check` on PR #1549: 11 → 6; sync −4 | measured live |
| 4 | not done: Conf App division chose C, 2026-12-09 ([2.5](#25-phase-4-not-done-conf-app-division-decision-c-2026-12-09)) | would add +500/h as specified, +125/h with the full check at slot entry | derived from hour-00 runs |
| B | [#1586](https://github.com/ZenUml/conf-app/pull/1586) | decision syncs per push: 3.0 (measured 2026-12-10) → ~2.0; a `test:run` request no longer syncs | before measured from run counts; after locked by test |
| A | [#1587](https://github.com/ZenUml/conf-app/pull/1587) | observation: a `rate_limit` sample every 10 min, stored as an artifact name; `scripts/ci/api-budget-report.mjs` prints the peak per window and the rate-limited `PR validation` runs | tool, no saving |

Most of these workflows run default-branch code (`pull_request_target`, `workflow_dispatch` children, controller checkouts), so a PR's own CI does not run its change. Hourly figures after merge come from a new probe run at the 30-PR level.

Runner checks for 2a, 2b and 2c, probe run [48239695951](https://github.com/ZenUml/conf-app/actions/runs/48239695951) on PR #1549 with `GITHUB_TOKEN` (raw lines: [`probe-runner-checks.txt`](ci-api-budget-evidence/probe-runner-checks.txt)):

| Check | Result | Kind |
|---|---|---|
| 2b `gate` with `contents`/`pull-requests: read` only, and with `checks: read` added | HTTP 200 both; `passed: true, counted: 1` | measured |
| 2c `check` with `persist-credentials: false` | no git credential configured; 3 anonymous `ls-remote` reads; 6 REST calls | measured |
| 2a `recheck` in a candidate checkout, 5 runs | `current: true` each; `used` +16 = 10 expected + background | measured |

Hit rate of the 2b gate, replay of the last 60 `Authorize preview/export` jobs (2026-12-08 22:00Z – 12-09 05:40Z, 20 heads) against each head's check-run timeline: approving check run at job start 40%, within 90 s 60%, within 300 s 88% ([`replay-gate.mjs`](ci-api-budget-evidence/replay-gate.mjs), [`replay-gate.out.txt`](ci-api-budget-evidence/replay-gate.out.txt)). The gate therefore waits up to 300 s on a missing or failing check run. Open for part 2: the wait holds a runner (about 60% of jobs would wait), and runners were saturated on 2026-12-09; derive runner-minutes per hour from the replay before choosing 300 s over 90 s.

### 2.5 Phase 4: not done (Conf App division decision C, 2026-12-09)

**Decision.** The Conf App division chose option C on 2026-12-09: phase 4 is not done. Option A (only `Deploy: Lite` and `E2E validation` in the slot) uses more of the rate limit, about +500 calls/hour at peak. Option B (gate and check-run read outside the slot, full check at slot entry, about +125/hour) is not worth its complexity: renamed checks, a reporting job, and a dedupe that reads jobs.

**When to raise it again.** After phases 1–2 are merged, measure the `conf-app-pr-slot` queue time for one week (time from a `PR validation` run's creation to its `Deploy: Lite` start). If the queue still clearly slows delivery, propose phase 4 again with those measured numbers.

The findings that led to the decision:


1. **It adds calls at peak.** In hour 00 of 2026-12-09, 122 `PR validation` runs were created and 62 of them were cancelled while still queued for `conf-app-pr-slot` (by `pr-validation-dedupe.yml` or a newer push); they made no calls (measured; [`pv-queue.mjs`](ci-api-budget-evidence/pv-queue.mjs), [`pv-queue.out.txt`](ci-api-budget-evidence/pv-queue.out.txt)). With only `Deploy: Lite` and `E2E validation` in the slot, every run starts `gate` (`current` 1, `covered` ~2) and `select` (`check` 5–6 after 2c) at once, before dedupe can cancel it: 62 × ~8 ≈ **+500 calls/hour** (derived). Option that keeps the saving: outside the slot run `gate` and the 2b check-run read (~2 calls); keep the full `check` as the first step inside the slot (a few seconds), as today: 62 × ~2 ≈ +125/hour.
2. **It renames checks.** One lock across deploy and E2E needs one caller job with `concurrency` that calls a reusable workflow holding both; two jobs with the same group release the lock between them. Nested checks are named `<caller> / <job>`. `E2E validation` and `Pipeline outcome` are read by `scripts/ci/auto-lane-merge.mjs` and `auto-lane-session-readiness.mjs` (`REQUIRED_CHECKS`), `scripts/ci/pr-run-covered.mjs`, and the child's `EXPECTED_PARENT_JOBS`; a top-level `E2E validation` job that reports the slot result keeps the name. `pr-run-dedupe.mjs` cancels only runs in `queued`/`waiting`; after the split a waiting run is `in_progress` with a pending slot job, so dedupe must read jobs and must never cancel a run whose deploy started. The `covered` and `current` checks must also run again at slot entry.

### 2.3 What stays queued

```
  push ──> PR checks / Export / decision / gate+select      (parallel, no lock)
                         │ decision current
                         v
              ┌─────────── conf-app-pr-slot ───────────┐
              │ Deploy: Lite ──> E2E validation (child) │   one at a time: one Forge `pr` env
              └─────────────────────────────────────────┘
```

Today the whole `PR validation` run (gate, selection, auth, deploy, E2E) waits in `conf-app-pr-slot`; runs waited about an hour (PR #1506: created 02:54, gate started 03:54). Phase 4 splits it: a `PR validation` workflow without a lock runs gate, `select` and `e2e-auth-lite`, uploads the selection artifact, and dispatches (or `workflow_call`s) a slot workflow that contains only `staging-lite` + `pr-e2e-validation`, with `concurrency: conf-app-pr-slot`. The slot workflow re-checks currency (`pr-head-current`, 1 call) when it starts, as today.

## 3. Separate GitHub App token

### 3.1 Limits (official docs)

| Token | Limit | Source |
|---|---|---|
| `GITHUB_TOKEN` | **Measured: 5,000/hour** (probe). Docs: "1,000 requests per hour per repository" (15,000 on Enterprise Cloud). The org is on the **free** plan (`gh api orgs/ZenUml` → `plan.name: free`). | [REST rate limits](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api) |
| App installation token | "minimum rate limit of 5,000 requests per hour"; +50/hour per repository above 20 repositories and +50/hour per user above 20 users in the org; "cannot increase beyond 12,500". Installed on one repository in a 13-seat org: **5,000/hour**. | same page |
| GraphQL | separate bucket; `GITHUB_TOKEN` 1,000 points/hour/repository | [GraphQL limits](https://docs.github.com/en/graphql/overview/rate-limits-and-query-limits-for-the-graphql-api) |
| Secondary | ≤ 100 concurrent requests; ≤ 900 REST points/minute (GET = 1, write = 5) | REST rate limits page |
| Conditional requests | a 304 "does not count against your primary rate limit" when sent with an `Authorization` header | [REST best practices](https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api) |

The rate-limits page describes the installation limit as the installation's, so all tokens minted for that installation share one 5,000/hour bucket (inference; the page does not say "shared" in words).

### 3.2 Change size

| Item | Detail |
|---|---|
| New composite action | `.github/actions/read-token/action.yml`: `actions/create-github-app-token@v2` with `client-id: ${{ vars.CI_READ_APP_CLIENT_ID }}`, `private-key: ${{ secrets.CI_READ_APP_KEY }}`, `repositories: conf-app`, `permission-contents: read`, `permission-pull-requests: read`, `permission-issues: read`, `permission-actions: read`, `permission-checks: read`; output falls back to `github.token` when the secret is empty (Dependabot, forks). |
| Workflows | `pr-test-decision.yml`, `pr-checks.yml`, `export-modal-nightly.yml`, `pr-validation.yml`, `pr-validation-dedupe.yml`, `pr-agent-e2e-validation.yml`, `e2e-test.yml` (plan, shard, aggregate), `build-test-deploy.yml` (wait loops), `main-*.yml` (verify-parent), `e2e-rerun.yml`. About 12 files. |
| Scripts | Split read and write clients: `pr-decision.mjs` (`githubApi` takes a read token and a write token), `wait-for-e2e.mjs` (dispatch/cancel on `GITHUB_TOKEN`, polls on App), `pr-run-dedupe.mjs` (cancel on `GITHUB_TOKEN`). Env names: `GH_READ_TOKEN`, `GH_TOKEN`. |
| Must stay on `GITHUB_TOKEN` | Dispatch of child workflows (`verifyChildRun` requires actor `github-actions[bot]`); decision revocation comments and check runs (`isControllerComment` requires `github-actions[bot]` / `performed_via_github_app.slug == github-actions`); label writes, Draft conversion, run cancel/rerun. Writes made with an App token would also **trigger new workflow runs** (only `GITHUB_TOKEN` events do not), so label sync would loop. |
| Token mint cost | `POST /app/installations/{id}/access_tokens` once per job (authenticated as the App JWT), plus one revoke in the post step unless `skip-token-revoke: true`. A token cannot be passed between jobs, so each job mints. At ~10 jobs per push and ~14 per E2E, revokes cost ~700/hour on the App bucket; use `skip-token-revoke: true` (tokens expire after 1 hour) or mint only in jobs that read. |

### 3.3 Risks

| Risk | Mitigation |
|---|---|
| Key scope: `pull_request` jobs run PR-head code next to the token | App permissions read-only; install on `conf-app` only (not `conf-app-private`, not other repos); mint with `repositories: conf-app` and explicit `permission-*`. A leaked token can read what a public repo already exposes plus Actions/check metadata, for at most 1 hour. |
| Fork PRs get no secrets | Forks are closed by `block-external-prs.yml`; the fallback to `github.token` keeps any fork run working. |
| Dependabot PRs (8 open) get Dependabot secrets, not Actions secrets | Add the same key as a Dependabot secret, or rely on the fallback (Dependabot PRs are few and mostly `test:triage`). |
| `pull_request_target` (`pr-test-decision.yml`, `block-external-prs.yml`) | Runs default-branch code with secrets; already checks out the default branch only. The read token adds no new exposure there. |
| Key leak via logs | `create-github-app-token` masks the token; never echo it; no `set -x` in steps that use it. |
| One bucket shared by all jobs | 5,000/hour; plan keeps App reads at ~1,800/hour (36%). |

### 3.4 Steps only the owner can do (not done)

1. Org owner (or an org GitHub App manager): ZenUml org → Settings → Developer settings → GitHub Apps → New GitHub App. Name e.g. `zenuml-ci-read`; no webhook; permissions read-only: Actions, Checks, Contents, Issues, Metadata, Pull requests. "Only on this account".
2. Install the App on the ZenUml org, **Only select repositories → conf-app**.
3. Generate a private key; store it as Actions secret `CI_READ_APP_KEY` (and as a Dependabot secret if wanted); store the Client ID as Actions variable `CI_READ_APP_CLIENT_ID`.

## Budget estimate: 30 PRs at once

Inputs (from hour 00 and hours 02–03, scaled to 30 PRs):

| Input | Value | Basis |
|---|---|---|
| Pushes per hour | 40 | hour 00: 46 head SHAs on 37 branches |
| Decision syncs per push | 4.8 → 2.2 after 1b | 224 runs / 46 pushes; 1b keeps `synchronize`, decision comment, `test:run` |
| PR E2E per hour | 6 | slot-bound; 6 in each of hours 02, 03 and 04 |
| Calls per PR E2E / per `main` run today | 140 / 600 | probe-measured (section Probe) |
| `main` runs per hour | 2 | 6 in hours 00–03 |
| Run recovery runs that execute | 30/hour | 13–18/hour in hours 02–03, 54–78 in rate-limited hours |

| Item | Today | After phase 1 | After 1 + 2 | After 1–3: `GITHUB_TOKEN` | After 1–3: App |
|---|---|---|---|---|---|
| Pushes (×40) | 125 → **5,000** | ~78 → 3,120 | ~37 → 1,480 | ~5 → **200** | ~32 → 1,280 |
| PR E2E (×6) | 140 → **840** | ~75 → 450 | ~30 → 180 | ~1 → **6** | ~29 → 170 |
| `main` runs (×2) | 600 → **1,200** | ~150 → 300 | ~150 → 300 | ~3 → **6** | ~145 → 290 |
| Run recovery (×30) | 3 → **90** | ~2 → 40 | ~2 → 40 | ~0.3 → **10** | ~2 → 60 |
| Other (render select, sweeper) | ~20 | ~20 | ~20 | ~0 | ~20 |
| **Total per hour** | **~7,150** | **~3,930** | **~2,020** | **~220** | **~1,820** |
| vs 1,000 (documented) | 7.2 × | 3.9 × | 2.0 × | 22% ✔ | — |
| vs 5,000 (measured) | 143% ✘ | 79% ✘ | 40% ✔ | 4% ✔ | 36% of App 5,000 ✔ |

Per-push `GITHUB_TOKEN` writes after phase 3: check-run POST ×2.2, label add/remove ~1, dedupe cancels ~1, Draft conversion occasionally. Polls in phase 1a use `If-None-Match`; 304 responses are not counted, so the "after" poll figures are an upper bound.

Without phase 3, `GITHUB_TOKEN` stays at ~2,000/hour at 30 PRs: under half of the measured 5,000, but not ≤ 500. Without phases 1–2, the App bucket would need ~7,150/hour and exceed 5,000: phase 3 alone does not either.

## Appendix: reproduce the call counts

```bash
# gh shim that logs every call, then runs the real gh
mkdir -p shim && cat > shim/gh <<EOF
#!/bin/bash
echo "\$*" >> gh-calls.log; exec $(command -v gh) "\$@"
EOF
chmod +x shim/gh
# check (read-only): count calls for one PR
PATH=$PWD/shim:$PATH GITHUB_REPOSITORY=ZenUml/conf-app \
  node <repo>/scripts/test-selection/pr-decision.mjs check --pr 1527 --candidate <merge_commit_sha>
wc -l gh-calls.log
# fetch-based scripts: preload that counts fetch() and returns 202 for any non-GET
node --import ./count-fetch.mjs <repo>/scripts/ci/pr-basic-scope.mjs
```

`sync` was measured with a driver that imports `readContext`, `findDecision` and `syncAndPublish` and passes an API wrapper that sends GET requests and records, without sending, every write.
