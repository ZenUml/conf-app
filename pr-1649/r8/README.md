# Lite welcome release candidate

Captured on the isolated Forge QA installation, version 2.14.0, from application revision ab43b4dd8. The final PR head 3f0603b54 adds only a test and documentation. The figures contain synthetic examples.

- Welcome displayed, preview images finished loading, and all three tabs were selected. The default tab does not emit a change event. See [Mermaid](tab-Mermaid.png), [draw.io](tab-draw.io.png) and [OpenAPI](tab-OpenAPI.png).
- The welcome button opened the [gallery](handoff-gallery.png), and its first card opened the [expanded diagram](handoff-example.png). The observed click, arrival and example events used the isolated analytics sink.
- X and Escape both closed the modal. Each produced one dismissal, respectively close_button and escape. Intercepted welcome events contained no address fields.
- A fresh browser session opened the [gallery from Apps](direct-gallery.png) and an [example](direct-example.png). It emitted zero welcome events. The first attempt clicked from the home view but did not surface the gallery frame within the observation window. The verified run started on a published page and followed the Apps menu.

The endpoint suite passes 25 tests with one worker. Its recovery case releases a late positive KV response after the first GET returns empty, verifies zero claims, then verifies that the next GET and POST succeed.
