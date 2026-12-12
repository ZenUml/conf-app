# Live CSAT validation

PR head `da35f39166fe874048f629eea09f19927eb8db6d`. The Lite PR slot ran merge candidate `c70b1d3392f5bca57696c55b267f01dad258975c`. The staging jobs deployed the PR head. Each browser run checked the Pages version and the Forge asset marker before interacting with the banner.

[Selected PR validation](https://github.com/ZenUml/conf-app/actions/runs/48914758037) and its [child E2E run](https://github.com/ZenUml/conf-app/actions/runs/48915374666) passed. [Lite staging](https://github.com/ZenUml/conf-app/actions/runs/48915085598) and [Full staging](https://github.com/ZenUml/conf-app/actions/runs/48915088544) deployed successfully.

Headless Chromium used the staging robot account from `agent-browser --session conf-app --restore=stg`. Browser contexts blocked Mixpanel and archive-producing analytics or page-capture routes. Tests reused existing Confluence pages without editing them. All CSAT messages were synthetic and staging D1 only.

1. With the product opt-in missing, submit 2/5 with a synthetic note. Check the actual Forge relay returned HTTP 200 with `{"disabled":true}` and `{"pending":false}` on the lookup. Check D1 has zero rows for that note. Capture Thanks without Also email me and observe the banner close.
2. With the product opted in, submit the same score to open A1. Seed the synthetic thread in staging D1. Reload for B1, select View reply, and verify B2 scrolls to the latest message. The scroll position was 324 px for a 464 px thread in a 140 px message list. The entire newest message was in view. Check one reply impression and resolve the fixture.

| Lite staging | 1440 × 900 | 1728 × 1117 |
|---|---|---|
| Off, Thanks | [Capture](staging-off-thanks-1440.png) | [Capture](staging-off-thanks-1728.png) |
| On, A1 | [Capture](staging-on-a1-1440.png) | [Capture](staging-on-a1-1728.png) |
| On, B1 | [Capture](staging-on-b1-1440.png) | [Capture](staging-on-b1-1728.png) |
| On, B2 | [Capture](staging-on-b2-1440.png) | [Capture](staging-on-b2-1728.png) |

| Lite PR slot | 1440 × 900 | 1728 × 1117 |
|---|---|---|
| Off, Thanks | [Capture](pr-off-thanks-1440.png) | [Capture](pr-off-thanks-1728.png) |
| On, A1 | [Capture](pr-on-a1-1440.png) | [Capture](pr-on-a1-1728.png) |
| On, B1 | [Capture](pr-on-b1-1440.png) | [Capture](pr-on-b1-1728.png) |
| On, B2 | [Capture](pr-on-b2-1440.png) | [Capture](pr-on-b2-1728.png) |

PR-slot replay ran after the automated E2E run finished, to avoid contention on the shared robot's reply impressions. Candidate screenshot and endpoint checks passed in the second fixture for each desktop size.
