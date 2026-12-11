# PR 1621 site attribution evidence

Baseline `6a8f5016d`. Revised PR head `eb8f01917`. The CI staging preview deployed merge candidate `173ac39acb33ae3825b336582260c3b60bd1e546` in [PR validation](https://github.com/ZenUml/conf-app/actions/runs/48788935988). The Forge relay was unchanged by the final redirect-mode fix.

An existing disposable page was updated on an internal preview site. The Pages log reported a successful receiver response and a site-mapping upsert. The probe matched the D1 fact and archive on the exact page, site, version and Lite application, checked the current domain mapping, and verified that neither a title field nor the synthetic title value was stored. Only the check results are published.

The local handler test uses synthetic identities and covers correct, cold and stale D1 mappings. No live mappings were changed to create those test cases.

See [live terminal output](attribution-staging.txt), [its capture](attribution-staging.png), and [local before/after results](local-three-cases.txt).
