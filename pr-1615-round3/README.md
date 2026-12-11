# PR #1615 — More menu frame fit

Candidate `be2cf87e` via the internal Lite `pr-1615` Forge slot. [Deployment](https://github.com/ZenUml/conf-app/actions/runs/48747670948). Build log asset index-Byk4UCa5.js in the browser: matched.

Tested merge candidate `48d7622c` (PR head `be2cf87e`). Headless Chromium. The browser opened a real Confluence page and changed only the outer width of each loaded Forge iframe. More was opened by a trusted pointer click. PASS requires the loaded renderer, the exact iframe width, both menu edges and menu label rectangles inside the horizontal viewport, successful hit testing, and unchanged header row membership when More opened. Each applicable cell links to a real screenshot. The separate Feedback tab still overlays the right edge of a few very narrow captures. That is independent of iframe clipping, and its placement was not changed.

The settled row and More membership matched the staging baseline in all ten Sequence cells. The staging baseline bundle was `index-Ci9TcpA0.js`. At 99 px its Sequence Embed menu occupied x −181.8…28.2 and at 197 px x −93.8…116.2. See [baseline measurements](before/sequence-measurements.json) and the [99 px](before/sequence-embed-99.png) and [197 px](before/sequence-embed-197.png) screenshots. The [Storybook 99 px](storybook/header-more-embed-99.png) and [197 px](storybook/header-more-embed-197.png) screenshots are independent local evidence.

### Desktop 1440 × 900 · 65/65 applicable cells passed

| Viewer | Content type | 99 px | 112 px | 197 px | 316 px | 686 px |
| --- | --- | --- | --- | --- | --- | --- |
| Inline | Sequence | [PASS](live/sequence-inline-99.png) | [PASS](live/sequence-inline-112.png) | [PASS](live/sequence-inline-197.png) | [PASS](live/sequence-inline-316.png) | [PASS](live/sequence-inline-686.png) |
| Embed | Sequence | [PASS](live/sequence-embed-99.png) | [PASS](live/sequence-embed-112.png) | [PASS](live/sequence-embed-197.png) | [PASS](live/sequence-embed-316.png) | [PASS](live/sequence-embed-686.png) |
| Inline | Mermaid | [PASS](live/mermaid-inline-99.png) | [PASS](live/mermaid-inline-112.png) | [PASS](live/mermaid-inline-197.png) | [PASS](live/mermaid-inline-316.png) | [PASS](live/mermaid-inline-686.png) |
| Embed | Mermaid | [PASS](live/mermaid-embed-99.png) | [PASS](live/mermaid-embed-112.png) | [PASS](live/mermaid-embed-197.png) | [PASS](live/mermaid-embed-316.png) | [PASS](live/mermaid-embed-686.png) |
| Inline | PlantUML | [PASS](live/plantuml-inline-99.png) | [PASS](live/plantuml-inline-112.png) | [PASS](live/plantuml-inline-197.png) | [PASS](live/plantuml-inline-316.png) | [PASS](live/plantuml-inline-686.png) |
| Embed | PlantUML | [PASS](live/plantuml-embed-99.png) | [PASS](live/plantuml-embed-112.png) | [PASS](live/plantuml-embed-197.png) | [PASS](live/plantuml-embed-316.png) | [PASS](live/plantuml-embed-686.png) |
| Inline | Markdown | [PASS](live/markdown-inline-99.png) | [PASS](live/markdown-inline-112.png) | [PASS](live/markdown-inline-197.png) | [PASS](live/markdown-inline-316.png) | [PASS](live/markdown-inline-686.png) |
| Embed | Markdown | [PASS](live/markdown-embed-99.png) | [PASS](live/markdown-embed-112.png) | [PASS](live/markdown-embed-197.png) | [PASS](live/markdown-embed-316.png) | [PASS](live/markdown-embed-686.png) |
| Inline | DrawIO Graph (2 pages) | [PASS](live/graph-inline-99.png) | [PASS](live/graph-inline-112.png) | [PASS](live/graph-inline-197.png) | [PASS](live/graph-inline-316.png) | [PASS](live/graph-inline-686.png) |
| Embed | DrawIO Graph (2 pages) | [PASS](live/graph-embed-99.png) | [PASS](live/graph-embed-112.png) | [PASS](live/graph-embed-197.png) | [PASS](live/graph-embed-316.png) | [PASS](live/graph-embed-686.png) |
| Inline | OpenAPI | [PASS](live/openapi-inline-99.png) | [PASS](live/openapi-inline-112.png) | [PASS](live/openapi-inline-197.png) | [PASS](live/openapi-inline-316.png) | [PASS](live/openapi-inline-686.png) |
| Embed | OpenAPI | [PASS](live/openapi-embed-99.png) | [PASS](live/openapi-embed-112.png) | [PASS](live/openapi-embed-197.png) | [PASS](live/openapi-embed-316.png) | [PASS](live/openapi-embed-686.png) |
| Inline | AsyncAPI | [PASS](live/asyncapi-inline-99.png) | [PASS](live/asyncapi-inline-112.png) | [PASS](live/asyncapi-inline-197.png) | [PASS](live/asyncapi-inline-316.png) | [PASS](live/asyncapi-inline-686.png) |
| Embed | AsyncAPI | N/A¹ | N/A¹ | N/A¹ | N/A¹ | N/A¹ |

[Browser measurements](live/measurements.json)

### Desktop 1728 × 1117 · 65/65 applicable cells passed

| Viewer | Content type | 99 px | 112 px | 197 px | 316 px | 686 px |
| --- | --- | --- | --- | --- | --- | --- |
| Inline | Sequence | [PASS](desktop-1728/sequence-inline-99.png) | [PASS](desktop-1728/sequence-inline-112.png) | [PASS](desktop-1728/sequence-inline-197.png) | [PASS](desktop-1728/sequence-inline-316.png) | [PASS](desktop-1728/sequence-inline-686.png) |
| Embed | Sequence | [PASS](desktop-1728/sequence-embed-99.png) | [PASS](desktop-1728/sequence-embed-112.png) | [PASS](desktop-1728/sequence-embed-197.png) | [PASS](desktop-1728/sequence-embed-316.png) | [PASS](desktop-1728/sequence-embed-686.png) |
| Inline | Mermaid | [PASS](desktop-1728/mermaid-inline-99.png) | [PASS](desktop-1728/mermaid-inline-112.png) | [PASS](desktop-1728/mermaid-inline-197.png) | [PASS](desktop-1728/mermaid-inline-316.png) | [PASS](desktop-1728/mermaid-inline-686.png) |
| Embed | Mermaid | [PASS](desktop-1728/mermaid-embed-99.png) | [PASS](desktop-1728/mermaid-embed-112.png) | [PASS](desktop-1728/mermaid-embed-197.png) | [PASS](desktop-1728/mermaid-embed-316.png) | [PASS](desktop-1728/mermaid-embed-686.png) |
| Inline | PlantUML | [PASS](desktop-1728/plantuml-inline-99.png) | [PASS](desktop-1728/plantuml-inline-112.png) | [PASS](desktop-1728/plantuml-inline-197.png) | [PASS](desktop-1728/plantuml-inline-316.png) | [PASS](desktop-1728/plantuml-inline-686.png) |
| Embed | PlantUML | [PASS](desktop-1728/plantuml-embed-99.png) | [PASS](desktop-1728/plantuml-embed-112.png) | [PASS](desktop-1728/plantuml-embed-197.png) | [PASS](desktop-1728/plantuml-embed-316.png) | [PASS](desktop-1728/plantuml-embed-686.png) |
| Inline | Markdown | [PASS](desktop-1728/markdown-inline-99.png) | [PASS](desktop-1728/markdown-inline-112.png) | [PASS](desktop-1728/markdown-inline-197.png) | [PASS](desktop-1728/markdown-inline-316.png) | [PASS](desktop-1728/markdown-inline-686.png) |
| Embed | Markdown | [PASS](desktop-1728/markdown-embed-99.png) | [PASS](desktop-1728/markdown-embed-112.png) | [PASS](desktop-1728/markdown-embed-197.png) | [PASS](desktop-1728/markdown-embed-316.png) | [PASS](desktop-1728/markdown-embed-686.png) |
| Inline | DrawIO Graph (2 pages) | [PASS](desktop-1728/graph-inline-99.png) | [PASS](desktop-1728/graph-inline-112.png) | [PASS](desktop-1728/graph-inline-197.png) | [PASS](desktop-1728/graph-inline-316.png) | [PASS](desktop-1728/graph-inline-686.png) |
| Embed | DrawIO Graph (2 pages) | [PASS](desktop-1728/graph-embed-99.png) | [PASS](desktop-1728/graph-embed-112.png) | [PASS](desktop-1728/graph-embed-197.png) | [PASS](desktop-1728/graph-embed-316.png) | [PASS](desktop-1728/graph-embed-686.png) |
| Inline | OpenAPI | [PASS](desktop-1728/openapi-inline-99.png) | [PASS](desktop-1728/openapi-inline-112.png) | [PASS](desktop-1728/openapi-inline-197.png) | [PASS](desktop-1728/openapi-inline-316.png) | [PASS](desktop-1728/openapi-inline-686.png) |
| Embed | OpenAPI | [PASS](desktop-1728/openapi-embed-99.png) | [PASS](desktop-1728/openapi-embed-112.png) | [PASS](desktop-1728/openapi-embed-197.png) | [PASS](desktop-1728/openapi-embed-316.png) | [PASS](desktop-1728/openapi-embed-686.png) |
| Inline | AsyncAPI | [PASS](desktop-1728/asyncapi-inline-99.png) | [PASS](desktop-1728/asyncapi-inline-112.png) | [PASS](desktop-1728/asyncapi-inline-197.png) | [PASS](desktop-1728/asyncapi-inline-316.png) | [PASS](desktop-1728/asyncapi-inline-686.png) |
| Embed | AsyncAPI | N/A¹ | N/A¹ | N/A¹ | N/A¹ | N/A¹ |

[Browser measurements](desktop-1728/measurements.json)

¹ The Lite manifest does not install the standalone AsyncAPI Embed macro. The AsyncAPI inline macro is exercised where its viewer renders.

Cleanup: all fourteen current PR fixture records were purged. Follow-up reads returned HTTP 404 in both current and trash views. Earlier matrix and baseline fixtures were also purged.

[Storybook regression and inherited header-settle results](storybook/validation.md). The two narrow Embed tests were rerun and passed on current head `be2cf87e`.
