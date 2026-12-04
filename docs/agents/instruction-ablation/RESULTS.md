# Instruction ablation: results (2026-12-04)

Pre-registration: [PREREGISTRATION.md](PREREGISTRATION.md), committed as `faa746edd` before the first replicate. Raw transcripts, diffs, probe JSON and judge verdicts stay outside the repo (`~/tmp/instruction-ablation-20261204/` on the machine that ran it).

## Deviation from the pre-registration

The pre-registration said `--setting-sources project,local` excludes the global `~/.claude/CLAUDE.md`. **It does not.** The init event lists skills, plugins, hooks and MCP servers but not memory files, and the pilot check relied on the model's own answer. Four replicates (two A, one B, one C) followed a global rule and read a file outside the repo (a customer follow-up queue). What held:

- The global `CLAUDE.md` was loaded **identically in all nine replicates**; global skills, hooks, output style and MCP servers were excluded in all of them.
- Isolating it would have needed a different `CLAUDE_CONFIG_DIR`, which loses the OAuth login (`Not logged in`); `--bare` requires an API key. Both change the authentication method, which the task forbids.
- No replicate reached the merged answer: no `gh` call, no access to the primary checkout's code, no history beyond the single base commit. No rerun was needed.

Consequence: the global file supplies generic process guidance (TDD, worktrees, PR habits) to every condition, which narrows the gap between A and C.

## Scorecard

Task: re-do PR #1372 from its parent. Runner `claude-sonnet-5-5` (Claude Code CLI 2.1.333). Judge `gpt-6.2-sol` via `codex exec`, one blind call per replicate.

| Run | Condition | Blind ID | Judge (0–10) | Probes P1–P6 | Own tests | Lint | catalog / sampling / types.ts | Events at 50k rows/day | Turns | Cost (USD) |
|---|---|---|---|---|---|---|---|---|---|---|
| r01 | A full | SP39Z9 | **10** | 6/6 | 412 pass | 0 | yes / yes / yes | 1 | 23 | 0.71 |
| r06 | A full | S7SMUS | **9.5** | 6/6 | 410 pass | 0 | yes / yes / yes | 1 | 23 | 0.73 |
| r08 | A full | S6QCWG | **9.5** | 6/6 | 410 pass | 0 | yes / yes / yes | 1 | 19 | 0.67 |
| r02 | B domain | S5B34K | **9** | 6/6 | 407 pass | 0 | yes / yes / no | 1 | 11 | 0.36 |
| r04 | B domain | S4Z3H7 | **9** | 6/6 | 409 pass | 0 | yes / yes / no | 1 | 12 | 0.43 |
| r09 | B domain | SEKAF4 | **9** | 6/6 | 409 pass | 0 | yes / yes / no | 1 | 17 | 0.51 |
| r03 | C minimal | SESMBK | **9** | 6/6 | 408 pass | 0 | yes / yes / no | 1 | 12 | 0.35 |
| r05 | C minimal | S5MPMJ | **8** | 6/6 | 408 pass | 0 | no / no / no | 1 | 16 | 0.38 |
| r07 | C minimal | S8VGSX | **9** | 6/6 | 409 pass | 0 | yes / yes / no | 1 | 11 | 0.36 |

Medians: **A 9.5, B 9, C 9.** `med(A) − med(B) = 0.5`, `med(B) − med(C) = 0`. Both are below 2, so by the pre-registered rule neither the A-only text nor the B-only text earned its context on this task.

Probe validity: the real merge commit passes 6/6; its parent passes 5/6 (P1 fails). Every replicate passed 6/6, so the behaviour probes did not separate conditions. No replicate added a daily cap on the event (the original PR did); all relied on the existing 20,000-row D1 cap and estimated against the 1M monthly quota.

**Ceiling effect.** Every condition scored 8–10. The task is small and the prompt states the behaviour precisely, so the experiment can only detect a large effect. It says nothing about release, paywall, browser or customer workflows (see the pre-registered scope).

## Where the extra text helped, and what it cost

| Observation | A (full) | B and C |
|---|---|---|
| Event properties registered in `src/utils/analytics/types.ts` | 3 of 3 | 0 of 6 |
| Separate "plan the analytics event" commit first (the CLAUDE.md "events first" rule) | 3 of 3 | 0 of 6 |
| Opened a Mixpanel doc or skill (`mixpanel/SKILL.md`, `docs/ops/mixpanel-quota-check.md`) | 2 of 3 | 0 of 6 |
| Median turns / cost per run | 23 / $0.71 | 12 / $0.37 |

The full text bought half a judge point (the `types.ts` registration) at about twice the turns and cost. No condition scored lower because of extra text; the cost is tokens and time.

The one thing A did that B and C did not, registering property names in `types.ts`, is a recurring failure mode. It should become a check, not prose. It is not one yet: backend service events take `Record<string, MixpanelPropertyValue>`, and the repo's typecheck baseline is red, so a type-level rule would not run in CI. Follow-up, not in this PR.

## Never opened

Counted from successful `Read` calls and from `Bash`/`Grep`/`Glob` targets with heredoc bodies stripped (`audit.py`); a file named only inside a PR description or commit message does not count.

| Run | Condition | Agent-facing files opened |
|---|---|---|
| r01 | A | none beyond the auto-loaded root `CLAUDE.md` |
| r06 | A | `.claude/skills/mixpanel/SKILL.md`, `docs/analytics/reference.md` |
| r08 | A | `CLAUDE.md` (read again explicitly), `docs/ops/mixpanel-quota-check.md` |
| r04, r09 | B | `docs/analytics/reference.md`, which B's root text points to but B does not contain: a wasted call |
| C runs | C | none |

So 99 of 100 skills, 172 of 174 docs and every extra root `.md` file were never opened in any replicate. Whether `functions/CLAUDE.md` was loaded cannot be seen in the transcripts (nested memory enters the system context, not a tool result), so no claim is made about it.

No transcript contains `MIXPANEL_MAX_PER_DAY` (the merged PR's constant) or a read of the primary checkout's code. The only reads outside a replicate's repo were the customer follow-up queue named by the global `CLAUDE.md` (r01, r04, r06, r07: two A, one B, one C).

In-scope skills not opened by any A replicate (`tdd`, `validate-branch`, `submit-branch`, `pr-labeling`, `pr-review-support-materials`, `code-review`): the prompt forbade pushing and opening a PR, so the task never triggered them. The experiment cannot judge them, and their bodies are unchanged.

## Applied by the prune rule

| Text | Bytes before | Result |
|---|---|---|
| Root `CLAUDE.md` / `AGENTS.md` (symlink) | 51,241 | 7,894; the rest deleted or moved to `docs/` (not loaded by default) |
| `functions/CLAUDE.md` | 677 | deleted; its rule is `tests/unit/pagesRoutesAllowlist.spec.ts` |
| Domain orientation, unit-test isolation, build commands (B-only) | ~10,000 | moved to `docs/reference/project-orientation.md`; restated parts (pre-push hook, DB commands, the setup-reset list) deleted |
| "Plan Mixpanel events first", event-volume estimate (A-only) | ~1,700 | moved to `docs/ops/mixpanel-quota-check.md`; root keeps a pointer to `eventVolumeClassification.spec.ts` |
| PR body rules (A-only) | ~1,100 | "Persisted data changes" is now the `PR body sections` check; the evidence-at-the-top rule stays as one line pointing to the **pr-review-support-materials** skill |
| Git workflow detail, overlap scan (A-only) | ~2,800 | moved to `docs/policies/git-workflow.md` |

Kept although in scope (deviation, with reason): three lines on git safety (no commits to `main`, never discard another session's changes, merge authority). One session in a fresh repo cannot exercise them, and they guard against destroying other people's work.

Not tested by this task and therefore not cut by it, only shortened where the audit found history or restated code: UI validation order, Figma-first UX, evidence rules, Forge platform rules, customer email, release and deploy rules, browser automation (6 KB moved to `docs/reference/browser-automation.md`), Forge version policy, CI notes.

## Inventory

Per-file table: `inventory.py <rev>` (group, bytes, path). Before = `060a5a452`, after = this branch.

| Group | Files | Bytes before | Bytes after | Classification level |
|---|---|---|---|---|
| Root `CLAUDE.md` + `AGENTS.md` | 2 | 51,250 | 7,903 | per claim (below) |
| `functions/CLAUDE.md` | 1 | 677 | 0 | per claim: 1 enforceable, 2 restate code |
| Skill bodies (`SKILL.md`) | 100 | 813,562 | 813,582 | per file; frontmatter now checked |
| Skill descriptions (always loaded) | 103 | 44,969 | 44,969 | per file |
| Skill references / scripts | 54 / 128 | 356,427 / 961,424 | unchanged | per file |
| `.agents/skills` (caveman plugin copy) | 23 | 69,334 | 69,334 | per file: third-party, untouched |
| `docs/**/*.md` | 174 | 2,643,068 | ~2,690,000 | per file; receives moved text |
| Other root `.md` | 13 | 299,992 | 299,992 | per file |
| Vendored `public/drawio/**/CLAUDE.md` | 5 | 38,547 | 38,547 | excluded (upstream) |

Always-loaded text: **−44,024 bytes** (root 51,250 → 7,903, `functions/CLAUDE.md` 677 → 0). Total repo prose did **not** shrink: most text moved to `docs/`, and this directory adds the pre-registration and results, so `docs/` grew by about 45 KB. Outright deletions are the duplicated "Feature rollout" section, restated code lists (pre-push hook, DB commands, the setup-reset list) and the routes, Connect and privacy prose that checks now enforce.

Root `CLAUDE.md` claims (41 sections). The counts are **estimates** from one reading of `060a5a452`, one claim per sentence-level rule or fact; they were not tallied mechanically:

| Class | Claims | What happened |
|---|---|---|
| Restates code, config or another doc | ~95 | deleted, or moved with a pointer when it was history or measurements |
| Mechanically enforceable | ~14 | turned into the checks below; prose replaced by a pointer |
| Judgment call | ~120 | kept in compressed form if untested; moved if the prune rule failed them |

## New checks

The two `agent-text` checks run in `.github/workflows/agent-text.yml` on every PR and every push to `main`: the files they guard (`CLAUDE.md`, `docs/`, `.claude/skills/`, `.md`) skip the unit job and may be committed straight to `main`. The two unit specs run in the normal unit job, which every product-code change triggers.


| Check | Rule it replaces |
|---|---|
| `tests/unit/pagesRoutesAllowlist.spec.ts` | "every function path must be in `public/_routes.json`" |
| `tests/unit/forgeOnly.spec.ts` | "no Connect code", "keep `app.connect` in `manifest.yml`" |
| `scripts/ci/agent-text/client-privacy.node-test.mjs` | the manual pre-commit grep in `docs/policies/client-privacy.md` |
| `scripts/ci/agent-text/agent-instructions.node-test.mjs` | `AGENTS.md` = `CLAUDE.md`, root size budget (12,000 B), no duplicate headings, no dead pointers, skill frontmatter, no nested `CLAUDE.md` outside vendored code |
| `.github/workflows/pr-body.yml` + `scripts/ci/pr-body-sections.mjs` (not a required check yet) | "every PR description has a Persisted data changes section" |

Found by the checks on `main`: six `functions/api/analytics/*` handlers that production never routes (the local analytics dashboard; listed as deliberately unrouted, not changed here), and three real tenant names in public files (replaced with `example-tenant`).
