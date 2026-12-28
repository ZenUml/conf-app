# Give old Connect diagrams their site

Diagrams that the Connect apps saved have a numeric `appId` and no `cloudId`, so [the deletion tool](delete-site-data.md#diagrams-without-a-cloudid) cannot find them by site. `scripts/connect-diagram-sites/cli.mjs` works out the site of each old installation from evidence and can write it to `CustomContent.cloudId`.

**No command writes to production without `--execute`, and that needs the owner's approval for each run.** No command deletes anything.

```bash
node scripts/connect-diagram-sites/cli.mjs collect                       # prints the statements; reads nothing
node scripts/connect-diagram-sites/cli.mjs collect --read                # reads production D1 with the read-only token
node scripts/connect-diagram-sites/cli.mjs plan --licenses <export.json> # works on saved files only
node scripts/connect-diagram-sites/cli.mjs fill                          # prints how much it would write
node scripts/connect-diagram-sites/cli.mjs fill --execute --max-rows 200 # writes at most 200 rows
node scripts/connect-diagram-sites/cli.mjs check                         # reads production: counts what was filled
node scripts/connect-diagram-sites/cli.mjs undo [--app-id 7] [--execute] # sets the cloudId back to empty
```

`fill` also takes `--app-id`, once for each installation, to write only these.

The evidence, the plan and the record name sites. They are in `~/.local/share/zenuml/connect-diagram-sites/`; keep them out of this repository.

## What proves a site

All diagrams of one `appId` were saved with one `clientKey`. Atlassian documents that the `clientKey` of a site never changes and that the URL does not identify a site ([lifecycle payload](https://developer.atlassian.com/cloud/confluence/connect-app-descriptor/)). So the tool decides once for each `appId`, and the domain alone is not enough.

An installation gets a site only when all of this is true:

1. The domain in `AppInstance` names exactly one cloudId in all our records: `AtlassianInstance`, `ForgeInstallation`, the Forge install lists and the Marketplace licence export.
2. That cloudId has no other domain in these records, and the `clientKey` has no other domain.
3. No other `clientKey` has the domain.
4. No diagram of the installation has a recorded view at another site.
5. A second record names the same site. One of these is enough:
   - `license`: Marketplace has a licence of the site for the same app, and it started on an earlier day than the installation's first save.
   - `views`: at least three diagrams of the installation were viewed at the site after the change to Forge (`DiagramAudience`).

Everything else stays empty, with a reason:

| Reason | Meaning |
|---|---|
| `only-domain` | Conditions 1 to 4 are true, but there is no second record |
| `no-site` | No record has the domain |
| `site-not-recorded` | A Forge installation had the domain, and neither its row nor the install lists (by installation ID) say which site it is |
| `two-sites` | The domain names two sites |
| `site-had-other-domain`, `tenant-had-other-domain` | A rename is possible; the domain may have changed hands |
| `domain-shared` | Two clientKeys had the domain |
| `viewed-at-other-site` | Another site viewed a diagram with one of these content IDs |
| `damaged` | A domain, `clientKey` or cloudId is empty or damaged |

What can still be wrong: a site took over the domain before our records began, had the same app before that under another name, and no record shows either name change.

## How a filled value differs from a saved one

| Row | `appId` | `cloudId` | `savedCloudId` |
|---|---|---|---|
| Saved by the app | UUID | site | site, or empty for an old release |
| Filled by this tool | number | site | empty |
| Not decided | number | empty | empty |

The Connect apps are gone, so no code writes a `cloudId` to a row with a numeric `appId`. A filled row can therefore always be recognized, even without the record file. The tool never writes `savedCloudId`, and the deletion tool excludes a row without it.

**Effect on the deletion tool.** After a fill, the diagrams of an uninstalled site move from `NOT HANDLED` to `EXCLUDED` (`no-version-dates`). That site is then not finished and counts toward the daily limit of 10. Decide how the deletion tool handles filled Connect rows before deletion is switched on.

## Load on production

Every statement goes through an index or a key; the tests check the query plans. `INDEXED BY` makes a statement fail when an index is missing, so it cannot become a scan. `AppInstance`, `ClientInstallation`, `AtlassianInstance` and `ForgeInstallation` are small and are read completely, in pages along the primary key. No statement reads a title, a body or a secret.

| | Reading | Writing |
|---|---|---|
| Statements at the same time | 1 | 1 |
| Size | A page of 200 or 500 rows; about 500 diagrams, or one larger installation | 50 rows |
| Pause | 1 second | 2 seconds |

The run stops, and does not repeat the statement, when one statement reads more than 10,000 rows or takes more than 1 second, when D1 reports an error or no figures, in the release windows (23:00 to 23:45 and 01:20 to 02:00 in Melbourne), and at `--max-rows`. A fill also stops when the evidence is older than a day or when an installation does not have the number of diagrams in the plan.

A write changes a row that also holds the diagram body, so SQLite writes the body again. That is why a batch is small.

## Steps for a run

1. `collect --read`, a fresh licence export, `plan`. Look at the totals and the held reasons.
2. Check a sample of the planned installations by hand before the first write.
3. `fill --app-id <number> --execute --max-rows 200` for a few installations, our own first (repeat `--app-id`), then `check`. Look at the database for a day.
4. Repeat with a larger limit. The same command continues where the last run stopped; collect again when the evidence is a day old.
5. After each run, `check` must report `ok: true` for all installations that are complete. It compares, from the index alone, the number of filled and empty rows with the plan.

To take a run back: `undo` shows the number of rows, `undo --execute` sets them to empty again. One wrong site is enough reason to do this for all of them. If the record file is lost, the filled rows are those with a numeric `appId`, a `cloudId` and no `savedCloudId`.
