# Lite rollout review · d851cd7cd

The baseline is the reviewed 0fada1ece build. Production Vite builds, uncompressed bytes. Total includes HTML plus scripts and links referenced by it.

| Product | Entry HTML | Entry JS | Direct assets | Total |
| --- | ---: | ---: | ---: | ---: |
| Lite | 5,022 → 3,466 | 1,246,751 → 1,233,846 | 37 → 36 | 1,855,391 → 1,836,052 |
| Full | 3,466 → 3,466 | 1,245,094 → 1,232,058 | 36 → 36 | 1,851,061 → 1,833,256 |
| Diagramly | 3,125 → 3,046 | 1,209,627 → 1,195,839 | 32 → 31 | 1,781,827 → 1,762,211 |
| AsyncAPI | 3,466 → 3,387 | 1,243,617 → 1,229,823 | 36 → 35 | 1,849,209 → 1,829,532 |

## Unassigned published page

A Chromium fixture ran the production bundles with instrumented Forge operations, no assignment and a successful empty survey. [Counts and variant audit](audit.log). Including common renderer prefetch requests, main ce32ea4be and the candidate both made 78 browser requests with the same normalized paths. Before review there were 80. Both main and the candidate made seven bridge calls, including one context read and the existing survey request. Before review there were eight, including two context reads. No claim or dialog. These counts cover the test host and frame, not Confluence's own traffic.

The built-manifest regression first found an extra static sample helper and an unconditional pilot import on 53e9c2693. The collector now exposes the same predicate, the survey imports validation only for an actual assignment and the dashboard route loads only for its own pages. This defers the tutorial chunk on the Apps dashboard and admin Get Started page. Four generated manifests and the emitted JS and CSS contain the gallery entry and welcome UI only for Lite. The modal uses the shared main resource. Shared tracking code can recognize the route names but cannot mount either UI.

## Tests and evidence

- Block ordinary entry bootstrap. Before, the bridge ran and the template shipped. After, neither happens. Direct gallery visits went from one attribution GET to zero. A separate Confluence banner may perform its own routine lookup. The direct gallery view omits arm and experiment, and opening a card sends no pilot event.
- Start two real Chromium tabs on a published-page fixture. One claim, one modal. With no assignment, one existing survey GET, zero claims and zero dialogs.
- Delay the survey request 2,400 ms and stall the welcome store. The old result missed the 2,500 ms deadline. The matching survey now returns without a pilot lookup. Remove site URL and the welcome does no D1 or KV read. Introduce a Full install between lookup and claim and neither the claim nor a new lookup admits the viewer. Old installations and uncertain exemption decisions also suppress the welcome.
- Local Chromium with the real SDK and intercepted transport recorded one dismissal per close method, with no URL properties. [Intercept summary](sdk.log). No events were sent to the analytics project.
- [Storybook welcome](story/sb-648OpenAPI.png), [independent gallery](story/sb-independent.png), [gallery after welcome](story/sb-from-welcome.png). Nine previews fit at 648, 904 and 950 px.
- Forge Tunnel in an isolated browser, matching CLI account, scoped eligibility, content, claim and analytics fixtures. [Welcome](final-welcome.png), [skeleton with gallery component stalled](final-loading.png), [six cards](final-gallery.png), [survey](final-survey.png).
- [Without the additional renderer prefetch files](dry-audit.log) the request counts are 61 on main, 63 before review and 61 on the candidate. The request paths match main under both conditions. On intermediate 02af44222 the first local gallery placeholder check timed out at five seconds during concurrent builds. The same six browser tests passed on rerun with unchanged assertions and timeouts.

## Installed DEV 2.13.0

In an isolated browser, the deployed candidate emitted one shown event and exactly one dismissal per test. [X](x-dialog.png) produced close_button. [Escape](esc-dialog.png) produced escape. Both dialogs closed. [Final SDK field names](dev-intercepts.json) contain no URL, referrer, path, host or location properties. Identifiers and field values are omitted. The QA build uses an isolated backend and analytics sink. No events were delivered to the analytics project.

The first local SDK run did not observe Escape within 1.2 seconds. An unchanged rerun captured all three methods, including host_close. The separate installed checks used a 3.8-second observation window. The final local candidate also passed 164 targeted unit tests, two built-asset checks and all six Chromium tests.
