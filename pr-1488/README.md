# PR #1488 evidence: sample-page diagrams excluded from the Lite space count

Build: PR head `78cbfea8b950ec21f61ab9483574c3b73381ebe5`, deployed by CI (PR validation run 47836233779) to the Lite `pr` slot on lite-dev.

Fixture in throwaway space `SPQ1488` (created for this check, deleted after):

| Content | pageId | body.samplePageId | Expected |
|---|---|---|---|
| 4 sample diagrams on the sample page (page property and label `zenuml-sample-page`) | 146833600 | 146833600 | not counted |
| 1 diagram the user added on the sample page | 146833600 | — | counted |
| 1 sample diagram copied to another page | 146800775 | 146833600 | counted |
| 100 ordinary diagrams on the other page | 146800775 | — | counted |

Results:

| Check | Old rule (every record) | Observed |
|---|---|---|
| Confluence custom-content records in the space (`records.txt`) | 106 | 106 records, 4 of them sample-on-own-page |
| KV `metrics:lite-dev:lite` space `SPQ1488`, written by the PR build's client count on first view (`kv-SPQ1488.json`) | 106 | 102 |
| Plan and usage row (`plan-usage-after-lite-dev.png`) | 106 / 100 | 102 / 100 |

Paywall enforcement (`cachedSpaceCount`) and Fullscreen recovery eligibility read the same KV record as Plan and usage, so they see 102.
