---
name: spot-check
description: >
  Ad hoc, AI-driven verification of a specific behavior — not a checked-in E2E test.
  Use after developing a feature, fixing a bug, validating a branch, or post-release.
  Drives agent-browser for Forge iframe UI, or CLI for backend/analytics signals.
  Triggers on "spot check", "run a spot check on X", "spot check this fix",
  "spot check on staging", "spot check zenuml-lite@stg", "verify on staging".
---

# Spot Check

A **spot check** is an ad hoc, AI-driven, ephemeral verification of a specific behavior. It is not a pre-written test case and not meant for long-term use.

**What it is NOT:** a pre-written `.spec.ts` file, a comprehensive regression test, or a repeatable automated test.

## Key principles

- **Lightweight** — reuse what already exists. If a page with the relevant macro is already available, use it. Navigate directly to the macro when you know which one matters.
- **AI-driven** — use `agent-browser --session conf-app --restore=stg` to improvise steps. It reaches inside Forge cross-origin iframes (including nested ones); ego lite and Playwright MCP also work, Kimi WebBridge / Claude in Chrome / cursor-ide-browser reach page chrome only. No script is checked in.
- **Ephemeral** — test steps are not saved. Screenshots go under `/tmp/spot-check/conf-app/` (`mkdir -p` first). Pass `screenshot` an absolute path: agent-browser ignores `--screenshot-dir` for a relative name and writes it to cwd (the repo root).
- **Evidence on the PR** — when the branch has an open PR, post the report and screenshots to it (see [Post evidence to the PR](#post-evidence-to-the-pr)). The steps stay ephemeral; the observed result does not.
- **Targeted** — verify the specific behavior being checked, not a full regression.
- **Real world** — verify the behaviour on a confluence site, not a local fixture or unit test.
- **Forge tunnel** — use forge tunnel (separate skill) and `lite-dev.atlassian.net` by default.

## Write the plan first

**STOP.** Do not open the browser or run queries until the plan is written.

Each planned check must name:

1. **Behavior** — what changed or what you are verifying
2. **Observable signal** — UI element, Mixpanel event + property, network response, D1 row, etc.
3. **Method** — Playwright step, request intercept, `curl`, `wrangler`, etc.

Each item must be independently pass/fail checkable before you run it.

### Treat create and edit as separate paths

Never use a successful check on existing content as evidence that creating new content works.
Create and edit often use different initialization paths: an existing document hydrates persisted
state, while a new document may render a default value in the UI before its store, globals, or save
payload have been initialized.

For behavior involving editor state, default content, validation, AI actions, drafts, titles, or
persistence:

1. Plan **create/new** and **edit/existing** as separate assertions unless the requested scope
   explicitly excludes one.
2. Exercise the create path through the real editor UI when testing initialization or first save.
   An API-created fixture or an existing macro does not cover that path.
3. Assert the value after initial mount, after the triggering interaction, and after first save when
   persistence is involved.
4. If only one lifecycle path is tested, list the other under `Skipped` with the reason. Never imply
   that one path covers the other.

### A missing signal is NOT a failed assertion

**NEVER conclude "it didn't happen" from "I couldn't find it."** Every signal type here has a
window in which absence means nothing:

| Signal | Why absence lies | What proves the negative |
|---|---|---|
| Mixpanel event | `mixpanel.track` **batches** (several events per `POST /track/`) and ingestion lags minutes | Capture the network (`browser_network_requests` filtered on `api-js.mixpanel.com`, then `browser_network_request … request-body`) — the payload is send-side ground truth |
| Attachment on a page | A macro saved on a **not-yet-published** page 404s by construction; the write lands later via view-time backfill | Re-check after the page is published AND viewed; see the 404 note in `src/model/Attachment.ts` |
| Code path "unreachable in variant X" | One guard is rarely the only entry | `grep -rn "<entryFn>" src/ \| grep -v spec` and check the guard on EACH hit; if telemetry exists, query it first |

Rule: when an assertion depends on a *negative*, name in the plan how you will distinguish
"did not happen" from "not observed yet" — otherwise the check is not pass/fail checkable.
(2026-07-18: this exact mistake was made three times in one session — a benign new-page 404 read as
"endpoint unreachable" cost two production releases; a single `isLite()` guard produced two wrong
"not testable in this variant" verdicts; batched analytics read as "the event never fired".)

```
Spot check plan: <short title>

Target: <site / page URL / API path>
  - [ ] <specific observable assertion>  [method]
  - [ ] <specific observable assertion>  [method]

Skipped: <anything out of scope> — <reason>
```

For **post-release** spot checks (release delta, commit triage, N/A rules), follow Step 2.6 in the **release-app** skill — it extends this plan format.

For **branch validation** before push (Forge tunnel vs dev site), follow Step 2 in the **validate-branch** skill after writing the plan here.

## Choosing the environment

| Situation                              | Target environment                                                |
|----------------------------------------|-------------------------------------------------------------------|
| New feature not yet deployed           | Forge tunnel → `lite-dev.atlassian.net` (see **validate-branch**) |
| Deployed to staging / failing pipeline | Staging site (`lite-stg.atlassian.net`)                           |
| Reproducing a production issue         | Production site directly (zenuml.atlassian.net)                   |
| Post-release validation                | Production — same variant as the release                          |
| Backend-only (webhook, API, D1)        | `curl` / wrangler against staging or prod                         |
| Validating the workflow itself         | Any appropriate env                                               |

App profiles and credentials: `tests/e2e-tests/config/apps.ts`, `.env.forge.local`.

## Verification methods

Use whichever signals the behavior requires. Mix freely — e.g. drive the browser, then query D1, then check Mixpanel.

| Signal                          | How                                                                                |
|---------------------------------|------------------------------------------------------------------------------------|
| UI behavior                     | `agent-browser` — `frame "@<ref>"` per iframe layer, then plain `eval` / `click`  |
| Analytics events                | `mcp__mixpanel__Run-Query` with `project_id=3373228` (production), `4096362` (PR previews) |
| Forge logs                      | `forge logs --environment staging` / `forge logs --environment production`         |
| Cloudflare Pages Functions logs | `wrangler pages deployment tail --project-name <project> --environment production` |
| Cloudflare Workers logs         | `wrangler tail`                                                                    |
| D1 database state               | `wrangler d1 execute <db> --remote --command "SELECT ..."`                         |
| R2 object storage               | `wrangler r2 object get <bucket>/<key>`                                            |

Analytics reference: [docs/analytics-reference.md](../../../docs/analytics-reference.md).

**Staging and tunnel builds send no browser events** (`src/utils/analytics/browserAnalyticsGate.ts`), so a Mixpanel query cannot verify them. PR previews (`pr-<N>` on whimet6) send to the dev Mixpanel project `4096362`, never to `3373228` ([details](../../../docs/ops/pr-preview-mixpanel-token.md)). To assert on a payload there, install `installMixpanelIsolation` (`tests/mixpanel-isolation.ts`): it opts the context in and answers every request locally. Never set `zenuml.analyticsInNonProduction` without that interception; staging and tunnel builds carry the production token. A build that predates the gate still sends, so keep the interception on every non-production probe.

## Workflow

1. **Plan** — behavior, target page/macro or data path, expected signal per assertion (see above).
2. **Navigate** — open the target Confluence site if UI is involved. Reuse the Chrome logged-in session when possible.
3. **Choose the lifecycle fixture** — reuse an existing page only for edit/view checks. For editor
   initialization or first-save checks, create the macro through the real UI. Use the
   **create-test-page** skill only for API-only rendering checks that intentionally bypass creation.
4. **Execute** — run each planned check. Capture evidence after key steps to `/tmp/spot-check/conf-app/` (never the repo). Report pass / fail / skipped per assertion.
5. **Post** — if the branch has an open PR, post the report to it (next section). Otherwise report in chat and say that no PR exists.

## Post evidence to the PR

`scripts/post_evidence.py` puts the screenshots on the `pr-evidence` branch under
`pr-<n>/spot-check-<UTC stamp>/` (the convention owned by **pr-review-support-materials**) through
the GitHub contents API — no checkout, no push — and posts one PR comment per run. Every image
URL is pinned to the evidence commit SHA. `gh` cannot attach images to a comment, so this is the
upload path.

1. Write the report to `/tmp/spot-check/conf-app/report.md`. One list item per assertion, starting
   with `PASS`, `FAIL` or `SKIPPED`; a SKIPPED item gives its reason after a dash. Put each
   screenshot under its assertion as a local ref, relative to the report:

   ```markdown
   - PASS: title shows after first save
     ![Title after first save](01-title-after-save.png)
   - SKIPPED: edit path — not deployed to staging yet
   ```
2. **Open every screenshot and check it before posting.** The repo is public. Staging and dev
   sites only; no customer tenant names, page titles or data in captions or pixels
   ([client-privacy](../../../docs/policies/client-privacy.md)). The script refuses a report that
   names an `*.atlassian.net` host outside `tests/e2e-tests/config/apps.ts`, but it cannot read pixels.
3. Preview, then post:

   ```bash
   S=.claude/skills/spot-check/scripts/post_evidence.py
   python3 $S --report /tmp/spot-check/conf-app/report.md --site lite-stg.atlassian.net --build <version label> --dry-run
   python3 $S --report /tmp/spot-check/conf-app/report.md --site lite-stg.atlassian.net --build <version label>
   ```

   The comment header names the branch and tested commit (`--commit` when it is not the PR head,
   e.g. a staging merge build), site, build, date and the PASS/FAIL/SKIPPED counts.
4. Read the comment back and confirm the images render. Give the user its URL.

Exit 2 means no open PR for the branch (none, or closed/merged): report in chat only and say so. Exit 3 (non-internal host) and
exit 4 (missing screenshot) post nothing — fix the report and rerun.

## From the cloud (GitHub Actions)

Use this when no local browser session is available. The `Cloud Spot Check` workflow logs in with the smoke robot; nothing is stored on the machine that starts it. Checks are Playwright specs in [tests/e2e-tests/spot/](../../../tests/e2e-tests/spot/), which neither the smoke suite nor PR E2E collects.

```bash
gh workflow run spot-check-cloud.yml --ref main \
  -f app=zenuml-lite@prod -f expected-version=v2026.12.302338-lite -f spec=view-and-edit.spec.ts
```

- `app`: `zenuml-lite|zenuml-full|diagramly` `@stg|@prod`, or `zenuml-lite@pr` (see below). `spec`: a file in `spot/`, a tag such as `@view-edit`, or empty for all. `expected-version`: the release tag, or `ci-<sha>-<variant>` on staging. The run fails before any check when the loaded macro reports another version.
- `spec=@routine` runs view, edit and reload for Mermaid, PlantUML and Graph ([routine-diagrams.spec.ts](../../../tests/e2e-tests/spot/routine-diagrams.spec.ts)); `@view-edit` the sequence sample. Empty runs both.
- For a new check, copy `spot/view-and-edit.spec.ts`. One test per planned assertion; screenshots through `spot/fixture.ts`.
- The job summary has one PASS/FAIL row per check. Screenshots and video (also of passing checks) are in the `spot-media-<attempt>` artifact; see below. Traces and reports stay sealed with `E2E_ARTIFACT_KEY` ([e2e-artifacts](../../../docs/ops/e2e-artifacts.md)). If you did not open the media, say the screenshots were not reviewed.
- A production run writes test pages on our own site and takes turns with the production smoke.

### Check a PR's build before merge

Every same-repository PR that can change the app has its own Lite environment `pr-<N>` on whimet6 (`PR dev environment` workflow). Its build reports `pr-<N>-<head commit>`, and no other PR deploys to it. Wait for `Deploy: PR dev environment` on the current head, then:

```bash
gh workflow run spot-check-cloud.yml --ref <branch> \
  -f app=zenuml-lite@pr -f pr-number=<N> -f spec=<name>.spec.ts
```

The expected version is the PR's head commit at the start of the run; the version step fails before any check when the environment has another build. A new push waits until the check ends. `--ref` selects the workflow and the checks, so put a new spec on the PR branch; its code runs with the robot login, so read a branch before you run it.

Limits: Lite only. The environment has the PR's front end and Forge code, not its Cloudflare backend (`functions/`): it calls the `main` staging backend. A PR that changes only `functions/`, `tests/`, `docs/` or most of `scripts/` gets no environment. A fork or closed PR is refused.

### Check on staging

A run against `@stg` verifies only the version that the staging site has deployed at that moment: after a `main` build that is `ci-<main sha>-<variant>`, which does not contain a branch's app changes.

### Open the screenshots and video

Only a holder of the private key `~/.config/conf-app/spot-evidence.key` (on the cloud server) can open them; the public key is `scripts/ci/spot-evidence.pub`. Pages can show test account details, so open them in a private temporary folder, delete it after review, and never attach them to a PR or publish them.

```bash
umask 077; dir=$(mktemp -d)
gh run download <run-id> --repo ZenUml/conf-app -n spot-media-1 --dir "$dir"
node scripts/ci/e2e-artifact.mjs open --private-key ~/.config/conf-app/spot-evidence.key --out "$dir/media" "$dir"/media.enc
# look at "$dir/media", then:
rm -rf "$dir"
```

A new key: move the old private key away, run `node scripts/ci/e2e-artifact.mjs keygen --private-key ~/.config/conf-app/spot-evidence.key --out scripts/ci/spot-evidence.pub`, and commit the public key. `keygen` never replaces an existing private key. Older media needs the older key.

## Forge iframe tooling

Forge Custom UI renders in sandboxed cross-origin iframes (OOPIFs). Three tools cross that boundary.

**Default to `agent-browser`** — it is the only one without a global single-pairing failure mode (see `docs/reference/browser-automation.md` for the measured comparison):

```bash
mkdir -p /tmp/spot-check/conf-app
A(){ agent-browser --session conf-app --restore=stg "$@"; }
A open <url>
A snapshot                    # find the Iframe ref
A frame "@e151"               # enter the OOPIF
A eval "location.host"        # verify you are inside
A screenshot /tmp/spot-check/conf-app/01-page-loaded.png   # absolute: a relative name lands in cwd
A console                     # includes OOPIF logs
```

| Tool                    | Forge iframe access      |
|-------------------------|--------------------------|
| **agent-browser**       | ✅ Yes — `frame @<ref>` (default) |
| **ego lite**            | ✅ Yes — `cdp` + `sessionId` |
| **Playwright MCP**      | ✅ Yes — `frameLocator()` / snapshot `ref` as `target` |
| **Kimi WebBridge**      | ❌ No — snapshot omits OOPIFs, `cdp` rejects `Target.*` |
| **chrome-devtools-mcp** | ❌ No                     |
| **cursor-ide-browser**  | ❌ No — page chrome only  |
| **claude-in-chrome**    | ❌ No                     |

**Common gotchas:**

- `--restore=stg` is required on every agent-browser call — without it the session starts blank and lands on the Atlassian login page.
- Confirm frame entry with `eval "location.host"` — it must return the `cdn.prod.atlassian-dev.net` host, not `*.atlassian.net`. Older agent-browser builds reported `✓ Done` while staying in the top frame.
- Nested frames (a DrawIO editor inside the macro OOPIF) need one `frame` call per layer, with a fresh `snapshot` between them — refs are scoped to the frame they were read in.
- `@e` refs are per-snapshot. Re-read the ref after any navigation.
- Selectors from the top frame miss Forge UI — scope to the iframe.
- Paywall state: use the macro toolbar `Preset:` dropdown (Bystander/Owner/etc.) for deterministic variants.
- Version label in the macro toolbar confirms which build you hit (`vYYYY.MM…` = public deploy; branch SHA = tunnel/dev).

**Before testing — mandatory pre-flight:**

1. **Enable `zenumlDebug`** — open the browser console on the target Confluence page and run `localStorage.setItem('zenumlDebug', 'true')`, then reload. This unlocks the debug toolbar and version label inside the macro. Without it, key diagnostic signals are invisible.
2. **Confirm the commit** — read the version label in the macro toolbar and match it against the expected commit SHA or release tag. GitHub PR commits use a merge commit hash (e.g. `abc1234` from the "Merge pull request" commit) that differs from the branch HEAD — always verify against the *actual* deployed SHA, not the PR's branch tip.

## Related skills

| Skill                                 | When                                                                        |
|---------------------------------------|-----------------------------------------------------------------------------|
| **repro**                             | Confirm a bug exists before fixing                                          |
| **validate-branch**                   | Pre-push branch smoke via tunnel or dev site                                |
| **release-app**                       | Step 2.6 — release-delta spot check after PVT                               |
| **pvt** / **pvt-***                   | Reusable production recipes — methods, not substitutes for writing assertions |
| **create-test-page**                  | API-only page setup when you need specific macro content without the editor |
| **graph-macro**, **copy-macro**, etc. | Focused recipes for specific macro flows                                    |
