# Git Workflow Policy

## Never commit directly to `main`

Always create a feature branch for new work.

**Exceptions** — these may be committed directly to `main`:

1. **`.md`-only changes** (docs, CLAUDE.md, README, etc.).
2. **Agent-skill changes confined to `.claude/skills/**`** — *any* file type, including the helper scripts (`.py`, `.mjs`, `.sh`) that sit beside a `SKILL.md`. A skill is agent tooling, not shipped product code: it can't break a build or reach a customer, and both CI triggers `paths-ignore` `.claude/**`, so a branch + PR buys **zero** verification signal — only ceremony. Validate the same way you would on a branch (`python3 -m py_compile`, a `--dry-run`, `--help`) and commit.

Both exceptions require the change to be **confined** to those paths. The moment a commit also touches `src/`, `functions/`, `manifest.yml`, tests, or config, it is a normal code change → feature branch, even if most of the diff is a skill.

## The primary checkout stays on `main`

`/Users/pengxiao/workspaces/zenuml/conf-app` — the primary checkout — stays on `main`. Feature work
goes in a worktree beside it (`../conf-app-<feature>`), never in the primary directory.

**Why:** a branch can only be checked out in one worktree at a time. On 2026-08-31 the primary
directory sat on a feature branch while a worktree created 2026-08-23 (235 commits behind) held
`main`, so `git switch main` failed with `fatal: 'main' is already checked out at
'…/conf-app-agent-link-auth-discussion'`. Pinning `main` to the primary checkout removes that class
of failure, and puts the two direct-to-`main` exceptions above in the directory you are already in.

**Setup cost per new worktree** (measured 2026-08-31, disk figures corrected 2026-09-01; step 3 is automated by `pnpm link:environment`, steps 1 and 2 are not):

1. `pnpm install` — cheap on disk, and the cost is not what `du` reports. pnpm 10 imports packages
   from the store with APFS `clonefile` (copy-on-write): every file gets its own inode with a link
   count of 1, so `du` counts each worktree's copy in full while the physical blocks stay shared.
   Measured 2026-09-01: a `node_modules` that `du` reports as 2.3 GB costs **~100 MB** of real
   disk (216,395 files x 0.46 KB), and an offline `pnpm install` against a warm store moved the
   free-space counter by 1,304 KB while `du` grew 82,460 KB. Read real usage from `df` before and
   after, never from `du`.
2. `git submodule update --init` for the `private` handbook submodule.
3. Link, do not copy, the git-ignored config that git does not carry into a worktree, so a secret
   exists in one place (`.env`, `.env.forge`, `.env.forge.local`, `.env.mixpanel`,
   `.env.sentry-build-plugin`, `.mcp.json`, `tests/e2e-tests/.env`, `wrangler.toml`,
   `.claude/settings.local.json`). From the worktree root:

   ```bash
   pnpm link:environment "<absolute path to the primary checkout>" --dry-run   # preview
   pnpm link:environment "<absolute path to the primary checkout>"
   pnpm worktree:clean    # exit 0: no uncommitted changes and no config left as a copy
   ```

   A file that already exists in the worktree and is not a link is reported as a conflict and left
   alone. Before `git worktree remove`, run `pnpm clean --dry-run` then `pnpm clean`: it deletes
   generated output (`dist`, `storybook-static`, `coverage`, `test-results`, `playwright-report`)
   and the links it made, and never follows a link into the primary checkout.

**Worktree commands** (`scripts/ci/worktree.mjs`): after creating a worktree, run `pnpm link:environment <main worktree path> --dry-run`, then the same command without `--dry-run` (symlinks the git-ignored `.env*` files from main; it never overwrites a real file), then `pnpm worktree:clean` (exit 0 = clean). Before removing a worktree, run `pnpm clean --dry-run`, then `pnpm clean` (deletes generated build output: `dist`, `storybook-static`, `coverage`, `test-results`, `playwright-report`, plus the links `link:environment` made; refuses in the main worktree, and never deletes a folder holding a git repo or worktree), then `git worktree remove <path>`.

Worktrees accumulate under this scheme — 37 existed on 2026-08-31, including one untouched for 8
days. Run the `worktree-cleanup` skill periodically; it removes the ones whose PR is merged.

## When you do NOT need a worktree (or a branch)

A worktree is only ever needed to keep two *working trees* from colliding. Don't reach for one reflexively:

- **`.md`-only changes and `.claude/skills/**`-only changes** go straight to `main` (per the exceptions above) — no feature branch. If your current tree is clean, just `git checkout main && git pull`, commit, push. With the primary checkout pinned to `main` this is the common path. Spin up a worktree only if that tree holds **another session's** uncommitted changes (see below) that block a clean `git checkout main`.
- **Git-ignored files only** (e.g. copied `.env`/auth-state, local `node_modules`, scratch screenshots): there is nothing to commit at all — no branch, no worktree, no PR.

In short: create a worktree when you need an isolated *checkout* — to avoid disrupting another session's dirty tree, or to run two branches at once. Not for trivial docs or untracked local files.

## Before starting: scan for overlapping work

**Do this before creating a branch or a worktree, every time.** Multiple sessions (and the user)
work this repo in parallel, so the change you are about to write may already exist half-finished on
a branch, in an open PR, or in a worktree on this machine. Starting a second branch for it wastes
the work and produces a merge conflict later.

Three cheap checks — run all three:

```bash
# 1. Remote branches, most recently touched first (prune first: deleted branches linger otherwise)
git fetch --prune origin
git branch -r --sort=-committerdate \
  --format='%(committerdate:short)  %(refname:short)  %(contents:subject)' | head -30

# 2. Local worktrees — another session may be mid-change in one of them
git worktree list

# 3. Open PRs, with the files each one touches
gh pr list --state open --json number,title,headRefName,updatedAt,author
gh pr view <number> --json files --jq '.files[].path'
```

In the remote agent container there is no `gh` — use the `mcp__github__list_pull_requests` /
`mcp__github__pull_request_read` tools instead (see the **Agent container** section of `CLAUDE.md`).
The clone there may also carry only `main` and your own branch, so `git branch -r` is *not*
sufficient evidence on its own; the GitHub tools are.

For any branch or PR whose name or subject looks related, check what it actually touches before
judging — a name is not evidence:

```bash
git log --oneline origin/main..origin/<branch>
git diff --name-only origin/main...origin/<branch>
```

Also check whether the issue you are working already has a linked branch/PR (`gh issue view <n>`, or
`mcp__github__issue_read`) — that link is the strongest signal of all.

### What to do when you find overlap

| Finding | Action |
|---|---|
| An open PR already implements this | **Stop.** Report the PR to the user; don't open a competing branch. If it needs finishing, work on *that* branch. |
| A branch has partial work, no PR, and it is this session's or the user's | Continue on that branch (`git worktree add ../conf-app-<feature> <existing-branch>`), don't fork a second one. |
| A branch has partial work and it belongs to **another session** | Don't touch it — never rebase, force-push, or commit onto another session's branch. Tell the user what you found and ask whether to build on it or work separately. |
| Adjacent work that touches the same files but has a different goal | Proceed, and say so explicitly in the PR description so the reviewer expects the conflict. |
| Nothing related | Proceed to the branch/worktree steps below. |

When the scan is ambiguous — a related-looking branch you can't attribute — ask rather than guess.
The cost of asking is one message; the cost of duplicate work is the whole change.

## Starting work on an issue

Check the current branch state first:

**If on `main`** (the normal state of the primary checkout) — create a worktree, leaving the primary
directory on `main`:
```bash
git worktree add ../conf-app-<feature> -b <feature-branch-name> main
```

**If on a different feature branch** (a worktree, or a primary checkout that drifted off `main`):
1. Check if the branch is clean: `git status`
2. **If clean** — return this checkout to `main`, pull, then branch the new work into its own
   worktree:
   ```bash
   git checkout main && git pull && git worktree add ../conf-app-<feature> -b <feature-branch-name> main
   ```
3. **If dirty (uncommitted changes)** — stop and present these options:
   1. Commit the current changes first, then create the worktree for the new work
   2. Leave this tree untouched and create the worktree straight from `main`: `git worktree add ../conf-app-<feature> -b <feature-branch-name> main`

Always use the `/superpowers:using-git-worktrees` skill when choosing option 2.

## Collaboration ground rules — never disrupt another session's working tree

The working tree is shared state. Another Claude session, or the user themselves, may have **uncommitted in-flight changes** on the current branch. Those changes are unfinished work that belongs to whoever started them.

**The rule:** if `git status` shows uncommitted changes you didn't make, you MUST NOT do any of the following:
- `git checkout <other-branch>` — this drags the uncommitted changes onto the other branch, polluting someone else's work and (worse) leaving the original branch looking "clean" when it isn't.
- `git reset --hard`, `git restore --staged --worktree`, `git clean -fd` — these destroy the other session's work outright.
- `git stash` of someone else's changes — same effect; the owner doesn't know to look there.

**What to do instead:** create a NEW branch from where you actually need to work (typically `main`), using a git worktree so the existing branch's working tree is left exactly as you found it:
```bash
git worktree add ../conf-app-<your-feature> -b <your-feature-branch> main
cd ../conf-app-<your-feature>
```
Do your work in the worktree; the original directory stays untouched.

**Detection signal:** uncommitted changes you didn't make in this session. The unambiguous tell is files that don't appear in your own conversation history yet show as `M`/`A`/`??` in `git status`. When in doubt, ASK the user before any destructive or branch-switching operation.

**Why this rule exists:** a prior session wiped hours of in-flight implementation work by checking out a new branch on top of uncommitted edits, then later resetting — both legitimate-looking git operations that together silently destroyed the other session's work.

## Agent summary (moved from root CLAUDE.md, 2026-12-04)

## Never commit directly to `main`

Always use a feature branch. Exceptions, both requiring the change be **confined** to those paths: `.md`-only changes, and agent-skill changes under `.claude/skills/**` (any file type — `SKILL.md` *and* its `.py`/`.mjs`/`.sh` helpers; skills are agent tooling, and ordinary unit/build checks exclude `.claude/**`).

**The primary checkout (`workspaces/zenuml/conf-app`) stays on `main`** — feature work goes in a worktree beside it (`../conf-app-<feature>`), because a branch can only be checked out in one worktree and a stale worktree holding `main` blocks `git switch main` in the primary directory. Still don't create a worktree reflexively: `.md`-only edits go straight to `main`, and changes to git-ignored files need no branch or worktree at all. See [docs/policies/git-workflow.md](git-workflow.md) for the full protocol — the overlap scan, per-worktree setup cost, start-of-issue steps, cleanup.

**Keep the primary checkout in sync with `origin/main` — proactively, without asking.** At the start of any session in the primary checkout, and before committing there, run `git fetch origin main` and `git merge --ff-only origin/main`. A fast-forward changes no commit and discards nothing, so it needs no confirmation. If it refuses, do **not** stash, reset, rebase or discard to force it — that would displace another session's work (see the rule below). Instead report which case applies: local-only commits on `main` (list them with `git log origin/main..HEAD`), or uncommitted changes that overlap files the fast-forward would touch. When `main` is behind and a `.md`-only commit must go out now, build the commit on `origin/main` with a temporary index and push that, leaving the working tree untouched.

## Scan for overlapping work before starting a branch

Before you create a branch or a worktree for any non-trivial change, check whether the work already
exists — several sessions and the user work this repo in parallel:

```bash
git fetch --prune origin
git branch -r --sort=-committerdate --format='%(committerdate:short)  %(refname:short)  %(contents:subject)' | head -30
git worktree list
gh pr list --state open --json number,title,headRefName,updatedAt   # container: mcp__github__list_pull_requests
```

Judge a candidate by `git diff --name-only origin/main...origin/<branch>`, not by its name. If an
open PR already does it, **stop and report it** instead of opening a competing branch; if a branch
holds partial work that is not yours, ask before building on it and never rebase or force-push it.
In the remote agent container the clone may hold only `main` and your own branch, so `git branch -r`
alone is not evidence — use the `mcp__github__*` tools.

Full decision table: [docs/policies/git-workflow.md](git-workflow.md#before-starting-scan-for-overlapping-work).

