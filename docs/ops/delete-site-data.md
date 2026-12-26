# Delete the data of uninstalled sites

The privacy policy promises to delete our copy of a site's data within 90 days after it uninstalls. `scripts/delete-site-data/cli.mjs` deletes what a Confluence site, named by its cloudId, left in our production D1, KV and R2. A daily run finds the sites that are due.

```bash
node scripts/delete-site-data/cli.mjs --rehearse                      # synthetic sites in a local database
node scripts/delete-site-data/cli.mjs --daily                         # count the due sites; changes nothing
node scripts/delete-site-data/cli.mjs --daily --execute               # delete them; cannot be undone
node scripts/delete-site-data/cli.mjs <cloudId>                       # count one site; changes nothing
node scripts/delete-site-data/cli.mjs <cloudId> --execute             # delete one site; cannot be undone
node scripts/delete-site-data/cli.mjs <cloudId> --customer-requested  # skips the 80 days
```

## The daily run

It runs on the owner's computer after the daily job that saves the [install lists](../../.claude/skills/forge-installs/SKILL.md). Its output names sites, so keep it on that computer; this repository and its Actions logs are public.

**Deletion is off until the owner approves adding `--execute` to the daily command.** Without it the run uses the read-only D1 token in `~/.config/zenuml/d1-readonly.json`, counts D1 only, and lists the KV and R2 places as not counted.

| Situation | Result | Exit code |
|---|---|---|
| No site is due | Prints how many are waiting and the next date | 0 |
| A due site was deleted completely | Prints what was deleted, and the data found by domain that was skipped | 0 |
| A due site was not deleted: count only, refused, failed, data left, or diagrams [excluded](#diagrams-it-excludes) | Handled again on the next run | 1 |
| One of the four lists of today is missing or incomplete | Nothing is counted or deleted; prints the age of the last complete list | 1 |
| More than 10 sites are due | Nothing is deleted | 1 |

- **Day 80, not 90.** The first list without the site is up to a day later than the uninstall, more when lists are missing. The other 10 days are for that and for failed runs.
- **No separate state.** Each run works out from the saved lists since when a site is gone from all four products. A new installation starts the time again. A missing or incomplete list neither starts it again nor proves an uninstall. A site can install and uninstall again while lists are missing, so an installation or saved diagram in D1 later than the first list without the site stops the deletion.
- **The limit.** More than 10 due sites on one day is far above the usual number, so it points to a wrong list. `--execute --expected <number>` passes a larger number once, only when exactly that many are due. The sites that were already gone when the lists began are all due on about 2027-03-13 and need it.
- **What a deletion needs:** `CLOUDFLARE_ACCOUNT_ID` and a `CLOUDFLARE_API_TOKEN` that can edit D1, Workers KV and R2. `FORGE_EMAIL` and `FORGE_API_TOKEN` come from the environment or `.env.forge.local`.

## When it refuses

| Code | Condition | Skipped by `--customer-requested` |
|---|---|---|
| `still-installed` | Any of the four products is on the site now, in any environment | No |
| `install-list-incomplete` | The current list of a product cannot be read, or its rows do not match its total | No |
| (error) | The input is not one cloudId, for example a domain | No |
| `site-unknown` | No D1 record or install list has the cloudId | No |
| `uninstall-date-unknown` | For one of the products, no complete list shows that the site is gone | Yes |
| `uninstalled-too-recently` | The site is known to be gone for less than 80 days | Yes |
| `active-after-uninstall` | D1 has an installation or a saved diagram later than the first list without the site | Yes |

Data that names the site only by domain is deleted only when the site had one domain and no other cloudId has it. Otherwise the run deletes what it finds by cloudId, keeps the rest, and prints the reason and the domains. Handle those by hand from that output: the records that link the cloudId to the domain are gone afterwards.

We receive no reliable uninstall event, so the date comes from the lists. Lists saved before 2026-12-24 have no cloudId; a row in them counts for a site when its installation or domain matches.

## What it deletes

[`targets.mjs`](../../scripts/delete-site-data/targets.mjs) lists each table, KV prefix and R2 prefix, and how the cloudId finds it. It also lists each table that the tool leaves alone, with the reason. A test fails when a migration adds a table to neither list.

If a run stops, run the same command again. The two tables that identify the site go last, after a count shows that nothing else is left, so the next run still finds the site. KV can list a deleted key for about a minute; if only KV entries are left, wait and run again.

`license-index` is one shared list. The tool reads it, removes the site's entries and writes it back, like the app does. A license saved in the same second could lose its entry in the list; the license itself is not affected.

Each execution adds lines to `~/.local/share/zenuml/site-deletions.jsonl`: time, SHA-256 of the cloudId, table, row counts, whether data found by domain was skipped, and the final count. The daily run also reads this file to leave out sites that are done. To prove a deletion, hash the cloudId that the customer gives.

## Diagrams it excludes

The tool deletes a diagram, with all its versions, only when its ownership is proven. All of this must be true:

- The row has the cloudId, and the diagram was made more than one day after migration 0023 (`d1_migrations.applied_at`). That migration filled in cloudIds, and nothing marks the rows it filled, so an older row does not show that its cloudId comes from a save.
- Each version has the same `createdAt` as the row. Versions saved since 2026-12 have their own save date, so a diagram edited since then is not proven.
- The view records of the diagram (`DiagramAudience`) name no other cloudId.

All other diagrams stay, with all their versions. The count and `--execute` print `EXCLUDED` with the number and the reasons, and the record has the number. The site is then not reported as finished: it stays due, a new run does not help, and it counts toward the limit of 10. **Its data stays longer than the 90 days that the policy promises, until a person decides about it.**

## What it does not find

| Data | Why |
|---|---|
| `CustomContent` rows with an empty `cloudId`, and their versions | No column names the site; see below |
| Versions whose `CustomContent` row does not have the cloudId | Versions have no cloudId of their own. The run does not count them |
| `AppInstance` | It is the only link from those rows to a domain |
| `AnalyticsDailyEventSummary` | Domain only, and no index on it; nothing was added since 2026-05-16. It needs an index on `clientDomain` first |
| `AnalyticsEventFact` | No index on `cloudId`; rows are deleted after 45 days |
| `analytics/raw/` and `<domain>/lifecycle/` in R2 | The key has no cloudId; objects are deleted after 7 days |
| `DiagramLikes` | A user and a content ID only |
| `CUSTOMER_SUCCESS_SERVICE` and `PAYWALL_EXEMPTIONS` in `KV_FEATURE_FLAGS` | Lists of domains that a person maintains |
| AI repair inputs in Diagramly.ai | Another database; see below |
| Mixpanel, Sentry, Clarity, Stripe, email and support tickets | Other systems |

### Diagrams without a cloudId

60,461 `CustomContent` rows on 2026-12-24. Nothing deletes them yet.

| Rows | Can the owner be found? |
|---|---|
| 16,311 from the Connect era (`appId` is a number) | Often. `AppInstance` gives the domain of each `appId`; 430 of its 487 domains match exactly one cloudId in `AtlassianInstance` |
| 44,150 from Forge | Sometimes. `DiagramAudience` has the cloudId of diagrams that someone viewed: 129 of 1,000 sampled Lite rows and 112 of 1,000 Full rows match exactly one. The others have only content, page and space IDs, which do not name a site |

A later change can fill in `cloudId` from both sources. The tool still excludes those rows, until that change also records where the cloudId comes from. A diagram gets its cloudId when it is saved again.

### AI repair inputs in Diagramly.ai

The Diagramly.ai database keeps the source of each AI repair in `Job.input.diagramCode`, and the result in `Job.output`. conf-app sends the cloudId as `x-team-id` and the Atlassian account ID as `x-external-id`, so the site is known when the job is created.

This tool does not delete them yet. The agreed next step, once the endpoint is live:

- Diagramly.ai provides a server endpoint that takes one cloudId and deletes that site's AI repair jobs. The daily run then calls it for each due site.
- It covers jobs from 2026-08-07 on; older jobs do not record the site. Diagramly.ai deletes those with its own 90-day cleanup.
- It does not delete diagrams that a customer saved in Diagramly.ai.
