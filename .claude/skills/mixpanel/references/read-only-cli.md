# Read-only Mixpanel CLI

Run it with `/opt/homebrew/bin/python3`. In the real scheduled run on 2026-12-21, the same script
in a clean environment failed to read the Keychain with `/usr/bin/python3` (OSStatus `-25293`)
and succeeded with `/opt/homebrew/bin/python3`, where `query`, `count` and `audit` all exited 0.

From the shared checkout after the PR lands:

```bash
MP=/Users/pengxiao/workspaces/zenuml/conf-app/.claude/skills/mixpanel/scripts/mp_query.py
/opt/homebrew/bin/python3 "$MP" auth-status
```

For a PR checkout, set `MP` to the same repo-relative path in that checkout.

## Verify the identity and schedule before use

The CLI uses a Mixpanel service account only, never the Project Secret or a personal
connector:

- **macOS:** `SA_Local_Query` from the Keychain. Environment variables and `.env.mixpanel`
  are not read, and a failed Keychain read is an error, not a reason to try another identity.
- **Other hosts:** `MIXPANEL_SA_USER` and `MIXPANEL_SA_SECRET` from the environment, else from
  `.env.mixpanel`. Both halves come from one source: a source that sets only one is an error,
  even when another source is complete.

`auth-status` prints which of these sources it read, never a value. `mp_quota.py` and the
Raw Export report scripts use the same rule. The CLI sends Basic auth in memory to the selected
Mixpanel region over HTTPS and never follows redirects. Keychain reads take place
with interaction disabled. No API calls are made by `auth-status`. Use the Query
and Export GET endpoints only. A successful GET does not verify the account's
permission scope.

Current state as of 2026-12-23: Keychain retrieval and live reads work, including from
the scheduled run on 2026-12-21. The effective role of `SA_Local_Query` and any write
grants are still not verified; a successful read does not show them.

For a new Mac, a new scheduled user or a changed account:

1. In Mixpanel project `3373228`, open **Project Settings → Service Accounts**
   and locate `SA_Local_Query`. Check its project or workspace assignments and
   organization or team grants. Record the exact effective role and enabled
   write permissions for the credentials being scheduled. For a custom role, also
   inspect its permission list. Do not change settings or infer scope from the name,
   a prior JQL failure, or a successful read. Do not probe a write endpoint.
   [Mixpanel roles](https://docs.mixpanel.com/docs/orgs-and-projects/roles-and-permissions)
   and [service accounts](https://docs.mixpanel.com/reference/service-accounts)
   describe direct and inherited access.
2. If that existing account is approved for read-only use and the owner already
   holds its credentials, enter them directly in **Keychain Access** under the login
   keychain as a generic password. Use name `mixpanel.readonly`, account
   `SA_Local_Query` and a JSON object in the password field with string fields
   `username` (the existing Mixpanel username) and `secret`. Do not put the values
   in Terminal, env files, chat, scripts or shell history. If the item already
   exists, check its metadata and leave its ACL unchanged. Stop if the needed
   access would require a role or ACL change.
3. As the actual scheduled macOS user, run the clean-environment probe below. When
   Keychain retrieval succeeds, run one bounded Raw read and one Query read with a
   known populated event. The Raw probe discards row contents.
   A scheduler that runs while the login keychain is locked still needs its own
   verification. A failed retrieval writes `DATA_MISSING [credentials]` to stderr and exits 1.
   OSStatus `-25300` means the item was not found. For `-25293`, first check that the
   command uses `/opt/homebrew/bin/python3`; do not change the item's ACL.

Report missing data and stop. Never substitute zero or retry with another identity.
HTTP errors include the status code. Transport failures include the exception type.
Malformed or incomplete responses also exit nonzero. Discard any partial stream.
Only a successful `count` (exit 0) with an explicit count of 0 establishes zero
matching rows for that request. Check the event and filters before using it as a KPI.

```bash
env -i HOME="$HOME" PATH=/usr/bin:/bin /opt/homebrew/bin/python3 -B "$MP" auth-status </dev/null
env -i HOME="$HOME" PATH=/usr/bin:/bin /opt/homebrew/bin/python3 -B "$MP" raw \
  --event macro_viewed --start 2026-12-08 --end 2026-12-08 </dev/null >/dev/null
env -i HOME="$HOME" PATH=/usr/bin:/bin /opt/homebrew/bin/python3 -B "$MP" query \
  --event macro_viewed --start 2026-12-08 --end 2026-12-08 --format json </dev/null
```

## Starter reads

These commands demonstrate the query interfaces. They are not business metrics,
and a successful command can return zero rows. Defaults are project `3373228`
and US data residency. Use `--project-id` and `--region` where the approved
account has access to another project. Only `query` accepts a report workspace
(`--workspace-id`). Raw Export reads project event rows rather than a report view.

```bash
# Conf App. One Query API split, as a table.
/opt/homebrew/bin/python3 "$MP" query --event macro_viewed --start 2026-12-08 --end 2026-12-08 \
  --filter 'product_type="lite"' --split view_of_day

# Diagramly.ai. Two Raw-based dimensions, as JSON.
/opt/homebrew/bin/python3 "$MP" count --event diagram_generated --start 2026-12-08 --end 2026-12-08 \
  --filter 'product_type="diagramly-web"' --filter 'environment="production"' \
  --split product_type --split environment --by-day --format json

# FigmaMCP. Stream the original event rows with UTC epoch milliseconds.
/opt/homebrew/bin/python3 "$MP" raw --event px_usage --start 2026-12-08 --end 2026-12-08 \
  --filter 'product="figmamcp"'

# Web Sequence. Raw-based four-key counts.
/opt/homebrew/bin/python3 "$MP" count --event 'WA:create_diagram' --start 2026-12-08 --end 2026-12-08 \
  --basis four-key --by-day
```

## Choose a count basis

| Mode | What it returns | Filters and splits |
| --- | --- | --- |
| `query` | Mixpanel Segmentation totals, one GET per event. Both dates are inclusive, in the report's project calendar. It does not recreate a saved Insights report. | Repeat `--event`; optional single `--split`, top 60 by default (`--limit`, up to 10,000). |
| `raw` | One GET, original JSONL rows, including duplicates and UTC epoch milliseconds in `properties.time`. | Repeat `--event`; use `--filter '$distinct_id="example-install"'` for one ID. |
| `count` | One Raw GET. Report physical `rows` (default) or normalize on `four-key`. JSON or table. | Repeat `--split` for multiple dimensions. Names here match Raw JSON properties. Use `--split distinct_id`, not the query alias. Event is always a dimension. |

`--filter PROPERTY=JSON` adds a typed equality predicate. Repeat it for AND.
For other predicates add `--where 'defined(properties["platform"])'`.
Server conditions run before local count normalization. If two same-key rows
disagree on a filtered property, the data available after filtering does not
prove which version a Mixpanel report used. Query breakdowns have top-value
limits, and identity merging, report configuration and compaction can also
change a report-to-export comparison.

For `raw` or `count`, dates mean local midnights in `--timezone` (default
`Australia/Melbourne`); the end calendar date is included. ISO instants
such as `2026-12-07T13:00:00.000Z` need an explicit offset and use an exclusive
end. The CLI requests covering UTC dates and cuts the result to `[start, end)`.
`--by-day` bins from the same IANA timezone, including 23- and 25-hour days.
The repo's [previous Raw Export probe](../../../../ink-display/board/sources/mpapi.py)
observed UTC date buckets for this project. If a different project uses legacy
export date buckets, set `--export-date-zone` to that project zone and verify
the epoch timestamp contract before relying on the result. Ranges touching
today are partial.

Check the exit status before using a Raw stream. A failed or truncated response
may have emitted partial JSONL. There is no automatic retry, range stitching or
client-side result limit. Rows with unknown event time are kept with a stderr
notice because they cannot be placed inside or outside the exact window.
For `count --by-day` these use a null day. For long windows, prefer streaming
`raw`; four-key counts and audits hold comparison data in memory.

[Raw Export API](https://docs.mixpanel.com/reference/raw-event-export) ·
[Segmentation Query API](https://docs.mixpanel.com/reference/segmentation-query) ·
[Filter expressions](https://docs.mixpanel.com/reference/segmentation-expressions)
