# Mermaid gallery · Storybook

Chrome, 1220 × 880. Each pair shows the same gallery or dialog on dca3e8d9b and 3ccd67a55. Open either image at full resolution.

| Example | Before | After |
|---|---|---|
| All six | ![Original gallery](before/gallery.png) | ![Updated gallery](after/gallery.png) |
| From payment to shipping | ![Original shipping](before/detail-0.png) | ![Updated shipping](after/detail-0.png) |
| One login, two apps | ![Original login](before/detail-1.png) | ![Updated login](after/detail-1.png) |
| Order status changes | ![Original states](before/detail-4.png) | ![Updated states](after/detail-4.png) |
| Plan a product release | ![Original Gantt](before/detail-5.png) | ![Updated Gantt](after/detail-5.png) |

The local iframe test failed on the original shipping node. It passed on all four examples after the change. 92 unit tests and the Lite build passed. The same sources passed through the macro whitespace, renderer and SVG sizing functions in Chrome. All 64 sampled elements matched for colors, borders, label sizes and weights where applicable. Font fallback lists vary by host. No Confluence page was edited. This check does not cover the live macro editor, Forge Tunnel or CI staging.

## Independent Confluence DEV 2.4.0 · 3ccd67a55

The isolated account verified the build at runtime, the four Mermaid palettes, label backgrounds, date sizes, all six zoom nodes and keyboard focus. The shell appeared after 6.3 s and all six drawings after 16.2 s in this cold run. A Swagger chunk returned 404, but the API tab showed both operations and parameters, without Try it out or live order requests. This DEV uses the QA pilot override and analytics sink.

![DEV gallery](native/gallery.png)

[Shipping](native/detail-0.png) · [Login](native/detail-1.png) · [Order states](native/detail-4.png) · [Release](native/detail-5.png)
