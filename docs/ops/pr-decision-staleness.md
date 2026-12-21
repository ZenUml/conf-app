# PR test decisions that go stale in the queue

Evaluation, 2026-12-10. No code changed. Question: a `PR validation` run waits about 40 minutes for `conf-app-pr-slot`; meanwhile `main` moves and `Select E2E for this PR` fails. Can the decision bind to the PR head plus its Feature × Interface pairs, so it goes stale only when `main` touches those pairs?

## Measured

`Select E2E for this PR` jobs that ran (success or failure) in `PR validation` runs created 2026-12-08 00:00Z to 2026-12-09 ~23:00Z: 156 of 893 runs.

| Result | Jobs | Notes |
|---|---|---|
| passed | 102 | |
| `stale-policy-or-catalog` | 20 | a catalog fingerprint changed on `main` |
| `missing-or-stale-decision` | 18 | head changed, or `main` touched a PR path; not split further |
| `Duplicate header` | 7 | #1556 bug, reverted by #1568, fixed in #1576 |
| `missing-collaborator-decision` | 6 | run started before a decision existed |
| `PR advanced during authorization` | 2 | |
| other | 1 | |

## The two example runs

| Run | Reason | Cause |
|---|---|---|
| [48283906272](https://github.com/ZenUml/conf-app/actions/runs/48283906272) (#1562) | `missing-or-stale-decision` | Decision base `0c1adc38d`; `main` at run time `6cca02c69`, 2 commits ahead. Both touched `src/utils/analytics/types.ts`, which #1562 also changes. A real overlap; the rule worked as designed. |
| [48227726617](https://github.com/ZenUml/conf-app/actions/runs/48227726617) (#1548) | `stale-policy-or-catalog` | Decision base `cd732e5cf`; `main` 13 commits ahead. `4271f7218` changed `tests/e2e-tests/config/test-dispositions.mjs`, so `scenario_coverage_fingerprint` changed. Every queued decision went stale at once, whatever pairs it selected. |

## Current rules (`scripts/test-selection/pr-decision.mjs`)

| Check | Where | Stale when |
|---|---|---|
| identity | `validateDecision` | head changed; or base changed and `baseCarriesOver` is false (a `main` commit since the decision base touches a PR path, or the compare is unclear) |
| catalog | `validateDecision` | any of the 7 `catalog` fields differs (category, product impact, scenario coverage, policy, selector catalog) |
| diff | `validateDecision` | `diff_fingerprint` differs |
| candidate | `authorize` | the merge's first parent does not carry over to the live tip |
| final | end of `authorize` | head **or base** changed during the job's few seconds (`sameIdentity` compares `base_sha` too) |

The base rule is already path-based, not "any `main` move". The catalog rule has no carry-over at all.

## Option: bind to head + pairs

A decision stays valid while `main` changes nothing that maps to its selected pairs.

- **Feasible.** The decision already lists `scenarios` (pairs), and the impact map can turn a file list into pairs. Per run: compare decision base to tip (already done), map those files to pairs, check overlap with the decision's pairs.
- **Risks (missed tests):**
  - Shared files: a `main` change to a shared file (`types.ts` in #1562) may map to no pair, or to pairs other than the PR's, while it still changes what the PR's code does. Today the path overlap catches this; pair overlap would not.
  - Selection logic changed on `main`: the decision was made under the old catalog. Under the new one the same PR paths may require extra pairs. Carrying the old decision skips them. A safe version must re-derive the required pairs under the new catalog and carry only when they are a subset of the decision's pairs.
  - The tested merge contains `main`'s change in the same file; the collaborator chose pairs without seeing it.
- **Size:** about 100–150 lines in `pr-decision.mjs` plus tests: pair mapping for `main`'s files, re-derivation under the new catalog, a new failure reason, and the candidate check using the same rule. Every caller of `validateDecision` changes with it.

## Simpler options

| Option | Fixes | Risk | Size |
|---|---|---|---|
| **E. Final check compares head only**; if base moved, run `baseCarriesOver` against the fresh base | the 2 `PR advanced during authorization` | none new: same carry rule | ~5 lines |
| **C. Catalog carry per pair**: store per-pair coverage hashes in the decision; stale only if a selected pair's entry changed, or the PR's paths now require a pair not selected | the 20 `stale-policy-or-catalog` (#1548 class) | low, if the "now requires" check is kept | ~50 lines, decision schema v3 |
| **D. Validate against the candidate's base at run start**: bind to the merge commit made when the run was triggered (`parents[0]`), not the live tip | most queue-time `missing-or-stale-decision` | the run tests an older `main`; a merge-time re-check must confirm the tested base still carries to the tip | ~20 lines + merge-time check |
| Head only, ignore base | all 18 | drops the path-overlap protection that caught #1562 | ~2 lines; not recommended |

## Recommendation

1. Do **E** now: tiny, no new risk.
2. Do **C** next: it removes the largest bucket and keeps the safety of today's rules.
3. Consider **D** only after splitting the 18 `missing-or-stale-decision` into "head changed" and "base overlap"; head changes are correct failures and D does not help them.
4. Do not build full pair binding now: largest change, and its shared-file risk removes a check that caught a real overlap (#1562).

## Status (2026-12-10)

- **E** merged in #1579 (`8b3ab6930`).
- **C** is implemented in `scripts/test-selection/catalog-carry.mjs` (Conf App division decision (阿朱), 2026-12-10: build it now). Replay of the 20 `stale-policy-or-catalog` jobs with the real rule: **20 → 2 stale**. All 20 old catalogs were rebuilt from the decision's base commit and hashed exactly to the decision's fingerprints. The 18 carried jobs saw only an impact-map prose change, or a coverage change to `editing:fullscreen-editor` (commits `4271f7218` and `b844d4822`), which none of them selected. The 2 still stale saw the map add the feature `diagram-link-reveal` (`60beb58a2`), which the rule treats as stale. Scripts and per-job output: [`pr-decision-staleness-evidence/`](pr-decision-staleness-evidence/).
- Correction to the #1548 row above: its `scenario_coverage_fingerprint` changed because `4271f7218` deleted two fullscreen specs (`draft-only-binding-samepage`, `regression`) and edited `csat-banner.spec.ts`, which changed the coverage of `editing:fullscreen-editor`. `test-dispositions.mjs` is not read by the coverage code.
