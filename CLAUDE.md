# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project orientation

### Domain terminology

- **edits** — new versions of existing macro custom content (updating an existing diagram)
- **creates** — new macro custom content (saving a diagram for the first time)
- **D1** — Cloudflare D1 database (SQLite-compatible, used for backend storage)
- **pw** — Playwright (E2E test runner)
- **client** / **tenant** — interchangeable; both refer to a Confluence Cloud site (one Atlassian instance that has installed the add-on)
- **spot check** — ad hoc, AI-driven, ephemeral verification of a specific behavior; use the **spot-check** skill

### Project overview

This is a ZenUML Confluence Cloud Add-on (Forge app) that provides diagramming capabilities for Confluence users. The `DiagramType` enum (`src/model/Diagram/Diagram.ts`) defines seven user-facing diagram types (`Unknown` is only a sentinel fallback):

Six of the seven (`Sequence`, `Mermaid`, `PlantUml`, `Graph`, `OpenApi`, `Embed`) are self-describing from the enum. The seventh carries variant rules that the enum does not state:

- **AsyncApi** — AsyncAPI specifications via the bundled AsyncAPI Studio build (`vendor/asyncapi-studio` submodule). Ships **only** in the asyncapi variant — the `zenuml-asyncapi-*` macros and `async-api-doc` custom content are stripped from lite/full/diagramly manifests (see `manifest.yml` comments and `.github/workflows/release.yml`)

Stack, build system, and deployment targets are stated in `package.json`, `wrangler.toml`, and `manifest.yml`. The one platform fact those files do not make obvious is under **Pure Forge — no Connect code** below.

### Figma design destination

All Conf App Figma design work uses the existing [Conf App Figma file](https://www.figma.com/design/xyLOTL0IvXNszqFCKCdAp0/Conf-App); organize features within that file. Use a separate Figma file only when explicitly requested.

### Product variants

The add-on comes in four variants:

- **Full Version** (`PRODUCT_TYPE=full`) — All features enabled
- **Lite Version** (`PRODUCT_TYPE=lite`) — Reduced feature set (free)
- **Diagramly** (`PRODUCT_TYPE=diagramly`) — Diagramly-branded variant
- **AsyncAPI** (`PRODUCT_TYPE=asyncapi`) — "AsyncAPI for Confluence" variant with its own Forge app identity (`APP_ID=49017727-af19-4ab6-8d5a-7d28108936b6`, macro key `zenuml-asyncapi-macro`, custom content `async-api-doc` — see the `forge:*:asyncapi:*` scripts in `package.json`). **Not single-macro:** the manifest strip (`scripts/forge-wizard.mjs`, filter `test("zenuml-asyncapi|zenuml-openapi-macro") | not`) keeps the asyncapi macros **plus `zenuml-openapi-macro`** — AsyncAPI and OpenAPI are sibling API-spec formats, so this variant ships both API editors. Consequence: anything wired into the OpenAPI/swagger editor (`forge-swagger-editor.ts` → `SyntaxErrorBox` → **AI Repair**, gated by the `ai-repair-enabled` Forge flag) is reachable in the asyncapi app via the OpenAPI macro, even though the AsyncAPI Studio editor itself has no such wiring. Build: `pnpm build:asyncapi` (runs `build:studio` first). Staging site `asyncapi-stg.atlassian.net`; backend shares the Lite Cloudflare Pages project (`conf-stg-lite` staging / `conf-lite` prod per `release.yml`), with prod `BACKEND_API_BASE_URL=https://zenapi.zenuml.com`

### The Handbook (internal team site)

The **Handbook** is our internal, team-only knowledge site — *not* customer-facing. It collects what the team needs day to day: developer reference, operations runbooks, pricing/growth strategy, and customer intelligence (profiles, investigations). Because it can contain client-sensitive data, it lives in the **`private/` submodule** (`ZenUml/conf-app-private`), never the public repo. (This replaces the older, narrower "dev site" framing.)

### Figma file layout

Before finding or placing a design in the [Conf App Figma file](https://www.figma.com/design/xyLOTL0IvXNszqFCKCdAp0/Conf-App), read the index frame on page `00 · Start here`; it defines which page holds what and the naming rule. New brainstorm work goes on the Explore page. The index is the source of truth: when the structure changes, update it there, not here.

## Hard rules

### Confluence UI changes require ordered visual validation

For changes that affect the Confluence app UI, validate the same candidate in this order: **Storybook → Forge Tunnel → CI-deployed Staging**. Each stage must pass before starting the next. At every stage, record the tested branch/commit or deployed build and confirm where the visible UI is served from. Keep actual UI evidence (such as screenshots or snapshots) for the assertions. A blocked or skipped UI assertion is not a pass, and unit tests do not replace UI evidence.

Pure documentation changes and changes with no UI impact are not applicable; state that and give the reason. Do not invent a Storybook check for a pure backend change. If a stage fails, fix the issue and repeat the affected stage; later acceptance must use the final candidate version. Staging checks start only after the candidate branch's CI deployment succeeds. Never deploy staging from a local shell; see the Forge deployment rule below.

The **validate-branch** skill defines the execution order and distinguishes local readiness to push from completion of the full validation path. The **forge-tunnel** skill remains the source for tunnel setup, identity, and connection checks.

Every created or updated PR must put **PR review support materials** at the top of its description: comparable BEFORE/AFTER evidence, reviewer-accessible screenshots or behavior outputs, test/CI results tied to the tested commit, and explicit unverified or blocked checks. Use `.claude/skills/pr-review-support-materials/SKILL.md` when validating, submitting, or marking a PR ready. Local-only artifact paths are not sufficient review evidence.

Every PR description must also have a **Persisted data changes** section: each change to data stored in Confluence (custom content, page body/macro parameters, content properties, attachments) or Cloudflare (D1 tables/migrations, KV keys, R2 objects) — what changes, whether existing data needs migration or backfill, and whether a revert is safe. Write "None" when nothing persisted changes. BEFORE/AFTER screenshots are required only for UI changes; omit that part for non-UI PRs.

### Confluence app UI design targets desktop

For the Confluence app, design for the desktop surface. Do not create narrow/mobile layouts or separate narrow-screen artboards unless the user explicitly requests them.

### New user experience: agree it in Figma before implementing

For a new or changed user experience (a prompt, banner, flow, entry point or onboarding step), put the design in the [Conf App Figma file](https://www.figma.com/design/xyLOTL0IvXNszqFCKCdAp0/Conf-App) first and discuss it with the owner. Write no implementation code until the owner agrees the experience there. When you propose the next step for such work, say that the design goes into Figma first and that implementation waits until the experience is agreed.

**Why (owner, 2026-11-28):** the owner wants to settle the user experience before code exists, so changes happen on the design, not in a PR.

### Never mark a UI spot check passed without UI evidence

A spot check assertion that requires UI verification must be confirmed by actually observing the UI — a screenshot, a snapshot, or a network intercept. Passing a unit test does not satisfy a UI assertion. If the UI cannot be driven (e.g. iframe keyboard limitations), mark the assertion **SKIPPED** with the reason and the blocker, not **PASS**.

### Never state without evidence

Do not assert facts about external systems, APIs, processes, or behavior unless you can point to proof — code you read, a doc you fetched, a command you ran. If you don't have evidence, say "I don't know" or "I'd need to verify this." Guessing and presenting it as fact is strictly prohibited.

### Plan Mixpanel events before implementing any feature

Before writing code for any new feature, define the analytics events first. For each event specify: name, trigger (what user action or system transition fires it), and the key properties (e.g. `feature_area`, `surface`, `macro_type`, outcome fields). Add them to `src/utils/analytics/catalog.ts` and `src/utils/analytics/types.ts` as the first commit of the feature branch.

**Why:** events retrofitted after the fact miss edge cases (e.g. "accepted vs modified" required understanding the full UX flow before implementation). Planning events up front forces clarity on what "success" looks like before the code is written.

### Estimate Mixpanel cost and quota before adding events or session replay

Before a change adds an event, raises a sampling rate, adds a forced session-replay source, or shows an existing forced-replay event to a wider audience, estimate its monthly volume against the two caps and state the estimate in the PR. The caps: 1,000,000 tracked events (billed above that) and 20,000 session replays (recording stops for the rest of the month above that). Count per occurrence, not per user: an event sent on mount fires once per macro iframe per page view. Measure the current rate with `.claude/skills/mixpanel/scripts/mp_quota.py`. Sampling sets are in `src/utils/analytics/eventSampling.ts`; forced replay sources are `FORCED_REPLAY_SOURCES` in `src/utils/analytics/trackAnalyticsEvent.ts`; caps and policy are in [docs/ops/mixpanel-quota-check.md](docs/ops/mixpanel-quota-check.md).

**Why (2026-11-17):** the Lite site-policy license notice began to reuse `license_notice_shown`, a forced-replay event sized for a handful of Full sites. About 20,000 replays were then recorded in one day, as many as the monthly replay cap.

### Pure Forge — no Connect code

All four variants (lite, full, diagramly, asyncapi) are **Forge-only** in production. The Connect runtime is fully removed.

**Only exception:** `manifest.yml` must keep the `app.connect` / Connect key / modules entries — Atlassian's Forge-from-Connect migration requires these to stay so that upgrade paths from legacy Connect installs still work. Don't remove those.

For the full policy — banned APIs (`AP.*`, `xdm_e`, Connect hosts), `@forge/bridge` replacements, environment detection, DrawIO URL rules — see `docs/policies/forge-only.md` (create if absent when you need to capture a new decision).

### Anonymous viewers get no Forge user token (guests: changed 2026-11-10/11)

Forge omits `x-forge-oauth-user` on `invokeRemote` when no user is in session; the token is "only sent for invocations that have a user in session". Every backend endpoint that requires that header then fails: `magic-writeback`, `forge-upload-attachment`, `forge-custom-content`, `metrics-cache/snapshot`, `api/diagram-impact`, `api/architecture-tokens/related`. The FIT carries no account-type claim, so the backend can only observe "user token absent". Macros render for guests since ZEN-1170 (2026-05-22) and for anonymous visitors since `c7fb3658` (2026-10-06). Guests still save diagrams, because the frontend bridge (`requestConfluence`) runs as the guest.

**Before 2026-11-10/11 (observed):** unlicensed (guest) viewers got no token either. Atlassian's [unlicensed-users guide](https://developer.atlassian.com/platform/forge/access-to-forge-apps-for-unlicensed-users/) said Confluence guests "can't make asUser calls" (open suggestion [ECO-1450](https://jira.atlassian.com/browse/ECO-1450)). On 2026-10-08, on one Lite customer site, guests (real accounts, each confined to one space) produced ~95% of all `magic_writeback_completed` `unavailable` outcomes; `magic-writeback.ts` answered them with 401.

**What changed (2026-11-17 diagnosis):**

| Statement | Basis |
|---|---|
| On that site, guests' 403s on `/api/architecture-tokens/related` stopped between 2026-11-10 15:40Z and 2026-11-11 00:27Z, with no deploy or flag change on our side. Before that, Cloudflare 401/403 counts for the path matched Mixpanel `related_diagrams_lookup_failed` `error_kind: network` (19,276 vs 19,013, 10-19 to 11-10). | Observed |
| A production tail on 2026-11-17: 0 of 1,593 requests answered 403. The 67 requests without `x-forge-oauth-user` were all `POST /forge-user-behavior` from `remote-page-behavior-trigger`, a product trigger with no user in session by design. | Observed |
| Atlassian announced on 2026-11-02 that Forge is enabling user tokens for unlicensed users on function and Remote invocations, and that the change does not allow anonymous access ([changelog entry, CHANGE-3536](https://developer.atlassian.com/platform/forge/changelog/#CHANGE-3536); the page states no effective date). | Documented (re-read 2026-11-17; the entry is matched by title, the page does not print the ID) |
| That this change is what stopped the 403s. | Inferred |
| Anonymous viewers still get no token. | Documented only; not measured |

**Telemetry trap:** `callRemote` throws on any non-200, and `RelatedDiagramsFooter.vue` recorded every such throw as `error_kind: network`. Those ~19,000 "network" failures were HTTP 403. A fix is in progress in another PR; it is not fixed here yet.

Rules:

- **Frontend:** before any `callRemote` that needs the user token, gate anonymous viewers (no `accountId` in the Forge context). The guest gate (`isGuest: true` from `GET /wiki/rest/api/user/current` via the bridge, cached per site+account in localStorage; `isExternalCollaborator` is deprecated) is possibly redundant now. Keep it until the platform change has proved stable, then re-evaluate. `view.getContext()` documents no `accountType`, and the resolver-context `accountType` does not exist for a remote-only app.
- **Backend:** a valid FIT without `x-forge-oauth-user` is a no-user invocation, not an auth failure. Answer `403 { error: 'no_user_credential' }`, never 401, and never fall back to the app token to act for that viewer.
- **Diagnosis:** `wrangler pages deployment tail <deployment-id> --project-name conf-lite --format json` shows each request's header set; a 401 with `x-forge-oauth-system` present and `x-forge-oauth-user` absent is this case. Do not read wall time as "which branch ran": the same D1-only path takes ~100 ms via SYD and ~480 ms via SIN/ICN/NRT (round trips to the MEL primary), which looks like a Confluence call and is not one.

### Client privacy — no client names in public files

Real Confluence tenant names (subdomain prefixes, `<customer>.atlassian.net` hostnames, customer page titles, customer `cloudId`s) **MUST NOT** appear in any public-repo file. Use placeholders (`example-tenant`, `example.atlassian.net`). Real tenant data lives in the `private/` submodule (`ZenUml/conf-app-private`).

Full rules, artifact routing table, pre-commit grep, and background: [docs/policies/client-privacy.md](docs/policies/client-privacy.md).

### Customer email: Marketplace Partner Agreement §8.4(c)

[§8.4(c)](https://www.atlassian.com/licensing/marketplace/partneragreement) allows direct contact from end-user data only "where required by Law or as consented to or requested by the end user". **The owner's ruling (2026-11-17):** this clause stops us from emailing ordinary users of the app. It does not stop a first-touch email at first install.

| Case | Allowed? |
|---|---|
| One first-touch email to the Marketplace contact of a new install or evaluation | Yes |
| Reply to a user who asked us (feedback dialog, support ticket, email) | Yes |
| Email to an ordinary user we found in Confluence, Forge, Mixpanel or D1 data, who did not contact us | No |

- The privacy policy is not a blocker for the first-touch email (owner, 2026-11-17).
- **The first-install welcome email needs no per-send approval (owner, 2026-11-25).** Once its template is approved, send it to each new install's Marketplace contact without asking. This standing approval covers only that one email per install; a follow-up or any other message still needs the owner's yes.
- The other contact rules still apply: owner's yes for each other send, no repeat when there is no reply, no internal telemetry in the message, no contact with inactive payers. See `.claude/skills/customer-followup/references/contact-policy.md`.

### Never commit directly to `main`

Always use a feature branch. Exceptions, both requiring the change be **confined** to those paths: `.md`-only changes, and agent-skill changes under `.claude/skills/**` (any file type — `SKILL.md` *and* its `.py`/`.mjs`/`.sh` helpers; skills are agent tooling, and ordinary unit/build checks exclude `.claude/**`).

**The primary checkout (`workspaces/zenuml/conf-app`) stays on `main`** — feature work goes in a worktree beside it (`../conf-app-<feature>`), because a branch can only be checked out in one worktree and a stale worktree holding `main` blocks `git switch main` in the primary directory. Still don't create a worktree reflexively: `.md`-only edits go straight to `main`, and changes to git-ignored files need no branch or worktree at all. See [docs/policies/git-workflow.md](docs/policies/git-workflow.md) for the full protocol — the overlap scan, per-worktree setup cost, start-of-issue steps, cleanup.

**Keep the primary checkout in sync with `origin/main` — proactively, without asking.** At the start of any session in the primary checkout, and before committing there, run `git fetch origin main` and `git merge --ff-only origin/main`. A fast-forward changes no commit and discards nothing, so it needs no confirmation. If it refuses, do **not** stash, reset, rebase or discard to force it — that would displace another session's work (see the rule below). Instead report which case applies: local-only commits on `main` (list them with `git log origin/main..HEAD`), or uncommitted changes that overlap files the fast-forward would touch. When `main` is behind and a `.md`-only commit must go out now, build the commit on `origin/main` with a temporary index and push that, leaving the working tree untouched.

### Merge low-risk PRs without asking, then report

An agent session merges a non-destructive, low-technical-risk PR to `main` itself once every check is green and its validation is done; it does not wait for approval and does not offer the merge as an option. After the merge it reports: PR link, merge commit, risk reading, what is not yet verified. A destructive PR (deploys or releases directly, deletes or rewrites stored data, cannot be undone by a revert) still waits for the owner, and a production release still needs its own trigger. Rule, table and preconditions: [docs/policies/auto-lane.md](docs/policies/auto-lane.md#agent-sessions); commands: the **auto-lane** skill.

### Scan for overlapping work before starting a branch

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

Full decision table: [docs/policies/git-workflow.md](docs/policies/git-workflow.md#before-starting-scan-for-overlapping-work).

### Never disrupt another session's working tree

If `git status` shows uncommitted changes you didn't make, **do not** `git checkout`, `git reset --hard`, `git restore`, `git clean`, or `git stash` those changes — all of these either destroy or displace in-flight work from another session.

Instead, create a new branch from `main` using a worktree:

```bash
git worktree add ../conf-app-<your-feature> -b <your-feature-branch> main
```

The original directory stays untouched. When in doubt, ask before any destructive git operation.

## Architecture

### Backend (Cloudflare Workers)

Backend code is in `functions/`. See [functions/CLAUDE.md](functions/CLAUDE.md) — it holds the `public/_routes.json` allowlist gotcha, which makes a new function path return static HTML instead of running.

### Content management

The app uses custom content (V2 API) for diagram persistence.

Confluence is the system of record for diagram content; D1/backend data may support telemetry or sync, but must not become required storage or recovery for user diagram bodies. Rendering and editing must not depend on our Cloudflare backend being available when Confluence storage is available.

## Local development

### Initial setup

1. Copy `wrangler-dev.toml` to `wrangler.toml`
2. Set up D1 database bindings
3. Configure environment variables in `wrangler.toml`

### Build, test & dev server

See `package.json` scripts — `build:full`, `build:lite`, `test:unit`, `test:e2e`,
`start:local` (frontend only), `start:sit` (frontend + backend proxy), `wrangler:serve`.

Local servers use Portless rather than fixed public ports. After starting one,
run `pnpm dev:url` for the frontend URL, `pnpm dev:api:url` for the backend URL,
or `pnpm dev:routes` to inspect active routes. Agents must query these commands;
do not guess a port or parse the server log. Linked git worktrees automatically
receive a branch-derived hostname prefix, so the same commands remain valid when
multiple worktrees run concurrently. The shared Portless proxy uses plain HTTP on
the non-privileged port 1355 so agents can start it without sudo or certificate
prompts; application processes still receive independent random internal ports.

### Pre-push lint hook (optional, local)

Run `pnpm hooks:install` once per worktree. It sets `core.hooksPath` to `scripts/git-hooks` with `git config --worktree`, so it changes this worktree only and never the shared `.git/config` (a shared value would switch hooks for every worktree, including branches that do not have the directory). Before each push the hook runs oxlint (`.oxlintrc.json`) on only the lintable files (`.ts .tsx .js .mjs .cjs .vue` under `src/ functions/ scripts/ tests/unit/`) changed versus `origin/main`, and fails the push on errors. It prints its elapsed time and fails if it takes more than 9 s (a step over its budget fails). It does not run typecheck (baseline is red) or a formatter (none in the repo). Not part of `prepare`/`postinstall`, so CI installs are unchanged. It fails when `origin/main` is missing (run `git fetch origin main`). Bypass once with `git push --no-verify`.

### Unit test cleanup rules

`pnpm test:unit` runs with `isolate: false`, random file and test order, and one jsdom per worker
(`vite.config.mjs`, `tests/setup/`). A worker runs many spec files in one module graph, so a spec
must leave no state behind. A failure that appears only for some seeds is a leak, not a flaky test.

- **One shared module graph per worker.** Before each file, `tests/setup/shared-graph-reset.ts` drops the
  vite-node module cache and the mock registry, so a `vi.mock()` from another file never reaches yours and
  module-level state is rebuilt per file. Inside one file nothing resets it: `vi.resetModules()` keeps `vi.mock`
  factories, and a re-imported module still gets the same mock object.
- **What setup resets after each file:** fake timers, pending timers (`setTimeout`/`setInterval`), `vi.stubGlobal`
  and `vi.stubEnv` values, `localStorage` and `sessionStorage`, `document.body` and `document.head`, properties
  added to or changed on `window`, `document`, `navigator` and the DOM prototypes, jsdom globals that a spec
  assigned (`globalThis.CSS = ...`), the Vue vnode transformer and Vue Test Utils `config.global`. A timer left
  running is cleared because a 60 s production deadline would otherwise keep the worker alive for a minute after
  the last file. Still clear timers a test depends on inside the test.
- **What a spec must undo itself (between tests):**
  - Mock implementations and queued `Once` values. `vi.clearAllMocks()` keeps both; use `mockReset()` and set the
    default again in `beforeEach`.
  - Spies on objects the file does not own: restore in `afterEach` or a `finally`.
  - Mutable fixtures, module singletons, store state and `localStorage` keys that one test writes and another reads.
  - Mounted wrappers: call `enableAutoUnmount(afterEach)` once at module level, or unmount in `afterEach`.
  - Anything set in `beforeAll` and changed by a test.
- **Reproduce an order failure.** Vitest prints `Running tests with seed "N"`. Re-run with
  `pnpm exec vitest --run <file> --sequence.seed=N`; for a failure across files, run the whole suite with the same
  seed (or pass the files with `--poolOptions.forks.singleFork`). Fix the leaking spec, then try several seeds.
- **Not allowed:** retries, longer timeouts, `skip`/`todo`, or a weaker assertion to get past an order failure.
- **Isolated project.** A file may move to a project with `isolate: true` only when it cannot share a module graph,
  for example it replaces a native global that cannot be restored, or it loads a module with unrestorable
  import-time side effects. Write the concrete reason next to the file in the project config.

### Database setup

```bash
# Create D1 database
wrangler d1 create zenuml-for-confluence

# Run migrations
wrangler d1 migrations apply zenuml-for-confluence --remote
```

## Operations

### Agent container — what you can actually reach

When running in the Claude Code remote container, **do not rediscover credentials by
trial and error** — read [docs/reference/agent-container-credentials.md](docs/reference/agent-container-credentials.md).
The short version:

- `FORGE_EMAIL` + `FORGE_API_TOKEN` → Confluence REST v2 on all seven of our sites, **and** the Marketplace vendor export API. This is the credential for all Confluence content work.
- `CLOUDFLARE_ACCOUNT_ID` + `CLOUDFLARE_API_TOKEN` → D1 query, KV read, Pages. Prefer the **REST API** for one-offs; `wrangler` works too, but only after `pnpm install`.
- `MIXPANEL_SA_USER` + `MIXPANEL_SA_SECRET` → project `3373228` query API.
- `ATLASSIAN_USERNAME` / `ATLASSIAN_PASSWORD` / `ATLASSIAN_OTP` → robot account for **browser login only** (Playwright); these do not work as REST basic auth.
- GitHub → the `mcp__github__*` tools. `GH_TOKEN` is the placeholder string `proxy-injected`, and a direct `api.github.com` call returns **`200` with an error body** — never read that status as success.
- `forge` and `wrangler` are devDependencies — they exist only **after `pnpm install`** (the e2e workspace needs its own install). `forge` then authenticates from `FORGE_EMAIL`/`FORGE_API_TOKEN`, but its first run dies on a non-TTY analytics prompt; clear it with `forge settings set usage-analytics false` and `forge install list` works.

Never echo a secret's value; prove access with a status code instead.

### Forge deployment

**Staging deployment rule:** staging is deployed only by the GitHub Actions CI/CD pipeline triggered by pushing the candidate branch. Do **not** run `pnpm forge:deploy:*:staging` from a local shell; use the pipeline run as the deployment authority and verify its completion before staging checks. Local Forge use is limited to development tunnels and read-only diagnostics.

See the `forge:deploy:*` scripts in `package.json`, one per variant and environment. For local tunnelling use the **forge-tunnel** skill.

#### Forge CLI auth

If `forge whoami` says not logged in (or `forge login` fails on keychain), see [docs/debugging/forge-cli-auth.md](docs/debugging/forge-cli-auth.md). Common in IDE/non-TTY shells: rebuild `keytar`, unlock macOS keychain, re-login from Terminal.app, or use `FORGE_EMAIL` / `FORGE_API_TOKEN`.

### Cloudflare Pages projects

Lite / full / diagramly map to `conf-stg-lite`, `conf-stg-full`, `conf-lite`, `conf-full`. See [docs/ops/cloudflare-pages.md](docs/ops/cloudflare-pages.md) for the full table, CI sources, and `wrangler pages secret put` usage.

`dist/` also carries a second, separately built page: the MCP Apps diagram view (`pnpm build:mcp-app` → `dist/mcp-app/`, run at the end of every `build:*`), served from Pages to MCP hosts such as claude.ai. Build, deploy and host constraints: [docs/features/mcp-app-view.md](docs/features/mcp-app-view.md).

### Forge Functions usage & cost (GB-seconds)

When a "Forge Functions usage" alert fires, use the **forge-functions-cost** skill — it holds the
Developer-console ground-truth path and the billing subtleties (a `trigger`→`remote` forward bills as
SYNC, not waived async).

### Forge app versions — major vs minor (admin consent)

A **major** version (requires **admin re-consent** on upgrade, rolls out only as admins approve) is caused by: scope changes (add/swap/**remove**), new `dynamic` web triggers (or `static`→`dynamic`), licensing/providers/remotes changes, and adding an egress or CSP host. See [Forge — App versions](https://developer.atlassian.com/platform/forge/versions/).

**Adding an egress or CSP host IS major for our apps.** Adding one host to `permissions.external.images`, `fetch.client` or `fetch.backend` reports `MAJOR_VERSION_RULE` ("Change due to data residency or egress modification") on Lite, Diagramly and AsyncAPI staging (measured 2026-11-05). CI does not pass `--approve`, so the staging deploy fails. Before adding a host, classify the manifest without deploying: run `./scripts/forgex lint -e staging --verbose` and read the `"reason"`, not the exit code, which is 1 for an unmodified manifest too. The development environment reported minor for the same manifest, so it does not predict staging. Prefer a host that is already allowed, such as routing through our backend.

**Incident, 2026-08-17:** #490 added backend egress `www.plantuml.com`. Diagramly production deployed as major `4.0.0`, all 49 installs stayed on major 3, and bulk upgrade reported no path, so only site admins could approve it. #498 removed the entry. Forge deployed that as minor `4.1.0`, and the `3 -> 4` bulk upgrade then moved 47 of 49. Removing the added host is the recovery.

**The `analytics` egress category does not help (measured 2026-11-19).** Forge pre-approves a short vendor list for `category: analytics` ([analytics tool policy](https://developer.atlassian.com/platform/forge/analytics-tool-policy/)); Microsoft Clarity is not on it. Lite staging with three pre-approved Statsig hosts (`featureassets.org`, `prodregistryv2.org`, `statsigapi.net`) declared as `category: analytics`, `inScopeEUD: false` deployed as major `17.0.0`. `forge version bulk-upgrade start -e staging` then offered no path from 16 to 17, and from 13 it offered 14, 15 and 16 but never 17. Removing the hosts deployed as minor `17.1.0`. So a new session-replay or analytics vendor host means every site admin must approve. The June 2026 AsyncAPI result "major but bulk-upgrade still moved the installs" applies only when the major comes from removing or reworking egress, not from adding a host. To add a vendor without a major, send its traffic through a host that is already allowed (for example a `*.zenuml.com` proxy) or evaluate Forge rolling releases (`permissions.enforcement: app-managed`).

**Earlier additions were minor:** `wss://*.zenuml.com` and `diagramly.ai` on Diagramly (`3.109.0`, `3.111.0`), and `wss://*.zenuml.com` on AsyncAPI (`10.7.0`). Why the result changed is not known. `6ed59fbb` (2026-07-12) strips `connectModules` from Lite, Full and Diagramly, but AsyncAPI keeps them and still reports major today, so a Forge rule change is equally possible. Atlassian's Connect-to-Forge page still describes a minor exception for an app "that contains at least one Connect module". Do not rely on it without the lint check.

Changing a `trigger` module's `events:` list (e.g. removing `avi:confluence:viewed:page`) is **NOT** on that list, and as long as `permissions.scopes` is untouched it is a **minor** version → **auto-upgrades to all installs, no admin consent**. Do not claim otherwise. The docs don't state event-list changes explicitly, so the zero-cost confirmation is the **`forge deploy` output**, which reports the deployed version (and any major-version change) at deploy time.

**Remote storage declaration status, 2026-08-11:** PR #383 removed the Full/Diagramly/AsyncAPI `operations: storage` and `storage.inScopeEUD: true` strips from `scripts/forge-wizard.mjs`, but missed duplicate strips in `.github/workflows/staging-deploy.yml` and `.github/workflows/release.yml`. Its merge deployment therefore still removed the declaration before Forge deploy; the observed minor versions (`3.448.0`, `2.637.0`, and `5.127.0`) do **not** classify the intended change. PR #460 removes the remaining workflow strips. Before the first main-branch staging deployment containing #460, the version impact is **unknown**: the Forge remotes reference explicitly marks `inScopeEUD: false` → `true` as major, while these generated manifests previously omitted the field entirely. Treat that staging deploy output as the authoritative classification and do not release production until it is checked.

### CI on PRs — a CANCELLED run next to a green one is NORMAL (don't investigate it)

Every push to a PR branch fires the `Build, Test and Draft Release` workflow (`.github/workflows/build-test-deploy.yml`) **twice** — once on the `push` event and once on the `pull_request` (`synchronize`) event, both on the same head SHA. A `concurrency` group keyed on the bare branch name with `cancel-in-progress: true` (for non-default branches) **deliberately cancels one of the two as a duplicate** — usually the `push` run shows up `CANCELLED`. This is by design (the workflow comments say so), not a failure.

So when checking a PR before merge:
- `gh pr view <pr> --json mergeStateStatus` showing **`UNSTABLE`** with some `CANCELLED` contexts is **expected and mergeable** — it is not a real failure.
- The authoritative signal is the surviving **`pull_request`** run for the head SHA. Verify with: `gh run list --json event,headSha,conclusion` — the `pull_request` run's `conclusion: success` is what matters. The `CANCELLED` `push` run is noise; `gh run view <id> --log-failed` on it is empty because it was cancelled, not failed. **Do not spend rounds diagnosing it.**
- Documentation, skill, PR-panel and isolated Render MCP changes retain their previous unit/build exclusions through the independent basic-scope gate. Complete file discovery includes both rename paths; uncertainty runs basic checks. PR metadata and E2E authorization still observe every PR. Missing decisions enter Draft/triage; documentation-only PRs can request the mandatory smoke floor after a current decision is published.

**PR jobs are in two workflows.** `PR checks` (four `Unit tests` shards, `AsyncAPI build`, `MCP app build and CI script tests`, `Lint` (oxlint, no project install, 5 s budget; `pnpm lint` runs the same command), the `Build and Unit Test` result job, `E2E: Viewer preview`) takes no staging lock, and a newer push cancels its older run, so a `CANCELLED` run there is also normal. `PR validation` holds `conf-app-pr-slot`, the lock of the PR slot (Forge environment `pr` on `lite-dev.atlassian.net`, backend `conf-stg-lite-pr.zenuml.com` = Pages preview branch `pr` of `conf-stg-lite`, with staging's D1, KV and R2); it does not wait behind `main` or the daily regression. A run that a newer push overtook skips its slot jobs and ends green. So does a duplicate run: when an earlier run of the same head already passed E2E under the test decision that is still the newest, the later run (from `test:run` or Ready for Review) skips with a link to that run (`scripts/ci/pr-run-covered.mjs`); a manual dispatch or a re-run always validates again. Only jobs that need the slot belong in `PR validation`, because the lock holds back the whole run. Keep one Forge environment of the app on `lite-dev`: do not install `development` there and do not tunnel on `pr`. With the fixed Connect key a second install fails (409); with its own dev Connect key (PR #1284) it installs, but both environments still expose the same macro module keys (`zenuml-sequence-macro-lite`), so a bare-key macro may render with the other one (2026-11-22: PR #1297's agent-link E2E hit `pr-1284`). E2E pages pin the full Forge key of the environment under test (`tests/e2e-tests/utils/forge-extension.ts`); bare-key fixtures run only where one environment is installed. Dev Connect keys and the per-PR environments on whimet6: [docs/reference/dev-connect-key.md](docs/reference/dev-connect-key.md). See [docs/ops/pipeline-graphs.md](docs/ops/pipeline-graphs.md).

### Release order — diagramly → lite → full

Production releases go **Diagramly first** (canary), then **Lite** for the same commit SHA, then **Full** no sooner than 8 hours after Lite and only if Lite's errors did not grow in those hours; AsyncAPI is independent. Never offer Lite or Full as the first release step. Gates and scripts: the **release-app** skill, "Variants & gates".

### Release pipeline time budget

Where the minutes of a release go, what was cut and why: [docs/ops/release-pipeline-time-budget.md](docs/ops/release-pipeline-time-budget.md) and [ADR-0006](docs/adr/0006-release-pipeline-optimised-for-wall-clock.md) / [ADR-0007](docs/adr/0007-release-order-aware-pipeline.md). Two consequences that look like mistakes: the staging E2E jobs do **not** wait for the unit tests (the drafts do), and the production release smoke runs only the `@smoke` tier (the nightly smoke keeps the full suite) and is the PVT. All four staging E2E lanes on `main`, and all four daily regression transactions, run independently after one shared D1 migration gate; each main validator requires its own successful deploy and authentication. `main` and daily regression share the `conf-app-staging` concurrency group with `queue: max`: one run owns staging at a time, and up to 100 runs can wait. PR validation queues separately in `conf-app-pr-slot`. A run can start long after it was created; inspect the concurrency group and measure from its first job's `created_at`. `e2e-rerun.yml` can re-run a cancelled pending main push if it is still the tip and no other run covers that SHA. PR E2E requires a collaborator decision tied to the current head and complete diff (`docs/policies/pr-test-decisions.md`); a `selected` decision survives `main` commits that touch none of the PR's files, and `PR validation` deploys only after the decision check passes. Use `pr-labeling` at creation/update: select exact Feature × Interface pairs from `IMPACT-MAP.md`, retaining smoke, directly changed specs and known dependencies. Missing, stale or unresolved decisions enter `test:triage` and block PR E2E; full coverage requires explicit manual `pr-triage`. Labels display the decision and do not authorize execution. Unit/build checks remain independent; preview/export and staging E2E recheck trusted authorization. Main selects smoke, directly changed E2E specs and known helper dependencies, plus Jev-selected categories from each complete variant inventory. Public CI and selector paths also go to Jev on main; sensitive or incomplete diffs and missing or invalid decisions retain full coverage. Re-measure before changing shard counts — layouts are in the job comments, not derivable by hand.

### Feature rollout and customer operations

Use Forge feature flags for feature testing, staged release, and emergency disable. Retire obsolete rollout flags when behavior is stable.

Use the existing `KV_FEATURE_FLAGS` binding for persistent per-tenant operational state such as enrollment, exemption, notice, and effective-date policies. Reuse feature-specific key prefixes in that namespace; do not create a new namespace unless isolation is a separate requirement. Keep requests, grants, extensions, and audit records in D1. Every backend decision must use a trusted server identity and backend authorization. `SPACE_LICENSE_KV` remains the source for existing license data; this policy does not migrate it.

Use two controls only when they serve two independent needs: rollout control and persistent customer operations. Do not duplicate one control in the other.

### Feature rollout and customer operations

Use Forge feature flags for feature testing, staged release, and emergency disable. Retire obsolete rollout flags when behavior is stable.

Use the existing `KV_FEATURE_FLAGS` binding for persistent per-tenant operational state such as enrollment, exemption, notice, and effective-date policies. Reuse feature-specific key prefixes in that namespace; do not create a new namespace unless isolation is a separate requirement. Keep requests, grants, extensions, and audit records in D1. Every backend decision must use a trusted server identity and backend authorization. `SPACE_LICENSE_KV` remains the source for existing license data; this policy does not migrate it.

Use two controls only when they serve two independent needs: rollout control and persistent customer operations. Do not duplicate one control in the other.

### Analytics & observability

Key gotcha: `page_viewed` in D1 signals tenant activity on Confluence — **not** a macro view. Use Mixpanel `macro_viewed` (project ID `3373228`) for macro engagement.

Full reference (event storage, `clientDomain` format, key sources, paywall events): [docs/analytics/reference.md](docs/analytics/reference.md). For query patterns, use the **conf-app** skill.

**Paywall mechanics** (metered soft-paywall, the "Continue editing (N)" counter, staging test spaces, how to skip it): use the **paywall** skill.

**Every new feature must include Mixpanel tracking.** When adding a feature, add `trackAnalyticsEvent` calls for the key lifecycle moments (requested, succeeded, failed, dismissed, etc.). Register new event names in `src/utils/analytics/catalog.ts` (`AnalyticsEventName` union) and use appropriate properties from `src/utils/analytics/types.ts`. Give each new event a volume decision in `src/utils/analytics/eventSampling.ts` (full rate, sampled, reduced, stopped, or sampled at the emit site); `eventVolumeClassification.spec.ts` fails until you do, because an unlisted event is sent on every occurrence and the plan allows 1M events a month. Tracking is not optional — it is part of the definition of done.

### Bug reports: User-First Trace

Frame bug reports and incident write-ups user-journey first, then runtime evidence, then code path —
see the **bug-report-framing** skill.

## Browser automation and Forge iframes

Forge Custom UI apps render inside **sandboxed cross-origin iframes** (OOPIFs). Three tools reach inside them; the rest cannot.

**Default to `agent-browser`** for ad hoc Forge macro work (spot checks, PVT, UI inspection). Checked-in E2E specs stay on standalone `@playwright/test` — that is a test-runner choice, unrelated to the MCP server below.

```bash
agent-browser --session conf-app --restore=stg <command>
```

`--session conf-app --restore=stg` loads a saved login state from `~/.agent-browser/sessions/stg-conf-app.json` (robot1yanhui) and re-saves it after every run; the id.atlassian.com session is valid to 2026-10-09 as of 2026-09-30. Keep this session name fixed — every new session name leaves another cookie file. Without it every invocation starts on a blank profile and lands on the Atlassian login page. The SSO token covers any `*.atlassian.net` site the account belongs to; a site's first visit costs one redirect, then its cookie is cached.

Identity to mechanism:

| Identity | Mechanism | Use for |
|---|---|---|
| robot1yanhui@aol.com (non-admin test user) | `agent-browser --session conf-app --restore=stg` | conf-app staging checks, customer-like view |
| support@zenuml.com (org admin) | `agent-browser --session <name> --profile ~/.agent-browser/profiles/atlassian`, after `~/.claude/skills/browser-check/scripts/atlassian-warmup.zsh <site>...` (subdomains, e.g. `zenuml lite-stg`; exit 0 = signed in) | admin pages, JSM support queue, AsyncAPI |
| eagle.xiao@gmail.com (`FORGE_EMAIL`) | `agent-browser --profile "Profile 8"` | forge tunnel only |

JS inside a cross-origin macro iframe: `agent-browser --session S frame --url <substring>` (or `frame @eNNN` from a snapshot ref), then `eval -b <base64>` / `eval "<js>"`, then `frame main` to return. `localStorage` set/get works in the iframe's origin. When several frames match one `--url`, `eval` runs in one of them — use a more specific substring or a snapshot ref. Read and click inside iframes with snapshot refs (`click @eNNN`); use `keyboard type` for real keystrokes (`fill` bypasses input events). Playwright MCP is the fallback when agent-browser fails, and is still required for file upload inside a Forge iframe (untested with agent-browser).

| Tool | OOPIF snapshot | OOPIF `eval` | OOPIF console | snapshot token |
|---|---|---|---|---|
| **agent-browser** | ✅ | ✅ | ✅ | 9,048 |
| **ego lite** (`ego-browser`) | ✅ | ✅ (`cdp` + `sessionId`) | ✅ (`Runtime.enable` + `drainEvents`) | 12,246 |
| **Playwright MCP** | ✅ | ✅ (snapshot `ref` as `target`) | ✅ (`console-*.log`) | 17,914 |
| **Kimi WebBridge** | ❌ | ❌ | ❌ | 17,888 |
| chrome-devtools-mcp | ❌ | ❌ | ❌ | — |
| browser-use | ❌ | ❌ | ❌ | — |
| claude-in-chrome | ❌ | ❌ | ❌ | — |

Measured 2026-08-16 on lite-stg page 211026061; token counts are one accessibility snapshot of the same page (`cl100k_base`). Wall-clock for a 3-step flow was 13.5–15.7 s for all three capable tools — no measurable speed difference.

**Why agent-browser is the default, and it is not token cost.** Playwright MCP drives one Chrome extension relay with a single global pairing: every concurrent Claude Code session competes for it, the loser's calls hang for 120 s, and recovery needs `/mcp` → Reconnect, which only the user can run. Over 2026-08-10..16 that produced 27 timeouts, 14 `PROFILE_BUSY`, 19 `Target … has been closed`, and **14 forced user interventions**. agent-browser gives each session its own `user-data-dir`, so the failure mode does not exist. Token saving is a rounding error by comparison (~1% of daily spend).

**Nested iframes work as of the 2026-08-17 patch** (`ab-src` `d2d8dbd`). A DrawIO editor inside a Forge macro OOPIF is two `frame` calls deep, and both `frame` and `eval` reach it. Take the ref from a snapshot in the *current* frame's context — `@e` refs are per-snapshot and per-frame, so re-read after every `frame` and every navigation:

```bash
A(){ agent-browser --session conf-app --restore=stg "$@"; }
A frame "@e42"                      # layer 1: editor OOPIF
A snapshot | grep Iframe            # re-read the ref HERE
A frame "@e1"                       # layer 2: DrawIO
A eval "typeof window.mxClient"     # -> "object"
```

Older builds fail two ways worth recognising: `frame @<ref>` reported `✓ Done` while `eval` silently stayed in the top frame (verify with `location.host` — it must be the `cdn.prod.atlassian-dev.net` host), and second-layer `eval` was rejected by the inner frame's CSP for lacking `unsafe-eval`. Both are fixed; the CSP one only ever affected same-origin nested frames.

The DrawIO **instance** is a separate matter: the deployed build keeps its UI object in a closure, so `window.editorUi` does not exist and `graph-macro/SKILL.md`'s `editorUi.editor.graph.insertVertex(...)` fallback has no entry point. Reaching it in the current build is unsolved — use that skill's UI-click primary path.

Kimi WebBridge cannot be used for Forge work at all: its snapshot omits OOPIF subtrees, and its `cdp` passthrough is `chrome.debugger`, which rejects `Target.getTargets` and `Target.attachToTarget` with `Not allowed`.

**This section overrides any skill that still spells browser steps as `mcp__playwright__*` calls.** Their *logic* (which page, which selector, which assertion) is correct — translate the mechanics to agent-browser as you go:

| Playwright MCP | agent-browser (prefix every call with `--session conf-app --restore=stg`) |
|---|---|
| `browser_navigate({url})` | `open <url>` |
| `browser_snapshot()` | `snapshot` |
| `browser_evaluate({function})` | `eval "<expr>"` |
| `browser_click({target})` | `click "@<ref>"` |
| `browser_type` / `browser_fill_form` | `fill "@<ref>" "<value>"` |
| `browser_take_screenshot({filename})` | `screenshot <path>` |
| `frameLocator()` / snapshot `ref` as `target` | `frame "@<ref>"`, then plain `eval` / `click` |
| `browser_console_messages()` | `console` |

Reach for Playwright MCP only when a skill needs something agent-browser lacks, or when agent-browser itself fails. Standalone `@playwright/test` under `tests/e2e-tests/` is unaffected by any of this.

## Agent skills

- **spot-check** — ad hoc verification of a specific behavior (not a checked-in E2E test). Triggers: "spot check on staging", "verify this fix". Forge iframe rules in [Browser automation and Forge iframes](#browser-automation-and-forge-iframes).
- **Issue tracker** — issues live as GitHub issues on `ZenUml/conf-app`; use the `gh` CLI for all operations.
- **Triage labels** — five canonical roles, names verbatim: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`.
- **Domain docs** — single-context layout: `GLOSSARY.md` + `docs/adr/` at the repo root (created lazily by `/grill-with-docs` as terms and decisions crystallise).
- **Vendored skill set** — the 25 skills from [mattpocock/skills](https://github.com/mattpocock/skills) (`grill-me`, `grill-with-docs`, `tdd`, `code-review`, `implement`, `triage`, `to-spec`, `to-tickets`, `wayfinder`, …) are copied into `.claude/skills/` as editable files we own, not installed as the `mattpocock-skills` plugin — a plugin install is per-machine and would not reach the team or the remote agent containers. Vendored from upstream `6654f6b` (plugin v1.2.3); to refresh, re-copy from that repo rather than editing in place, or keep local edits deliberate. Do **not** also run `claude plugins install mattpocock-skills`: that would give every skill twice.
- **`code-review` shadows the built-in** — `.claude/skills/code-review/` (Matt Pocock's two-axis Standards + Spec review) takes precedence over Claude Code's built-in `/code-review` in this repo. Rename the directory if you want the built-in back.


## Cursor Cloud specific instructions

Node 22 and `pnpm@10.34.5` are preinstalled in the Cursor Cloud image described by this section. The startup update script runs `pnpm install --frozen-lockfile` and `ln -sf wrangler-dev.toml wrangler.toml` (this repo's `wrangler.toml` is a gitignored symlink to the committed `wrangler-dev.toml`; `pnpm wrangler:link` does the same). Do not re-run installs by hand unless dependencies changed. Standard commands live in `package.json` scripts — don't duplicate them here.

### Local services (two-server split)

- **Frontend (Vite via Portless)** — `pnpm start:local`. Vite's dev root serves `sandbox.html` at the URL from `pnpm dev:url` (a card index of per-diagram-type editor/viewer scenarios). For standalone dev the config aliases `@forge/bridge` to `src/stubs/forge-bridge.ts`, so the frontend and all diagram rendering (ZenUML, Mermaid, DrawIO, OpenAPI) work **with no backend and no credentials**. This is the fastest way to exercise/verify UI and renderer changes.
- **Backend (Cloudflare Pages Functions via Portless)** — `pnpm wrangler:serve`. It serves the **built `dist/`**, so run `pnpm build:lite` (or another `build:*`) first, otherwise `functions/` routing has no static assets to sit behind. Vite proxies `/api/*`, `/track`, `/authenticate`, `/diagram-likes`, etc. from the frontend to the backend URL returned by `pnpm dev:api:url`. Only paths in `public/_routes.json` execute as functions; anything else (e.g. `/api/features`, `/authenticate`) intentionally returns the SPA HTML fallback.
- **Combined** — `pnpm start:sit` applies local D1 migrations (`db:migrate:local`) then runs backend + frontend concurrently. D1/KV/R2 all bind to **local** wrangler storage; no cloud account is needed for those.

### Gotcha: the Workers `AI` binding blocks the backend without Cloudflare creds

`wrangler-dev.toml` declares an `[ai]` (Workers AI) binding, which wrangler always runs in **remote** mode. In a non-interactive VM this makes `pnpm wrangler:serve` / `pnpm start:sit` exit with `it's necessary to set a CLOUDFLARE_API_TOKEN`. Provide `CLOUDFLARE_API_TOKEN` (+ `CLOUDFLARE_ACCOUNT_ID`) as secrets to run the full backend as documented. D1/KV/R2 use local storage; the AI binding requires remote Cloudflare access. Frontend-only work never needs it.

### Tests

- **Unit (Vitest):** `pnpm test:unit` — the authoritative local automated suite; no services or creds required. `pnpm lint` is warning-heavy but should stay at 0 errors.
- **E2E (Playwright):** lives in the **standalone** `tests/e2e-tests/` package (`pnpm install --ignore-workspace` there, then `pnpm exec playwright install --with-deps chromium`). These run against **remote staging/prod Confluence sites**, not the local servers, and need robot-account secrets (`ZENUML_STAGE_USERNAME`, `ZENUML_STAGE_PASSWORD`, `ATLASSIAN_OTP`; see `tests/e2e-tests/.env.example`). Not part of the local dev loop.

### AsyncAPI variant

`pnpm build:asyncapi` needs the `vendor/asyncapi-studio` git submodule (`git submodule update --init --depth 1 vendor/asyncapi-studio`). The `private/` submodule uses an SSH URL. It is not needed for lite/full/diagramly dev, builds, or unit tests.
