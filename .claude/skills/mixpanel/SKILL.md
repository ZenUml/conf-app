---
name: mixpanel
description: Query Mixpanel project 3373228 from a report or a headless read-only CLI. Use for event names, filters, breakdowns, Raw Export row reconciliation, four-key deduplication, Keychain auth, session replay, and conf-app event semantics. For churn, retention, growth, or D1 analysis use the conf-app skill instead.
---

# Mixpanel (conf-app)

Canonical, pinned facts for querying Mixpanel for the ZenUML Confluence add-on. The point of this skill is **don't re-verify these** — they're settled (most are immutable history). For analysis/investigation (churn, retention, growth, cross-source D1 joins) use the **conf-app** skill, which delegates Mixpanel mechanics here.

## Event names and property names — ask the code, never this file

Names change; a prose list drifts. `scripts/mp_schema.py` derives every answer from the repo at call time and is the authority. **Run it before you put an event name or property into a query, a report, or a dashboard.**

```bash
S=.claude/skills/mixpanel/scripts/mp_schema.py
python3 $S doctor                          # is the working tree behind origin/main?
python3 $S event macro_viewed              # auto-enriched props + props from this event's emit sites
python3 $S check confluence_space          # declaration, doc comment, auto-enriched?, emit sites
python3 $S verify macro_viewed <property>  # LIVE fleet-wide: is it actually populated?
python3 $S events paywall                  # valid event names matching a pattern
python3 $S props space                     # declared properties matching a pattern
```

Sources it parses: `catalog.ts` (`AnalyticsEventName` union) for event names, `types.ts` (`AnalyticsProperties`) for the property vocabulary, the `enriched` literal in `trackAnalyticsEvent.ts` for what rides every event, and the tracker call sites for what rides a specific event. Add `--ref origin/main` when the working tree is behind — `doctor` tells you.

**Two traps it exists to stop** (both hit on 2026-08-11, building a per-tenant Usage board):

1. **A declared property is not a property of every event.** `space_key` is declared in `types.ts`, but it belongs to the Cloudflare backend's macro-count snapshot events. On `macro_viewed` it is 100% undefined — 81,878 of 81,878 events in a 7-day fleet-wide check. The space dimension on frontend events is **`confluence_space`**, which the tracker auto-injects (`trackAnalyticsEvent.ts`: `callerProps.confluence_space ?? getSpaceKey() ?? "unknown_space"`).
2. **Never validate a property against one tenant.** A single-tenant distinct count returns `1` for a completely absent property (counting the one value `undefined`) and also `1` for a real property at a one-space tenant. The two are indistinguishable. Fleet-wide they differ by three orders of magnitude. `verify` is fleet-wide by construction and reports the undefined-only case as `VERDICT: UNUSABLE`.

Section comments in `types.ts` are organisational, not authoritative — `confluence_space` sits under "Contextual" yet is auto-injected. `mp_schema.py` reads the runtime object, not the comment.

## Which query path

| Situation | Path |
|---|---|
| **Interactive session** (you, a normal turn) | claude.ai Mixpanel MCP `mcp__claude_ai_Mixpanel__*`. Call **`Get-Business-Context` first** with `project_id=3373228` (it returns the internal-domain list, event semantics, and known traps for free), then `Run-Query` / `Get-Events`. |
| **Headless / scheduled / reproducible** | `scripts/mp_query.py query` for Mixpanel Segmentation totals, `count` for Raw-based splits, `raw` for JSONL reconciliation. All three use a service account: on macOS only `SA_Local_Query` via the noninteractive Keychain, elsewhere `MIXPANEL_SA_USER` + `MIXPANEL_SA_SECRET` from the environment or `.env.mixpanel`. On the Mac run them with `/opt/homebrew/bin/python3`: in the 2026-12-21 scheduled run `/usr/bin/python3` could not read the Keychain (`-25293`). Read the [CLI runbook](references/read-only-cli.md) before first use. |
| Bulk / historical / offline / pre-2026-04 deep dives | the **duckdb-mixpanel** skill (local Parquet), not this. |
| ~~`mcp__mixpanel__Run-Query`~~ (the older MCP) | **Deprecated.** `growth` still uses it; migrate to the claude.ai MCP. |

### Raw rows, four-key counts and report totals

- Raw Export returns top-level `event` and `properties.distinct_id`. For server-side
  segmentation expressions, use the query aliases `properties["$event_name"]` and
  `properties["$distinct_id"]`, not those names as JSONL keys. Prefer `--event` for event
  selection. For `px_usage`, the producer sends `installId` as `distinct_id`, not as a
  separate property.
- `raw` requests `time_in_ms=true` and streams the original JSONL. `count --basis rows`
  counts those rows. Raw local date windows default to `Australia/Melbourne`; calendar
  midnights use the date's actual UTC offset. `query` uses the Mixpanel project's report
  calendar and is not a Raw Export count.
- Mixpanel report deduplication matches **event name + distinct ID + exact timestamp +
  `$insert_id`** and usually shows the most recently ingested version. Backend compaction
  can match the same event name, distinct ID and insert ID on the **same calendar day**
  even when timestamps differ. It is asynchronous and not guaranteed. Raw Export bypasses
  query-time deduplication, but is not a historical ledger of rows removed by compaction.
  [Mixpanel event deduplication](https://docs.mixpanel.com/reference/event-deduplication).
- `count --basis four-key` is a local reconciliation, not UI parity. Never collapse on
  insert ID alone or delete rows with an incomplete key. A complete key with conflicting
  versions uses the newest unique documented API receipt timestamp where all variants
  have it. Missing or tied receipt evidence must not be settled by response order or processing
  time. The CLI counts the key once and labels disagreeing dimensions unresolved.
  Use the [reconciliation procedure and audit evidence](references/raw-export-audit.md)
  when comparing filtered and unfiltered exports or investigating repeats and late arrivals.

## Saved reports and custom events: what the MCP does not give you

```bash
python3 .claude/skills/mixpanel/scripts/mp_saved.py report 94360308       # stored query of a saved report
python3 .claude/skills/mixpanel/scripts/mp_saved.py custom-events insert  # id | name | member events
```

`Get-Report` returns a saved report's metadata and results, never its query. Before you add a
report to a board, read a sibling's definition with `report` and mirror its filters, conversion
window and date range. Read-only; it still uses the legacy JQL runner's credential helpers,
not the credential rule of the read-only subcommands.

**A funnel step takes one event.** The funnel schema says no all-events value is accepted there
(read from the schema, not tested). For "A, then any of X, Y, Z", make X, Y and Z one Mixpanel
custom event and use that as the step.

- `Run-Query` accepts a custom event as `eventName` in the form `$custom_event:<id>`. Checked
  2026-12-02 in a funnel step (`$custom_event:2080381`) and in an Insights metric
  (`$custom_event:1768492` returned 120,504, the same as its one live member event). The custom
  event's name also resolved in Insights; the by-name form is untested in a funnel.
- No MCP tool creates a custom event. Create it in the UI: Lexicon > Custom Events > Create Custom
  Event. Use the **mixpanel-agent-browser** skill. When its profile is signed out, the Claude in
  Chrome extension in the signed-in Chrome does the same clicks.
- The create dialog says "This will be private until you share with others". Before a report on a
  shared board uses the custom event, open its share dialog and set "Give access to everyone in
  the project" to Viewer.
- An unrecognised event name returns zeros, not an error, so a number alone does not prove that
  the step resolved. Check the bound: the union step's unique count is at least the largest
  member's and at most the sum of the members', and step 1 equals a sibling funnel's step 1.

Worked case (2026-12-02): `insert_hint_any_action` (id 2080381) is `insert_hint_tab_changed` OR
`insert_hint_replayed` OR `insert_hint_dismissed`. The funnel `insert_hint_shown` to it gave
1,197 to 553, inside the bound 534 to 571.

## Quota: will the month stay under the event allowance

```bash
python3 .claude/skills/mixpanel/scripts/mp_quota.py                                # current project month
python3 .claude/skills/mixpanel/scripts/mp_quota.py --event title_draft_requested  # one event per day, received and count / sample_rate
```

It reads the event names, then daily totals in batches of 100 (Query API, not Insights), and
prints billable events per Australia/Sydney day (names not starting with `$`), the month-end
projection against the 1,000,000 allowance, the overage cost, and the top events of the last 7
complete days. The run rate is split by weekday and weekend and comes from the last `--window`
complete days, so **a projection made right after a volume change still reflects the old rate**:
re-run it one full weekday later. It is an estimate; the exact counter is Settings > Org > Plan
Details & Billing > Data Usage. It buckets by Australia/Sydney day and counts through the Query
API; whether the billing period boundary and deduplication match is not verified, so only Data
Usage decides whether the allowance is exceeded. Policy and the replay cap: `docs/ops/mixpanel-quota-check.md`.

Limits: event names cover only the last 31 days, so `--month` for an older month is refused. A
names list that reaches 10,000, or any failed or incomplete batch, fails the whole run; no total
comes from part of the data. A run is about 1 + names/100 requests (limits: 60 a minute, 200 an
hour). `--event` also reads that one event from Raw Export, deduplicated. Credentials follow the
[read-only CLI](references/read-only-cli.md).

When one event dominates the top list, check whether it fires on a user action or on every
lookup before proposing a mechanism (2026-11-13: `title_draft_requested` was 19% of billable
volume because it fired for every `pending` / `no_diagram` lookup; fixed by per-occurrence
sampling in #1095).

## Immutable facts (don't re-derive)

- **Project:** `3373228` (conf-app + Diagramly + other apps are co-resident — always filter by domain/URL). The claude.ai MCP resolves it via `project_id=3373228`.
- **Tracking starts 2026-04-18.** Any window starting earlier is empty/partial — never trust a 30/90d window blindly; check the earliest event date first.
- **`isForge` / `isLite` are dead** — effectively always `false`, even on events fired from Forge. Filtering `isForge=true` returns ~**zero**. Use **`product_type`** (`lite`/`full`/`diagramly`) for the *variant*. `product_type` does **not** encode Connect-vs-Forge runtime (see below).
- **`client_domain` = bare subdomain**, no `.atlassian.net` (e.g. `example-tenant`). D1's `clientDomain` is the full hostname — convert before joining the two stores.
- **`distinct_id` = `user_account_id`** (the Atlassian account), not tenant / macro / content id — **except when the Forge context had not resolved at send time.** Then it is the literal `unknown_user_account_id`, and `client_domain` is `unknown_atlassian_domain`. Both are shared constants, not per-user values, so **never count `unique` on an event that carries them** — every affected user collapses into one. Measured 30d to 2026-07-26 (178 event names, 969,584 events): fleet-wide loss is only **0.06%**, because every high-volume event fires after resolution (`macro_viewed`: 14 of 315,133). The loss is concentrated in early-boot events — `ai_aide_route_accessed` **100%**, `renderer_prefetch_started/completed` **35–37%**, `legacy_content_property_load_failed` **30%**, `cohorts_refresh_failed` 17%, `initializeContext` 100% (unavoidable — it fires *during* init). Re-measure with `.groupBy(['name', e => e.distinct_id === 'unknown_user_account_id' ? 'NO_USER' : 'ok'], mixpanel.reducer.count())`.
  - **Current implementation (checked in code 2026-09-12):** the tracker contains anonymous identity handling and the account SWR cache. The preceding July measurements describe a historical window. Unresolved events can have generated anonymous distinct IDs, so excluding only the old literal does not exclude all anonymous events. For known-account counts use a verified `user_account_id`, excluding missing/placeholders; measure coverage in the actual window. Code presence does not establish every event or historical deployment date.
- **Two more `unknown_*` traps when reading breakdowns:** `$mp_session_record` (Mixpanel's own session-replay event, ~372k/30d) carries **no** `client_domain` at all and will dominate any all-events domain breakdown. And project 3373228 is shared — a long tail of 100%-no-domain events (`home_page_viewed`, `signup_started`, `user_registered`, `otp_*`, `diagram_generated`, `brand_saved`, `pass_issued`…) belongs to **other products** (diagramly.ai, membership-card), not to conf-app. Excluding both, real domain loss is ~0.2%, not the 38.5% a naive breakdown shows.
- **`event_category` casing flipped:** `openapi` (pre-Nov 2025) → `OpenAPI` (post). Sum both.

## The 2026-04 event rename (evidence-verified)

Both names coexist **only in April 2026**; fully switched by May. **Window ≤ April 2026 → query both; May onward → current only.**

| Current (what the app emits — `catalog.ts`) | Legacy (pre-rename) |
|---|---|
| `macro_viewed` | `view_macro` |
| `macro_create_succeeded` | `create_macro_end` |
| `macro_save_succeeded` | `edit_macro_end` |

Other events were renamed in the same wave; **`src/utils/analytics/catalog.ts` is authoritative** for current names — read it, don't trust a stale copy here.

## The 2026-08-18 `macro_edit_opened` → `macro_edit_started` rename (evidence-verified)

`macro_edit_opened` was replaced by **`macro_edit_started`** on 2026-08-18 (per
`docs/analytics/events-catalog.md`; the old name is in no code and never was in `catalog.ts`
git history). Weekly totals, fleet-wide: old name 873 in the week of 2026-08-17 then **0**
from 2026-08-24; new name 435 that same crossover week, then ~2,000/week. **Sum both for any
window touching 2026-08-17..23; use only the new name after that.**

The trap this records (hit 2026-09-11): the "Edit Macro Completion" funnel (report
`89660488`, board `11129697`) still had `macro_edit_opened` as step 1, so its 30-day view
silently decayed towards a zero-entry funnel. It was re-pointed to `macro_edit_started` in
place (Update-Dashboard cell update keeps the bookmark id). Rebuilt 30d totals funnel:
4,761 → 4,419 (**93%**). Any saved report that still names `macro_edit_opened` reads flat, not
broken — check the step names before proposing a product mechanism.

Two more facts from the same investigation. **The default 7-day conversion window hides the
loss:** with totals counting, a user who reopens and saves days later converts the stale entry.
Customers-only, 1-hour window, 30d to 2026-09-11: 3,866 → 3,209 (**83%**); graph **64%**, openapi
**67%**, plantuml 86%, mermaid 87%, sequence 92%. Internal domains convert at 100% and, on graph,
outnumber customer edits ~2:1, so an unfiltered graph funnel is mostly E2E traffic. And **the
drop-off had no explaining event**: `macro_edit_cancelled` fired 0 times in the 12 weeks to
2026-09-11 (it was reachable only from a discard dialog behind a removed exit button), while
`paywall_blocked_edit` accounts for ~7% of Lite customer edit sessions. From the build carrying
`src/utils/analytics/editorCloseOutcome.ts`, `macro_edit_cancelled` / `macro_create_cancelled`
fire on the Atlassian modal X (`close_source`, `had_changes`, `editor_open_duration_ms`); before
it, treat the event as absent, not as zero cancellations.

## The 2026-09 AI-title event rename

`ai_generation_requested` / `ai_generation_succeeded` / `ai_generation_failed` were renamed to
**`ai_title_generation_requested` / `_succeeded` / `_failed`** (commit on branch
`chore/ai-title-generation-event-rename`, 2026-09-08). They are the AI **title** generator in
`src/composables/useAutoTitle.ts`; `generation_source='init'` (automatic on editor open) is 97% of
volume, so a count of these events is not a count of users asking for AI. Query both names across
the release date; the old names are emitted by no code after it. Seven saved Insights/Flows reports
(ids 90438085, 90450988, 90438088, 90486806, 90438092, 90438089, 90486745) still reference the old
names and go flat after the release until re-pointed.

## The 2026-09 architecture-tokens rename (evidence-verified)

`related_diagrams_shown` was renamed to **`related_token_indicators_shown`** in commit
`5e37f953` (2026-08-29), first shipped to Lite production in `v2026.09.012159-lite`
(published 2026-09-02 00:32Z). The old name is **not in `catalog.ts` and is emitted by no
code** — a search of the current tree returns nothing outside historical data.

Measured crossover, both names, fleet-wide:

| date | `related_diagrams_shown` | `related_token_indicators_shown` |
|---|---|---|
| 2026-08-31 | 47 | 0 |
| 2026-09-01 | 37 | 30 |
| 2026-09-02 | 6 | 236 |

**Sum the two for any window touching 2026-09-01/02, and use only the new name after that.**
The residual old-name events are browsers still running a pre-release build, not a second
kind of event.

The trap this records (hit 2026-09-02): the two were read as two *steps* of one funnel —
"N indicator renders produced 6 panel expansions" — when they are one step under two names.
That inverted a per-tenant comparison as well, because a tenant on the older build reports
all of its renders under the old name. Any claim that one tenant "shows the feature more"
than another has to control for which build each was running.

## The 2026-09-07 `ai_repair_button_shown` semantics break (evidence-verified)

The event name and its properties are unchanged, so nothing in a query errors — the meaning
changed underneath. **Do not compare counts across 2026-09-07.**

| | Before | After |
|---|---|---|
| Gate | bare `!!store.state.error` | error unchanged for `AI_REPAIR_ARM_DELAY_MS` (`src/components/aiRepairArming.ts`) |
| Fires once per | typing pause on invalid syntax | sustained pause (~3s, arm delay + the editor's 1s validation debounce) |
| Reads as | "a validation pass found an error" | "the author stopped typing and sat on a syntax error" |

`Editor.vue` clears the store error on **every keystroke** and the debounced validator restores it
a second later, so the old gate toggled false→true once per pause. Measured on one real editing
session (2026-09-07, one Lite tenant): **6 events in 21 seconds** and **5 in 26 seconds** — one
person typing, not eleven exposures. After the change, a three-burst input with 1.3s gaps produced
**zero** events where the old gate would have produced three, then exactly **one** once typing
stopped.

Shipped in commit `b1c6d8a9`, published to production **2026-09-07**: `v2026.09.071216-diagramly`
(12:37Z) and `v2026.09.071222-lite` (12:44Z). Full and AsyncAPI were not released with it, so those
variants keep the old semantics until their own release — **segment by `product_type` and
`app_version` before comparing anything that spans this date.**

Two further traps when reading this event:

- **It is not fleet-wide.** The AI Repair entry point is Forge-flag gated per app, and the flag is
  targeted, not global. Across 2026-09-01..07 the event came only from `lite-stg` and a single
  customer tenant — our own `zenuml` production site emitted **zero**, before and after the release.
  A zero for a given domain means the flag is off there, not that the feature broke.
- **An impression is not an attempt.** `ai_repair_button_shown` says the CTA rendered;
  `ai_repair_requested` says someone clicked it. Post-change the two are much closer in meaning
  than they were, which will look like a conversion-rate jump that is entirely definitional.

## Session replay: what a replay can and cannot show

- **The MCP (`Get-User-Replays-Data`) returns a DOM-interaction transcript** (Navigated / Scrolled /
  Clicked / Focused / Set input, with epoch timestamps) plus the analytics events in the replay. It
  does **not** return console output or network requests; those are only in the replay player UI
  (mixpanel-agent-browser skill, needs the persistent Mixpanel profile — absent in the remote agent
  container, which also has no Mixpanel UI credentials).
- **Console** has been recorded since the SDK's `record_console` default (kept explicit since
  2026-09-11). **Network** telemetry exists only in `mixpanel-browser` >= 2.76.0; this repo shipped
  2.73.0 until the 2026-09-11 bump to 2.83.0 with `record_network: true`, so **every replay recorded
  before that release has an empty Network tab** — that is missing capture, not "no requests". The
  plugin records URL, method, status and timing only (no headers or bodies by default).
- Replay coverage of authoring is partial: over 14d to 2026-09-11, `macro_edit_started` split
  `returned` 2,060 / `skipped_sampled` 624 / undefined 409 on `session_replay_start_call_outcome`,
  so ~1 in 5 edit sessions has no replay to inspect.

## Event sampling — a raw count is NOT the volume

**Since 2026-08-26 (`e572eb7b`, quota reduction) some events emit only a fraction of the
time.** A sampled event is stamped with **`sample_rate`**, and the true volume is
`count / sample_rate`. `src/utils/analytics/eventSampling.ts` is the single source of truth;
`src/lib/exportSampling.js` holds the backend export rates. Read them, do not trust this copy.

| Event | Rate | Multiply a raw count by |
|---|---|---|
| `diagram_attribution_shown` | 0.05 | 20 |
| `macro_export_requested`, `macro_export_succeeded` | 0.05 | 20 |
| `macro_export_failed` | 0.1 | 10 |
| `click`, `convert_to_png`, `upload_attachment`, `attachment_upload_*`, `sync_custom_content`, `update_custom_content`, `report_macro_metrics`, `duplication_detect`, `close_guard_rejected`, `space_admin_active` | 0.1 | 10 |
| `app_first_seen`, `renderer_prefetch_started`, `renderer_prefetch_completed` | **0** | never emitted — a zero count is not a zero event |

Everything else is unsampled (rate 1). **Every `diagram_audience_registration_*` event is
unsampled**, which is exactly why mixing them with a sampled event in one ratio breaks.

**`macro_viewed` is sampled per occurrence, not per name (from the 2026-11 release carrying
`src/utils/analytics/macroViewOfDay.ts`).** The first render of a macro on a surface per browser per
UTC day is sent with `view_of_day: "first"` and no `sample_rate`; later renders that day are sent at
10% with `view_of_day: "repeat"` and `sample_rate: 0.1` (1% and `sample_rate: 0.01` from the PR #1410 release;
December 2026 cohort span in docs/analytics/events-catalog.md). Before that release (and from any browser
without storage) the event has no `view_of_day` and is unsampled. So:
- **Total renders**: `sum(1 / (sample_rate || 1))`, never a raw count, across the release date.
- **Distinct viewers, macros, tenants**: count as before. Every first view is present.
- **Daily readership with no extrapolation**: filter `view_of_day = "first"`. One per user x macro x
  surface x day.
- **Ratios against `macro_viewed`** (attribution, related-diagram and other per-view denominators):
  extrapolate `macro_viewed` first, or ratio against `view_of_day = "first"` and say so.

**`title_draft_requested` is sampled per occurrence too** (from the release carrying
`TITLE_DRAFT_LOOKUP_MISS_SAMPLE_RATE`): `title_draft_status = "ready"` is sent at 100%;
`pending` and `no_diagram` at 10% with `sample_rate: 0.1`. Count lookups as
`sum(1 / (sample_rate || 1))`; the `ready` count and everything after the flag
(`title_draft_flag_shown` onward) are exact.

**Extrapolate inside the query, never after it**, because a window that spans 2026-08-26 mixes
unsampled and sampled events of the same name:

```js
.groupBy([...], mixpanel.reducer.numeric_summary(
  function (e) { return 1 / (Number(e.properties.sample_rate) || 1); }))
// read `.sum` as the true count; `.count` is the raw event count
```

**The trap this records (hit 2026-09-02).** `diagram_attribution_shown` on Lite fell from
8,338/day to ~500/day on 2026-08-27 while the unsampled registration event rose. Read raw, that
looks like a 16x regression with a clear break date, and it was reported as a defect with a
proposed mechanism. It was the 20x sampling factor and nothing else. The same omission understated
an audience funnel: raw 41,887 shown against 4,482 registered reads as 10.7%; extrapolated, 58,740
against 4,482 is **7.6%**.

Two rules follow. A sudden step change in one event's volume — check `eventSampling.ts` and the
release that carried it **before** proposing any mechanism. And a ratio between two events is only
valid when both carry the same rate; otherwise extrapolate both first.

## Analytics bootstrap timing (#707)

Every frontend event carries the per-iframe `analytics_init_ms` super-property:
monotonic milliseconds from the first retained track call to Mixpanel init
completion, including the replay-config wait. Later events reuse that value;
it excludes enrichment and event delivery. Use its distribution to tune the
3,000 ms replay-config timeout.

`session_replay_source = 'timeout'` means replay is off because the flag lookup
did not answer before that deadline. It is distinct from `'off'` (a resolved
off decision, an override, or a thrown lookup). `analytics_init_degraded` fires
once after a timeout with `reason = 'session_replay_config_timeout'` and
`timeout_ms = 3000`. The October 2026 budget override skips the flag lookup,
so the timeout path becomes active on 2026-11-01 UTC for flag-driven iframes.

## Hot events (the ones you actually query)

| Event | Means | Key props / gotcha |
|---|---|---|
| `macro_viewed` | macro rendered on a page | `macro_type`, `client_domain`, `product_type`, `duration_ms`, `cache_state`. All viewers emit it, including graph. `initial_scale_ratio` is present on non-empty inline Mermaid and Draw.io views with a measured first layout (1 = natural size, before user zoom). Graph render tracking was fixed by PR #224 — `ForgeGraphViewer.vue` calls `trackRenderTime('graph', …)` in `renderViewer()`; verified in code 2026-07-18. `macro_type='unknown'` signals failure **only** for sequence/mermaid/plantuml — graph/openapi/embed hardcode it. |
| `macro_create_succeeded` | new macro saved | `macro_type`, `client_domain` |
| `macro_save_succeeded` | existing macro saved | `macro_type`, `client_domain` |
| `macro_save_failed` | save failed | failure fields |
| `paywall_triggered` | Lite paywall shown at editor mount | `action_type` = `page_editor` \| `fullscreen_viewer`. Lite only. |
| `upgrade_modal_shown` | Lite upgrade modal shown | Forge + Lite only |

Full catalog + properties → conf-app `docs/analytics/events-catalog.md` + `src/utils/analytics/catalog.ts`. What an event *really means* (e.g. `customcontent_orphan_observed` ≠ "user saw broken macro") → conf-app skill `references/event-semantics.md`.

## Excluding internal / staging sites

- **MCP / Run-Query / saved reports:** use the computed event property `is_internal_client_domain`, string-encoded as `equals "false"` so saved-report URLs preserve the filter:
  ```json
  {"type":"string", "propertyName":"is_internal_client_domain", "propertyType":"string", "resource":"event", "operator":"equals", "value":"false"}
  ```
  This is the single source of truth for customer-wide Mixpanel reports. Do **not** build one `client_domain` filter per internal site. The superficially similar `is_internal_domain` is not the conf-app classifier: on 2026-08-22 it produced no internal (`true`) bucket, while `is_internal_client_domain` separated 4,055 internal `macro_viewed` events in the same seven-day window.
- **JQL** (computed props unavailable there): before querying, load the customer-specific exclusions from [`private/operations/internal-analytics-domain-exclusions.md`](../../../private/operations/internal-analytics-domain-exclusions.md) and combine them with this public baseline. Keep tenant identifiers in that private reference, never in this skill. Exclude by `contains`/prefix with the baseline:
  ```
  ["zenuml", "whimet", "full-stg", "lite-stg", "lite-dev", "lite-prod", "dia-stg", "asyncapi-stg", "diagramly", "danshuitaihejie"]
  ```
  `"zenuml"` as a contains-match already catches `zenuml-connect` and `zenuml-stg`. `danshuitaihejie` is ruixiang's internal dev site — not a customer. `asyncapi-stg` is the AsyncAPI variant's E2E staging site (analogous to `full-stg`/`lite-stg`/`dia-stg`, one per variant) — missing from earlier versions of this list; confirmed 2026-07-16 it was leaking into a new-tenant JQL query (`asyncapi-stg` showed up as a "new customer" with 202 core events). This **supersedes the old `["zenuml","zenuml-stg","dia-stg"]`**, which under-excluded. `lite-prod` (Lite production-environment internal site) added 2026-08-24, in both this baseline and the `is_internal_client_domain` custom property (id `5870902`). `d4c-forge` (internal Forge dev site) and `danshuitaihejie` added to the custom property 2026-11-30; it was counted as a customer before.

  **The two lists are not identical — check both when adding a domain.** As of 2026-08-24 the custom property carries `async-prd` (absent from this JQL baseline) and the JQL baseline carries `danshuitaihejie` (absent from the custom property). Neither gap has been closed; a domain added to one does not propagate to the other.

## Forge vs Connect runtime

There is **no reliable runtime boolean** (`isForge` is dead). To split:
- **By date:** the Connect→Forge migration was ~2026-04-23; after it, production is ~all Forge. The Full app has been Forge-only in prod since early 2026.
- **By D1 `appId`:** Connect `appId` is a small int (via `AppInstance`); Forge `appId` is a UUID (via `ForgeApp`). See the **conf-app** skill for D1 joins.

## Common mistakes (the re-verification killers)

| Mistake | Reality |
|---|---|
| Filter `isForge=true` / `isLite=true` | Returns ~zero — both dead. `product_type` for variant; date/`appId` for runtime. |
| Per-domain exclusions in MCP reports | They drift. Use the string-encoded `is_internal_client_domain = "false"` filter; only raw JQL needs the canonical/private domain list. |
| `create_macro_end` for May-2026+ data | Renamed → 0. Use `macro_create_succeeded`. |
| `macro_viewed` for pre-April data | Didn't exist yet. Use `view_macro`. April = both. |
| Trust a 30/90d window | Tracking starts 2026-04-18. Check earliest date. |
| Join Mixpanel `client_domain` ↔ D1 `clientDomain` directly | Subdomain vs full hostname. Convert first. |
| `macro_type='unknown'` = failure for graph/openapi/embed | Only valid for sequence/mermaid/plantuml. |
| `space_key` as the space dimension on frontend events | Undefined on `macro_viewed` (0 of 81,878 fleet-wide, 7d). It belongs to backend macro-count snapshot events. Use **`confluence_space`**. Check with `mp_schema.py verify <event> <prop>`. |
| Comparing a raw count across 2026-08-26, or ratioing a sampled event against an unsampled one | `diagram_attribution_shown` is 5%, `macro_export_*` 5–10%, `click` and friends 10%; the audience registration events are 1; `macro_viewed` repeats are 0.1 from the 2026-11 `view_of_day` release, 0.01 from the PR #1410 release. Extrapolate `count / sample_rate` inside the query. See "Event sampling" above. |
| Validating a property against ONE tenant | A distinct count returns 1 both for an absent property (the value `undefined`) and for a real property at a one-space tenant. Always verify fleet-wide. |
| `BooleanPropertyFilter` in MCP `Run-Query` when the output is a link or saved report | The executed query is correct, but the encoded state is malformed: the shared `report_url` re-runs with the filter flipped to `= true`, and a saved report (bookmark updated via query_id) renders the chip as `True` AND reverts every viewer edit — clicking 30D snaps back to the saved range because the UI cannot re-serialize the filter (hit 2026-07-23 and 2026-08-19, Coles board reports 91672617/91672628). Fix: string-encode boolean filters. For `tab_hidden`, use `{type:"string", propertyType:"string", operator:"equals", value:"false"}`; for customer-wide reports, use the `is_internal_client_domain` filter shown above. It returned the same 76,052-event seven-day population as the native boolean form on 2026-08-22. Results returned inline in the tool response are trustworthy either way. |
| `viewer_load_failed` counts for `svg element not in render tree` across `v2026.09.220157` | Not comparable: that release carried PR #695, after which a hidden Mermaid macro waits instead of failing and emits nothing until `viewer_render_deferred` / `viewer_render_abandoned` / `macro_viewed.layout_wait_ms` (#706) ship. |
| `macro_viewed` `surface='viewer'` = a real page view | On builds before 2026-07-19 (conf-app#368) the native macro-config surface was stamped `viewer` too, so historical viewer volumes include ~3% authoring renders — recognizable as no-`custom_content_id` events near `macro_create_started` by the same user, with inflated `duration_ms` (long-lived editor iframes, tab switches re-firing). Fixed in `ApWrapper2.isDisplayMode()`; segment by `app_version` across the fix. |

## JQL details

For older callers only. `mp_query.py --script/--file` and older tools that import its
auth functions use the service account from the environment or `.env.mixpanel`. This is
not a fallback for scheduled or read-only CLI work. The Project Secret is not supported, and
[Error Radar](../error-radar/SKILL.md) records a JQL 403 for `SA_Local_Query`: use `query`, `count` or `raw`.
Use [the JQL cookbook](references/jql-cookbook.md) to interpret older analyses.

[`scripts/test_jql_dependents.py`](scripts/test_jql_dependents.py) lists every script that
still calls JQL, including `mp_schema.py verify`. CI fails on a new one.
