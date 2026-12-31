---
name: release-app
description: >
  Release one named ZenUML Forge variant (lite, full, diagramly/dia, asyncapi/async/api)
  to production. The script selects the draft, enforces the canary gate, publishes,
  and waits for production smoke. Use when the user asks to release, deploy, ship,
  or promote a named variant, or asks for `release-app preflight`.
---

# Release

One variant per command. No variant named: ask which one. Do not release a variant the user did not name. `preflight` is the prepare command below and does not publish.

Script: `.claude/skills/release-app/scripts/release.sh`

Diagramly, Lite, Full, and AsyncAPI use this same command. Full stays behind Lite by 8 hours, and publishes only if Lite's errors did not grow in that window (`scripts/soak_errors.py`: Lite error events by radar signature, against the same hours 1-2 weeks earlier, read from Mixpanel Raw Export and grouped by `scripts/soak_aggregate.js`; growth that comes only from repeat opens of one page whose content was already missing before the release does not count, see the script's docstring; a BLOCK names the signature; needs `node`. Tests: `bash .claude/skills/release-app/scripts/release.test.sh`, `bash .claude/skills/release-app/scripts/select-draft.test.sh`, `python3 -m unittest discover -s .claude/skills/release-app/scripts -p 'test_soak*.py' && node --test .claude/skills/release-app/scripts/soak_aggregate_test.js`). The script enforces both. Do not pass an override.

## 0. Coordination: lock, hold, log

Releases come from more than one machine. Every publisher, person or agent, goes through these three; none has a bypass.

```bash
node scripts/ci/release-gate.mjs <diagramly|lite|full|asyncapi|render>   # lock + hold + release log; exit 1 = stop
```

- **Lock.** The gate refuses while any `Release` run or dispatched `Render MCP Worker` run is queued or running, and names it and who started it. Wait for it to finish; do not cancel someone else's run. Both workflows also run one at a time (concurrency groups `production-release` and `render-mcp-production`).
- **Hold.** The owner's "do not release yet" is the repository variable `RELEASE_HOLD`. When the owner says hold, set it; when the owner lifts it, clear it. Nobody else sets or clears it.

  ```bash
  node scripts/ci/release-hold.mjs set --reason "<owner's words, e.g. #1451 under review>" [--scope all|lite,full|render] [--until 8h|2026-12-08T09:00Z]
  node scripts/ci/release-hold.mjs show
  node scripts/ci/release-hold.mjs clear
  ```

  Scope is `all` (default) or a comma list of `diagramly`, `lite`, `full`, `asyncapi`, `render`. A hold past its `until` is expired and holds nothing. An unreadable hold holds everything. The `Release` workflow also checks it and returns a held release to draft; render production refuses it.
- **Log.** The pinned `Release log` issue (label `release-log`) gets one comment per production release from the workflows: who, variant and tag, commit, PRs since the previous release, UTC time, deploy and smoke results, run link. Spot-check results and hold changes are logged too. `node scripts/ci/release-log.mjs show` prints it with each variant's live tag and publish time.

`release.sh` runs the gate before prepare and again right before publishing, and writes `Published from: <login> on <machine>` into the release body for the log (`RELEASE_MACHINE` names the machine). The Full soak is measured from the matching Lite release's `published_at` on GitHub, not a local clock. A render production deploy (`gh workflow run render-mcp-deploy.yml --ref main -f target=production -f source-sha=<main SHA>`) runs the gate with `render` first.

## 1. Prepare

```bash
.claude/skills/release-app/scripts/release.sh <variant>
```

Exit 0 prints `READY` with the draft tag, commit, previous tag, gate line, source build, and a delta file. The delta file lists each commit as `behavioral` (touches `src/` or `functions/` outside tests) or `infra`.

Any other exit: stop. Show the script output. Do not dispatch a build and do not publish.

A direct request to release this variant authorizes the publish in step 2. `preflight` stops here.

To release a specific draft instead of the one the script picks, add `--tag` with its full tag, on prepare and on publish:

```bash
.claude/skills/release-app/scripts/release.sh diagramly --tag v2026.12.240640-diagramly
.claude/skills/release-app/scripts/release.sh diagramly --tag v2026.12.240640-diagramly --publish --notes-file <file>
```

The tag must be a draft of this variant, pinned to a full commit, and newer than the variant's latest published release; otherwise the script prints `BLOCK` and the reason. All other gates are unchanged. The newer drafts passed over are listed as `SKIP`. Lite and Full normally need no `--tag`: they already follow the commit their prerequisite published. Use `--tag` only when the user named the version.

## 2. Notes, then publish

Write the notes from the delta file. Behavioral commits become the user-facing lines. Infra commits become one trailing line, or are omitted when there is nothing to say. Do not put the draft placeholder (`This is a draft release`) in the notes. The script copies the draft's `Daily regression`, `Bypass reason`, and `E2E` lines onto the body.

```bash
.claude/skills/release-app/scripts/release.sh <variant> --publish --notes-file <file>
```

The script publishes only when the gate is `OK`. Lite also waits until Diagramly's smoke for the same commit is green and Diagramly's release carries a spot-check line. Full waits for the same from Lite. It then blocks until this variant's own deploy and smoke finish.

- Exit 0: smoke passed. The production `@smoke` run is the PVT.
- Exit 2: deploy succeeded and the workflow ran no smoke jobs. Confirm the behavioral lines on that variant's production site before publishing the next variant. AsyncAPI hits this until `release.yml` runs its prod smoke.
- Any other exit: stop. Do not publish the next variant.

## 3. Spot check

After exit 0 (or exit 2), spot check only the `behavioral` lines in the delta file, and only what prod smoke does not already cover. Smoke already inserts and renders. Then record the result before the next variant; the next publish is refused without it:

```bash
.claude/skills/release-app/scripts/release.sh <variant> --spot-check pass --note "<what was checked, where, evidence link>"
.claude/skills/release-app/scripts/release.sh <variant> --spot-check na --note "<why this variant cannot reach the change>"
```

- A UI check can run without a local browser: the `Cloud Spot Check` workflow, with the release tag as `expected-version` (spot-check skill, "From the cloud"). Put the run URL in the note.

  ```bash
  gh workflow run spot-check-cloud.yml --ref main -f app=<app>@prod -f expected-version=<tag> -f spec=<file or @tag>
  ```
- A check that calls an MCP endpoint goes through the `MCP Release Verify` workflow, which holds the `MCP_INTERNAL_PROBE_KEY` probe key as a repository secret; no local key is needed:

  ```bash
  gh workflow run mcp-release-verify.yml --ref main -f targets=all [-f expected=<full SHA or tag>]
  sleep 5; RUN=$(gh run list --workflow mcp-release-verify.yml --event workflow_dispatch --limit 1 --json databaseId --jq '.[0].databaseId')
  gh run watch "$RUN" --exit-status; gh run view "$RUN" --json jobs --jq '.jobs[0].url'
  ```

  `targets`: `render` (`https://zenuml.com/mcp`), `render-conf-lite` (`https://conf-lite.zenuml.com/mcp`), `headless-lite` (`https://conf-lite.zenuml.com/agent-link/mcp`) or `all`. `expected` is compared with the render Worker's `/mcp/health` commit; production Pages exposes no commit, so the headless row says so. The job summary has one row per target (result, server, deployed commit, UTC time); cite the run URL in the spot-check note. Render targets run initialize, tools/list and `render_diagram`. Actions has no user OAuth token, so `headless-lite` checks only the OAuth discovery documents and the 401 challenge, and its summary marks the authenticated tools SKIPPED. When the release changes a headless tool, also run that tool locally: `node scripts/ci/mcp-verify.mjs https://conf-lite.zenuml.com/agent-link/mcp --bearer-env <VAR> --tool <name> --args '<json>'`, which needs the key in env or `.env.forge.local` (optional otherwise). Without a key and token, record the headless tool check as not verified rather than `pass`.
- Do not use curl or a connector against an MCP endpoint: a call without the probe key counts as a customer in MCP usage unless its client name is in `INTERNAL_CLIENT_NAMES` (`functions/agent-link/mcpAnalytics.ts`).
- `na` when a behavioral path cannot be reached in this variant, or `behavioral` is 0. The note names the reason.
- A UI assertion that could not be driven is not `pass`. Record `na` only when the variant truly cannot reach the change; otherwise stop and report the blocker.
- The line goes on the variant's latest published release as `Spot check: PASS|N/A — <note>`. Re-running replaces it.

## More than one variant

Finish prepare, notes, publish, and the recorded spot check for one variant before starting the next. Diagramly then Lite is one sitting. Full is a later sitting; during the soak the script exits `BLOCK`.
