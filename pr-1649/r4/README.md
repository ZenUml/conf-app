# Lite welcome review · 53e9c2693

Baseline `0fada1ece`. Run the same production Vite build with PRODUCT_TYPE set to each variant. Sizes in bytes, uncompressed. The last pair counts index.html plus every script and link asset it references.

| Product | HTML before → after | Entry JS before → after | Linked assets | Total before → after |
| --- | ---: | ---: | ---: | ---: |
| Lite | 5,022 → 3,553 | 1,246,751 → 1,246,668 | 37 → 37 | 1,855,391 → 1,853,941 |
| Full | 3,466 → 3,466 | 1,245,094 → 1,245,063 | 36 → 36 | 1,851,061 → 1,850,921 |
| Diagramly | 3,125 → 3,046 | 1,209,627 → 1,208,483 | 32 → 31 | 1,781,827 → 1,779,515 |
| AsyncAPI | 3,466 → 3,387 | 1,243,617 → 1,242,476 | 36 → 35 | 1,849,209 → 1,846,845 |

The baseline HTML included a 1,469-byte loading template and invoked the bridge even with bootstrap blocked. The candidate uses existing initialization and shows placeholders after resolving the gallery route, before loading the Vue gallery component. It cannot show the placeholders before the entry script runs. All Lite sites get the read-only Apps entry. Only pilot sites can receive the dialog.

## Reproduction and scope

- Block ordinary entry bootstrap. Before, the bridge ran and the template shipped. After, neither happens. Direct gallery visits went from one attribution GET to zero. A separate Confluence banner may perform its own routine lookup. The direct gallery view omits arm and experiment, and opening a card sends no pilot event.
- Start two real Chromium tabs on a published-page fixture. One claim, one modal. With no assignment, one existing survey GET, zero claims and zero dialogs.
- Delay the survey request 2,400 ms and stall the welcome store. The old result missed the 2,500 ms deadline. The matching survey now returns without a pilot lookup. Remove site URL and the welcome does no D1 or KV read. Introduce a Full install between lookup and claim and neither the claim nor a new lookup admits the viewer. Old installations and uncertain exemption decisions also suppress the welcome.
- Local Chromium with the real SDK and intercepted transport recorded one dismissal per close method, with no URL properties. [Intercept summary](sdk2.log). No events were sent to the analytics project.
- Local suite with four workers passed 12,175 tests, three skipped. The first unconstrained attempt had worker RPC timeouts and two publish-timing failures. The same file then passed all eight tests alone. Both typecheck ratchets and the Lite build passed.
- [Storybook welcome](story/sb-648OpenAPI.png), [independent gallery](story/sb-independent.png), [gallery after welcome](story/sb-from-welcome.png). Nine previews fit at 648, 904 and 950 px.
- Forge Tunnel in an isolated browser, matching CLI account, scoped eligibility, content, claim and analytics fixtures. [Welcome](final-welcome.png), [skeleton with gallery component stalled](final-loading.png), [six cards](final-gallery.png), [survey](final-survey.png).
