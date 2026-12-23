# Delete the data of an uninstalled site

`scripts/delete-site-data/cli.mjs` deletes what one Confluence site, named by its cloudId, left in our production D1, KV and R2. An operator runs it by hand for one site at a time. Nothing runs it on a schedule.

```bash
node scripts/delete-site-data/cli.mjs --rehearse                      # synthetic sites in a local database
node scripts/delete-site-data/cli.mjs <cloudId>                       # count only; changes nothing
node scripts/delete-site-data/cli.mjs <cloudId> --execute             # delete; cannot be undone
node scripts/delete-site-data/cli.mjs <cloudId> --customer-requested  # skips the 90 days
```

A production run needs `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN` (D1, KV and R2; read access is enough to count), `FORGE_EMAIL` and `FORGE_API_TOKEN`.

## When it refuses

| Code | Condition | Skipped by `--customer-requested` |
|---|---|---|
| `still-installed` | Any of the four products is on the site now, in any environment | No |
| `install-list-incomplete` | The current list of a product cannot be read, or its rows do not match its total | No |
| (error) | The input is not one cloudId, for example a domain | No |
| `site-unknown` | No installation record links the cloudId to a domain | No |
| `domain-shared` | Another cloudId has the same domain | No |
| `site-renamed` | The cloudId, or one of its installations, had more than one domain | No |
| `uninstall-date-unknown` | For one of the products, no complete list shows that the site is gone | Yes |
| `uninstalled-too-recently` | The site is known to be gone for less than 90 days | Yes |

We receive no reliable uninstall event. The date is the first complete [forge-installs](../../.claude/skills/forge-installs/SKILL.md) snapshot without the site after it was last seen, for the slowest of the four products. The real uninstall was earlier, so the wait is never too short. Snapshots saved before `total_count` was recorded do not count. Run the skill for all products regularly: a missing snapshot delays a deletion.

## What it deletes

[`targets.mjs`](../../scripts/delete-site-data/targets.mjs) lists each table, KV prefix and R2 prefix, and how the cloudId finds it. It also lists each table that the tool leaves alone, with the reason. A test fails when a migration adds a table to neither list.

If a run stops, run the same command again. The two tables that identify the site go last, so the checks still work. KV can list a deleted key for about a minute; if only KV entries are left, wait and run again.

Each execution adds lines to `~/.local/share/zenuml/site-deletions.jsonl`: time, SHA-256 of the cloudId, table, row counts and the final count. To prove a deletion, hash the cloudId that the customer gives.

## What it does not find

| Data | Why |
|---|---|
| `CustomContent` rows with an empty `cloudId`, and their versions | No column names the site |
| `AnalyticsEventFact` | No index on `cloudId`; rows are deleted after 45 days |
| `analytics/raw/` and `<domain>/lifecycle/` in R2 | The key has no cloudId; objects are deleted after 7 days |
| `metrics:<domain>:<product>`, `first-touch:site:`, `insert-hint:site:` and other KV keys by domain | Domain only |
| Daily analytics summaries, Connect-era tables, `MacroIconRequest` | Domain only |
| `license-index` in `SPACE_LICENSE_KV` | One shared list of all sites; the license records themselves are deleted |
| Mixpanel, Sentry, Clarity, Stripe, email and support tickets | Other systems |
