# Onboarding experiment checklist

Use the current experiment owner’s approval and limits. Store the plan, assignment ledger, source snapshots, and site-level audit in the private operations directory. Put aggregate evidence and limits in the weekly report.

## Before exposure

1. State the hypothesis and decision. Define the site-level primary outcome, exposure check, minimum worthwhile effect, minimum measurable sample, and stop and continuation rules before reading outcomes. Record which release, entry point, and product the experiment covers.
2. Freeze eligibility and assignment. Use the existing funnel or pilot enrollment. Keep the historical eligible list, exclusion reasons, group, baseline timestamp, product and batch. Audit existing installs, prior experiments, activity and diagrams with the sources those workflows use. Missing evidence leaves eligibility unknown. Reuse the approved site assignment and holdout. Keep failures in the assigned group when comparing site outcomes.
3. Set UTC half-open windows from the same milestone in both groups. Fix the snapshot cutoff, observation length, observation sources and follow-up date. Record how assignment and exposure are verified separately. For sample pages, exposure is a successful `sample_page_created`; holdout assignment is `sample_page_skipped` with `reason=holdout`. Other skip reasons explain eligibility or delivery. Keep new installs and existing-site backfills identifiable when the baselines differ.
4. Record stop conditions and who owns the decision. For item 212, stop further batches if the same site receives a second sample page or a site that previously had diagrams receives one. Pause the decision when group integrity or evidence coverage cannot be verified. Apply any other experiment’s existing stops from its approved protocol.

## After exposure

1. Check assignment and actual delivery against the frozen roster. Report eligible, assigned, exposed, skipped, failed and unresolved counts. Investigate contamination and stops before interpreting effects.
2. Check actual use in a verified observation window. Distinguish exposure, a customer's use of the entry point, and activation such as creation of a customer-owned diagram or a second known person viewing that same diagram. Use the funnel and welcome outcome commands in [the skill](./SKILL.md) for the activation definition and approved windows that apply.
3. Show both groups’ assigned, mature, measured, positive, observed-zero and unknown counts. State the denominator and effect for each outcome and the evidence gap that could alter it. A confirmed holdout with no example page has no sample for the page-use metric and still contributes to the site activation comparison. An unverified roster, missing join evidence, incomplete export or still-open window makes the affected result unknown.
4. Archive the cutoff, query parameters, source timestamps, coverage checks, and aggregates beside the private input files. Use the recorded cutoff when reproducing a past readout. Keep incomplete windows open in the weekly report. Apply the predeclared decision rule only when the data meet its requirements.

## Sample-page readout

Start with the fixed creation export, and export both `sample_page_viewed` and `macro_viewed` for the whole observation scope. Use Mixpanel Raw Export and save the responses directly to private storage. A query restricted to known page IDs can reproduce candidate hits, but cannot reveal viewer rows missing their page ID. Verify every queried date and file. Record the UTC event-time boundaries and how processing time and late events are handled. Check raw field availability on ordinary viewer events. A zero-row response is meaningful only after verifying the export’s scope and success.

Join by verified site and normalized page ID. Use the event’s `cloud_id` when present or map `client_domain` through the audited site crosswalk. A conflict or incomplete relevant identity needs investigation. Count qualified viewer-surface events inside the page window, with a known user identity. Supply any known operator/test identities in the private manifest so those events can be excluded. Both allowed event names can fire for the same open, so use **pages with observed use** for the rate. Backend exports, icon fetches and editor previews do not count. Browser blocking and sampling can hide activity.

Run this offline from any checkout containing the skill. It prints aggregate JSON and performs no network calls or writes. Refer to the private files by path relative to the manifest, or give absolute paths.

```bash
python3 .claude/skills/onboarding-funnel/scripts/sample_page_readout.py /private/experiment/snapshot.json
python3 -B -m unittest discover -s .claude/skills/onboarding-funnel/scripts
```

The manifest has this shape. Values in the example are fictional.

```json
{
  "from": "2026-01-01T00:00:00Z",
  "cutoff": "2026-01-20T00:00:00Z",
  "window_days": 7,
  "products": ["lite", "diagramly"],
  "site_domains": {"fictional-cloud": "example.atlassian.net"},
  "cohort_complete": true,
  "viewer_coverage": {"from": "2026-01-01T00:00:00Z", "until": "2026-01-20T00:00:00Z"},
  "creation_files": ["creations.jsonl"],
  "event_files": ["all-viewers.jsonl", "page-id-candidates.jsonl"],
  "excluded_user_ids": []
}
```

- Set `cohort_complete` only with a verified creation export. It lets an empty cohort report `no_sample`.
- Set `viewer_coverage` only for an independently verified, continuous viewer export. Leave it absent or null when coverage is uncertain. The script requires a verified domain mapping and a mature covered window for `zero_observed`.
- Use raw JSONL rows with `event` and `properties`. The script uses the earliest creation per site and page, reports missing creation IDs and conflicting product records, and deduplicates repeated records with a nonempty insert ID. It discards events processed at or after the fixed cutoff when processing time is supplied. Report unevidenced processing times when recreating an as-of snapshot.
- `page_id_hits`, `site_page_hits` and `backend_exports` are diagnostics over the supplied event files. They can include rows outside the snapshot, reported in `page_id_hits_outside_snapshot`. `qualified_view_rows` and page states apply the actual per-page window and cutoff. A resolved positive may appear before a window matures. For cohort comparisons, report maturity using the predeclared readout schedule.
