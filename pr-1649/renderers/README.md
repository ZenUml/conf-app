# Live rendering in the Lite gallery

Baseline f907742db used hand-drawn previews. Candidate dca3e8d9bfafba09adcc66b3c5cf6b443c3bd7a3 renders bundled examples in the browser. Each card moves its existing drawing into the detail dialog and back. The welcome dialog still uses its own compact previews. At 950 × 460, all three welcome screenshots matched the previous version pixel for pixel.

| Example | Source and macro engine | Storybook | Isolated Lite DEV |
|---|---|---|---|
| Six cards | Gallery overview | [Gallery](storybook/gallery.png) | [Gallery](native/gallery.png) |
| From payment to shipping | Mermaid flowchart | [Detail](storybook/detail-0.png) | [Detail](native/detail-0.png) |
| One login, two apps | Mermaid flowchart | [Detail](storybook/detail-1.png) | [Detail](native/detail-1.png) |
| How store services interact | store.drawio XML, GraphViewer | [Detail](storybook/detail-2.png) | [Detail](native/detail-2.png) |
| Look up an order | ZenUML DSL, @zenuml/core | [Detail](storybook/detail-3.png) | [Detail](native/detail-3.png) |
| Look up an order → OpenAPI docs | OpenAPI 3.0.3, Swagger UI | [GET](storybook/swagger.png) | [GET](native/swagger.png) |
| Order status changes | Mermaid state diagram | [Detail](storybook/detail-4.png) | [Detail](native/detail-4.png) |
| Plan a product release | Mermaid Gantt chart | [Detail](storybook/detail-5.png) | [Detail](native/detail-5.png) |

Chrome, 1220 × 880 Storybook from-welcome story and 1440 × 900 Confluence independent Apps entry, cropped to the app. Open the six cards in order. On the fourth, switch to OpenAPI docs and expand GET. The isolated DEV build uses a separate remote, a test analytics sink and a test-only pilot override. No production flag delivery, analytics ingestion, formal Forge Tunnel or CI staging validation is claimed.

## Build and loading cost

The same local Chrome harness ran both Lite production builds with a simulated Forge bridge, cold browser contexts and local assets. Counts include JS, CSS, fonts and renderer resources requested by the app. Bytes are uncompressed file lengths and the sum of per-file gzip estimates. HTML, Confluence shell and real network latency are excluded. The initial gallery sample ends when every renderer has drawn content. Swagger is loaded on demand.

| Assets | Before raw / gzip bytes | After raw / gzip bytes |
|---|---:|---:|
| Gallery entry JS + CSS only | 7,562 / 3,254 | 17,226 / 6,850 |
| Gallery including dependencies | 1,871,158 / 564,266 | 11,026,726 / 2,676,449 |
| Additional API docs | 0 / 0 | 1,454,684 / 392,507 |
| Welcome entry JS + CSS only | 8,593 / 3,709 | 13,225 / 5,490 |
| Welcome including dependencies | 1,876,140 / 566,249 | 1,870,777 / 563,961 |

The welcome entry absorbs code previously shared with the gallery. Its cold load includes none of the four engines. The gallery reached all six drawings after 435, 594 and 438 ms on loopback. These are local timings, not a forecast of Forge latency.

In DEV 2.3.0 the gallery shell appeared at 6.50 s and all six drawings at 16.89 s in one cold test. The first temporary development package had omitted the Mermaid vendor folder. The replacement included the same Mermaid runtime as the production-mode Lite build. The browser also saw a 404 for a different Swagger asset filename on the host page. The gallery's own Swagger UI loaded, displayed both operations and expanded the path parameter. No order or remote validator requests were observed.
