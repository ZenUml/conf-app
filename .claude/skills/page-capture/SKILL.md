---
name: page-capture
description: Inspect and manage the Confluence page-content capture pipeline (forge-page-capture, R2 page-snapshots, the PAGE_CAPTURE_ENABLED kill switch, and the PAGE_CAPTURE_ALLOWED_DOMAINS allowlist) for the ZenUML Confluence app variants. Use when asked about page capture, content capture, page snapshots, the page-capture kill switch, PAGE_CAPTURE_ALLOWED_DOMAINS, or whether a tenant's page content is actually being captured.
---

# Page Capture

Manages one pipeline only: `functions/forge-page-capture.ts` writing to the R2 bucket
bound as `EVENT_BUCKET` (production `atlassian-events`, staging and PR preview
`atlassian-events-stg`) under the `page-snapshots/` prefix, gated by the Forge kill switch
`PAGE_CAPTURE_ENABLED` (per app, per environment) and the GitHub Actions variables
`PAGE_CAPTURE_ALLOWED_DOMAINS_STG` / `_PROD`. It does not cover other content-storage
paths (`CustomContentVersion`, macro custom content, etc.) — those have their own
tooling (the `conf-app` skill, direct D1 queries).

## Setup

All scripts run from the repo root and need Forge + Cloudflare credentials in the
environment:

```bash
set -a; source .env.forge.local; set +a   # FORGE_EMAIL, FORGE_API_TOKEN
# CLOUDFLARE_ACCOUNT_ID: from env or repo-root .env
# Cloudflare auth: CLOUDFLARE_API_TOKEN if set, else the local `wrangler login` session
```

No `wrangler.toml` is required — `wrangler d1 execute <name> --remote` and
`wrangler r2 object get <bucket>/<key> --remote` both resolve by name/path directly
against the account.

## Default: health check (read-only)

```bash
node .claude/skills/page-capture/scripts/health_check.mjs
```

Prints one JSON object to stdout — no formatting, no prose. Render the report in
the conversation's own language; do not print the raw JSON as the final answer.

Gathers:

1. **Kill switches** — `PAGE_CAPTURE_ENABLED` for all 4 apps (lite, full, diagramly,
   asyncapi) x 2 environments (staging, production). Unset means the switch is
   effectively ON (`page-capture.js` only short-circuits on the literal string `'false'`).
2. **Allowlist** — the GitHub Actions source-of-truth value for each environment, plus
   what's actually deployed on each Cloudflare Pages project right now (diagramly and
   asyncapi share Lite's backend project, so only `conf-lite`/`conf-full` and
   `conf-stg-lite`/`conf-stg-full` are checked).
3. **R2 snapshots** — everything under `page-snapshots/` in both buckets, each record
   tagged with `bucketEnv` (objects expire after 7 days —
   this is a rolling window, not full history), grouped by `cloudId`, each resolved to
   a `clientDomain` and the Forge app actually installed there per `ForgeInstallation`
   (this is ground truth for "which app's trigger captured this" — a domain's name is
   not a reliable proxy for which variant is installed on it; a "full-stg"-named site
   can have only Lite installed).
4. **Consistency checks**, computed from 1-3:
   - `killSwitchBlocksAllowlistedDomain` — a domain is in the allowlist but the app it
     resolves to has its kill switch off in that environment.
   - `allowlistedNoRecentCapture` — kill switch is on and the domain is allowlisted,
     but no R2 record exists in the 7-day retention window. This is a reported fact,
     not a conclusion — it can mean no page was edited, or something else in the chain
     is broken.
   - `allowlistDrift` — a Cloudflare Pages project's live `PAGE_CAPTURE_ALLOWED_DOMAINS`
     value doesn't match the GitHub Actions source value, because that project hasn't
     redeployed since the source was last edited.

## Write operations (explicit args only — never triggered by a bare health check)

### Toggle a kill switch

```bash
node .claude/skills/page-capture/scripts/toggle_kill_switch.mjs --app <lite|full|diagramly|asyncapi> --env <staging|production> --value <true|false>
```

Staging executes immediately. Production requires a second call with `--confirm` —
the first call only reports `before`/`requestedAfter` and does not write. Show that
diff to the user and wait for explicit go-ahead before adding `--confirm` (per this
repo's deploy-confirmation policy: production runtime-config changes need a
go-ahead, staging doesn't). There is no persisted change log — if a production
toggle needs reverting, read the printed `before` value and run the command again
with it.

```bash
node .claude/skills/page-capture/scripts/toggle_kill_switch.mjs --app lite --env production --value true --confirm
```

### Edit the allowlist

Incremental — add or remove one domain, never retype the full list:

```bash
node .claude/skills/page-capture/scripts/edit_allowlist.mjs --env <staging|production> --action <add|remove> --domain <domain-prefix>
node .claude/skills/page-capture/scripts/edit_allowlist.mjs --env production --action remove --domain economical --confirm
```

Same staging-executes / production-needs-`--confirm` rule as the kill switch. A
domain is the bare subdomain prefix (`example-tenant`, not `example-tenant.atlassian.net`).

### Read a captured snapshot by domain

No cloudId or contentId required — the script resolves the domain against both
D1 databases and lists what R2 actually has for it:

```bash
node .claude/skills/page-capture/scripts/read_snapshot.mjs --domain <domain-prefix>
```

If the domain maps to more than one captured page, it returns `needsSelection: true`
with the candidate list — re-run with `--content-id <id>` rather than guessing.
Output is a summary (title, version, spaceKey, body byte size) by default; the
captured page body can be large (Confluence storage-format HTML), so it's only
included with `--full`:

```bash
node .claude/skills/page-capture/scripts/read_snapshot.mjs --domain example-tenant --content-id 141000755 --full
node .claude/skills/page-capture/scripts/read_snapshot.mjs --domain example-tenant --content-id 141000755 --version 5
```

## Known design gaps (not re-checked by health_check.mjs — static, not time-varying)

- **Staging used the production R2 bucket until 2026-12.** Before then
  `wrangler-stg.toml` also bound `EVENT_BUCKET` to `atlassian-events`, so staging
  captures (`full-stg`, `lite-stg`) landed in the production bucket. Staging and PR
  preview now bind `atlassian-events-stg`; staging objects already in
  `atlassian-events` expire within 7 days of the first staging deploy with the new
  binding, so a health check in that window can still show staging tenants under
  `bucketEnv: production`.
- **`PAGE_CAPTURE_SECRET` is a GitHub Actions *Secret* (since 2026-12).** It
  authenticates the public `/forge-page-capture` Worker endpoint
  (`X-Page-Capture-Token` header); without it, anyone could POST forged payloads into
  the bucket or overwrite real snapshot records. It used to be an Actions *Variable*,
  printed in plain text in public deploy logs; that value was revoked and rotated.
  There are now two Secrets with different values: `PAGE_CAPTURE_SECRET_STG`
  (`staging-deploy.yml`, so main staging, PR preview and benchmarks) and
  `PAGE_CAPTURE_SECRET_PROD` (`release.yml`). `tests/unit/pageCaptureSecretSource.spec.ts`
  fails if a workflow reads `vars.PAGE_CAPTURE_SECRET` again. **Rotate as a set:** a
  new value must reach the GitHub Secret, the Cloudflare Pages project secret
  (`wrangler pages secret put`, value on stdin) and the Forge variable
  (`forge variables set --encrypt`) of every variant in that environment together, or
  the endpoint rejects captures with 401. CI rewrites Pages and Forge from the Secret on
  the next deploy, so a Secret-only change takes effect only after a deploy of each
  variant. Do it by hand, not through this skill, and never `echo` the value.
