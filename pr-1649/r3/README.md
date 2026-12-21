# Lite welcome and survey verification

Product revision `ff0976315`. Head `0fada1ece` adds only the missing feedback classification to the survey browser test. [CI run](https://github.com/ZenUml/conf-app/actions/runs/50715321435).

## Matching examples

The thumbnails use the gallery sources. Mermaid asks “In stock?”, draw.io uses the same Catalog and Orders colors, and both API operations stay visible. At a 648 px dialog width the API lettering measures 12.58 CSS px. The generated PNGs are 5,314, 6,501 and 7,042 bytes. The stale-input check rejected a changed source before regeneration.

| Dialog | Tab | Before (Storybook) | After (Storybook) | Installed DEV 2.11.0 |
| --- | --- | --- | --- | --- |
| 648 | Mermaid | [Before](before/sb-648Mermaid.png) | [After](after/sb-648Mermaid.png) | [DEV](native/dialog-768Mermaid.png) |
| 648 | draw.io | [Before](before/sb-648draw.io.png) | [After](after/sb-648draw.io.png) | [DEV](native/dialog-768draw.io.png) |
| 648 | OpenAPI | [Before](before/sb-648OpenAPI.png) | [After](after/sb-648OpenAPI.png) | [DEV](native/dialog-768OpenAPI.png) |
| 904 | Mermaid | [Before](before/sb-904Mermaid.png) | [After](after/sb-904Mermaid.png) | [DEV](native/dialog-1024Mermaid.png) |
| 904 | draw.io | [Before](before/sb-904draw.io.png) | [After](after/sb-904draw.io.png) | [DEV](native/dialog-1024draw.io.png) |
| 904 | OpenAPI | [Before](before/sb-904OpenAPI.png) | [After](after/sb-904OpenAPI.png) | [DEV](native/dialog-1024OpenAPI.png) |
| 950 | Mermaid | [Before](before/sb-950Mermaid.png) | [After](after/sb-950Mermaid.png) | [DEV](native/dialog-1280Mermaid.png) |
| 950 | draw.io | [Before](before/sb-950draw.io.png) | [After](after/sb-950draw.io.png) | [DEV](native/dialog-1280draw.io.png) |
| 950 | OpenAPI | [Before](before/sb-950OpenAPI.png) | [After](after/sb-950OpenAPI.png) | [DEV](native/dialog-1280OpenAPI.png) |

## Checks and scope

- First run failed six eligibility checks and three title assertions. After the change, 110 targeted unit tests and four local browser tests passed. The missing feedback classification failed the taxonomy suite on CI and locally, then all 66 taxonomy tests passed.
- Real Forge Tunnel with scoped eligibility, claim and event fixtures showed [survey priority and retry](final-survey.png), the [welcome](final-welcome.png), [loading cards](final-loading.png) and [gallery](final-gallery.png).
- In the independent installation, the authenticated survey GET returned HTTP 200 with no assignment, no claim or dialog, and zero D1 rows. With the local KV assignment restored, the same GET returned the welcome arm. The claim POST succeeded and one row was recorded. This test used an isolated worker and real Forge requests. Only the close-button event was allowed through to Mixpanel in this check. Raw export returned one matching event. The subsequent DEV build routes all telemetry back to the test sink.
- Local Chromium with 220 ms per eligibility GET, seven alternating warm pairs measured from navigation to two animation frames after the title appeared. Old times were 892, 911, 855, 951, 1027, 868, 1147 ms (median 911). New times were 817, 609, 719, 846, 752, 642, 847 ms (median 752). One GET replaces two. These are local timings, not production latency estimates.
- One installed Apps navigation with 400 ms latency and 50 KB/s throughput requested the gallery frame at 3,204 ms and navigated at 3,773 ms. The loading template parsed at 3,840 ms and six placeholders mounted at 3,925 ms while the frame still had zero height. It acquired height at 3,979 ms and painted at 3,998 ms. Cards appeared at 5,062 ms. The app cannot draw outside its iframe.
