# PR E2E decisions

Every PR starts Draft. The creating or updating agent uses `pr-labeling` to inspect the complete diff and publish its E2E decision. Build, type-check and unit-test jobs keep their independent rules. The PR-slot deployment in `PR validation` runs only after a current decision is authorized, because it exists to feed PR E2E and the slot is shared by every PR; a PR in triage is not deployed. A valid test decision allows E2E while the PR remains Draft; only the author chooses Ready for Review.

## States

| Labels | Meaning | PR E2E |
| --- | --- | --- |
| `test:triage` | Missing, stale, incomplete or unresolved decision | Blocked; return to Draft |
| `test:selected` and Feature/Interface labels | Evidence supports explicit scenario pairs | Smoke, direct specs, known dependencies and exact paired tests |

A PR never needs a full E2E run. See [No full run in the PR flow](#no-full-run-in-the-pr-flow). `pr-triage` resolves a blocked decision into a pair-based one; it cannot approve full coverage. The retired `test:all-approved` label is removed by synchronization.

## No full run in the PR flow

Owner decision, 2026-12-04. The full suite runs on `main` and in the daily regression (`daily-regression.yml`), which stay the safety net; the nightly smoke keeps the full suite. In a PR, an `all` decision is refused (`full-not-in-pr-flow`) and every change type has a pair-based path:

| PR change | What runs (always plus `@smoke`, directly changed specs and known dependencies of the decision's pairs) | Who computes it |
| --- | --- | --- |
| Product code only | The decision's exact pairs | Trusted controller; the candidate reproduces it |
| IMPACT-MAP.md prose or evidence only | The decision's pairs; no extra pair | Controller parses the candidate map with trusted code: the pair diff is empty |
| IMPACT-MAP.md adds, removes or re-marks a pair (matrix or contract) | The decision's pairs plus the tests registered for each changed pair (`@scenario:` tag) | Controller embeds `product_impact_changed_pairs`; the candidate must reproduce the same diff from the embedded trusted structure, or it is blocked |
| Scenario tests added, removed, renamed or retagged | The decision's pairs, resolved against the verified trusted coverage catalog; each changed spec runs through the direct-spec floor | Controller |
| Selector code or E2E config (`scripts/test-selection/**`, `scripts/e2e-select.mjs`, `tests/e2e-tests/config/**`) | The controller's resolution, used as is by the candidate planner | Controller; validated by the selector's unit tests and the replay check below |

### Selector changes

`PR checks` runs `scripts/test-selection/pr-replay.mjs compare` when the selector files differ from the default branch. It replays the corpus `scripts/test-selection/replay-corpus.json` (30 merged PRs: changed paths and decision pairs, read from the trusted checkout once it exists there) through both selectors over a static inventory of the E2E specs, and fails when the candidate selects fewer tests than the default branch for any entry. Selecting more is allowed; a test that no longer exists is ignored. Refresh the corpus with `node scripts/test-selection/pr-replay.mjs corpus --out scripts/test-selection/replay-corpus.json`. An intended narrowing fails this check; who may accept one is not decided yet.

### Blocked decisions

A missing, stale or unresolved decision still blocks PR E2E on the current head. The remedy is a pair-based decision published with `pr-labeling` (or `pr-triage` when the pairs need investigation), never a full approval.

Neither workflow invokes Jev for PR classification. Main, nightly and production workflows retain their existing test policies and model configuration.

## Product scope and test metadata

Root [IMPACT-MAP.md](../../IMPACT-MAP.md) is the product vocabulary and relation registry. `config/product-impact.mjs` reads it directly and requires matrix/contract agreement; it is not a second hand-maintained product map. Product applicability, source wiring and verified E2E coverage remain separate.

A v2 decision carries `scenarios: [{feature: "editing", interface: "fullscreen-editor"}]`. Each path-evidence item carries its own explicit `scenarios`. Every selected pair needs path evidence and registered assertion-backed test coverage. Empty scenarios permit a reasoned floor-only plan, not an omission of known product impact. Unknown pairs and coverage gaps require triage; there is no automatic full fallback.

Tests keep `@feature:<id>` and `@interface:<id>` display tags, plus an atomic `@scenario:<feature>:<interface>` tag for every declared pair. A test with two pairs executes once if either matches. Independent dimension tags never reconstruct combinations. Existing `@test:<category>` tags remain for main Jev and known dependency floors; they no longer authorize PR behavior selection.

`config/scenario-coverage.mjs` derives the assertion-backed union, file locations and variant applicability from literal test tags without importing tests. Its fingerprint includes this runnable metadata. Empty entries explicitly retain infrastructure or retired journeys without asserting product coverage. A union is coverage metadata, not permission to select its entire category. Category dependencies reached from matched pairs remain additional required coverage.

The trusted `config/api-lanes.mjs` registry binds `oauth-token` to `agent-authorization × oauth-protocol` and `agent-authorization × external-agent`. It is included alongside browser inventory in the scenario-coverage fingerprint. Selecting either pair requires the HTTP integration lane; `all` schedules every registered API lane present in the candidate. The controller reads the immutable candidate tree: a wholly absent OAuth suite is omitted from full mode, while a partial suite blocks execution. An absent lane supplies no coverage. The child workflow checks current authorization on the default branch, then verifies that the candidate's `tests/integration/oauth-token/scenarios.json` has exactly the registered pairs before running the fixed OAuth integration command. Candidate metadata cannot add a lane or grant coverage. Missing or mismatched candidate files fail the lane. The manifest agreement confirms scope, not execution success or the quality of assertions; inspect the run evidence separately.

The OAuth suite uses a local HTTP server and Cloudflare storage. It does not verify browser consent, live Atlassian SSO, a production deployment, or the Cloudflare edge. It is introduced by the separate OAuth integration PR: until that suite is present in the candidate, selecting either API pair will fail; full mode omits the wholly absent suite. Land and activate the trusted policy before relying on the authorized lane, then validate the OAuth candidate against it. The OAuth PR's separate path-triggered workflow is an independent, low-cost integration check; it can run without a PR test decision and does not authorize or replace the selected child workflow or browser E2E. Once the suite lands, changes matching its path filters can run both checks.

Labeling must inspect applicable variants and configured PR suites: a test tagged for another variant or lane is not evidence that this PR ran it. Resolving triage must preserve the verified lesson in IMPACT-MAP.md and test coverage metadata so later agents can reuse it. Source-only or unverified UI behavior stays marked accordingly.

## UI changes: update the map, derive the matrix, select from it

A PR that changes UI behavior uses its changed Feature × Interface pairs from root [IMPACT-MAP.md](../../IMPACT-MAP.md) three times:

1. **Map.** Update IMPACT-MAP.md for those pairs in the same change set: the contract (what each interface now does), code evidence as `file:line`, and a verification status limited to what was observed. Change pairs, marks or applicability only when the relation itself changes. The map edit goes in the UI PR itself: with [#1407](https://github.com/ZenUml/conf-app/pull/1407) a prose or evidence edit adds nothing to the E2E run, a changed pair adds its registered tests, and no change needs a full run. *Until #1407 is on `main`:* a map edit invalidates a `selected` decision, so put it in a follow-up docs PR that merges right after the UI PR, and link the two.
2. **Regression matrix.** Rows: every Interface paired with each changed Feature, plus the Interfaces whose code the PR touched. Columns: the variants the map's applicability conditions allow, at each viewport the change affects (Confluence desktop: at least 1440×900 and 1728×1117). Each cell is PASS, FAIL or NOT RUN with a reviewer-accessible screenshot or output; a NOT RUN cell says why. Run a cell on the CI-deployed PR slot when its variant is deployed there, otherwise through the Forge tunnel; Storybook alone does not pass a live cell. Changed cells assert the new behavior, unchanged cells that the old behavior holds. Put the matrix in the PR body ([pr-review-support-materials](../../.claude/skills/pr-review-support-materials/SKILL.md)); fix a FAIL with a failing test first.
3. **CI scope.** Publish the `pr-labeling` decision from the same pairs: select those with registered E2E coverage (the floor is added automatically), and name the pairs without coverage together with the matrix cells that cover them.

## Authorization record

`scripts/test-selection/pr-decision.mjs` posts an append-only decision comment through the agent's existing `gh` login. Inspect, publish and request helpers run from a clean trusted default-branch checkout; candidate analysis stays in the feature checkout. The helper stamps its local catalogs, so candidate helper invocation cannot publish a trusted catalog-upgrade decision. An executable record must come from a repository collaborator whose current permission is write, maintain or admin. It binds the PR number, current head and base commits, complete changed-file fingerprint, selector catalog, complete product-document and scenario-coverage fingerprints, and evidence for every changed path. Labels show the state; they cannot grant permission on their own. The request-only `test:run` label also grants no permission.

The newest trusted record supersedes older records. A record's body is the marker line followed by one ```json fence and nothing else. The only accepted trailing text is the exact footer that the Claude Code cloud container's GitHub proxy appends to every comment: `\n\n---\n_Generated by [Claude Code](https://claude.ai/code)_` (`CLOUD_PROXY_FOOTER` in `pr-decision.mjs`). It is matched literally, after the fence, at most once. Any other trailing text makes the record malformed (`edited-or-malformed-decision`). Before this was accepted, every decision published from a cloud session was rejected ([PR 1347](https://github.com/ZenUml/conf-app/pull/1347), 2026-11-28). Editing a record invalidates it. Deleting one leaves a controller-generated triage record so that an older approval cannot become active again. The GitHub Actions controller can revoke authorization, but cannot approve tests. A later collaborator decision can resolve the revocation.

Each push requires a new labeling decision. Full approval never transfers to the next commit. A changed selector catalog also requires revalidation.

A moved target branch does not always require a new decision. The controller compares the decision's base commit with the current target tip (`GET /compare/<base>...<tip>`):

| Target branch since the decision's base | `selected` decision | `all` approval |
| --- | --- | --- |
| No new commit | Valid | Valid |
| New commits, none touches a path the PR changes (rename sources count) | Valid | Stale |
| A new commit touches a path the PR changes | Stale | Stale |
| Base is not in the tip's history, 300 or more changed files, or the comparison fails | Stale | Stale |

The tested merge commit follows the same rule: its second parent must be the PR head, and its first parent must be the target tip or a target commit that carries over by the table above. The selection artifact records that first parent as `base_sha`, so every later recheck of the same candidate agrees while the target keeps moving. The head, the diff fingerprint and every catalog fingerprint are still bound exactly; a catalog change on the target makes the decision stale through its fingerprint. Renamed and removed paths still need evidence, but specs that no longer exist cannot be required executable tests.

The minimum subset includes smoke, directly changed surviving E2E specs, explicit helper dependencies, mapped floor selectors and known transitive category dependencies reached through selected pairs, direct specs and floor categories. Browser preview, Mixpanel-isolation and export checks remain required local coverage once a PR has authorization. Missing artifacts, stale decisions, incomplete inventories and invalid plans block PR E2E; they never fall back to full coverage. A valid empty auxiliary render plan stays empty.


### Explicit labels-only bootstrap exercise

When the user explicitly asks to try labeling an existing PR before the trusted controller exists, a metadata-only exercise is allowed: read the complete current diff, record exact proposed pairs and gaps locally, add the display Feature/Interface labels plus `test:triage`, and keep or return the PR to Draft. Reconcile obsolete generated full-selection labels so they do not present a conflicting result. Use GitHub metadata operations directly for this limited exercise; do not run candidate controller code, publish an executable decision, add `test:selected`/`test:all-approved`/`test:run`, or request CI. Recheck head/base before and after mutation. Report the result as a labels-only trial, not an authorized current-commit E2E decision. This exception does not activate the policy or approve any test execution.

## Execution

1. Create the PR with `--draft` and publish its decision using `pr-labeling`.
2. For a subset, run `node scripts/test-selection/request-pr-e2e.mjs --pr NUMBER`. For triage, stop E2E processing and leave the queue for an explicit triage request.
3. The request helper verifies current authorization and requests a fresh PR-associated validation run. `PR validation` deploys to the PR slot only after `Select E2E for this PR` passes; a blocked decision does not spend the slot. A request for a head that an earlier run already validated under the same newest decision is skipped and links to that run; to force another validation, re-run the workflow run or dispatch it manually. This preserves PR check provenance. A diagnostic `workflow_dispatch` on main cannot substitute for the PR's own checks.
4. The trusted default-branch controller reads the decision and produces immutable raw/resolved artifacts for the candidate merge. The child, plan and shard entrypoints recheck the decision. The planner retains the mandatory floor and produces concrete test identities.
5. `Pipeline outcome` requires selection and all configured PR E2E stages to succeed. Report executed test evidence separately from the selected plan.

`pr-test-decision.yml` handles PR creation and updates before the app pipeline finishes, including documentation-only PRs. It uses `pull_request_target` only for metadata: it checks out default-branch code and never executes PR code. It reconciles labels and publishes the head's `PR test decision` check before a separate job rechecks the decision and converts still-unresolved PRs to Draft. Metadata events queue per PR so pending decision revocations are retained. Only the Draft job has repository contents write permission, which GitHub requires for the conversion. Independent basic checks may still run while E2E is blocked.

## Activation and limits

Schema v2 supersedes category-only v1 records. A newer trusted legacy or malformed record blocks older approval. A map or coverage change in the PR keeps its `selected` decision; what it adds to the run is in [No full run in the PR flow](#no-full-run-in-the-pr-flow). The metadata controller continues to load trusted default-branch code and catalogs; do not load candidate map code with its privileged token. A narrowed plan requires the candidate's scenario catalog to equal the trusted catalog or to be a pure superset of it:

The trusted controller embeds the exact preimage of `scenario_coverage_fingerprint` (`trusted_scenario_coverage`) in the raw selection artifact; the candidate planner uses it when it hashes to the approved fingerprint and the category catalog, API lanes and category list are equal. Dependency categories come from that trusted catalog, so candidate-only tests cannot add or remove selectors. The decision itself binds the full `product_impact_fingerprint` of the trusted map, so a map or coverage change merged to `main` makes open decisions stale (`stale-policy-or-catalog`), unless it touches none of the decision's pairs and names none of the PR's files anew (`scripts/test-selection/catalog-carry.mjs`; rules in [pr-labeling](../../.claude/skills/pr-labeling/SKILL.md#recover-when-the-base-branch-moved)); republish a stale one. Initial installation used the two stages below so the activation PR could be validated without self-authorization.


The controller and guarded execution interfaces must exist on the trusted default branch before they can authorize the activation candidate. Initial installation uses two separately validated PRs:

1. **Foundation ([#1152](https://github.com/ZenUml/conf-app/pull/1152)):** add the controller, catalog, literal test metadata, separate guarded child workflow and optional reusable-runner inputs. Preserve existing PR workflows, labels and legacy resolver/planner behavior; optional runner guards default to false. Validate this inert foundation through the existing normal PR checks and real staging E2E, then merge it.
2. **Activation ([#1006](https://github.com/ZenUml/conf-app/pull/1006)):** update to the merged foundation, publish a fresh collaborator decision using trusted main tooling, and request PR-associated tests. Require the actual authorized preview/export/staging results before merging. Switch metadata reconciliation and remove legacy label/override workflows only here. Consolidate the temporary isolated foundation modules onto the shared resolver/planner.

A bootstrap candidate must never authorize itself by executing candidate controller code with the metadata token. Foundation validation uses the existing policy; it does not use the old full override or claim that a skipped E2E gate passed.

Old PR branches that explicitly modify workflow files may retain old workflow definitions. Bring them onto the current base and inspect those changes before relying on this policy. Historical workflow runs retain their original definitions; use a fresh PR-associated run after activation.

Draft conversion is asynchronous. Enforcing `PR test decision` and the current PR's `Pipeline outcome` as required checks in repository rules is a separate rollout action; without required checks, a check by itself does not prevent GitHub merging. This implementation does not change repository-wide branch protection. The landing skills require both a valid decision and successful matching PR E2E evidence.

This changes CI and agent tooling only. Confluence UI validation and product Mixpanel event registration do not apply.
