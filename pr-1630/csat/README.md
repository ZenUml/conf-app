# CSAT page-banner evidence

- Base implementation `16b531484f258a5e4927e989c7a8b4b72bd1f781`.
- Candidate frontend `0d1337d3ccf3a1dd88da1d64a8481757fdb08c2d`. The final PR head `da35f39166fe874048f629eea09f19927eb8db6d` changes the server default and preserves the tested frontend.
- Headless Chrome with Mixpanel isolated in each context, using fictional records. No live writes.

The baseline and candidate Storybook instances used the same story fixtures. Select 2/5 and Send in Conversation opened and Conversations off. The enabled banner shows Also email me. The disabled banner shows Thanks with no email option. The component regression verifies closure at three seconds.

Open View reply in B2 · Open at the newest message. The list was 140 px tall with 405 px of content. On the baseline it opened at scrollTop 0 and the latest message was clipped. On the candidate it opened at scrollTop 265, with the last message fully contained in the list, at both viewport sizes. Earlier messages are reachable by scrolling.

| Assertion | Baseline 1440 × 900 | Candidate 1440 × 900 | Candidate 1728 × 1117 |
|---|---|---|---|
| Enabled Send | [Capture](before-send-1440.png) | [Capture](on-1440.png) | [Capture](on-1728.png) |
| Disabled Send | No switch | [Capture](off-1440.png) | [Capture](off-1728.png) |
| Open a long thread | [Capture](before-newest-1440.png) | [Capture](newest-1440.png) | [Capture](newest-1728.png) |

The [staging baseline](staging-baseline-thread.png) was captured separately by the investigation worker using the Lite staging bundle, a headless robot session, and local response replay. It reproduces the clipping with a four-message fixture. It is distinct from the matched Storybook comparison above.

The single-worker CSAT banner suite passed 25 tests. The CSAT endpoint suite passed 14 tests, including absence of a KV opt-in for all four products, product-scoped reply lookup and claim, and availability of an unseen reply after re-enabling. The new scroll regression failed against the old layout and the two-product regression failed against the base endpoint. The four default-off tests failed before the server default changed.

Candidate Tunnel preflight was blocked because both saved headless Forge CLI profiles received HTTP 403 from the development identity endpoint. CI-selected validation and live staged candidate screenshots were still pending at evidence publication.
