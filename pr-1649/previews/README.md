# Lite welcome previews · `da3fa222d`

The original dialog used hand-positioned shapes and HTML. The replacement loads one 840 × 236 PNG for the selected tab. Mermaid and draw.io have compact source files. The API preview captures the two collapsed operations of the same Swagger UI component and specification as the live gallery.

The Storybook captures compare `82a86a261` with `da3fa222d`. Native captures use the isolated development installation with test eligibility and an analytics sink. All captures show only the dialog.

| Modal width | Preview | Storybook before | Storybook after | Forge DEV after |
|---|---|---|---|---|
| 648 | Mermaid | ![Mermaid at 648](before/sb-648Mermaid.png) | ![Mermaid at 648](after/sb-648Mermaid.png) | ![Mermaid at 648](native/dialog-768Mermaid.png) |
| 648 | draw.io | ![draw.io at 648](before/sb-648draw.io.png) | ![draw.io at 648](after/sb-648draw.io.png) | ![draw.io at 648](native/dialog-768draw.io.png) |
| 648 | OpenAPI | ![OpenAPI at 648](before/sb-648OpenAPI.png) | ![OpenAPI at 648](after/sb-648OpenAPI.png) | ![OpenAPI at 648](native/dialog-768OpenAPI.png) |
| 904 | Mermaid | ![Mermaid at 904](before/sb-904Mermaid.png) | ![Mermaid at 904](after/sb-904Mermaid.png) | ![Mermaid at 904](native/dialog-1024Mermaid.png) |
| 904 | draw.io | ![draw.io at 904](before/sb-904draw.io.png) | ![draw.io at 904](after/sb-904draw.io.png) | ![draw.io at 904](native/dialog-1024draw.io.png) |
| 904 | OpenAPI | ![OpenAPI at 904](before/sb-904OpenAPI.png) | ![OpenAPI at 904](after/sb-904OpenAPI.png) | ![OpenAPI at 904](native/dialog-1024OpenAPI.png) |
| 950 | Mermaid | ![Mermaid at 950](before/sb-950Mermaid.png) | ![Mermaid at 950](after/sb-950Mermaid.png) | ![Mermaid at 950](native/dialog-1280Mermaid.png) |
| 950 | draw.io | ![draw.io at 950](before/sb-950draw.io.png) | ![draw.io at 950](after/sb-950draw.io.png) | ![draw.io at 950](native/dialog-1280draw.io.png) |
| 950 | OpenAPI | ![OpenAPI at 950](before/sb-950OpenAPI.png) | ![OpenAPI at 950](after/sb-950OpenAPI.png) | ![OpenAPI at 950](native/dialog-1280OpenAPI.png) |

## Forge Tunnel

![Welcome in the native modal served through Forge Tunnel](tunnel/final-welcome.png)

The CLI and dedicated browser matched. The tunnel served the Vite entry at the loopback root. The previous route builder returned no gallery path there. A regression reproduced this before the fix. The tunnel now uses the validated Forge context at that root and retains the normal CDN path elsewhere. Browser fixtures supplied flag, assignment, listing and claim responses. Keyboard navigation, switching tabs, all six renderers, zoom, read-only Swagger, return and reload passed. Live flag delivery and Mixpanel ingestion remain unverified.

## Checks and payload

The local iframe test failed on the old preview. All three tabs now have the same card height at each width, respectively 254, 271 and 278 px. Changing just the source or just the image failed the Lite build. Restoring them passed the build and renderer comparison in Chromium.

Entry JS and CSS fell from 5,783 to 4,130 bytes gzip. The initial PNG adds 5,036 bytes. The other tabs request 4,665 and 4,080 bytes on demand. Including shared dependencies and the first image, compressed bytes rose from 564,269 to 567,798. Across five alternating runs in local Chrome with a simulated bridge, median mount time was 120 → 113 ms. Including image decode it was 120 → 123 ms. These measurements exclude network latency.
