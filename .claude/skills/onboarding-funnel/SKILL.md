---
name: onboarding-funnel
description: Rolling new-customer onboarding funnel (nodes 1-6 per license-start cohort) for the conf-app Confluence apps. Joins Marketplace license starts with D1 and the Mixpanel raw Export API. Node 5 is same-diagram (a non-creator opens the creator's diagram). Use for "onboarding funnel", "新客户漏斗", "activation funnel", "断崖 A / 断崖 B", or to recompute the funnel for a date range or the last N days. Read-only.
---

# Onboarding funnel

Definitions: [design page](https://claude.ai/artifact/JKFzQzuunEAmkiw3PAzukV). Unit = one tenant. T0 = Marketplace `maintenanceStartDate`, as the start of that day in `Australia/Melbourne`. Nodes 2-5 use days 0-13; node 6 uses days 0-29.

```bash
S=.claude/skills/onboarding-funnel/scripts/onboarding_funnel.py
python3 $S --from 2026-10-06 --to 2026-11-07                  # one fixed cohort
python3 $S --rolling-days 90 --cohort-by month                # rolling: new license starts join automatically
python3 $S --rolling-days 60 --cohort-by week --json          # per-site JSON for further work
python3 .claude/skills/onboarding-funnel/scripts/test_onboarding_funnel.py   # offline rule tests
```

Output is named per-site data. Keep it out of the repo and out of public text; save it under `private/` or the report directory.

## Sources

| Step | Source | Credential |
|---|---|---|
| Cohort, node 1 | Marketplace licenses, live GET (`new-customers` `live_report`), products Lite, Full, Diagramly, AsyncAPI | `.env.forge.local` (repo, else the main checkout; `--env` overrides) |
| Exclusions, node 2 | D1 `ClientInstallation`, `ForgeInstallation`, `AnalyticsEventFact` (`app_first_seen`) | D1 Read token `~/.config/zenuml/d1-readonly.json` |
| Nodes 3-6 | Mixpanel raw Export API (`data.mixpanel.com/api/2.0/export`), one request per site, filtered on `client_domain` | service account from `.env.mixpanel` (same as `mp_query.py`) |

JQL is not used: the service account gets `403 query_api.request.jql_identity_not_allowed` ("JQL is not enabled for this user or credential", checked 2026-12-07). The Export API and the segmentation API answer 200 with the same credential. Export `time` is UTC epoch seconds. Rows can repeat; the script de-duplicates on `$insert_id`. Raw exports are cached in `~/.cache/conf-app/onboarding-funnel/` (override with `ONBOARDING_FUNNEL_CACHE`); windows that reach today are always fetched again.

## Rules

| Node | True when (per tenant) | Event origin |
|---|---|---|
| 1 | License start in range and not excluded | Marketplace |
| 2 | `app_first_seen` in days 0-13 | D1. Unknown (`?`) when T0 is before the oldest fact D1 still holds. On 2026-12-07 that was 2026-10-22 (about 46 days back) and it moves forward with the purge, so node 2 is measurable only for roughly the last month of license starts |
| 3 | any `TOUCH_EVENTS` event in days 0-13: frontend `macro_*` events a person triggers (view, create/edit start, save, cancel, publish, type change). Not `macro_export_*` (backend) or `macro_icon_requested` (icon fetch) | Mixpanel |
| 4 | `macro_create_succeeded` in days 0-13 | `Persistence.ts` sends the saved `custom_content_id` explicitly |
| 5 | some diagram D created in days 0-13 has a `macro_viewed` with `surface=viewer`, same `custom_content_id`, by a known user who is not D's creator, after D's create and before day 14 | `trackRenderTime.ts` (`surface`), `trackAnalyticsEvent.ts` (`custom_content_id`) |
| 6 | node 5, and in days 0-29 either two or more authors (`macro_create_succeeded` or `macro_save_succeeded`) or one author whose author events span 7 days or more | Mixpanel |

- D's creator = `user_account_id` of D's earliest `macro_create_succeeded`. `unknown*` user ids never count as "someone else".
- `node5_tenant` / `node6_tenant` keep the old rule (any viewer who is not the site's first creator, after the first create) as an upper bound, so a change between runs can be attributed to the rule.
- A value is `?` (None) while its window is still open; it never reads as a drop.
- `macro_viewed` repeat views of a macro on the same day are sampled; the first view per macro per day is kept, so "did this person view this diagram" is not affected.
- `evidence.viewer_views_without_ccid` reports views that cannot join to a diagram. A rise there lowers node 5 without any behaviour change.

Exclusions, printed with their reason:

| Reason | Rule |
|---|---|
| `internal` | site contains an entry of `INTERNAL` (same list as `new-customers`) |
| `test_like_name` | a `-`-separated part starts with `test`, `sandbox`, `sbx` or `bugbounty` |
| `pre_existing_install_<date>` | D1 has an install of any conf-app product for the site more than 30 days before T0 (an existing customer adding a product) |

## Limits

- A site with license starts on two conf-app products is one row at the earliest start; events from every conf-app product on that `client_domain` count.
- AsyncAPI Forge sites send the same `macro_*` events with `product_type=asyncapi` (seen 2026-12-07). Older Connect-runtime AsyncAPI events are Title-Case and are not counted.
- Mixpanel and D1 can disagree about creates (a site can have diagrams in D1 and no `macro_create_succeeded`). Nodes 3-6 use Mixpanel only.
- Nodes 5-6 cannot be a Mixpanel funnel: funnel `countType` is `unique` / `total` / `session` per `distinct_id` (one user), and node 5 needs a second user on the same diagram. Nodes 3-4 per tenant would need the license start in Mixpanel, for example a `client_domain` lookup table; that is not built. Do not edit board 11632768 (historical snapshot).
