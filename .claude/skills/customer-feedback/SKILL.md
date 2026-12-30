---
name: customer-feedback
description: Find and reconcile explicit customer feedback across Marketplace cancellation reasons, Mixpanel satisfaction submissions, in-product D1 feature/problem reports, in-product Fullscreen recovery requests and support conversations. Use for recent feedback, unmet needs, feature requests, trial or churn investigations and product research. Keeps user opinions separate from behavioural evidence and preserves source coverage.
---

# Customer feedback

Read [shared evidence and source rules](../customer-data/evidence.md). Scope by site/product, date window and question. Seven complete days is only a shortcut for "recent"; use the requested 30/90-day period or incident window for research. This is a read-only investigation, not permission to contact customers.

## Run to completion — do not stop to ask

**Default scope.** When the invocation gives no site, product, window or question, run immediately with: all products, the last seven complete days (state the dates and timezone in the report), question = "what explicit feedback arrived". Do not ask for scope; a missing argument is not a blocker. Ask only when the request is contradictory or the scope cannot be defaulted.

**Completeness gate.** All five sources in the table below must be queried before the report is written. Every source ends in `ok`, `empty`, `failed` or `unavailable`. `not_queried` is allowed only after a real attempt was blocked (credential rejected, endpoint error after one retry); name the blocker. "I stopped to check with you" and "ran out of steps" are not blockers.

**Paginate to the end.** A live Gmail search, JSM search or any paged list counts as queried only after the last page is read (no `nextPageToken`). A first page is `partial`, and `partial` is not a final state. A source read from the snapshot counts as queried once every candidate in the plan has been read by id.

**No mid-run options.** Every source here is read-only and needs no approval. Do not offer numbered choices, ask "should I query X", or hand back an interim report before the gate is met. Present options only after the full report, and only for real follow-up decisions.

**Self-check before Return.** Walk the Sources table row by row and confirm each row's status, record count and window. Gmail and the JSM ZEN queue are two separate checks inside the last row; confirm both. For Fullscreen recovery, confirm the request count and that each listed request has its `status` result and age. If any row or check is `not_queried` or `partial`, go back and finish it.

## Snapshot first (Marketplace, JSM, Gmail)

The Worker `conf-followup-collector` writes a daily snapshot (22:15 UTC) of three sources into D1 `conf-followup-ops` ([tables](../../../workers/followup-collector/README.md#feedback-snapshot-slice-1)). Start every run with the plan script; it reads the snapshot and decides per source:

```bash
node .claude/skills/customer-feedback/scripts/snapshot.mjs plan --from 2026-11-30 --to 2026-12-06 --tz Australia/Melbourne
```

`--from`/`--to` are inclusive local dates; leave both out for the last seven complete days. Output is JSON: the window as UTC instants and, per source, `mode` (`snapshot` or `live`), `live_reasons`, the latest `source_status` row and `candidates`.

**Reading D1.** The script reads `conf-followup-ops` with the long-lived Cloudflare **D1 Read** token that the `conf-app` skill's `d1_query.sh` already uses: `~/.config/zenuml/d1-readonly.json` (`api_token`, `account_id`; its `database_id` is ignored), another file named by `CONF_APP_D1_READONLY_CONFIG`, or the pair `CONF_APP_D1_API_TOKEN` + `CONF_APP_D1_ACCOUNT_ID`. No login is needed. Only when no token is configured does it try `wrangler d1 execute --remote`. If the read fails, the plan says `snapshot unreadable: <reason>` and sends every source live; an HTTP 401/403 means the token or its account scope needs checking. As a last resort, run the two statements from `snapshot.mjs sql` through any read-only route and pass the results with `plan --rows <file>` (`{"status": [...], "items": [...]}`, kept in the scratchpad because it holds customer text).

The script sends a source `live` when its latest run is not `ok`/`empty` and complete, is older than 26 hours, ran before the window ended, or did not cover the window's start. It also sends Gmail live for windows that start before Gmail change tracking (`GMAIL_TRACKED_SINCE` in the script). For a `live` source, query it as the Sources table says and write `live (reason)` in the coverage line.

| Source | In `snapshot` mode | What still needs judgement |
|---|---|---|
| Marketplace | Use `candidates` as they are: `text` is the customer's message, with `reason`/`reason_key` beside it | `boundary_date: true`: the export gives a date with no time zone, so the record may be outside a local window. Say so; do not drop it silently |
| JSM ZEN | Read each candidate key from Jira (`support-queue` skill) for summary, reporter and comments. Keep it if it was created in the window or has activity in the window | A key listed only because of a later update may have no activity in the window: drop it after reading |
| Gmail support | Read each candidate thread by id (Gmail `get_thread`). Keep it if a message falls in the window | Candidates include threads with only a label change; drop those after reading. Thread ids belong to the mailbox the Worker reads: if the reader's Gmail is another mailbox and an id is not found, query Gmail live and say why |

Mixpanel CSAT, D1 `FeedbackReport`, D1 CSAT conversations and Fullscreen recovery are not in the snapshot: always query them live.

**Gmail MCP paging.** `search_threads` may return exactly `pageSize` threads with no next-page token although more match (2026-12-07: 10 of 25, 50 of 78). A live Gmail search counts as complete only when every date slice returns fewer threads than `pageSize`; split the window by day until it does, and de-duplicate thread ids.

## Sources

| Source | What to retrieve | Boundary |
|---|---|---|
| Marketplace | Cancellation/unsubscribe reason, customer free text, product/subscription and feedback date | State change alone has no customer explanation; cancellation is not necessarily uninstall |
| Mixpanel | Actual satisfaction submission, option/score/text and identity fields supported by current event catalog | Opens/clicks/errors describe behaviour, not an expressed opinion; submission workflow is not another feedback item |
| D1 in-product feedback | Feature requests, problems, description, entry surface, product/site/user context, report reference and optional attachments | Not limited to satisfaction; verify table, deployment and coverage before querying |
| Fullscreen recovery requests (Lite) | Pending requests: `node scripts/fullscreen-recovery-support.mjs list`, then `status --id <uuid>` per request ([runbook](../../../docs/ops/fullscreen-recovery.md)). Report request id, site (map `cloudId` through the Marketplace snapshot), age from `createdAt`, scenarios and mail state | `list` returns only requests with no recorded support outcome. The grant is automatic: it starts at the first successful save (edit) or Fullscreen view after the request, never by our approval. `activatedAt: null` means the customer has not used it yet: report it as waiting on the customer, never as owed a reply or as needing an owner decision. An activated request with no "active until" mail is owed one: report its age. Needs `FULLSCREEN_RECOVERY_API_URL` (production `https://conf-lite.zenuml.com`) and `FULLSCREEN_RECOVERY_OPERATOR_TOKEN` (one secret from the backend's `FULLSCREEN_RECOVERY_SUPPORT_TOKENS`); missing locally (CLI prints `Invalid FULLSCREEN_RECOVERY_API_URL` or `FULLSCREEN_RECOVERY_OPERATOR_TOKEN is required`) or `Backend status 503` = `unavailable`, `Backend status 401` = `failed`, `{"cases":[]}` = `empty`, 50 rows = `ok (at list cap)`: the list has no next page, so say newer requests may be missing. Decrypted email and note stay private. `mail` state lists only mail the CLI sent; follow-ups are sent from Gmail. Before reporting a request as unanswered, search the support Gmail for the requester's address from `status`. Do this only for activated requests that look unanswered, once per unique address (many requests share one requester): one `messages list` with `q: "to:<addr> OR from:<addr>" newer_than:30d`, then `messages get` with `format: metadata` and only `Subject`/`From`/`Date`. Never fetch whole threads per request; that took 20 of 30 minutes on 2026-12-09 |
| Gmail/support tickets | Relevant messages, actual sender, quoted need, replies, resolution and promises. Check both the support mailbox and the JSM ZEN queue (`support-queue` skill, local agent token): by candidate ids in `snapshot` mode, else every result page | Prior agent summaries are search clues; read the original thread before claiming current outcome |

## D1 capability check

Inspect current schema/migrations and deployed query access first. `FeedbackReport` work existing only in another checkout is not proof of production support. Use the configured read-only D1 query route and inspect table columns before selecting; do not invent column names or treat a missing table/failed query as no feedback. Record screenshot retention separately from report retention, and do not download or expose attachments unless needed for the investigation. Existing CSAT and feature feedback are distinct entry points.

Comments are saved in D1 also for a product whose `csat-conversation:<product>` switch is off; a reply to one is not shown in the product until the switch is on. Use this bounded query with the read-only D1 route to list open CSAT conversations that need a team reply. The `CSF-…` reference identifies the conversation. Keep comment text and optional email in private support records.

```sql
SELECT c.reference, COALESCE(a.clientDomain, c.cloudId) AS site, c.product, c.score,
       m.body AS text, c.email, c.updatedAt
FROM CsatConversation c
LEFT JOIN AtlassianInstance a ON a.cloudId = c.cloudId
JOIN CsatMessage m ON m.id = (
  SELECT id FROM CsatMessage WHERE conversationId = c.id ORDER BY id DESC LIMIT 1
)
WHERE c.status = 'open' AND m.author = 'user' AND c.updatedAt >= datetime('now', '-90 days')
ORDER BY c.updatedAt
LIMIT 100;
```

To reply, use an operator Cloudflare API token with D1 Write permission in `CLOUDFLARE_API_TOKEN` and its account in `CLOUDFLARE_ACCOUNT_ID`. Put the reviewed reply in a private text file and run:

```sh
node scripts/csat-support-reply.mjs production CSF-0123456789AB /path/to/reply.txt
```

Use `staging` for synthetic verification. The command prints a send-attempt ID before writing. If the result is uncertain, append that same ID to the command to retry. Omit the ID for a new send, including when the text is identical. A team message updates the conversation and starts a new three-impression reminder. If the user supplied an email, the command prints a draft for the owner. The command does not send mail.

## Gather and reconcile

1. Resolve the site and product from verified identifiers. Keep contact role uncertain where evidence is missing.
2. Retrieve original feedback records within the chosen window and the surrounding thread or behavioural window necessary to interpret them. Use existing `marketplace`, `mixpanel`, `conf-app` and conversation tools for access rather than new credentials or duplicate exports.
3. Preserve the user's words in a clearly labelled field; separately classify feature request, bug, unmet need, usability, satisfaction, procurement or other. Put interpretation in a different field.
4. Link records only using a verified shared report/message reference. Same user/site/time is at most a suspected association. A D1 report plus a Mixpanel submit-success with no shared reference stays one explicit report and one possibly related process event; do not count the latter as a second opinion or silently merge it.
5. Behaviour can suggest what to ask, not why a customer cancelled. For example, successful PNG download and failed email export are different actions; neither proves the reason for an unmet-needs response.

## Handled items

Before writing the report, read `private/operations/customer-feedback-handled.json`. Leave out every record whose source ID is listed there, and say in one line how many were left out. A message, comment or report on the same thread or ticket that is newer than its `handled_at` is reported again. Gather sources as usual: the ledger filters the report and does not replace any query. When the owner says items are handled, add them to the ledger. For a Fullscreen request, also record its `supportOutcome` through the support CLI (`outcome`, dry run first), so that `list` stops returning it.

## Return

Return the shared signal fields plus feedback category, original-text reference, resolution/reply evidence, and relationship to other records (`verified`, `suspected`, `unrelated`). Separate explicit feedback totals from behaviour/process events. Include per-source freshness (`snapshot <checked_at>` or `live (reason)`) and successful-empty / failed / unavailable / not-queried coverage. Do not summarise missing sources as "no feedback".

Use `customer-followup` when the user also wants prioritisation, communication or a tracker update; the same evidence should be reused without re-querying unchanged sources.
