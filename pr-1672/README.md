# PR 1672 macro dashboard capture evidence

- Baseline: `261353e19820cc3d53c5b630f6eccb6775a12b15`. The seven new regression assertions failed because the route wrote no dashboard facts and the browser sent no dashboard view.
- PR head: `7e1ab78ba98dbea043c2898803c0ec8f8ed64df0`. Full local Vitest run with two workers: 12,206 passed and 5 skipped.
- Tested deployment: Lite PR-slot merge candidate `3964a7eb74e064c5d83504df1799a5608eaa0796`, verified in the Pages version marker and [CI deployment](https://github.com/ZenUml/conf-app/actions/runs/50751426490/job/156613258618). The browser ran at 1440 × 900 in the internal Lite fixture site on 2026-12-21 UTC.

## Live results

1. In a new fixture page, insert the Lite Diagram macro and publish the default Sequence diagram. Publish the Confluence page, then reopen the already saved macro and change its title to **Dashboard capture verified**. Click Publish in the macro editor. The modal closed and the page rendered the updated title and complete diagram. A reload showed the same title and did not send another same-day view from this browser. [Save editor](save-editor.png) · [Diagram after save and reload](render-after-save.png)
2. Use **Embed a Diagram, Graph or API Spec Lite** on a separate fixture page. Select the existing **Dashboard capture verified** diagram and publish the selection. The macro configuration closed and rendered the selected diagram. The relay sent a save and no creation for the Embed operation. [Embed preview](embed-rendered.png) · [Matching D1 save](d1-embed.json)
3. Filter the browser's Forge relay requests to the dashboard event names at `/forge-user-behavior`. Query the shared staging D1 `AnalyticsEventFact` by UTC event date and the exact idempotency keys seen in that browser. A single row matched each of `macro_viewed`, `macro_create_succeeded` and `macro_save_succeeded` for the create/edit fixture. D1 recorded product `lite` and the historical site name `lite-dev`. The query projects booleans for the presence of a cloud ID and verified account, and omits the identifiers themselves. [Query results](d1-query.png) · [Raw redacted result](d1-rows.json)

Probe shape:

```sql
SELECT event, eventTime, addonKey, clientDomain, json_extract(eventId, '$[4]') AS browserKey
FROM AnalyticsEventFact
WHERE eventDate = '2026-12-21'
  AND eventSource = 'forge_dashboard'
  AND json_extract(eventId, '$[4]') IN (<browser keys>)
ORDER BY eventTime
LIMIT 10;
```

This was a signed-in Lite PR-slot probe. The tests exercise anonymous FIT handling, four product IDs, history across a site rename, paging, and gap behavior with SQLite fixtures. The PR-slot reader returns `dashboard_reader_unconfigured` until its separate Pages read secret is provisioned. Neither production nor customer-facing site coverage was modified.

## Independent Forge development environment

The [PR development re-run](https://github.com/ZenUml/conf-app/actions/runs/50751426379/attempts/2) installed Lite Forge version 2.0.0 in `pr-1672`. On the independent test site at 1728 × 1117, create **OpenAPI / Swagger Lite - pr-1672 (Dev)**, change the sample's title to **PR 1672 independent OpenAPI**, and publish the macro and page. The published page renders the changed title and the sample `GET /users` operation. The browser sent create and view relays to the regular staging Pages backend, which still reported baseline `261353e19`. The D1 evidence above therefore comes from the shared PR slot, which also runs the candidate backend. [Independent published OpenAPI screenshot](independent-openapi.png)

The shared [Lite pipeline](https://github.com/ZenUml/conf-app/actions/runs/50751426490) and [selected E2E child run](https://github.com/ZenUml/conf-app/actions/runs/50753156192) passed on the authorized candidate.
