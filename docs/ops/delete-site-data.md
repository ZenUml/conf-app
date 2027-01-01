# Delete the data of uninstalled sites

The privacy policy promises to delete our copy of a site's data within 90 days after it uninstalls. `scripts/delete-site-data/cli.mjs` deletes what a Confluence site, named by its cloudId, left in our production D1, KV and R2, when the data has the cloudId. A daily run finds the sites that are due.

```bash
node scripts/delete-site-data/cli.mjs --rehearse                      # synthetic sites in a local database
node scripts/delete-site-data/cli.mjs --daily                         # count the due sites; changes nothing
node scripts/delete-site-data/cli.mjs --daily --execute               # delete them; cannot be undone
node scripts/delete-site-data/cli.mjs --reconcile                     # compare the lists with D1, numbers only; changes nothing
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
| A due site was deleted, and no data is found by its domain | Prints what was deleted | 0 |
| A due site was deleted, and data is [found only by its domain](#data-found-only-by-a-domain) | Prints that data once, for a person; the site is finished | 1 |
| A due site was not deleted: count only, refused, failed, data left, or diagrams [excluded](#diagrams-it-excludes) | Handled again on the next run | 1 |
| One of the four lists of today is missing or incomplete | Nothing is counted or deleted; prints the age of the last complete list | 1 |
| More than 10 sites are due | Nothing is deleted | 1 |

- **Day 80, not 90.** The first list without the site is up to a day later than the uninstall, more when lists are missing. The other 10 days are for that and for failed runs.
- **No separate state.** Each run works out from the saved lists since when a site is gone from all four products. A new installation starts the time again. A missing or incomplete list neither starts it again nor proves an uninstall. A site can install and uninstall again while lists are missing, so an installation or saved diagram in D1 later than the first list without the site stops the deletion.
- **The limit.** More than 10 due sites on one day is far above the usual number, so it points to a wrong list. `--execute --expected <number>` passes a larger number once, only when exactly that many are due. The sites that were already gone when the lists began are all due on about 2027-03-13 and need it. So do more than 10 finished sites that got a [proof for old Connect diagrams](connect-diagram-sites.md#steps-for-a-run) at once: until then no site is deleted.
- **What a deletion needs:** `CLOUDFLARE_ACCOUNT_ID` and a `CLOUDFLARE_API_TOKEN` that can edit D1, Workers KV and R2. `FORGE_EMAIL` and `FORGE_API_TOKEN` come from the environment or `.env.forge.local`.

## Production reads

The daily count with no due site runs these statements:

| Statement | Reads |
|---|---|
| `AtlassianInstance` and `ForgeInstallation`, pages of 500 along the primary key | Every row of both tables, once. Each has a few thousand rows |
| `ConnectSiteProof` | Every row; a few hundred at most |
| Count of [diagrams without a cloudId](#diagrams-without-a-cloudid) | About 60,000 index entries, no table row |

Each due site adds its own counts. They use an index on the large tables and read some small tables from end to end; `query-plans.spec.mjs` lists those and fails when a statement reads any other table that way. Do not run heavy ad hoc reads on the production database: one long read stops it for all customers ([#1566](https://github.com/ZenUml/conf-app/pull/1566)).

The read of the first two tables stops, and the whole run with it, when a page fails, takes more than 10 seconds, does not move along the primary key, or reads far more rows than it asked for, and at 60 pages or 60,000 rows in total (`inventory.mjs`). It never goes on with a part of the sites.

## Compare the lists with D1

`--reconcile` answers whether the saved lists alone give the same sites as the lists with D1. Use it before another computer takes over the daily run. It sends only `SELECT`, waits 250 ms between pages, does not count the diagrams without a cloudId, and prints numbers without site names.

| Situation | Result | Exit code |
|---|---|---|
| Both sides were read | Due and waiting from the lists, the same with D1, and the number of each kind of difference | 0 |
| D1 was not read completely | The numbers from the lists; `UNKNOWN` for D1, never 0 | 1 |
| A list of today is missing or incomplete | `UNKNOWN`; D1 is not read | 1 |
| This computer has no deletion record | A warning: a site that was already deleted can be in the numbers | as above |
| The database would not read a page along its key (`EXPLAIN QUERY PLAN`, asked first) | The numbers from the lists; `UNKNOWN (not-by-key)` for D1; no row is read | 1 |

On another computer, `CONF_APP_INSTALL_LISTS` names the folder with the saved lists (`<product>-*.json` or `.json.gz`) and `CONF_APP_D1_READONLY_CONFIG` the file with the read-only D1 token.

The lists alone are not enough for the daily run. On 2027-01-01 they gave 7 waiting sites and the lists with D1 gave 140: 130 sites are in D1 but in no saved list, because they left before the lists began. All of them become due from 2027-03-13.

`reconcile.mjs` names the kinds of difference. `compareSites` compares two runs by the hash of the cloudId.

## When it refuses

| Code | Condition | Skipped by `--customer-requested` |
|---|---|---|
| `still-installed` | Any of the four products is on the site now, in any environment | No |
| `install-list-incomplete` | The current list of a product cannot be read, or its rows do not match its total | No |
| (error) | The input is not one cloudId, for example a domain | No |
| `site-unknown` | No D1 record or install list has the cloudId | No |
| `uninstall-date-unknown` | For one of the products, no complete list shows that the site is gone | Yes |
| `uninstalled-too-recently` | The site is known to be gone for less than 80 days | Yes |
| `connect-trial-not-converted` | Old Connect diagrams still have the `cloudId` that [the first trial](connect-diagram-sites.md#the-first-trial-wrote-customcontentcloudid) wrote | No |
| `active-after-uninstall` | D1 has an installation or a saved diagram later than the first list without the site | Yes |

We receive no reliable uninstall event, so the date comes from the lists. Lists saved before 2026-12-24 have no cloudId; a row in them counts for a site when its installation or domain matches.

## What it deletes

[`targets.mjs`](../../scripts/delete-site-data/targets.mjs) lists each table, KV prefix and R2 prefix, and how the cloudId finds it. It also lists the places that are only reported, and each table that the tool leaves alone, with the reason. A test fails when a migration adds a table to none of these lists.

If a run stops, run the same command again. The tables that identify the site go last, after a count shows that nothing else is left, so the next run still finds the site. KV can list a deleted key for about a minute; if only KV entries are left, wait and run again.

`license-index` is one shared list. The tool reads it, removes the site's entries and writes it back, like the app does. A license saved in the same second could lose its entry in the list; the license itself is not affected.

Each execution adds lines to `~/.local/share/zenuml/site-deletions.jsonl`: time, SHA-256 of the cloudId, table, row counts, the final count, and how many rows and keys only the domain finds. The daily run also reads this file to leave out sites that are done, except a site that got a [proof for old Connect diagrams](connect-diagram-sites.md) later. To prove a deletion, hash the cloudId that the customer gives.

## Diagrams it excludes

The tool deletes a diagram, with all its versions, only when its ownership is proven. Old Connect diagrams have [their own proof and conditions](connect-diagram-sites.md#how-the-deletion-tool-uses-a-proof); the tool counts and records them apart, as `(backfilled)`. For all others, all of this must be true:

- The row has the cloudId, and the diagram was made on or after 2026-12-24 in Lite, Diagramly or AsyncAPI, or on or after 2026-12-27 in Full. Before [#1724](https://github.com/ZenUml/conf-app/pull/1724) each version got the creation date of its diagram, so on older diagrams equal dates prove nothing. The backend that the first three apps share has that change since 2026-12-23 19:02 UTC, the Full backend since 2026-12-26 21:03 UTC; the first whole UTC day after that counts. Diagrams of any other app stay. If `conf-full` is rolled back to a version without #1724, remove Full from `VERSION_DATES` in `targets.mjs` before the next deletion, so that all Full diagrams stay; add it again with the new date when the change is back.
- A save wrote the cloudId: `savedCloudId` of the row (migration 0053) is the same. Only a save writes this column. It is empty when the last save came from a release without the column, or when the cloudId was filled in later; such a diagram stays until it is saved again.
- Each version has the cloudId in its own `savedCloudId`. A version from a release without the column has none; it must have the same `createdAt` as the row. If it has its own save date, the diagram is not proven.
- The view records of the diagram (`DiagramAudience`) name no other cloudId.

All other diagrams stay, with all their versions. The count and `--execute` print `EXCLUDED` with the number and the reasons, and the record has the number. The site is then not reported as finished: it stays due, a new run does not help, and it counts toward the limit of 10. **Its data stays longer than the 90 days that the policy promises, until a person decides about it.**

For a version without `savedCloudId` the date is a strict sign, not a full proof.

## Data found only by a domain

`ClientInstallation`, `AnalyticsDailyCsat`, `MacroIconRequest` and four kinds of KV keys name a site only by its domain. A domain can change hands, so it does not prove whose data this is. The tool never deletes it. Each run counts it for each domain the site had and prints `NOT DELETED, found only by the domain`.

Handle it by hand from that output. After a deletion, the records that link the cloudId to the domain are gone, and the next run does not print it again.

## What it does not find

| Data | Why |
|---|---|
| `CustomContent` rows with an empty `cloudId`, and their versions | No column names the site; see below |
| Versions whose `CustomContent` row does not have the cloudId | The run finds versions through that row. `savedCloudId` of a version has no index, and a search without one reads the whole table. The run does not count them |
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

Each run prints the current number once: `NOT HANDLED: <number> diagrams have no recorded site`. It is for all sites together, because no column says which site a row is from. Old Connect diagrams with a valid proof are not in it. It is information only: it does not change what is deleted, the result of the run or the exit code. If the count fails, the run continues and prints `NOT COUNTED, diagrams without a recorded site`.

The count does not read the table or any diagram content. It reads one index entry of `idx_custom_content_cloud_id` for each of these rows, so about 60,000 per run, in one statement. If that index is missing, the statement fails; it does not fall back to a scan of the table.

| Rows | Can the owner be found? |
|---|---|
| 16,311 from the Connect era (`appId` is a number) | Often. `AppInstance` gives the domain of each `appId`; 430 of its 487 domains match exactly one cloudId in `AtlassianInstance` |
| 44,150 from Forge | Sometimes. `DiagramAudience` has the cloudId of diagrams that someone viewed: 129 of 1,000 sampled Lite rows and 112 of 1,000 Full rows match exactly one. The others have only content, page and space IDs, which do not name a site |

[`scripts/connect-diagram-sites`](connect-diagram-sites.md) can prove the site of Connect installations and record it in `ConnectSiteProof`. The statements of this tool read that table, so it must exist on production before this version of the tool runs there; without it a run fails and deletes nothing. It uses a proof only when a plan confirmed it [in the last 3 days](connect-diagram-sites.md#a-proof-does-not-last). For Forge diagrams there is no such proof yet: view records alone can point to a copy of the site. A diagram also gets its cloudId when it is saved again.

### AI repair inputs in Diagramly.ai

The Diagramly.ai database keeps the source of each AI repair in `Job.input.diagramCode`, and the result in `Job.output`. conf-app sends the cloudId as `x-team-id` and the Atlassian account ID as `x-external-id`, so the site is known when the job is created.

This tool does not delete them yet. The agreed next step, once the endpoint is live:

- Diagramly.ai provides a server endpoint that takes one cloudId and deletes that site's AI repair jobs. The daily run then calls it for each due site.
- It covers jobs from 2026-08-07 on; older jobs do not record the site. Diagramly.ai deletes those with its own 90-day cleanup.
- It does not delete diagrams that a customer saved in Diagramly.ai.
