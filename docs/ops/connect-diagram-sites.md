# Give old Connect diagrams their site

Diagrams that the Connect apps saved have a numeric `appId` and no `cloudId`, so [the deletion tool](delete-site-data.md#diagrams-without-a-cloudid) cannot find them by site. `scripts/connect-diagram-sites/cli.mjs` works out the site of each old installation from evidence and can record it in the table `ConnectSiteProof`, one row for each installation. It does not change `CustomContent`: its `cloudId` and `savedCloudId` hold only what a save wrote.

**No command writes to production without `--execute`, and that needs the owner's approval for each run.** No command deletes anything.

**The table does not exist on staging or production yet.** Its SQL is in [`connect-site-proof.sql`](../../scripts/connect-diagram-sites/connect-site-proof.sql), not in `functions/migrations`, because CI applies each file there to the shared staging database when it deploys a pull request. After the approval, move it there with the next free number, and remove the line that loads it in `scripts/delete-site-data/fixture.mjs`.

```bash
node scripts/connect-diagram-sites/cli.mjs collect                       # prints the statements; reads nothing
node scripts/connect-diagram-sites/cli.mjs collect --read                # reads production D1 with the read-only token
node scripts/connect-diagram-sites/cli.mjs plan --licenses <export.json> # works on saved files only
node scripts/connect-diagram-sites/cli.mjs fill                          # prints how much it would record
node scripts/connect-diagram-sites/cli.mjs fill --execute --max-diagrams 200 # records installations with at most 200 diagrams together
node scripts/connect-diagram-sites/cli.mjs check                         # reads production: compares each valid proof with the diagrams now
node scripts/connect-diagram-sites/cli.mjs undo --batch <time>           # reads production: counts the proofs of one run
node scripts/connect-diagram-sites/cli.mjs undo --batch <time> --execute # revokes them
```

`fill` also takes `--app-id`, once for each installation, to record only these. It prints the `batch`, which `undo` needs; `check` prints it too.

The evidence and the plan name sites. They are in `~/.local/share/zenuml/connect-diagram-sites/`; keep them out of this repository.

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

## How the deletion tool uses a proof

[The deletion tool](delete-site-data.md) keeps the two sources apart:

| | Saved | Backfilled |
|---|---|---|
| What names the site | `savedCloudId` of the row | A row in `ConnectSiteProof` that is not revoked |
| `CustomContent.cloudId` | The site | Empty, or the same site |
| `CustomContent.savedCloudId` | The site | Empty |
| Rule for the dates of versions | Yes | No: all versions of a numeric `appId` come from one installation |
| Name in counts and in the record | `CustomContent` | `CustomContent (backfilled)` |

Each statement that deletes reads the evidence against the proof again:

| Case | Result |
|---|---|
| Another site viewed one diagram of the installation | The whole installation stays: `backfill-audience-differs` |
| Another site saved a version of a diagram | The diagram stays: `backfill-version-site-differs` |
| A save wrote `savedCloudId` of the row | The diagram stays: `backfill-saved` |
| The row names another site | The run for this site does not find it |
| The proof is revoked | No run finds the diagrams; they count as `NOT HANDLED` again |

The proof itself goes after the diagrams. While one of them stays, the proof stays and the site is not finished. **Revoking a proof does not bring back what was deleted.**

## Load on production

Every statement goes through an index or a key; the tests check the query plans. `INDEXED BY` makes a statement fail when an index is missing, so it cannot become a scan. `AppInstance`, `ClientInstallation`, `AtlassianInstance` and `ForgeInstallation` are small and are read completely, in pages along the primary key. No statement reads a title, a body or a secret.

| | Reading | Writing |
|---|---|---|
| Statements at the same time | 1 | 1 |
| Size | A page of 200 or 500 rows; about 500 diagrams, or one larger installation | One row for each installation |
| Pause | 1 second | 2 seconds |

The run stops, and does not repeat the statement, when one statement reads more than 10,000 rows or takes more than 1 second, when D1 reports an error or no figures, in the release windows (23:00 to 23:45 and 01:20 to 02:00 in Melbourne), and before the installation that goes over `--max-diagrams`. A fill also stops when the evidence is older than a day or when an installation does not have the number of diagrams in the plan.

A fill writes no diagram row, so SQLite does not write a diagram body again.

## Steps for a run

1. `collect --read`, a fresh licence export, `plan`. Look at the totals and the held reasons.
2. Check a sample of the planned installations by hand before the first write.
3. `fill --app-id <number> --execute --max-diagrams 200` for a few installations, our own first (repeat `--app-id`), then `check`.
4. Repeat with a larger limit. The same command continues with the installations that have no valid proof; collect again when the evidence is a day old.
5. After each run, `check` must report `ok: true`: each installation has the number of diagrams it had when it was proven, and no other site viewed one.

One wrong site is enough reason to revoke its whole batch.

## The first trial wrote CustomContent.cloudId

Before the table existed, one trial wrote the `cloudId` of a few installations. Its record is `record.jsonl` in the folder above. Move them to the table in this order; each `--execute` needs approval:

1. `clear-column`: a dry run. It reads the two counts of each installation from the index. Expected: `filled` equals `expected`, `empty` is 0.
2. `clear-column --execute`: sets `cloudId` back to empty, 50 rows at a time. It changes no row that has a `savedCloudId`. Expected at the end: `filled` is 0, `empty` equals `expected`. After an interruption, run it again.
3. `collect --read`, a fresh licence export, `plan`. The installations are in the plan again; before step 2 they are not, because the collection reads only rows without a `cloudId`.
4. `fill --app-id <number>` for the same installations: a dry run, then with `--execute --max-diagrams <number>`, then `check`.

Between steps 2 and 4 the diagrams have no recorded site, as before the trial. The deletion tool deletes them neither before nor during these steps. A write in step 2 changes a row that also holds the diagram body, so it stays in small batches.
