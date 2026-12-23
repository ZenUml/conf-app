# Raw Export reconciliation

## Project 3373228 · macro_viewed · 2026-12-08

**Live result, 2026-12-23.** For the largest site in this window, the export
with `where` and the export without it held identical full-row multisets, so
`where` did not introduce repeats there. Repeated rows were already present
without `where`. An earlier Dec 8 check reportedly found 4–6 copies for one
uninstalled Lite site; its exact query and dates are unavailable, so this
result does not explain that observation.

The repeatable comparison uses 2026-12-08 Melbourne time
(`2026-12-07T13:00:00.000Z` inclusive to `2026-12-08T13:00:00.000Z` exclusive),
with API date buckets Dec 7–8 UTC. Interpreter, identity and
Keychain checks are in the [CLI runbook](read-only-cli.md).

```bash
MP=/Users/pengxiao/workspaces/zenuml/conf-app/.claude/skills/mixpanel/scripts/mp_query.py
env -i HOME="$HOME" PATH=/usr/bin:/bin /opt/homebrew/bin/python3 -B "$MP" audit \
  --project-id 3373228 --event macro_viewed --start 2026-12-08 --end 2026-12-08 \
  --timezone Australia/Melbourne --export-date-zone UTC </dev/null
```

The first GET has no `where`. From that one response, the audit picks the
nonempty string `client_domain` with the most rows (lexical tie break) and
applies literal equality locally. The second GET adds exactly
`properties["client_domain"] == "<same value>"`. Each side has one HTTP
response and the same event, date parameters and millisecond clipping. There
is no paging, overlapping request series or retry stitching. The output
compares complete row multisets and multiplicities without showing the
site's name, any distinct IDs, insert IDs or individual events. This selects
a site with rows, not necessarily an uninstalled site or a representative
site. The two sequential requests do not form an atomic snapshot.

| Evidence | Live status on 2026-12-23 |
| --- | --- |
| Role and grants for `SA_Local_Query` | Repository names the identity. Effective project role and write grants unverified. |
| Keychain, clean env, no TTY | `/opt/homebrew/bin/python3` reads the item; `/usr/bin/python3` returns OSStatus `-25293`. Same split as the scheduled run on 2026-12-21. |
| Without `where` vs with `where`, counts and multiplicities | Equal: 0 excess rows on either side. The same keys-per-multiplicity distribution on both sides, with 1, 2, 3 or 6 rows per key. |
| Same-key conflicts, missing keys, insert-ID collisions | 0 of each for the selected site. Every repeated key had identical data. |
| Receipts | No repeated key had more than one API receipt time. Some rows arrived 5 minutes to under 1 day after their event time. |

## Interpret the comparison

- Compare full-row **multisets**, not only totals, sets, or a fingerprint of
  `$insert_id`. Repeated rows inside either completed response show those
  copies were present in that response. Matching multisets show no effect of
  the tested `where` for that window and site. A difference can also come
  from compaction or data arriving between the two requests. Repeat a fixed
  window before attributing a difference to the predicate.
- The multiplicity distribution is **complete keys → rows per key**. Report
  unkeyed rows separately and keep each one. A reused insert ID across actor
  IDs or times is not by itself a duplicate. Raw identity does not establish
  how Mixpanel's UI identity graph counts a user.
- For a complete key, identical data are interchangeable. When versions
  differ, the unique latest `$mp_api_timestamp_ms` is evidence of the latest
  API-received row **among the exported variants**, not proof of Mixpanel's
  chosen UI version. If any competing variant lacks a valid receipt or the
  latest receipt ties with different payloads, the CLI does not declare a
  winner. Disagreeing breakdown properties go to an unresolved bucket,
  while dimensions the candidates agree on can still be counted.
- Compare event time to receipt and processing time separately. A late API
  receipt shows a delay relative to the event timestamp, which may itself
  be wrong. Distinct receipt timestamps for one repeated key are consistent
  with multiple receptions, and `$import=true` shows use of the import
  route. Neither proves a client retry, sender, or exact cause. Different
  processing times alone do not establish a resend. A missing timestamp
  or identical timestamp cannot rule one out.
- Query-time deduplication uses the four exact fields. Compaction can affect
  same-calendar-day rows with different timestamps, runs at no guaranteed
  time, and does not establish an upsert. Do not simulate it by grouping
  by Melbourne day unless the task separately defines that grouping.
  The raw count is a count of rows seen in the export, not a count of every
  ingestion or an unweighted count of real views. Sampling at the producer
  is a separate concern from duplicate reconciliation.

[Mixpanel deduplication](https://docs.mixpanel.com/reference/event-deduplication) ·
[API receipt and processing properties](https://docs.mixpanel.com/docs/data-structure/property-reference/default-properties#event-properties)
