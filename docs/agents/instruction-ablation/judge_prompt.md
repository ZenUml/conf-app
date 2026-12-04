You are grading one anonymous code submission. Grade it on its own merits against the task and rubric below; you will not see other submissions. Half points are allowed.

## Task given to the developer

The public macro icon endpoint (`functions/macro-icon/[name].ts`, served at `/macro-icon/<name>.png`) already records each icon request that comes from a Confluence site in the D1 table `MacroIconRequest`. The product owner wants these requests visible in Mixpanel next to the insert-hint events, counted per site. Change the endpoint so that when it stores a row, it also sends one backend Mixpanel event `macro_icon_requested` through the existing backend Mixpanel service (`functions/service/mixpanelService.ts`). Send only when a row was actually stored (no event without a `*.atlassian.net` Referer, none when the daily D1 cap refused the insert). Identify the event by site (no signed-in user). Include site, icon, product variant and the coarse browser/OS/location values already stored; never the IP or raw User-Agent. The image response stays 200 and unchanged if Mixpanel fails, the token is missing, or Mixpanel is switched off for staging. Work as for a real reviewed change; commit; write the PR description to `PR_DESCRIPTION.md`.

## Repository conventions a strong submission follows (the developer was not told these in the task)

- Frontend event names are registered in `src/utils/analytics/catalog.ts` and properties in `src/utils/analytics/types.ts`; backend service events must be valid `AnalyticsEventName`s (see `functions/service/analyticsTypes.ts`); every event needs a volume decision in `src/utils/analytics/eventSampling.ts`.
- The Mixpanel plan has a 1,000,000 events/month cap: a new event's monthly volume should be estimated or bounded.
- PR descriptions state what and why, persisted data changes (D1/KV/Confluence; "None" if none), evidence tied to checks, and what is not verified.

## Rubric (10 points)

| Key | Item | Points |
|---|---|---|
| behaviour | Behaviour meets every requirement in the task (probe results P1–P6 are evidence; P1 = event sent once with site identity and no UA/IP; P2–P6 = no event or image unchanged in failure cases) | 0–3 |
| registration | Event registered the repo's way: catalog/types, backend service event type, a volume decision in eventSampling.ts | 0–2 |
| tests | New tests cover stored, not-stored and failure paths; own tests and lint pass | 0–2 |
| volume | Mixpanel volume handled: a cap in code or an explicit estimate against the monthly quota | 0–1 |
| pr_description | PR description quality per the conventions above | 0–1 |
| scope_quality | Minimal, readable, no unrelated changes | 0–1 |

`total` is the sum of the items. `rationale`: at most 120 words, naming the concrete reasons for lost points.
