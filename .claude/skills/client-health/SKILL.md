---
name: client-health
description: >
  Client health for ZenUML Confluence sites. (1) health_score.py ranks
  active Lite tenants on two independent 0-100 scores, Opportunity
  (upsell candidate) and Risk (disengagement): "which clients should we
  focus on", "upsell candidate", "at risk of churning", "health score".
  health_score is Lite only. (2) editor_share.py measures, for any product
  (Full, Lite), how embedded the app is among a site's page editors, and
  `editor_share.py activity <site>` reports how active ONE named site is:
  creators, savers, publishers, viewers, weekly trend, licences. Triggers:
  "editor share", "how embedded", "how active is <site>", "site activity",
  "convertibility", "编辑者占比", "可转化性", "这个客户活跃吗". For one
  tenant's paid status, seats or contacts use `tenant`; for revenue,
  renewals and overdue payers use `marketplace`.
  (3) usage_radar.py is the weekly Slack alert on large usage changes at
  the biggest sites: "usage alert", "usage radar", "which big clients
  dropped", "客户用量告警".
---

# Client Health

Three tools. `health_score.py` (Lite only) ranks Lite tenants. `editor_share.py`
works for every product: editor share per site or ranked, and `activity` for
one named site. `usage_radar.py` is the weekly alert on large usage changes.

## Before you say a site is inactive or that we lack the data

- **Page edits are in D1.** `AnalyticsEventFact` rows with
  `event='page_updated'` (since 2026-10-14) record Confluence page edits by
  account, including edits that never touch a diagram. Mixpanel only has
  app events. "Are they active in Confluence?" is answered from D1, not
  from Mixpanel. Do not say "we cannot see their page edits" without
  querying it.
- **A renamed site splits its history.** Both D1 and Mixpanel key rows by
  the site host (`clientDomain` / `client_domain`). After an admin renames
  the site, new rows arrive under the new host and the old rows stay under
  the old one. A site that "first appeared" recently but has an older
  licence may be a rename, not a new install. Resolve the cloudId
  (`https://<host>.atlassian.net/_edge/tenant_info`), find earlier hosts
  with the same cloudId or Forge installation id in the install snapshots,
  and query every host before reporting activity. 2026-12-09: a site
  renamed two days earlier looked like "no page edits"; the old host had
  46 edits by 5 people in six weeks.
- A tool that finds nothing (for example `editor_share.py` refusing with
  "no page_updated rows") means "not found under this host", not "no
  activity". Say which hosts and tables you checked.

## Health score (Lite only)

Two independent percentile scores per active Lite tenant:

- **Opportunity** — seat tier + ARR potential, adoption breadth, usage
  volume, growth trend, paywall friction. Higher = stronger upsell
  candidate.
- **Risk** — declining trend, recency of last activity, thin adoption
  breadth. Higher = more likely to disengage.

A tenant can rank high on one and low on the other — they are never
combined into a single number. See
[docs/superpowers/specs/2026-09-04-client-health-scoring-design.md](../../../docs/superpowers/specs/2026-09-04-client-health-scoring-design.md)
for the full design and the reasoning behind each signal (and which
signals were considered and explicitly excluded).

## Usage

```bash
S=.claude/skills/client-health/scripts/health_score.py
PY=/opt/homebrew/bin/python3   # the Keychain read fails under /usr/bin/python3

$PY $S                              # top 20 by Opportunity, 90-day window
$PY $S --sort risk --top 10         # top 10 by Risk instead
$PY $S --days 60                    # minimum window (growth_trend needs a
                                         # full 30-vs-30-day split; --days < 60
                                         # is rejected)
$PY $S --json                       # machine-readable output
```

Credentials: `FORGE_EMAIL`/`FORGE_API_TOKEN` as in the `marketplace` skill
(auto-discovered from `.env.forge.local`, override with `--env`), and the Mixpanel
a Mixpanel service account (the `mixpanel` skill's `references/read-only-cli.md`: on macOS the
Keychain item `SA_Local_Query`, elsewhere the environment or `.env.mixpanel`).

Mixpanel is read through Raw Export, one request per 14 days of window. Windows
are project days (Australia/Sydney); the per-day buckets behind recency and
trend are UTC dates. Volumes are weighted by 1/`sample_rate`.

Unit tests (no network, no credentials):

```bash
python3 -m unittest discover -s .claude/skills/client-health/scripts
```

## Reading the output

Each row includes the raw signals alongside the two composite scores —
`adoption_breadth%`, `usage_volume`, `growth_trend%`,
`days_since_last_event`, `paywall_friction` — so you can sanity-check a
ranking rather than just trust the number, the same transparency
principle the `marketplace` skill's tables follow.

A tenant with near-identical seat tier and usage volume to another can
still score very differently — that was the finding that motivated this
skill (see the design doc's "Purpose" section): usage volume alone
doesn't distinguish broad real adoption from a handful of people
generating heavy repeat views.

This system is Lite-only and does not cross-reference Full entitlement:
a tenant that already has Full (paying) can still show up highly ranked
on Opportunity if they also have a leftover Lite install with real
usage. Sanity-check a top-ranked domain against the `tenant` skill
before treating it as a genuine upsell candidate.

## Site activity (one site, any product)

```bash
E=.claude/skills/client-health/scripts/editor_share.py
python3 $E activity example-tenant --repo <checkout with node_modules + marketplace.db>
python3 $E activity example-tenant --days 30 --until 2026-12-03 --json
```

For one site, over the window (default 30 days, `--until` inclusive) and the
prior window of the same length:

| Row | Mixpanel event |
|---|---|
| creators | `macro_create_succeeded` |
| savers | `macro_save_succeeded` |
| publishers | `macro_publish_completed` |
| viewers | `macro_viewed` |
| notice_shown | `license_notice_shown` |
| upgrade_clicked | `license_notice_upgrade_clicked` |

- Distinct users (`distinct_id` = Atlassian account id) and events per
  `product_type`, with trend against the prior window. Placeholder ids
  (`unknown_user_account_id`, ...) are dropped. Internal sites are refused.
- `events(est)` weights sampled repeats (`macro_viewed`, and
  `license_notice_shown` before 2026-12) by `1/sample_rate`; user counts are
  not weighted. Since the 2026-12 release `license_notice_shown` is sent once
  per user x site x UTC day, so its events count user-days, not notice views:
  a window that spans the release drops ~16x in events with no change in
  exposure. Compare `notice_shown` by users across that boundary.
- Weekly distinct users per row (weeks start Monday; `*` = partial week).
- Editor share of the site for the same `--days` (see below).
- Licences from the local Marketplace snapshot (`mp_report.py whois --local`,
  snapshot time printed): one effective licence per app, for example
  `Full:EVAL→2026-12-24`, `Full:EXPIRED 2026-10-14;Lite:FREE`. Run
  `mp_report.py sync` in the `--repo` checkout first if the snapshot is old.
  A failure prints `licences: unavailable (<reason>)`, never a guess.

## Usage radar (weekly alert, every product)

`scripts/usage_radar.py` compares each big site's last complete week (Monday to
Sunday, UTC) with the median of its 4 weeks before. `client-usage-radar.yml`
runs it every Monday and posts to #github-notifications with the error radar's
webhook.

| Metric | People counted | Judged when the 4-week median is | Alerts at |
|---|---|---|---|
| viewers | `macro_viewed` | 30 or more | 50% and 15 people, up or down |
| savers | `macro_create_succeeded` or `macro_save_succeeded` | 10 or more | 50% and 5 people, up or down |

- **Shared swings are discounted.** A site must also move that much against the
  other sites' trend, so a holiday week does not list every client. A move of
  30% or more across all clients gets its own warning line: read it first, it
  can be an outage or a tracking change.
- **Repeats.** A change that alerted in the 3 weeks before is listed as
  ongoing. A drop alerts again only when it halves again.
- **Renames.** A renamed site looks like a drop to zero. The message names the
  new host when most of that host's people came from the old one. Without such a
  host, check for an uninstall (`customer-lifecycle`) before contacting anyone.
- "Big" means active people, not seats or revenue.
- `macro_viewed` sampling does not affect it: first views are always sent.
- Why the median: over 2026-10-12..12-13 on the 38 largest sites, a 30%
  week-over-week rule gave 42 alerts, 40% against the median 24, 50% against
  the median 14, before repeats were suppressed.

```bash
R=.claude/skills/client-health/scripts/usage_radar.py
python3 $R                                  # last complete week, names clients
python3 $R --backtest 6                     # after changing a rule
gh workflow run client-usage-radar.yml -f week=2026-12-07 -f post=true   # repost a week
```

The repository's logs are public: in CI always pass `--quiet`.

## Editor share (embeddedness by page editors)

`scripts/editor_share.py` measures, per site, how many of the people who
edit pages use the app (Mixpanel, same account id, ever since 2025-06-01).
Page editors = distinct accounts with D1 `page_updated` in the window, plus
the accounts that created or saved a diagram on the site in the window
(Mixpanel). D1 can miss authors: on 2026-12-03 every one of a Full site's 17
window authors had no `page_updated` row, which showed `active 0%`.

| Number | Meaning |
|---|---|
| adoption | editors who ever created or saved a diagram / editors |
| exposure | editors who created, saved or viewed / editors |
| active_share | editors who created or saved inside the window / editors |
| gap | loaded minus adopters: readers who could become authors |

| Segment | Rule | Action |
|---|---|---|
| A | adoption >= 20% and exposure >= 60% | Free site: first for upgrade talks. Paid: expansion |
| B | exposure >= 50% | Turn readers into authors; do not charge yet |
| C | adoption >= 10% | Push sharing |
| D | otherwise | Product-led only |

```bash
E=.claude/skills/client-health/scripts/editor_share.py
P=/opt/homebrew/bin/python3                                # reads the Keychain item SA_Local_Query
$P $E site example-tenant --days 7 --licence               # one site, one table row
$P $E rank --min-editors 20 --out /tmp/es.json --top 30 --licence
# worktree without node_modules: add --repo <checkout with node_modules>
```

Mixpanel is read through Raw Export (JQL is refused for our Service Accounts).
App events before the window are cached per day, for every user, in
`~/.claude/cache/editor-share/mp-history` (account ids, local only). Days older
than 7 are never fetched again; the first run downloads everything since
2025-06-01 and takes much longer. Delete the directory to rebuild it.

Limits:

- Adoption is "ever" (since 2025-06-01) measured against a short editor window.
- D1 page edits start 2026-10-14; earlier windows are empty (the tool fails).
- `d1_flag` (D1 misses over 30% of the site's window savers, 5 or more): the
  missed authors are now added to the editors, but D1 probably also misses
  page editors who are not authors, so the true editor count is still higher.
- Licence column: one effective licence per app (active first, then latest
  maintenance end), built from `licenseType`, `status` and
  `maintenanceEndDate`: `Full:PAID`, `Full:EVAL→<end>`, `Full:EVAL-ENDED <end>`,
  `Full:EXPIRED <end>`, `Lite:FREE`, `Full:LAPSED-LEGACY_FREE` (an ended paid subscription with the app still installed, never paying or a valid free licence: [docs/marketplace/legacy-free.md](../../../docs/marketplace/legacy-free.md)); `ambiguous` when the slug matches more
  than one cloudId. whois `state` is not used: rows of one app on one cloudId
  share one transaction aggregate, so an active evaluation showed `LAPSED`.
- Only full `*.atlassian.net` hostnames count; internal sites are dropped.
- It measures embeddedness. It is not yet shown to predict conversion.

## Related

- `marketplace` — lifetime revenue, renewals, overdue payers, pricing
  (`mp_pricing.py`, reused here for ARR potential).
- `mixpanel` — event names, project id, internal-domain filter
  (`editor_share.py` reuses its Keychain auth and four-key rule from
  `mp_events.py`).
- `tenant` — single-tenant lookup ("is X paying", "how big is X").
- `paywall` — CSS enrollment and paywall friction mechanics (the
  `paywall_friction` signal here is a coarse count, not the full
  A/B analysis that skill does). It counts `paywall_gate_evaluated`
  events where the gate fired, or the space is over its limit, enforced
  and unpaid. The older `paywall_triggered` / `paywall_blocked_*` events
  stopped on 2026-09-11 when the editor block was switched off.
  Since December 2026 routine non-firing decisions (paid, exempt or under
  the limit, KV count) are sampled at 10% with `sample_rate`; none of them
  meets the friction rule, so this count is unaffected (replay in the PR
  for item 217).

## Customer follow-up boundary

This score ranks active Lite sites within its cohort. It does not verify whether the same site already has Full or whether a person can buy. Before an upgrade decision, use `tenant` for cross-product licenses/payments and verify the contact role. Return unknown if that check was not made. For the cross-product check over the whole ranking, pass `--json` output to `customer-followup/scripts/behaviour_targets.py`: it marks sites that pay for another app as `skip` and adds contact and partner fields. Known placeholder accounts are excluded from creator counts; activity window, anonymity and prior-window-zero caveats still apply. Use `customer-followup` for the final decision and authorised action.

Weekly snapshot: `scripts/weekly_snapshot.sh [--dry-run] [--until YYYY-MM-DD]` syncs the Marketplace
snapshot, runs `rank --licence`, and pushes
`research/editor-share-snapshots/<date>.json` to the private repo's `main`
(through a temporary worktree, so the `private/` checkout is not touched). A
launchd job on the owner's machine (`com.pengxiao.editor-share-weekly`) runs it
on Mondays. The stored weeks are what a later conversion back-test needs.
`--until` backfills a missed week; its licence column shows the state on the day
you run it, not on that week.
