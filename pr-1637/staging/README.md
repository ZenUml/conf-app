# Lite PR slot browser verification

The [PR validation](https://github.com/ZenUml/conf-app/actions/runs/49193916949) deployed the merge candidate `bdb719bdee2ccaff0da7928aff8bce97ba99f54b` from base `fa7d54d7a` and head `cc3834e90`. The [deployment](https://github.com/ZenUml/conf-app/actions/runs/49193916949/job/151335549446) reported version 2.600.0. The [E2E run](https://github.com/ZenUml/conf-app/actions/runs/49194300700) tested its tree `decd4c9ce8095259dee66a7a2c229d8432b41fc6`. All 60 functional and 5 render cases passed. Both new fullscreen cases passed on their first attempt in [shard 8](https://github.com/ZenUml/conf-app/actions/runs/49194300700/job/151336793567). The Playwright step records cover the status, the comparison, returning to edit, keeping edits and confirming their removal in Confluence.

## Additional browser checks

The screenshots below show the deployed Pages frontend with the built-in standalone fixtures. The test supplied a no-op Forge bridge, blocked outside requests and used a fresh browser context for each case. The local browser could not authenticate to the PR Confluence site, so the independent signed-in check was skipped. The signed-in Confluence results above come from CI.

For each viewport (1440×900 and 1728×1117), check the loaded entry `index-BTxL-n5A.js` and editor modules `Workspace-B0zLkuy2.js` and `forge-swagger-editor-CphKqMWl.js` against the deployment. Use the PR Pages origin with either sandbox query below. A later deployment can change these assets.

1. Open `?sandbox=seq-edit`. Replace the sources of Sequence, PlantUML, Markdown and Mermaid in that order. The Document tab records the fifth change, switching the displayed type from Sequence to Mermaid. Return to Sequence. Check that every tab shows its own change. Cancel discard, discard only Sequence, then discard the remaining tabs. Both viewports showed 5 → 4 in 4 tabs → 3 in 3 tabs → No changes. There was no recovery draft left.
2. Open `?sandbox=openapi-edit`. Change Petstore API to Delivery API through Ace. The mirrored title and YAML yielded one change. The review showed the old and new titles without a tab selector. Return to edit, keep the edit at the confirmation, then confirm discard. Check the original spec, title and No changes after undo and the draft delay. Both viewports passed.

[Displayed type](./displayed-type.png) · [Discard scope](./discard-scope.png) · [OpenAPI review](./openapi-review.png)
