# reMarkable board

A 1404×1872 grayscale page for the reMarkable 2. The Mac renders it; the tablet pulls it over Wi-Fi.

## Current layout (25 November 2026)

Source: [Conf App Figma, frame 673:3608](https://www.figma.com/design/xyLOTL0IvXNszqFCKCdAp0/Conf-App?node-id=673-3608).
This layout supersedes the historical CUSTOMERS/card descriptions below; those readers and
standalone drawing helpers remain available to existing billing tools, not on the screen.

| Screen section | Top | Height | Rows |
|---|---:|---:|---:|
| TOKENS | 0 | 210 | three providers |
| SIGNALS | 210 | 353 | CUSTOMERS WAITING (left half); FIGMAMCP and DIAGRAMLY daily charts stacked on the right half |
| NEW CUSTOMERS | 563 | 330 | funnel rows 52 px apart; up to five latest actual sites in the last 60 Sydney days |
| REVENUE | 893 | 436 | up to ten transactions, two columns of five |
| AWS | 1329 | 403 | up to ten VMs; more than five go into two columns |
| GCP | 1732 | 140 | cost summary only (TODAY/YESTERDAY/month/credit, 14-day USD bars); server table removed |

SIGNALS (4 December 2026) takes the space freed by the GCP server table (GCP servers were removed; its cost
summary stays, drawn by the same `draw_cloud_summary` as AWS) and by the shorter NEW CUSTOMERS. Cells are
`layout.SIGNAL_CELLS` (`name -> x, y, w, h`); a third cell can be added by splitting the right half again.

- CUSTOMERS WAITING (`sources/waiting.py`, 5 min): reads `~/.local/share/remarkable-board/inbox/customers-waiting.json`,
  written by the Conf App bot (`generated_at`, `items[]` of `customer`, `ask`, `waiting_since`, `source`, optional `ref`;
  optional `errors[]`). Read-only. Big number = count, then `oldest Nd`; under it the counts by source
  (`tickets` = jira, `email`, `decisions` = queue, anything else = `other`). Up to three two-line rows 62 px apart, oldest first
  (bold customer + right-aligned days, then the ask), `+N more` on the count line. A solid triangle marks rows waiting
  over 48 h; when every row qualifies, only rows over 7 days are marked. The header reads `STALE` when `generated_at` is
  more than 26 weekday hours old (Mon-Fri, Melbourne; weekend hours ignored), and shows `!` when `errors[]` is non-empty.
  CJK text is drawn with the macOS font Hiragino Sans GB, since Inter has no CJK glyphs.
- FIGMAMCP (`sources/figmamcp.py`, 1 h): daily line of installs with tool calls (Mixpanel `px_usage`,
  `product = figmamcp`, `calls_ok + calls_err > 0`, distinct `distinct_id` = the site-worker installId), last 14
  Melbourne days including today, latest value labelled. Includes internal installs.
- DIAGRAMLY (`sources/diagramly.py`, 15 min): daily bars of signed-in users who generated a diagram (Mixpanel
  `diagram_generated`, `product_type = diagramly-web`, `environment = production`, `user_id` and `diagram_id`
  non-empty; distinct `user_id` per Melbourne day). 14 full days plus today, drawn hollow and labelled `today`.
  Includes internal accounts. The query is a callable `query(first_day, last_day) -> {date: count}`.
  A cell whose data has `sample: true` prints SAMPLE in its corner.

The independent CUSTOMERS section and Figma review notes are not displayed. NEW CUSTOMERS has
numbered funnel steps for two seven-day windows (thick black for this week, thin gray for last week)
and two-line rows (name, then place/seats); the independent list can fill from older installs.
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

Private inputs in `~/.local/share/remarkable-board/` (not in Git):

- `aws-billing.json`: aware ISO `checked_at`, `credits: [{name, remaining, total}]` from the AWS
  console. Sum **all** credit types. Amount is an estimate; after 24 hours label CREDIT STALE and
  retain the actual observation date. Missing/undated observations show unknown. No available
  Cost Explorer access means TODAY/YESTERDAY/month/trend remain unknown, not zero.
- `aws-prices.json`: aware ISO `checked_at`, `rates: {"region/instance-type": USD-per-hour}` from
  official Linux On-Demand pricing. Quotes expire after 24 hours, then show unknown.
- `gcp-prices.json`: same timestamp rule, keys `region/machine/provisioning-model` (STANDARD/SPOT).
  This prevents applying On-Demand rates to Spot machines. Quotes are official catalog observations,
  not Figma snapshot values. Missing/expired quotes show unknown.

GCP spend stays on the BigQuery billing export, before credits. Credit still comes from the
existing Kindle-owned `gcp_cost.json`; its observation time is preserved and stale credit is labelled.
Mixpanel billing capture and its observed-only cache/history continue independently even though
the panel is no longer displayed. No Confluence UI is changed, so Storybook/tunnel/staging are not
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
| mixpanel | 5 min | private organization billing snapshot and observed-only history |
| fullscreen | 5 min | read-only D1 FullscreenRecoveryRequest + FullscreenRecoveryMailOutbox for private configured cloud UUID |
| credits | 5 min | private local `~/.local/share/remarkable-board/aws-credits.json` snapshot; no AWS live query |
| sites | 24 h | Marketplace licence export + D1 `ForgeInstallation` + usage |

Store: `~/.local/share/remarkable-board/cache/<section>.json` = `{"fetched_at": iso, "data": {...}}`.
A failed fetch keeps the last good file. A section older than 3× its interval is stale: its side tab reads
`<LABEL> STALE`.

Real customer names never go in the repo: tests and fixtures use fictional names.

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
// sites: funnel steps Installed, Opened, Created, Active 3d+, Paid; up to 6 rows: newest new sites of the last 14 days, newest first
{"funnel": {"now": [7, 6, 5, 3, 0], "before": [5, 2, 2, 0, 0]},
 "rows": [{"product": "LITE", "name": "acme-site", "place": "Americas / US", "seats": "85", "steps": [true, true, true, false, false], "recent": true}]}   // steps = Installed, Opened, Created, Active 3d+, Paid reached since install; recent = new in the last 7 days; place is region plus the country shortcode, "" when missing or Unknown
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
- New-customers rows: five squares per row, one per funnel step (Installed, Opened, Created, Active 3d+, Paid),
  black when the site reached that step. A gray dashed line (8 on, 6 off, 2 px) above the first row older than 7 days; no label.
- After a customer name, the licence region and the country shortcode (`Americas / US`, `EMEA / UK`), then the seat count. Place is 24 regular black; seats stay 24 bold black and are never shortened. A missing or `Unknown` place is omitted. An unmapped country name is kept in full. When the row is tight, the name keeps about half the remaining width and the place takes the rest.
- Sections (y): header 0..209 (rule at 209), customers 210..686, sites 686..1022, revenue 1022..1490, gcp 1490..1872.
- Header (from Figma): per cell at x0 = 56, 506, 956: name 24 bold top 26; percent 60 bold top 52; countdown 24 top 122;
  reset icon 20×20 at (x0, 158) and reset text 24 at (x0+28, top 154). Chart box x0+170 .. x0+400 wide 230,
  y 36..152: dotted guides at 100% (y 36) and 50% (y 94), 2 px black dashed diagonal top-left to bottom-right (even use),
  solid baseline y 155, curve 4 px. Dividers x 482 and 932, y 30..178. Cursor's 100% guide stops at x 1281 for the
  battery: outline 56×26 at (1293, 32), tip 5×12 at (1351, 39), fill width = 46 × level/100 at (1298, 37), so 100% fills the inside of the outline with a 2 px gap on each side.
  Available space on the Mac's data volume appears below the battery as a number followed by GB.
- Per-provider update time: local HH:MM, 24 bold black (same size as the reset text, bold so it reads on e-ink),
  right-aligned to the chart's right edge (x0+400) on the reset row (baseline 177). Over 30 minutes old:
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

## Mixpanel billing usage

The CUSTOMERS left column shows organization-wide Mixpanel Events and Session Replay usage.
Its stale rail marker follows the Mixpanel cache; right cards and other sections are unchanged.
Private `~/.local/share/remarkable-board/mixpanel-usage.json` has `organization`, aware ISO
`checked_at`, calendar `period_start` inclusive / `period_end` exclusive (`YYYY-MM-DD`),
`events: {used,limit}`, `session_replay: {used,limit}`, and optional `source_url`. This is a
browser billing snapshot, not a live API query. An external browser check refreshes this snapshot hourly. The local 300-second read preserves
`checked_at`; rereading the file does not claim a new billing observation.
Usage must be finite/nonnegative; limits finite/positive. Over-quota counts stay exact while
remaining clamps to zero. Invalid/missing input raises and Store retains its last good cache.
Snapshot age over three hours (three hourly checks) says STALE. At cycle end the cells show N/A / PERIOD EXPIRED
and omit old counts. Calendar boundaries use Australia/Melbourne.

Output has `checked_at`, `period_start`, `period_end`, both metrics with `used`, `limit`,
`remaining`, and `history` points `{checked_at,events,session_replay}` (remaining percentages).
Private `mixpanel-usage-history.json` stores `{cycle:[start,end],points:[...]}`. Advisory locking
and atomic random 0600 files protect writes. Equal observation timestamps deduplicate; points
sort by actual time and reset for a new cycle. No month-start point or past sample is invented.
Real counter corrections may move usage up or down.

Each cell shows percent LEFT, used / limit, period end and observation time. The dashed downward
100%→0% diagonal spans the full cycle, with dotted 100%/50% guides and a baseline. Solid ink
contains only actual observed history: the first snapshot produces a single point.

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
