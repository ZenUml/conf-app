# CLAUDE.md

ZenUML Confluence Cloud add-on (Atlassian Forge app). Frontend: `src/` (Vue 3, TypeScript). Backend: Cloudflare Pages Functions in `functions/` (D1 database).

- Unit tests: `pnpm test:unit` (Vitest). One file: `pnpm exec vitest --run <path>`. Lint: `pnpm lint` (oxlint).
- Many rules that used to live here are now tests; a failing test names the rule. Background that is not loaded by default: [project orientation](docs/reference/project-orientation.md), [git workflow](docs/policies/git-workflow.md), [Mixpanel quota](docs/ops/mixpanel-quota-check.md), [browser automation](docs/reference/browser-automation.md). Why this file is short: [instruction ablation](docs/agents/instruction-ablation/RESULTS.md).
- **client** / **tenant**: one Confluence Cloud site. **edits**: new versions of existing macro custom content; **creates**: first save. **spot check**: ad hoc AI-driven verification; use the **spot-check** skill.

## Judgment rules (no check can catch these)

### Evidence

- Do not assert facts about external systems, APIs or processes without proof you can point to (code read, doc fetched, command run). Otherwise say you do not know.
- A UI assertion passes only on observed UI (screenshot, snapshot or network intercept). If the UI cannot be driven, mark it **SKIPPED** with the blocker, never **PASS**. Unit tests do not satisfy a UI assertion.

### Confluence UI changes

- Validate the same candidate in order **Storybook → Forge Tunnel → CI-deployed Staging**; each stage passes before the next, with UI evidence and the tested commit or build recorded. Not applicable to docs-only or no-UI changes (say why). The **validate-branch** skill holds the procedure; surfaces, variants and E2E scope come from the changed Feature × Interface pairs in [pr-test-decisions](docs/policies/pr-test-decisions.md#ui-changes-update-the-map-derive-the-matrix-select-from-it).
- Design for the desktop Confluence surface; no narrow/mobile layouts unless asked.
- A new or changed user experience (prompt, banner, flow, entry point, onboarding step) is designed in the [Conf App Figma file](https://www.figma.com/design/xyLOTL0IvXNszqFCKCdAp0/Conf-App) first; no implementation code until the owner agrees it there. Read the index frame on page `00 · Start here` before placing a design; new brainstorm work goes on the Explore page.

### Pull requests

- Write the PR body with the repo template (`.github/pull_request_template.md`); the `PR body sections` check fails without a filled "Persisted data changes" section. Put reviewer evidence at the top (BEFORE/AFTER, results tied to the tested commit, what is unverified) with the **pr-review-support-materials** skill; local-only artifact paths are not evidence.

### Analytics

- Event registration and a volume decision for each event are enforced by `src/utils/analytics/eventVolumeClassification.spec.ts`.
- Adding a forced session-replay source, or showing an existing forced-replay event to a wider audience, needs a monthly estimate against the 20,000-replay cap in the PR ([quota check](docs/ops/mixpanel-quota-check.md)). One reused event once recorded a month of replays in a day.

### Platform

- **Pure Forge.** All variants are Forge-only; `tests/unit/forgeOnly.spec.ts` bans Connect APIs and keeps the `app.connect` migration bridge in `manifest.yml`. Policy: [forge-only](docs/policies/forge-only.md).
- **No user token for anonymous viewers.** Forge omits `x-forge-oauth-user` when no user is in session. Frontend: gate anonymous viewers (no `accountId`) before a `callRemote` that needs the token. Backend: a valid FIT without the user header answers `403 { error: 'no_user_credential' }`, never 401, and never acts for the viewer with the app token. History and diagnosis: [forge-user-token](docs/reference/forge-user-token.md).
- Confluence is the system of record for diagram content. Rendering and editing must not depend on our Cloudflare backend when Confluence storage is available.
- Feature flags (Forge) are for rollout, staged release and emergency disable. Persistent per-tenant operational state goes in `KV_FEATURE_FLAGS` with a feature key prefix; requests, grants and audit records go in D1; backend decisions use a trusted server identity. Do not duplicate one control in the other.

### Customers and privacy

- No real tenant names in public files; `scripts/ci/agent-text/client-privacy.node-test.mjs` checks hostnames, but a bare company name is on you. Real tenant data lives in the `private/` submodule. Policy: [client-privacy](docs/policies/client-privacy.md).
- Customer email (Marketplace Partner Agreement §8.4(c), owner ruling 2026-11-17): allowed are one first-touch email to the Marketplace contact of a new install or evaluation (the approved welcome template needs no per-send approval, owner 2026-11-25) and replies to a user who contacted us. Not allowed: email to a user found in Confluence, Forge, Mixpanel or D1 data who did not contact us. Every other send needs the owner's yes. Details: `.claude/skills/customer-followup/references/contact-policy.md`.

### Git and shared checkouts

- Never commit to `main` except `.md`-only or `.claude/skills/**`-only changes. Before a branch, scan open PRs and recent branches for the same work ([git-workflow](docs/policies/git-workflow.md)).
- If `git status` shows changes you did not make, never `checkout`, `reset --hard`, `restore`, `clean` or `stash` them: they are another session's work. Use a new worktree from `main`.
- Merge a non-destructive, low-risk PR yourself once checks are green and validation is done, then report it; destructive PRs wait for the owner. The Conf App division decides production releases, with every release gate unchanged; any other session hands the release to the division ([auto-lane](docs/policies/auto-lane.md#agent-sessions), **auto-lane** skill).

## Operations

- **Staging is deployed only by CI** from the pushed branch. Never run `pnpm forge:deploy:*:staging` locally; local Forge use is tunnels (**forge-tunnel** skill) and read-only diagnostics.
- **Release order:** Diagramly first, then Lite for the same SHA, then Full no sooner than 8 hours after Lite and only if Lite's errors did not grow. AsyncAPI is independent. **release-app** skill.
- **Adding an egress or CSP host makes a major Forge version** (admin re-consent on every site). Classify with `./scripts/forgex lint -e staging --verbose` and read the `"reason"` before adding one; prefer a host already allowed. Details: [forge-app-versions](docs/ops/forge-app-versions.md).
- **CI:** a `CANCELLED` run beside a green `pull_request` run on the same SHA is the intended duplicate cancel; do not investigate it. PR E2E runs only the Feature × Interface pairs a collaborator decision selects; a PR never runs the full suite. Details: [ci-pr-runs](docs/ops/ci-pr-runs.md), [release time budget](docs/ops/release-pipeline-time-budget.md).
- Credentials in the agent container: [agent-container-credentials](docs/reference/agent-container-credentials.md). Forge CLI auth: [forge-cli-auth](docs/debugging/forge-cli-auth.md). Pages projects: [cloudflare-pages](docs/ops/cloudflare-pages.md). Forge Functions cost alerts: **forge-functions-cost** skill. Bug reports: **bug-report-framing** skill.
- **Browser automation in Forge iframes:** default to `agent-browser --session conf-app --restore=stg`; claude-in-chrome, chrome-devtools-mcp and Kimi WebBridge cannot reach the cross-origin macro iframes. Identities, iframe recipes and the Playwright-MCP translation table: [browser-automation](docs/reference/browser-automation.md).

## Skills and issues

- Issues are GitHub issues on `ZenUml/conf-app` (`gh`). Triage labels, verbatim: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`.
- `.claude/skills/code-review/` (vendored from mattpocock/skills `6654f6b`) shadows the built-in `/code-review`. Refresh vendored skills by re-copying from upstream; do not also install the `mattpocock-skills` plugin.
