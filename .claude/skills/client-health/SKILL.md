---
name: client-health
description: >
  Rank active ZenUML Lite tenants on two independent 0-100 scores —
  Opportunity (upsell candidate) and Risk (disengagement) — to decide
  which clients to focus on. Use whenever the user asks "which clients
  should we focus on", "who's a good upsell candidate", "which tenants
  are at risk of churning", "health score", or wants a ranked list of
  Lite tenants by engagement strength or fragility. Scope: Lite only,
  active tenants only (macro_viewed > 0 in the scoring window). For a
  SINGLE named tenant's paid status/profile use the `tenant` skill
  instead; for lifetime revenue/renewals/overdue payers use `marketplace`.
  Also covers "editor share": how embedded the app is among a site's page
  editors. Triggers: "editor share", "how embedded", "convertibility",
  "编辑者占比", "可转化性".
---

# Client Health Scoring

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

python3 $S                              # top 20 by Opportunity, 90-day window
python3 $S --sort risk --top 10         # top 10 by Risk instead
python3 $S --days 60                    # minimum window (growth_trend needs a
                                         # full 30-vs-30-day split; --days < 60
                                         # is rejected)
python3 $S --json                       # machine-readable output
```

Credentials: same as the `marketplace` and `mixpanel` skills —
`FORGE_EMAIL`/`FORGE_API_TOKEN` (auto-discovered from `.env.forge.local`,
override with `--env`) and the Mixpanel service account in `.env.mixpanel`
(`MIXPANEL_SA_USER`, `MIXPANEL_SA_SECRET`; see the `mixpanel` skill).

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

## Editor share (embeddedness by page editors)

`scripts/editor_share.py` measures, per site, how many of the people who
edit pages (D1 `page_updated`, distinct accounts in the window) use the app
(Mixpanel, same account id, ever since 2025-06-01).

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
python3 $E site example-tenant --days 7 --licence          # one site
python3 $E rank --min-editors 20 --out /tmp/es.json --top 30 --licence
# worktree without node_modules: add --repo <checkout with node_modules>
```

Limits:

- Adoption is "ever" (since 2025-06-01) measured against a short editor window.
- D1 page edits start 2026-10-14; earlier windows are empty (the tool fails).
- `d1_flag` (D1 misses over 30% of the site's window savers, 5 or more) marks
  a range, not a point: the true editor count is higher.
- Only full `*.atlassian.net` hostnames count; internal sites are dropped.
- It measures embeddedness. It is not yet shown to predict conversion.

## Related

- `marketplace` — lifetime revenue, renewals, overdue payers, pricing
  (`mp_pricing.py`, reused here for ARR potential).
- `mixpanel` — event names, project id, internal-domain filter
  (reused here via `mp_query.py`).
- `tenant` — single-tenant lookup ("is X paying", "how big is X").
- `paywall` — CSS enrollment and paywall friction mechanics (the
  `paywall_friction` signal here is a coarse count, not the full
  A/B analysis that skill does). It counts `paywall_gate_evaluated`
  events where the gate fired, or the space is over its limit, enforced
  and unpaid. The older `paywall_triggered` / `paywall_blocked_*` events
  stopped on 2026-09-11 when the editor block was switched off.

## Customer follow-up boundary

This score ranks active Lite sites within its cohort. It does not verify whether the same site already has Full or whether a person can buy. Before an upgrade decision, use `tenant` for cross-product licenses/payments and verify the contact role. Return unknown if that check was not made. For the cross-product check over the whole ranking, pass `--json` output to `customer-followup/scripts/behaviour_targets.py`: it marks sites that pay for another app as `skip` and adds contact and partner fields. Known placeholder accounts are excluded from creator counts; activity window, anonymity and prior-window-zero caveats still apply. Use `customer-followup` for the final decision and authorised action.

Weekly snapshot: `scripts/weekly_snapshot.sh [--dry-run]` syncs the Marketplace
snapshot, runs `rank --licence`, and pushes
`research/editor-share-snapshots/<date>.json` to the private repo's `main`
(through a temporary worktree, so the `private/` checkout is not touched). A
launchd job on the owner's machine (`com.pengxiao.editor-share-weekly`) runs it
on Mondays. The stored weeks are what a later conversion back-test needs.
