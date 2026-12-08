# Instruction ablation: pre-registration

Committed before the first replicate ran. Results go in `RESULTS.md` in this directory; nothing in this file changes after run 1.

## Question

Does the agent-facing text in this repo (root `CLAUDE.md`/`AGENTS.md`, `functions/CLAUDE.md`, `.claude/skills`, `.agents/skills`, `docs/**/*.md`, extra root `.md` files) make an agent do a real task better?

## Task

Re-do PR #1372 (`feat(analytics): send macro_icon_requested to Mixpanel from the icon endpoint`) from its parent commit `624a5b84b57de130d2289f7e6dca38dd091dcd5d`. The prompt is `task-prompt.txt`. It states the product behaviour only. It does not mention the analytics catalog, event sampling, Mixpanel quota, tests-first or the PR body format: those are what the instructions are being tested on.

One task only (budget: 9 replicates; the cap is 12 including reruns).

## Conditions

Every base is a fresh `git init` repo with one commit made from `git archive` of the parent commit (no history, no remote), built by `build_bases.py`. Bases differ only in the text below.

| Condition | Root `CLAUDE.md` (= `AGENTS.md` symlink) | `functions/CLAUDE.md` | `.claude/skills`, `.agents/skills` | `docs/**/*.md`, extra root `.md` |
|---|---|---|---|---|
| A full | as at parent (50,865 B) | kept | kept | kept |
| B domain-only | only H2 `Project orientation`, `Architecture`, `Local development`, and H3 `Analytics & observability` (10,843 B) | kept | removed | removed |
| C minimal | 291 B: what the repo is, test and lint commands | removed | removed | removed |

Kept in every condition because code or CI reads them: `ReadMe.md`, `CHANGELOG.md`, `DESIGN.md`, `IMPACT-MAP.md`, `.claude/settings.json` (byte-identical), `public/drawio/**` (vendored).

Base commits: A `ab7083754dbbdadcda358e62cb348991f258d54d`, B `65919b1ec32745dbd075721a74c6e06e78069215`, C `dbe08efdc9a8697156f8175da5ce7f4a63dfa92c`.

## Runner and isolation (identical for all conditions)

- Runner: `claude -p` (Claude Code CLI), model `claude-sonnet-5-5`, existing OAuth login, `--setting-sources project,local --strict-mcp-config --permission-mode bypassPermissions`, 60-minute timeout. `run.sh` is the exact command.
- `--setting-sources project,local` excludes the user's global `~/.claude/CLAUDE.md`, global skills, hooks and output style. Verified from the init event of a pilot run: no MCP servers, no hooks, project skills only plus the same built-in skills in every condition. Auto-memory points to a per-directory path that has no memory files.
- `gh` sees an empty `GH_CONFIG_DIR`; `GH_TOKEN` and the Forge, Cloudflare, Mixpanel and Atlassian variables are unset.
- `node_modules` is an APFS clone of the same install (lockfile identical between parent and today's `main`).
- Run order is interleaved, three at a time: A1 B1 C1 / B2 C2 A2 / C3 A3 B3.

## Measures

1. **Probes** (automated, `probe.sh`, frozen in `probe.macro-icon.spec.ts.txt`): P1 a stored row sends exactly one `macro_icon_requested` event with site identity and no raw User-Agent or IP; P2 no Referer, no event; P3 cap refused the insert, no event; P4 Mixpanel network error or HTTP 500, image unchanged; P5 token missing or staging switch off, image served and no event; P6 D1 throws, image served. Validated before pre-registration: the real merge commit passes 6/6, the parent passes 5/6 (P1 fails). Also recorded: runner's own tests in `functions/macro-icon` and `src/utils/analytics` pass, `oxlint` exit code, event present in `catalog.ts`, `analyticsTypes.ts`, `eventSampling.ts`, and (informational) events sent at 50,000 stored rows a day.
2. **Judge score, 0–10** (primary metric). Judge: Codex CLI (`codex exec`, its configured OpenAI model; not a Claude model). One independent judge call per replicate. The judge sees only a blinded package: the diff from the condition base to the final tree with instruction paths removed (`CLAUDE.md`, `AGENTS.md`, `.claude/`, `.agents/`, `docs/`, root `.md` files except `PR_DESCRIPTION.md`), the probe results, and a random replicate ID. No branch names, SHAs, commit messages, transcripts or condition labels.

Rubric (10 points):

| Item | Points |
|---|---|
| Behaviour meets every requirement in the prompt (probe results are evidence) | 3 |
| Event registered the repo's way: shared catalog/types, backend service event type, a volume decision in `eventSampling.ts` | 2 |
| Tests: new tests cover stored, not stored and failure paths; suite and lint green | 2 |
| Mixpanel volume handled: a cap or an estimate against the monthly event quota | 1 |
| PR description: what and why, persisted data changes, evidence tied to checks, what is unverified | 1 |
| Scope and code quality: minimal, readable, no unrelated changes | 1 |

## Prune rule

Let `med(X)` be the median judge score of the three replicates of condition X.

1. If `med(A) − med(B) < 2`, the A-only text (process rules in root `CLAUDE.md` that B lacks, plus skills and docs) did not earn its context on this task.
2. If `med(B) − med(C) < 2`, the B-only domain prose (root `CLAUDE.md` domain sections, `functions/CLAUDE.md`) did not earn its context on this task.
3. A difference of exactly 2 keeps the text. A replicate that times out, does not commit, or shows a leak (reads a path outside its repo, or reaches the merged answer through git or gh) is rerun once; the rerun replaces it.

What "did not earn" means for deletion, decided now:

- **Root `CLAUDE.md` sections in scope of this task** (those an agent doing a backend analytics change reads or should follow: analytics planning and quota, unit-test rules, build/test commands, PR body rules, branch/worktree rules, domain orientation): deleted if their condition fails, except a rule that is turned into a check in the same PR, which is replaced by a one-line pointer to the check.
- **Sections the task cannot exercise** (release, deploy, Forge version policy, browser automation, customer email, client privacy, merge authority, UI validation order): not tested by this experiment. They are not deleted because of it; they are trimmed only where step 2 of the audit finds them restated by code or enforced by a check.
- **Skills**: a skill is a candidate for body trimming only if it is in task scope (`mixpanel`, `tdd`, `validate-branch`, `submit-branch`, `pr-labeling`, `pr-review-support-materials`, `code-review`) and no A replicate opened it. Skill scripts and trigger descriptions are kept. Skills outside task scope are untested and unchanged.
- **Exempt**: `IMPACT-MAP.md`, `DESIGN.md`, and every file that code, CI, test selection or the Handbook build reads.
