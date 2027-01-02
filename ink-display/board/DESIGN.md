# reMarkable board

A 1404×1872 grayscale page for the reMarkable 2. The Mac renders it; the tablet pulls it over Wi-Fi.

## Current layout (25 November 2026)

Source: [Conf App Figma, frame 673:3608](https://www.figma.com/design/xyLOTL0IvXNszqFCKCdAp0/Conf-App?node-id=673-3608).
This layout supersedes the historical CUSTOMERS/card descriptions below; those readers and
standalone drawing helpers remain available, not on the screen.

| Screen section | Top | Height | Rows |
|---|---:|---:|---:|
| TOKENS | 0 | 210 | three providers |
| SIGNALS | 210 | 353 | 需要你介入的客户 on the left when actionable or degraded; otherwise FIGMAMCP and DIAGRAMLY both use full-height cells |
| NEW CUSTOMERS | 563 | 330 | funnel rows 52 px apart; up to five latest actual sites in the last 60 Sydney days |
| REVENUE | 893 | 436 | up to ten transactions, two columns of five |
| AWS | 1329 | 403 | up to ten VMs; more than five go into two columns |
| GCP + MIXPANEL | 1732 | 140 | left half: GCP cost summary (2x2 TODAY/YESTERDAY/month/credit, 14-day USD bars); right half: Mixpanel monthly event burn-down |

SIGNALS (4 December 2026) takes the space freed by the GCP server table (GCP servers were removed; its cost
summary stays, drawn by the same `draw_cloud_summary` as AWS) and by the shorter NEW CUSTOMERS. Cells are
`layout.SIGNAL_CELLS` (`name -> x, y, w, h`); a third cell can be added by splitting the right half again.

- 需要你介入的客户 (`sources/waiting.py`, 5 min): the Conf App bot builds schema 2 in
  `~/.local/share/remarkable-board/inbox/customers-waiting.json`. The three-line rows give company, what
  happened and what the owner should do today. Reply ages are counted from when the outstanding reply
  became actionable. Owner commercial choices and due agreed follow-ups have no minimum wait.
  A fresh, complete and empty feed gives the space to the daily charts. The panel stays visible when a
  source is unreadable, facts are unverified or the snapshot is over 26 Melbourne weekday hours old.
  CJK text uses Hiragino Sans GB on macOS.
- FIGMAMCP (`sources/figmamcp.py`, 1 h): daily line of installs with tool calls (Mixpanel raw Export API, `px_usage`,
  `product = figmamcp`, `calls_ok + calls_err > 0`, distinct `distinct_id` = the site-worker installId), last 14
  Melbourne days including today, latest value labelled. Includes internal installs.
- DIAGRAMLY (`sources/diagramly.py`, 15 min): daily bars of signed-in users who generated a diagram (Mixpanel raw Export API,
  `diagram_generated`, `product_type = diagramly-web`, `environment = production`, `user_id` and `diagram_id`
  non-empty; distinct `user_id` per Melbourne day). 14 full days plus today, drawn hollow and labelled `today`.
  Internal accounts are dropped by `user_id`: ids from the local `diagramly-internal.json` (`{"user_ids": [...]}`)
  plus every user id in the sign-up check's log `~/.local/state/diagramly/signup-e2e.log`. With neither file the
  count includes them and the axis says `incl. internal`. The query is a callable
  `query(first_day, last_day, internal_ids) -> {date: count}`.
  A cell whose data has `sample: true` prints SAMPLE in its corner.

The independent CUSTOMERS section and Figma review notes are not displayed. NEW CUSTOMERS keeps the
five original steps, legend and bars for two seven-day Sydney windows, including today in the current window.
Installed counts each site at its earliest qualifying new app install. Commercial counts sites in each cohort
with an active commercial licence in the current Marketplace export. The two cohorts share the same licence
snapshot. Opened and Created count sites with the original `macro_viewed` and `macro_create_succeeded`
events, respectively. Active 3d+ counts sites with any view, successful create or successful save on three
different Sydney calendar days. The previous cohort stops at its own end date. Each latest-site row starts
on the original install observation interval's earliest day, or the displayed Marketplace start date.
The latest site rows keep their five stage squares and can fill from older installations and licence starts.
The token diagonals and observed history remain unchanged. Cloud sections share one renderer,
including TODAY/YESTERDAY/month/credit summary, 14-day chart, SERVER/MACHINE/DISK/STATUS/USD/H
table and source timestamps. Up to five VMs use that one table. Six to ten VMs use two
half-width SERVER/STATUS/USD/H tables, filled left column first, so MACHINE and DISK give way and
running rows stay first, black-highlighted, at the top left. The ceiling is ten rows (`MAX_SERVER_ROWS`
in `layout.py`, `MAX_SERVERS` in `sources/aws.py`); beyond it the footer reads `10 of N VMs`. Missing cost days are null, never manufactured zeroes; absent billing
shows COST DATA UNAVAILABLE rather than a chart.

AWS polls read-only EC2 inventory, EBS sizes and current AZ Spot quotes with profile `amp-runner`
every five minutes. All enabled regions are queried. Only CI runners are listed: instances with a
`conf-ci-pool` or `diagramly-ci-pool` tag key (so `amp-runner` stays off). Running instances sort first
and read `running 3h` (uptime from LaunchTime); stopped ones read `stopped`. The footer states how many
instances are shown. A runner that starts just after a poll shows as running on the next poll, up to
5 minutes later, then on the tablet's next pull. Query failures retain the last good cache and eventually mark
the rail stale. USD/H is a VM price quote, not total cost including disks/network.

| Server | USD/H |
|---|---|
| Spot | current Spot price in its zone (`describe-spot-price-history`, every poll) |
| On-Demand, running or stopped | list price for its type in its region, before discounts, from the public files behind the AWS EC2 pricing page |
| Not Linux, not shared tenancy, or another purchase model | `—` |

The On-Demand files need no credentials (the profile may not call `pricing:GetProducts`). One file of about
60 KB holds every Linux type in a region. It is read once a day for each region that has a server and kept in
`cache/aws-on-demand-<region>.json`, so a new type or region needs no manual step. When a read fails, it is
tried again at the next poll and the last price stays for up to 7 days, then `—`. AWS does not document these
files; the documented offer file (250 to 300 MB for each region) is the reference to check them against.

Private inputs in `~/.local/share/remarkable-board/` (not in Git):

- `aws-billing.json`: aware ISO `checked_at`, `credits: [{name, remaining, total}]` from the AWS
  console. Sum **all** credit types. It is the base of the estimate below and is never shown on its own.
  Missing/undated observations show unknown. No available Cost Explorer access means
  TODAY/YESTERDAY/month/trend remain unknown, not zero.
- `gcp-prices.json`: aware ISO `checked_at`, `rates` with keys `region/machine/provisioning-model`
  (STANDARD/SPOT). Quotes expire after 24 hours.
  This prevents applying On-Demand rates to Spot machines. Quotes are official catalog observations,
  not Figma snapshot values. Missing/expired quotes show unknown.

GCP spend stays on the BigQuery billing export, before credits.

**Credit left is an estimate** (`EST CREDIT LEFT`): a dated console figure less the credits applied since.

| Cloud | Base | Less | Failed read |
|---|---|---|---|
| AWS | `aws-billing.json` | Cost Explorer `RECORD_TYPE=Credit`, from the UTC date of `checked_at` on, plus late postings (below). It shares the hourly daily-cost read (grouped by record type), so it adds no request. | Last estimate, `EST CREDIT STALE` |
| GCP | Kindle-owned `gcp_cost.json` | Billing export `PROMOTION` credits with `export_time` after `read_at` | Last GCP section, side tab `STALE` |

With no successful read for the current base, or when more was applied than the base held, the value is `--`.
The method cannot see a new grant, an expired grant or a console adjustment; take a new console figure
after any of these.

AWS late postings: the previous UTC day may still be incomplete when the console is read (seen on the
26 November 2026 base). The base shows what it counted (total less remaining). When Cost Explorer
shows more for the 90 days before `checked_at`'s date, and the difference is no larger than the last of those
days, the difference is subtracted too. A larger difference means credits the base does not list, and is
ignored; then the estimate can overstate what is left by up to that day's credits.
No Confluence UI is changed, so Storybook/tunnel/staging are not
applicable; validation is Python tests, full-resolution rendering, and the tablet pull/draw path.

```
Mac (launchd, port 8766)                          reMarkable 2
 sources/*.py  -> store (one JSON per section)
 layout.py     -> PNG (Pillow, Inter)
 server.py     GET /r/<token>.png?b=<battery>  <-- pull every 5 min, draw only when the PNG changed
```

## Sections and refresh

| Section | Interval | Source |
|---|---|---|
| tokens | 5 min | `kindle/frame_source.py` (epaper venv) + `kindle/render.parse_frame`; cells 1,2,3 = Claude week, Codex week, Cursor week |
| revenue | 1 h | Marketplace sales transactions export; `vendorAmount` by `saleDate`, refunds negative |
| gcp | 5 min | `gcloud compute instances list` + BigQuery billing export + `~/.local/share/kindle-quota/gcp_cost.json` (credit) |
| customers | 12 h | notes file `~/.local/share/remarkable-board/customers.json` (hand-edited) + Marketplace licence export (seats, product, region/country) |
| mixpanel | 1 h | Mixpanel Query API, read-only: daily event counts of project 3373228 without `$mp_session_record`; also writes `cache/mixpanel-burn.json` |
| fullscreen | 5 min | read-only D1 FullscreenRecoveryRequest + FullscreenRecoveryMailOutbox for private configured cloud UUID |
| credits | 5 min | private local `~/.local/share/remarkable-board/aws-credits.json` snapshot; no AWS live query |
| sites | 1 h | `forge install list --json` (the board’s own pinned CLI in `~/.local/share/remarkable-board/forge-cli`; missing CLI or credentials fail the section with the cause named and keep the last good section) for Lite, Full, Diagramly and AsyncAPI, the four read at the same time (20 to 26 s measured, at most the 60 s CLI timeout, on the one refresh loop; production only; a (site, app) pair is new when absent from every earlier successful read, kept in the private ledger `~/.local/share/remarkable-board/forge-installs.json`; with no ledger yet it is seeded from the forge-installs skill snapshots in `~/.claude/cache/forge-installs`, oldest first; without them the first read is a baseline, so windows before it show dashes and the list reads "SINCE <date>") + Marketplace licence export (install dates, trial and first commercial term events, and active commercial cohort counts). An incomplete Forge read hides the cohort counts while keeping the latest known events. An active commercial licence without a hostname makes the commercial counts unknown for nonempty cohorts. |

Store: `~/.local/share/remarkable-board/cache/<section>.json` = `{"fetched_at": iso, "data": {...}}`.
A failed fetch keeps the last good file. A section older than 3× its interval is stale: its side tab reads
`<LABEL> STALE`.

The board reads the audited historical `~/.local/share/remarkable-board/macro-activity.json` snapshot.
It holds only covered site keys, Sydney dates and original event names, plus its coverage start and observed
cutoff. A separately audited `macro-activity-bridge.json` can extend each product from that cutoff to its
verified rollout boundary. The bridge cannot claim coverage for omitted products or sites.

The hourly sites refresh also reads the first-party [macro dashboard API](../../docs/analytics/macro-dashboard.md).
The production board uses the owner's authorized read-only Keychain helper installed at
`~/.local/share/remarkable-board/bin/macro-dashboard-keychain`. Its `read` output goes only to the board
process and supplies the Bearer header over HTTPS. The board does not follow redirects or read Mixpanel.
It reads Diagramly, Lite and Full from their verified rollout floors. AsyncAPI has no live source. Requests
use UTC half-open slices of at most seven days and follow every cursor. An event read can include receipts
that arrived late, so the refresh revisits the last 48 hours. The board caps requests at 45 days of retention.

The owner's local `macro-feed.json` stores the last successful product snapshots atomically with private
permissions. A failed read, invalid response or incomplete page preserves that product's previous events
and read range. The board reads events only. Request completion and `read_through` describe the read, without
certifying ingestion. Historical, bridge and live evidence is unioned by site, Sydney day and original event
name, so retries, multiple products or overlapping snapshots cannot increase a site's metric twice.

A positive stage remains observable across gaps. An empty successful read can show `Not seen` only inside
the requested window, after rollout, inside retention and with an unbroken read for every product known
for the site through Forge or Marketplace. AsyncAPI, gaps and failures leave an unknown rather than
`Not seen`. A scoped private `macro-feed-gaps.json` can flag known interruptions by product and UTC
`start`/`end` intervals. The original audited snapshot still supplies observations within its own dates.

Observed behavior totals use `≥N` at the existing left number position, with a matching label at the prior
week's gray bar tip. Both totals measure the number of sites demonstrably reaching the step. A bar can use a
compact bound such as `≥1B` for unusually large values. A cohort with no positives shows `Not seen` only when
all its scoped sites were successfully read; otherwise it shows a dash. A known week with no new site shows `0` in every step (status
`exact`): there is no site to observe. For a nonzero observed count, the
current value includes a parenthesized percentage bound against the verified Installed count. Round down
with integer division. When Installed is unavailable, the percentage uses a dash. Large bounds can use a
compact count so the full percentage stays legible in its existing cell. The date legend and right-hand
square shapes stay the same: filled for positive, outlined
for not observed, or outlined with a dash when unknown.

Real customer names never go in the repo: tests and fixtures use fictional names.

## Missing and outdated data

The side tab `STALE` is seen only by someone reading the board, covers only the age of the last successful
read, and is not drawn for a section that was never read. `health.py` checks every section on the screen
from the cache, after each refresh of the server loop (30 s):

| Kind | Meaning |
|---|---|
| missing | the section was never read, or a value the board draws is unknown (credit `--`, unknown install counts, empty daily points, unreadable feed) |
| stale | no successful read for 3× the interval, credit not derived from a current read, AWS cost read over a day old, token sample over 30 minutes old, owner-action feed outdated |

Zero is a value, and `Not seen` after a successful activity read is a result, so neither is a finding.
Today's cost alone is not checked, because billing often has no rows for it yet.

The server writes `~/.local/share/remarkable-board/health.json` (`checked_at`, `ok`, `findings` with
`since`), logs `board health ALERT …` once and `board health RECOVERED …` when it clears, and serves the
file at `GET /r/<token>/health.json`. `python check_health.py` prints the same findings from the cache and
exits 1 when there is one; it works when the server is stopped.

### Notification

Optional. In `~/.local/share/remarkable-board/config.json` set `health_notify_command` to an argv list, then
restart the server (the file is read once at start):

```json
{"health_notify_command": ["/absolute/path/to/your-sender", "--any-option"]}
```

The command runs without a shell, so `~`, variables and pipes are not expanded, and the launchd `PATH` is short:
use absolute paths. It receives one `ALERT section.field: kind, detail` line per finding on stdin and must
exit 0 within 60 s. Its output is discarded. Without the key, nothing is run and no state is kept.

| Rule | Value |
|---|---|
| Sent after the finding was observed without a break for | 30 min |
| Break that starts the 30 min again (Mac asleep, server stopped) | over 10 min; cloud renderer (5-minute cron) over 16 min |
| Same section and field sent again, also after it cleared | not within 24 h |
| Next try after a failed or timed-out run (all findings) | 30 min |
| `tokens.samples` stale, 22:00 to 09:00 local | not sent; the 30 min start at 09:00 |
| Recovery | not sent |

State is in `~/.local/share/remarkable-board/health-notify.json` and survives restarts. No new token sample all
night is normal, so only a gap that is still there after 09:30, or that starts in the day, is sent. A missing
sample time and every other finding count around the clock. `health.json` and the log are the same day and night.
The command is not run while the server is stopped or the Mac is asleep.

On the cloud host there is no server: each `cloud_render.py` run does the same check, writes
`ink-display/.cloud-out/health.json`, keeps `.cloud-out/health-notify.json` and waits for the command before it
exits. The free disk space of the cloud host and of the Mac is drawn under the battery; the Mac's, sent with its sync,
is also watched by `mac_disk.py`
(its own once-per-problem notifications, config.json `mac_disk_notify`). The health check expects a token cell for Claude and Codex, and for Cursor only when the Cursor CLI is logged in.

## Section data (the contract between sources and layout)

```jsonc
// tokens
{"cells": [{"name": "CLAUDE", "percent": "86%", "countdown": "6d 5h", "reset": "Fri 00:00",
            "chart": [null, 50, 49, ...48 values, 0..MAX_LEVEL or null], "max": 50,
            "sampled_at": 1793966500}]}   // 3 cells; sampled_at = epoch of the provider's last good sample, or null
// customers: sorted by seats, largest first; layout shows only the first five in the left column
{"rows": [{"product": "LITE|FULL|BOTH|DIAGRAMLY|ASYNCAPI", "name": "Acme",
           "place": "Americas / US", "seats": "1,010",
           "status": "23d overdue", "note": "Find licence owner, 304 views"}]}
// credits: checked_at is the dashboard observation time, never the local file poll time
{"status": "PENDING", "checked_at": "2026-11-13T07:36:00+11:00",
 "requested_amount": "$10,000", "applied_date": "12 Nov 2026"}
// sites: all five slots; funnel_status distinguishes a lower bound, not observed and unknown
{"funnel": {"now": [7, 3, null, null, 0], "before": [5, 1, 1, null, 0]},
 "funnel_status": {"now": [null, "lower_bound", "unknown", "unknown", null],
                   "before": [null, "lower_bound", "lower_bound", "not_observed", null]},
 "forge_marketplace_only": true,
 "window_labels": ["31 OCT–06 NOV", "24 OCT–30 OCT"],
 "rows": [{"product": "LITE", "name": "acme-site", "place": "Americas / US", "seats": "85",
           "steps": [true, null, null, null, false], "recent": true}]}
// revenue
{"d30": "$2,316", "d90": "$9,494",
 "rows": [{"product": "FULL", "name": "acme", "amount": "$23.20", "date": "8 Nov", "type": "Renewal", "seats": "40 users"}]}  // up to 10, newest first
// gcp
{"today": "$21", "yesterday": "$44", "month_label": "NOV", "month": "$180", "credit": "$1,772", "credit_total": "$2K",
 "daily": [{"day": "24", "cost": 0.01}, ...14 days],
 "servers": [{"name": "ci-c4n48-central", "machine": "c4n-standard-48", "disk": "500 GB",
              "status": "off 11m, spot", "rate": "0.83", "up": false}]}   // up to 5
```

Repos: DIAG = ZenUml/diagramly.ai, CONF = ZenUml/conf-app, CORE = mermaid-js/zenuml-core, WEB = ZenUml/web-sequence.
Product letters: L Lite (`com.zenuml.confluence-addon-lite`), F Full (`com.zenuml.confluence-addon`),
B both, D Diagramly (`gptdock-confluence`), A AsyncAPI (`my-api`).

## Layout

Reference (outside the repo, it shows real names): the approved Figma export and the prototype `page.py`
with the body grid and hard-coded numbers, both in the session scratchpad.

- Font: `board/fonts/Inter.ttf` (variable; `set_variation_by_name("Bold"|"Regular")`). Type: 60 bold (token %),
  44 bold (big numbers), 30 bold (names), 24 bold (PR numbers), 24 regular/bold (body, tabs). Gray = 0x44.
- Draw with Pillow directly. Text is placed by baseline: anchors `ls`, `ms`, `rs`.
- Side tabs: x 0..40, fill 0x22, label white 24 bold rotated -90°, letter spacing 3.
  The sites section's tab reads NEW CUSTOMERS (data key stays `sites`).
- New-customers rows keep the five existing squares. A filled square is a confirmed stage, an outline is
  a known negative and an outline with a dash is unknown. A trial or first commercial term can appear
  before a matching app installation is observed in the Forge ledger. The product badge refers to the
  app for the displayed event, with site-level region and seats from Marketplace. A Lite or Full event shows
  B when the last complete read of each app lists the site. A read is complete when its unique installations equal
  Forge's own count before and after the list; a failed or incomplete read is tried up to three times and then
  keeps the last complete answer. A complete read without the site ends B. When the last refresh did not confirm
  B, the detail line ends with its age, `B as of 13:00`, or `B as of 1 Dec` on a later day. Licences and
  first-seen pairs do not prove a current install.
- Sections (y): header 0..209 (rule at 209), customers 210..686, sites 686..1022, revenue 1022..1490, gcp 1490..1872.
- Header: per provider cell at x0 = 56, 436, 816: name 24 bold top 26; percent 60 bold top 52; countdown 24 top 122;
  reset icon 20×20 at (x0, 158) and reset text 24 at (x0+28, top 154). Chart box x0+170 .. x0+340 (170 wide),
  y 36..152: dotted guides at 100% (y 36) and 50% (y 94), 2 px black dashed diagonal top-left to bottom-right (even use),
  solid baseline y 155, curve 4 px. Dividers x 416, 796 and 1167, y 30..178. Nothing is drawn over a chart.
- Right column x 1178..1364. Battery: outline 56×26 at (1301, 32), tip 5×12 at (1359, 39), fill width = 46 × level/100
  at (1306, 37), so 100% fills the inside of the outline with a 2 px gap on each side.
- Free disk space under the battery (`disks.py`), CLOUD above MAC, value baselines y 124 and 176. Both rows start below
  the y 0..95 "not updating" banner. Label 18 bold left, `NN GB` 26 bold right (22 and 16 when they do not fit, the value smaller still; never cut); 1 GB is
  10^9 bytes. Under the value, baseline +24, 18 bold right (down to 14 to fit): `LOW` or `CRITICAL`, then `STALE HH:MM`
  (`STALE MM-DD` once a day old), or `NO DATA` under `— GB`. Low: 3 px black box around the value; critical: white on
  black. Black and white only. No memory figure.

  | | CLOUD | MAC |
  |---|---|---|
  | Source | `~/.local/share/cloud-capacity/latest.json`: `root_avail_bytes`, `sampled_at` (the host's capacity job; the board takes no sample) | `inbox/mac-disk.json` (the Mac server reads its own disk) |
  | Low / clears | below 20 GB / at 23 GB | below 30 GB / no margin |
  | Critical / clears | below 10 GB / at 12 GB | below 10 GB / no margin |
  | Stale | over 30 minutes old: last value, marked | the same |
  | `NO DATA` | file missing or damaged, a field wrong, or sampled over 5 minutes ahead | the same |

  The cloud level is kept between runs in `.cloud-out/cloud-disk-state.json`; without a readable state the margins start
  over. Neither row is ever filled from the other source. The Mac server draws no CLOUD row.
- Per-provider update time: local HH:MM, 24 bold black (same size as the reset text, bold so it reads on e-ink),
  right-aligned to the chart's right edge (x0+340) on the reset row (baseline 177). Over 30 minutes old:
  "STALE HH:MM", same style; the STALE prefix is the only difference. No sample time: nothing drawn.
  Each provider has its own time because their samples drift apart (Claude can lag minutes behind on 429s).
- Live data varies: never assert on widths. Shorten with "…" to fit; wrap PR titles to 2 lines, then cut.

## Full refresh

The first successful pull after the display starts triggers a full refresh. After that, the tablet
does a full refresh on the first successful pull at least six hours after the last successful full
draw. A manual full refresh restarts that timer. Scheduled refreshes use the normal poll and sleep
schedule.

`touch ~/.local/share/remarkable-board/cache/force-full` on the Mac. The tablet asks `/r/<token>.full` after each good
fetch, gets `1` once, and redraws full on that poll (at most about 5 minutes by day, 1 hour from 00:00 to 06:59).

## AWS credits panel

The CUSTOMERS right column is an independent 620×432 AWS ACTIVATE / CREDITS panel.
The left column keeps the first five customer rows. The credits reader polls the private snapshot
every 300 seconds and preserves `checked_at` exactly. This is not automatic AWS verification.
The input has `status`, ISO `checked_at`, optional `requested_amount` and ISO `applied_date`
(`YYYY-MM-DD`; the source formats the date for display). Missing or invalid data shows UNAVAILABLE
and clears any previous status. A stale local cache is marked CACHE STALE beside the checked time.
PENDING shows affiliation verification, 7–10 business days, and No action required. Amounts
are labelled REQUESTED and do not imply approval; absent amounts or dates are omitted.

## Fullscreen follow-ups

The CUSTOMERS right column now has a compact AWS card above a Fullscreen follow-up list.
AWS keeps its status, requested amount, processing time, no-action notice and original check time.
Configure `~/.local/share/remarkable-board/fullscreen-followups.json` privately:
`{"site":"DEMO","cloud_id":"00000000-0000-4000-8000-000000000001"}`.
The independent `fullscreen` source makes one read-only D1 query every 300 seconds. It selects
request/grant and mail-outbox status fields only; it never reads encrypted contacts or sends mail.
Missing/invalid config or query failures raise so Store retains the last good result and marks
the cache stale after 900 seconds. Successful fetches set `checked_at` to their actual time.

Output: `site`, ISO `checked_at`, `active`, `expired`, `outcomes_recorded`, and `rows`. Each row
has `id` (first eight characters), `space`, local `requested`/`expires` dates, `grant`
(ACTIVE, EXPIRED, PENDING, UNKNOWN), `mail`, local `mail_at`, and `support_outcome`.
The layout shows the latest four requests in chronological order and counts all requests.
TEMP labels describe the recorded temporary grant window, not universal access or proof of use.
Delivered confirms delivery, never reading; accepted means sent with delivery unconfirmed.
Bounced/failed are bold. Draft never means sent. Missing outbox means reply not recorded,
not proof no manual reply exists. Null support outcome means no outcome recorded, not proof
the customer has not replied. An empty successful query says No requests recorded.

## Bottom row: GCP and Mixpanel event burn-down (4 December 2026)

The 140 px GCP row is split at `DIV`. The left half is the GCP cost summary in compact form
(`layout.draw_gcp_compact`: TODAY/YESTERDAY over month/credit, 14 USD bars from x 420). AWS keeps the
full-width `draw_cloud_summary`. The right half answers "will this month stay under the 1,000,000-event
quota" (`layout.draw_mixpanel`, data from `sources/mixpanel.py`, hourly).

- Source: Query API `/api/query/events` (hourly, `type=general`), read-only, service account from
  `.env.mixpanel` through the Mixpanel skill's `mp_query.py` (`sources/mpapi.py`). It asks for every event name
  seen in the last 31 days except `$mp_session_record`, 100 names a call (about 5 calls a fetch, plus the name
  list once a day), from 7 days before the month start to now. Its hour keys are in the project timezone (AEDT)
  and are converted to UTC hours; the billing month is the UTC calendar month. Mixpanel switched JQL off for the
  service account on 2026-12-06; against the last JQL counts (1-4 Dec) the totals are 0.04% to 0.21% lower.
- Calibration (2026-12-04): the project's November total was 4,149,705 events, of which 3,136,621 were
  `$mp_session_record` (session replay, billed on its own quota). Without them: 1,013,085. Each of the 20
  distinct November billing readings (the last, 972,856, first shown 29 Nov 17:59 UTC and never updated)
  was 0.1% to 0.8% above the project count up to the same moment, so the gap is under the 2% limit and
  the cell is not marked "project only". November itself ended over the quota (about 1.01M to 1.02M).
- Rate (estimate, not a billing verdict; the cell says `estimate (calibrated to billing)`): with a
  change point in the past, events in complete UTC hours since the change point over those hours; once 24
  complete hours have passed, the last 24 complete hours. The change point is `sources.mixpanel.CHANGE_POINT`
  (2026-12-04T03:30Z: FigmaMCP `tool_called` stopped and conf-app event sampling rolled out), overridable with
  `mixpanel_change_point` (aware ISO) in `~/.local/share/remarkable-board/config.json`. With no change point, or
  no complete hour since it yet, the rate is the mean of the last 7 complete UTC days. Projection: from now to
  the month end at that rate. A threshold already passed keeps the date it was actually passed; a threshold not
  reached by the month end shows `—`.
- Chart: x = day 1 to month end; y = cumulative events, scale top = max(quota, projected month end, used)
  plus 8%. Thin dashed diagonal = even use from 0 to the quota at month end; dashed gray lines at 800K and
  900K; solid line at 1M; solid thick line = actual; thick dashed line = projection; a short tick under the
  axis labelled `cut 4 Dec` marks the change point. Beside it: used, projected month end with the
  rate (`by 31 Dec · 19K/day`), headroom (or `over by`), and the CROSSES column for 1M/900K/800K (bold = already passed).
- `cache/mixpanel-burn.json` (flat, atomic) is the same dict for other readers such as the finance bot:
  `quota`, `month`, `days_in_month`, `daily[{date,events,partial}]`, `cumulative[{date,events}]`,
  `used`, `rate{per_day,days,window}`, `projection[{date,events}]` (first point is now, with `at`),
  `projected_month_end`, `headroom`, `crossings{"800000"|"900000"|"1000000": {date,kind}|null}`,
  `change_point` (ISO or null), `rate_basis{kind: since_change_point|last_24h|last_7_days, from, to, hours,
  events}`, `updated_at`. A failed query leaves both this file and the board cache unchanged; the cell heading
  reads `STALE` after three hours.
- Retired: the browser billing capture (`mixpanel_read.py`, `billing_sync.py`, `BILLING_SYNC.md`,
  LaunchAgent `com.pengxiao.remarkable-mixpanel`), which failed from 1 December with
  `verified_period_start_required`, and its snapshot-driven source and drawer.

## Start-up and low battery

- After boot Wi-Fi can come up after the service. Before the first fetch the service waits up to `START_NET_WAIT` seconds (default 90, `0` skips) for `wlan0` to be up with a default route. The poll runs even if the network never came up.
- By default the board keeps pulling at its normal interval at any battery level: a board that stops updating is no use, and the battery icon in the top right corner already shows the level. The low-battery pause below is opt-in.
- `LOW_BATTERY` (percent, default `0` = off; was 15 before 2026-12-03) and `LOW_INTERVAL` (seconds, default 3600) set the opt-in low-battery rule. The tablet is low when the level is a number at or below `LOW_BATTERY` and it is not `Charging` or `Full`. A missing or non-numeric level is never low.
- While low, the service does not fetch and does not wake Wi-Fi more than once per `LOW_INTERVAL`: with `SLEEP=1` it suspends for that time, otherwise it waits awake.
- On entering low mode it draws one notice, `BATTERY n% - PLEASE CHARGE`, with `fbink`: a black band 192 px high across the middle of the page (y 840 to 1032), white text 64 px in the tablet's own `NotoSans-Bold.ttf`. If that font file is missing it is one inverted line in `fbink`'s builtin font. It draws only when the display server is already running and never starts it, because the display server needs a minimum battery level to start: 5% on system 3.29 (`MIN_BATTERY` in `display_compat_329.sh`, 20% until 2026-12-03) and 20% on 3.11 (`display_compat_311.sh`, kept in the separate remarkable repo). After a reboot below that level the screen shows nothing new until the tablet has charged.
- When the tablet is charging or above the level again, polling resumes and the next good draw is a full refresh, even if the picture is unchanged. That removes the notice.

## System 3.29.1.0

The display server is the xochitl binary of system 3.3.2.1666 with the rm2fb server library loaded into it; `fbink` draws through the rm2fb client library. Both were proven on system 3.11.2.5. On 3.29.1.0 (C library 2.43, against 2.35 on 3.11.2.5) both end with a segmentation fault (measured 2026-12-02). Inside a chroot of a 3.11.2.5 root file system they work on the 3.29 kernel.

| System (`REMARKABLE_RELEASE_VERSION` in `/usr/share/remarkable/update.conf`) | Display server start | `fbink` |
|---|---|---|
| `3.29.1.0` | `display_compat_329.sh start`: display server inside the chroot | through `chroot` |
| any other value, or no file | `display_compat_311.sh start`, as before | direct, as before |

- The 3.11.2.5 root file system is one image file on the tablet, `/home/root/.local/share/remarkable-dashboard-root311/root311.img` (283,115,520 bytes). It is a bit-for-bit copy of the tablet's 3.11.2.5 system slot, made with `dd` and checked by SHA-256; the hash is in `SHA256SUMS` beside it. It is not in this repository. Without that image or a system slot that still holds 3.11.2.5, this mode cannot be rebuilt.
- `display_compat_329.sh` mounts the image read-only through a loop device at `/tmp/remarkable-root311` and binds `/dev`, `/proc`, `/sys`, `/tmp`, `/home`, `/run` and `/dev/shm` into it. Every mount is private. The mounts stay until the next reboot; never remove the mount point with `rm -r` while it is mounted, because `/home` is bound inside it.
- The low-battery notice font is opened inside the chroot, so `board_pull.sh` checks for the font file under the chroot root.
- A system update removes the board's unit from `/etc/systemd/system`, makes a new SSH host key, turns SSH over Wi-Fi off and overwrites the other system slot. On the tablet the update units (`update-engine.service`, `swupdate.service`, `swupdate.socket`) are masked. To allow updates again: `systemctl unmask` those three, then `systemctl start swupdate.socket swupdate.service update-engine.service`.
