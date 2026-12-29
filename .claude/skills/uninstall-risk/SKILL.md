---
name: uninstall-risk
description: List Lite sites whose Marketplace licence is no longer active while the app is still installed, with the predicted Atlassian uninstall date (licence end + 60 days), per-site Mixpanel usage, and what changed since the last run (newly at risk, first time within 21/14/7 days, uninstalled, back to active). Use for "uninstall risk", "inactive Lite licence", "which sites will lose Lite", "卸载风险", "licence 失效", or the daily uninstall-risk bot run. Read-only; never contacts customers.
---

# Lite uninstall risk

A Lite licence that turns inactive (customer unsubscribed in Atlassian admin) does not stop the app.
About 60 days after the licence end date (`maintenanceEndDate`) Atlassian uninstalls Lite from the
site, and its existing diagrams stop rendering. No event marks the uninstall: it only shows as a site
missing from the next `forge install list` snapshot.

## Run

From the main checkout (it holds `marketplace.db` and the `private/` submodule):

```bash
python3 .claude/skills/marketplace/scripts/mp_report.py sync        # refresh licences first
python3 .claude/skills/uninstall-risk/scripts/risk.py               # table; updates state
python3 .claude/skills/uninstall-risk/scripts/risk.py --json        # same, machine-readable
python3 -m unittest discover -s .claude/skills/uninstall-risk/scripts -p 'test_*.py'   # offline tests
```

| Flag | Effect |
|---|---|
| `--no-usage` | skip Mixpanel (usage columns show `-`) |
| `--state PATH` / `UNINSTALL_RISK_STATE` | state file; default `private/operations/uninstall-risk/state.json` (untracked; names tenants) |
| `--no-save` | compare with state, do not update it. Use with any test or replay run |
| `--snapshot FILE` | use a saved Forge snapshot instead of a fresh read (marked "not refreshed", and "not count-checked" when it has no total) |
| `--db PATH` / `--today YYYY-MM-DD` | other Marketplace SQLite / reference date for replays |

The script runs `forge-installs/scripts/check.py lite` itself. That read counts only when it is complete (see the
`forge-installs` skill). If it fails, the script exits 2, says that the installation status is unknown and why, names
the last snapshot, and leaves the state as it was. No site is removed or at risk because of that run: do not delete a
notice key or draft a message from it. It never treats a cached snapshot as the current install list on its own. A
`--snapshot` file saved without a total is marked "not count-checked": it may miss installed sites, so use `--no-save`.
A Forge snapshot older than the one the state was built from is refused.

## Read the output

- Header: Forge query time, Marketplace sync time, usage window. Check the sync is from today.
- **At risk**: installed in production, Lite licence rows exist, none active. Dates come from the row
  with the latest end date. Sorted by predicted uninstall, then 30-day viewers. `days left` below 0 means
  the site is past the predicted date and still installed: evidence against the rule, report it.
- **Licence unknown**: installed with no Lite licence row. Risk is unknown, not zero.
- Usage (Mixpanel Raw Export, `macro_viewed` + `view_macro` since 2026-04-18, deduplicated by
  `$insert_id`, events tagged with another `product_type` dropped): `viewers 30d`, `viewers all`,
  `diagrams` (distinct diagrams viewed; not the stored count), `spaces`, `last view`.
  `unknown` = the read failed; it is never shown as 0. A 0 is a successful read with no views.
  One export request reads all listed sites, so a failed or incomplete read makes every one `unknown`.
  stderr gives the number of requests sent (429 is retried) and the outcome.
- **follow-up** `yes` when seats > 100 or 30-day viewers >= 10; `unknown` when usage is unknown and
  seats do not decide it.
- **Changes**: newly at risk; first time within 21 / 14 / 7 days (only the tightest tier if several are
  crossed at once); removed (uninstalled); back to active; licence row appeared. Each is reported once.
  The first run with an empty state lists every site as new.

## Evidence for the 60-day rule and its limits

Inferred from comparing Forge install snapshots with licence end dates (2026-12-08). Every site removed
since late October whose snapshot interval was narrow disappeared 59 to 62 days after its licence end
date (7 sites), and no listed site was past day 60 that day. There is no Atlassian documentation for
it. Snapshot gaps widen the window, so the predicted date is a "from about this day" estimate, not a
schedule. It was checked for Lite only; do not apply it to other apps without the same comparison.

## Macro notice key (item 236)

Every Lite macro on a site shows a one-row notice ("This diagram may stop displaying around
<date> …", Figma 06.23) while `KV_FEATURE_FLAGS` holds
`lite-licence-inactive:<cloudId>` = `{"predictedUninstall":"YYYY-MM-DD"}`. `/api/space-status`
reads it; every Lite macro render already makes that call.

**One writer at a time**, set by `LITE_NOTICE_WRITE` in `workers/first-touch/wrangler.toml`:

| Value | Who keeps the production keys |
|---|---|
| not `"1"` (current) | the patrol, with the script below. The worker only logs counts (`lite_licence_notice`) |
| `"1"` | the `conf-first-touch` worker, daily (`workers/first-touch/liteNotice.ts`). Do not run `put` / `delete` on production |

Never both. The worker reads the Lite install list itself and applies the **At risk** rule by cloudId: it writes
installed sites, deletes keys of sites that are active or no longer installed, and changes nothing when the list or
the licence export is incomplete. Each key also expires 14 whole days after its date (or after today), as a backstop.
A site without a key gets one only when its licence ended at most 14 days ago (a reinstall shows its new licence
about a day late), so the worker never adds the key of an older site: use `put` for that before the switch. To switch, merge the value change (CI deploys the worker);
to switch back, set `"0"` and merge. Keys then stay: the worker's ones expire by themselves, and the patrol must
delete those of reactivated sites and refresh the rest (the script writes no expiry).

Until the switch, the patrol keeps the key in step with the **At risk** list:

```bash
S=.claude/skills/uninstall-risk/scripts/lite_licence_inactive_kv.py
python3 $S put    --env production --cloud-id <cloud_id> --date <predicted uninstall>           # dry run: prints the command
python3 $S put    --env production --cloud-id <cloud_id> --date <predicted uninstall> --apply   # newly at risk, or date changed
python3 $S delete --env production --cloud-id <cloud_id> --apply                                # back to active, or uninstalled
python3 $S get    --env production --cloud-id <cloud_id>
```

- `--cloud-id` is the site's Atlassian cloudId. `risk.py` reports it as `cloud_id`, taken from the
  site's latest Marketplace licence row; `state.json` does not store it.
- `--env` is required; put and delete change nothing without `--apply`.
- Production writes are the business owner's call. Use `--env staging` with a test site for checks.
- No browser cache: a new or deleted key shows on the reader's next macro load (KV reads can lag
  about a minute). A reader can close the notice; it returns after 3 days (per browser and site).

## Customer contact

The script only reads. Whether to contact a site (for example a high-usage one at 7 days) is the
owner's decision; drafts and sends go through `customer-followup` under its contact policy.
