# Give old Connect diagrams their site

Diagrams that the Connect apps saved have a numeric `appId` and no `cloudId`, so [the deletion tool](delete-site-data.md#diagrams-without-a-cloudid) cannot find them by site. `scripts/connect-diagram-sites/cli.mjs` works out the site of each old installation from evidence and can record it in the table `ConnectSiteProof`, one row for each installation. It does not change `CustomContent`: its `cloudId` and `savedCloudId` hold only what a save wrote.

**No command writes to production without `--execute`, and that needs the owner's approval for each run.** No command deletes anything.

**The table does not exist on staging or production yet.** A separate pull request adds it as a migration. Do these steps in order, and never create the table by hand:

1. Merge the migration pull request. It changes nothing for the app or for the deletion tool on `main`.
2. Wait for the normal production release, which applies the migration. Confirm that the table is there.
3. Merge the pull request with this tool. Before that, take `main` into it, remove [`connect-site-proof.sql`](../../scripts/connect-diagram-sites/connect-site-proof.sql) and the line that loads it in `scripts/delete-site-data/fixture.mjs`, and remove the table from `NOT_DELETED` in `targets.mjs`: there it is in `TARGETS`.

Without the table, the daily deletion run fails and deletes nothing.

```bash
node scripts/connect-diagram-sites/cli.mjs collect                       # prints the statements; reads nothing
node scripts/connect-diagram-sites/cli.mjs collect --read                # reads production D1 with the read-only token
node scripts/connect-diagram-sites/cli.mjs plan --licenses <export.json> # works on saved files only
node scripts/connect-diagram-sites/cli.mjs fill                          # prints how much it would record
node scripts/connect-diagram-sites/cli.mjs fill --execute --max-diagrams 200 # records installations with at most 200 diagrams together
node scripts/connect-diagram-sites/cli.mjs review                        # reads production: compares each valid proof with the plan
node scripts/connect-diagram-sites/cli.mjs review --execute              # and saves the result, see "A proof does not last"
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
5. A second record names the same site: Marketplace has a licence of the site for the same app, and it started on an earlier day than the installation's first save.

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

A view of a diagram is never a proof. `DiagramAudience` names a diagram only by its content ID, which is unique only inside one site. A site that took over the domain can have its own diagrams with the same IDs, and its views would then point to it. To compare the space and the creation date, a statement would have to read past the body of each diagram. A view at another site still counts against the proof; at worst a diagram stays that could go.

What can still be wrong:

- A site took over the domain before our records began, had a licence for the same app under another name, and no record shows either name change.
- The data of the other site was deleted. Its views are then gone too, so `viewed-at-other-site` can disappear and the installation can get a site. The licence must still prove that site. Look at each installation that was held for this reason in an earlier plan before you fill it.

## A proof does not last

New evidence can contradict a proof, so each proof has a review date, `reviewedAt`: the time of the evidence of the last plan that confirmed it. That is the time of the oldest of three sources, which `plan` saves:

| In the plan | Source | Time |
|---|---|---|
| `collectedAt` | Production D1 | When `collect --read` started |
| `licencesAt` | Marketplace licence export | When the file was saved. The export has no time inside, so do not copy or save an old file again |
| `installListsAt` | Saved Forge install lists | The last complete list of each product; the oldest of these |

`fill --execute` and `review` refuse a plan when one of these is missing, older than a day or in the future. `plan` refuses a licence export that is older than the one of the last plan.

| Case | Result |
|---|---|
| `fill --execute` or `review --execute`, and the plan names the same site | The proof gets the time of the new evidence |
| All diagrams of the installation are deleted already | Nothing: the proof stays until its site is finished |
| The plan holds the installation, names another site, does not have it, or counts more diagrams | The command removes the review date, stops with an error that names the installations, and records nothing new. Find the reason; then `undo`, or plan again |
| The review date is empty, damaged, older than 3 days or in the future, or the proof is from an older rule | The deletion tool keeps the diagrams: `backfill-not-reviewed` |
| The proof was revoked | `fill` does not record the same installation for the same site again and says so. `--prove-again <number>` allows it for one installation |

So review the proofs on the day of a deletion: `collect --read`, a fresh licence export, `plan`, `review --execute`.

## How the deletion tool uses a proof

[The deletion tool](delete-site-data.md) keeps the two sources apart:

| | Saved | Backfilled |
|---|---|---|
| What names the site | `savedCloudId` of the row | A row in `ConnectSiteProof` that is not revoked |
| `CustomContent.cloudId` | The site | Empty |
| `CustomContent.savedCloudId` | The site | Empty |
| Rule for the dates of versions | Yes | No: all versions of a numeric `appId` come from one installation |
| Name in counts and in the record | `CustomContent` | `CustomContent (backfilled)` |

Each statement that deletes reads the evidence against the proof again:

| Case | Result |
|---|---|
| Another site viewed one diagram of the installation | The whole installation stays: `backfill-audience-differs` |
| Another site saved a version of one diagram of the installation | The whole installation stays: `backfill-version-site-differs` |
| No plan of the last 3 days confirms the proof | The whole installation stays: `backfill-not-reviewed` |
| A save wrote `savedCloudId` of the row | The diagram stays: `backfill-saved` |
| The row names another site | The run for this site does not find it |
| Rows still have the `cloudId` that [the first trial](#the-first-trial-wrote-customcontentcloudid) wrote | The run refuses the whole site: `connect-trial-not-converted` |
| The proof is revoked | No run finds the diagrams; they count as `NOT HANDLED` again |

The proof itself goes after the diagrams. While one of them stays, the proof stays and the site is not finished. A site that was finished before is due again while it has a valid proof.

**A revoked proof stays for good**, also when the site is deleted, so that no later run records the same site again. The row has the `appId`, the `cloudId`, counts and times, and nothing that the customer wrote.

**Revoking a proof does not bring back what was deleted.** During a deletion it saves only what is still there. The versions go before the diagrams, so a diagram can stay without its versions.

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
4. **Before you prove many installations of sites that are finished already,** look at the [limit of 10 due sites](delete-site-data.md#the-daily-run). Each of these sites is due again at once, and with more than 10 the daily run stops for all sites. Fill at most 10 sites, wait until they are deleted, then fill the next; or start the daily run once with `--execute --expected <number>`.
5. Repeat with a larger limit. The same command continues with the installations that have no valid proof; collect again when the evidence is a day old.
6. After each run, `check` must report `ok: true`: each installation has the number of diagrams it had when it was proven, no other site viewed one, and the last plan did not contradict it. An installation whose diagrams are all deleted is also OK.

One wrong site is enough reason to revoke its whole batch.

## The first trial wrote CustomContent.cloudId

Before the table existed, one trial wrote the `cloudId` of a few installations. Its record is `record.jsonl` in the folder above. **Until they are converted, the deletion tool refuses their sites:** a deletion would take the records that prove the site and leave the diagrams.

The proof comes first and the column second, so at no time do the diagrams have neither. Each `--execute` needs approval:

1. `collect --read`, a fresh licence export, `plan`. The collection also counts the rows in `record.jsonl`, so the plan has these installations.
2. `fill --app-id <number>` for them: a dry run, then with `--execute --max-diagrams <number>`. One that the plan holds back gets no proof. Do not go on with it: its rows keep the value and its site stays refused until a person decides.
3. `clear-column`: a dry run. Expected: `filled` equals `expected`, `empty` is 0.
4. `clear-column --execute`, within a day of step 1. For each installation it needs a valid proof for the same site from a plan of the last day; if one has none, it changes nothing. Then it adds the content IDs and the `cloudId` of all these rows to `trial-backup.jsonl` in the folder above, and only then sets `cloudId` back to empty, 50 rows at a time. It changes no row that has a `savedCloudId`. Expected at the end: `filled` is 0, `empty` equals `expected`. After an interruption, run it again.
5. `check` must report `ok: true`. From then on the deletion tool accepts the site again.

With `--app-id <number>`, steps 3 and 4 convert one installation. A write in step 4 changes a row that also holds the diagram body, so it stays in small batches.
