---
name: onboarding-funnel
description: Rolling new-customer onboarding funnel (nodes 1-6 per license-start cohort) for the conf-app Confluence apps. Joins Marketplace license starts with D1 and the Mixpanel raw Export API. Node 5 is same-diagram (a non-creator opens the creator's diagram). Use for "onboarding funnel", "新客户漏斗", "activation funnel", "断崖 A / 断崖 B", to plan or read out a site-level onboarding experiment, or to recompute the funnel for a date range or the last N days.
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

## Experiment checks

Use the [experiment checklist](./experiment-checklist.md) when planning or reading out an onboarding experiment. Record the target, site eligibility, assignment, windows, evidence sources and stops before any exposure. The same checklist links the offline sample-page readout and its portable regression tests.

## Welcome pilot: private operator workflow

No command runs on a schedule. Keep inputs and outputs outside the repository; they contain tenant identifiers. Do not use synthetic fixtures with production credentials. `--apply` is the only mode that writes. Follow the owner’s existing authorization and review the private evidence before a real run. Stop on an uninstall within seven days of first display, or when its status is unknown; do not resume until the owner decides. Follow the current, approved pilot protocol for that check.

Enrollment: create a private CSV with columns `site,installation_id,installed_at,observed_at,expires_at,evidence_ref` plus each check named by `CHECKS` in `welcome_enrollment.py`. Check values are `yes`, `no`, or `unknown`; the evidence reference must point to a private per-site audit. Use Marketplace and first-touch candidates, Forge install snapshots, lifecycle evidence and site-specific page-edit counts, prior insert-hint assignment records, and sample-page evidence. Confirm no reinstall, no old experiment, 3 distinct page editors in the previous seven days, no saved user diagram, an active eligible Lite team site and an installation at least 3 days old. A missing result is unknown, not yes. Forge snapshot differences only bound uninstall time; missing snapshots cannot prove no uninstall. Record source times and observation intervals. The seed and complete current pilot ledger belong in a separate private JSON file with `randomization_seed` (32 random bytes as lowercase hex) and `pilot_state` (`complete`, `uninstall_pause_clear`, `observed_at`, `assignments`). Keep the seed and ledger immutable across reruns; never reassign an existing site.

```bash
S=.claude/skills/onboarding-funnel/scripts
python3 "$S/welcome_prepare.py" /private/candidates.csv /private/pilot.json > /private/input.json
python3 "$S/welcome_enrollment.py" /private/input.json --as-of "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > /private/plan.json
```

The plan is a proposal, with a fixed baseline, assignment and KV value; its expiry is UTC `YYYY-MM-DDTHH:mm:ss.SSSZ`, with input offsets converted to UTC and sub-millisecond precision truncated. KV validation rejects other expiry formats; keep it with the evidence. The welcome arm is capped at three, including existing assignments. Before applying, collect a complete current JSON object of `welcome:pilot:v1:` keys and values as `/private/snapshot.json`, review it against the ledger, and reconfirm installation and uninstall evidence. Configure Cloudflare account, scoped API token and the intended namespace via `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`, and `WELCOME_KV_NAMESPACE_ID`. The dry run reads the bounded pilot prefix and compares the entire snapshot. Use `--apply` only within the owner’s existing authorization:

```bash
python3 "$S/welcome_kv.py" snapshot > /private/snapshot.json
python3 "$S/welcome_kv.py" apply /private/plan.json /private/snapshot.json
python3 "$S/welcome_kv.py" apply /private/plan.json /private/snapshot.json --apply
python3 "$S/welcome_kv.py" rollback /private/plan.json /private/snapshot.json
python3 "$S/welcome_kv.py" rollback /private/plan.json /private/snapshot.json --apply
```

The operator must serialize all pilot writers: Cloudflare KV does not offer compare-and-swap and snapshots can be eventually consistent. The tool compares before each write and refuses mismatches; this does not close a concurrent-writer race. Re-read after propagation, record the result privately, and investigate any partial operation. Rollback only removes matching values written by the proposal and refuses unrelated changes. Failed reads, stale evidence, expired assignment, pause and over-cap block application. A test/example hostname is blocked on apply, but this name check is not proof of customer eligibility.

### One site: open or close

`welcome_site.py` changes one assignment. It is dry-run unless `--apply`, prints no tenant names, and writes plans and receipts to a `0600` file. It reads `--simulated-store <json>` or `--remote production|staging` (`welcome_remote.py`, credentials from `~/.config/conf-app/cloudflare.env`). Neither form authorizes a change.

```bash
W="$S/welcome_site.py"; P=~/.local/state/conf-app-checks/welcome-130
python3 "$W" status --remote production                          # counts only
python3 "$W" exempt-check --remote production --site-file $P/site   # {"exempt": "yes" | "no" | "unknown"}
python3 "$W" plan-close --remote production --site-file $P/site --request $P/close.json --out $P/plan.json
python3 "$W" run --remote production --plan $P/plan.json --out $P/receipt.json   # then add --apply
python3 "$W" plan-open --remote production --input $P/evidence.json --approval $P/approval.json --out $P/plan.json
```

- **Exemption list, controlled read:** `exempt-check` is the interface for other work that needs it. It reads only `PAYWALL_EXEMPTIONS`, applies the server's rule and never prints the list.
- **Close** (emergency stop) sets that record's `expires_at` to now, whatever else was enrolled since. It keeps the record, so the site is never reassigned. Reopening is not supported.
- **Open** needs every enrollment check plus `no_full_install` and `not_paywall_exempt` with a source, a named approval (`approved_by`, `reference`, `approved_at`, `site`, `action: open`, `arm`, optional `not_before` and `first_touch_waived_for`), and at most 7 welcome records. Batch enrollment keeps its own limit of 3.
- **Production writes are locked** until `single-writer.json` (`0600`) exists in `$P`: `{"writer": "cloud", "confirmed_reference": "..."}`, plus `open_site` and `open_not_before` for the one approved opening. Write it only after the other writer's switch and stop jobs are confirmed off. Remove it to hand back.
- KV has no compare-and-swap and reads can lag. Keep one writer.
- The token can do more than this script does; the limit is in the code.

`welcome_daily.py` is the read-only daily reading: fresh export, counts only, new-version new installs counted separately toward 300. Exit 2 means a person must look (`alerts`). It does not see complaints.

For outcomes, make a private manifest with `sites`; each site carries the fixed assignment, installation time, baseline, sample CCID list and `sample_evidence_complete`, a per-site raw Mixpanel JSONL `export_file`, and the `coverage` objects for each window. Derive sample IDs using sample-page records, page IDs and the site audit; only attest completeness when those sources actually cover the site. Do not assume an entire sample page is a sample diagram. Coverage requires an independently checked complete export spanning the full window. The adapter checks every event's site, uses Lite events, normalizes integer and string content IDs, and leaves unknown product or sample classification unknown. Only `editor` creates and `viewer` views count; unknown surfaces that could affect the outcome are unknown, while a confirmed colleague view is not invalidated by an unrelated incomplete view.

```bash
python3 "$S/welcome_prepare_outcomes.py" /private/manifest.json > /private/outcome-input.json
python3 "$S/welcome_outcomes.py" /private/outcome-input.json --as-of 2026-12-31T00:00:00Z > /private/outcomes.json
python3 "$S/welcome_submit.py" /private/outcomes.json
python3 "$S/welcome_submit.py" /private/outcomes.json --apply
```

The first window is `[baseline, baseline+7d)`; the second is `[installation, installation+14d)`. Emit only mature windows with full coverage. A complete site with no creates is zero; incomplete data, unclassified creates, or relevant missing identities are unknown. The second outcome needs a later viewer of the same diagram and a different known creator. The first daily view per browser is sent; repeat sampling can miss a second person using the same browser. The result is the observable rate, not proof that no colleague viewed a diagram.

`welcome_submit.py` uses the existing `site:<full-domain>` identity, bare `client_domain`, stable installation/experiment/window insert IDs and the existing project-token authentication without identify or profile writes. It uses Mixpanel strict import, checks the returned imported count and failed records, and stops on partial failure; retry only after reviewing the reported failure because valid records from a failed batch may already have been ingested. It sets `ip=0` to avoid IP enrichment. It prints a SHA-256 digest of the input for reference; it does not verify that digest against an approval, and `--apply` is the write switch. Before sending, it rejects repeated sites or site-window records, conflicting arms, and a window appearing as both known and unknown. It never creates an automation. Import deduplication uses event, timestamp, distinct ID and insert ID; changing those produces a new event. Verify the target project and event records before using `--apply`.
