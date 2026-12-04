# Project orientation

Moved from the root `CLAUDE.md` on 2026-12-04 under the pre-registered prune rule in [instruction-ablation](../agents/instruction-ablation/RESULTS.md): agents did the measured task as well without it. Kept here as reference; it is not loaded into every session.

## Domain terminology

- **edits** — new versions of existing macro custom content (updating an existing diagram)
- **creates** — new macro custom content (saving a diagram for the first time)
- **D1** — Cloudflare D1 database (SQLite-compatible, used for backend storage)
- **pw** — Playwright (E2E test runner)
- **client** / **tenant** — interchangeable; both refer to a Confluence Cloud site (one Atlassian instance that has installed the add-on)
- **spot check** — ad hoc, AI-driven, ephemeral verification of a specific behavior; use the **spot-check** skill

## Project overview

This is a ZenUML Confluence Cloud Add-on (Forge app) that provides diagramming capabilities for Confluence users. The `DiagramType` enum (`src/model/Diagram/Diagram.ts`) defines seven user-facing diagram types (`Unknown` is only a sentinel fallback):

Six of the seven (`Sequence`, `Mermaid`, `PlantUml`, `Graph`, `OpenApi`, `Embed`) are self-describing from the enum. The seventh carries variant rules that the enum does not state:

- **AsyncApi** — AsyncAPI specifications via the bundled AsyncAPI Studio build (`vendor/asyncapi-studio` submodule). Ships **only** in the asyncapi variant — the `zenuml-asyncapi-*` macros and `async-api-doc` custom content are stripped from lite/full/diagramly manifests (see `manifest.yml` comments and `.github/workflows/release.yml`)

Stack, build system, and deployment targets are stated in `package.json`, `wrangler.toml`, and `manifest.yml`. The one platform fact those files do not make obvious is under **Pure Forge — no Connect code** below.

## Product variants

The add-on comes in four variants:

- **Full Version** (`PRODUCT_TYPE=full`) — All features enabled
- **Lite Version** (`PRODUCT_TYPE=lite`) — Reduced feature set (free)
- **Diagramly** (`PRODUCT_TYPE=diagramly`) — Diagramly-branded variant
- **AsyncAPI** (`PRODUCT_TYPE=asyncapi`) — "AsyncAPI for Confluence" variant with its own Forge app identity (`APP_ID=49017727-af19-4ab6-8d5a-7d28108936b6`, macro key `zenuml-asyncapi-macro`, custom content `async-api-doc` — see the `forge:*:asyncapi:*` scripts in `package.json`). **Not single-macro:** the manifest strip (`scripts/forge-wizard.mjs`, filter `test("zenuml-asyncapi|zenuml-openapi-macro") | not`) keeps the asyncapi macros **plus `zenuml-openapi-macro`** — AsyncAPI and OpenAPI are sibling API-spec formats, so this variant ships both API editors. Consequence: anything wired into the OpenAPI/swagger editor (`forge-swagger-editor.ts` → `SyntaxErrorBox` → **AI Repair**, gated by the `ai-repair-enabled` Forge flag) is reachable in the asyncapi app via the OpenAPI macro, even though the AsyncAPI Studio editor itself has no such wiring. Build: `pnpm build:asyncapi` (runs `build:studio` first). Staging site `asyncapi-stg.atlassian.net`; backend shares the Lite Cloudflare Pages project (`conf-stg-lite` staging / `conf-lite` prod per `release.yml`), with prod `BACKEND_API_BASE_URL=https://zenapi.zenuml.com`

## The Handbook (internal team site)

The **Handbook** is our internal, team-only knowledge site — *not* customer-facing. It collects what the team needs day to day: developer reference, operations runbooks, pricing/growth strategy, and customer intelligence (profiles, investigations). Because it can contain client-sensitive data, it lives in the **`private/` submodule** (`ZenUml/conf-app-private`), never the public repo. (This replaces the older, narrower "dev site" framing.)

## Backend (Cloudflare Workers)

Backend code is in `functions/`. See [functions/CLAUDE.md](../../tests/unit/pagesRoutesAllowlist.spec.ts) — it holds the `public/_routes.json` allowlist gotcha, which makes a new function path return static HTML instead of running.

## Content management

The app uses custom content (V2 API) for diagram persistence.

Confluence is the system of record for diagram content; D1/backend data may support telemetry or sync, but must not become required storage or recovery for user diagram bodies. Rendering and editing must not depend on our Cloudflare backend being available when Confluence storage is available.

## Initial setup

1. Copy `wrangler-dev.toml` to `wrangler.toml`
2. Set up D1 database bindings
3. Configure environment variables in `wrangler.toml`

## Build, test & dev server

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

## Pre-push lint hook (optional, local)

Run `pnpm hooks:install` once per worktree. It sets `core.hooksPath` to `scripts/git-hooks` with `git config --worktree`, so it changes this worktree only and never the shared `.git/config` (a shared value would switch hooks for every worktree, including branches that do not have the directory). Before each push the hook runs oxlint (`.oxlintrc.json`) on only the lintable files (`.ts .tsx .js .mjs .cjs .vue` under `src/ functions/ scripts/ tests/unit/`) changed versus `origin/main`, and fails the push on errors. It prints its elapsed time and fails if it takes more than 9 s (a step over its budget fails). It does not run typecheck (baseline is red) or a formatter (none in the repo). Not part of `prepare`/`postinstall`, so CI installs are unchanged. It fails when `origin/main` is missing (run `git fetch origin main`). Bypass once with `git push --no-verify`.

## Unit test cleanup rules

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

## Database setup

```bash
# Create D1 database
wrangler d1 create zenuml-for-confluence

# Run migrations
wrangler d1 migrations apply zenuml-for-confluence --remote
```

## Analytics & observability

Key gotcha: `page_viewed` in D1 signals tenant activity on Confluence — **not** a macro view. Use Mixpanel `macro_viewed` (project ID `3373228`) for macro engagement.

Full reference (event storage, `clientDomain` format, key sources, paywall events): [docs/analytics/reference.md](../analytics/reference.md). For query patterns, use the **conf-app** skill.

**Paywall mechanics** (metered soft-paywall, the "Continue editing (N)" counter, staging test spaces, how to skip it): use the **paywall** skill.

**Every new feature must include Mixpanel tracking.** When adding a feature, add `trackAnalyticsEvent` calls for the key lifecycle moments (requested, succeeded, failed, dismissed, etc.). Register new event names in `src/utils/analytics/catalog.ts` (`AnalyticsEventName` union) and use appropriate properties from `src/utils/analytics/types.ts`. Give each new event a volume decision in `src/utils/analytics/eventSampling.ts` (full rate, sampled, reduced, stopped, or sampled at the emit site); `eventVolumeClassification.spec.ts` fails until you do, because an unlisted event is sent on every occurrence and the plan allows 1M events a month. Tracking is not optional — it is part of the definition of done.

