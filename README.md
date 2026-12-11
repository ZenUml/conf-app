# PNG backup before and after

- Baseline head: `6a8f5016d6ff594e2245175a6805ea72bd5b47ee` (Lite staging build).
- Candidate head: `62cae4f1f0528d3b46e01a7a0b336958581895e3`; tested merge build `a957b97d3dbb392ee8eeb953aa49fc651beeade5`. [Preview deployment](https://github.com/ZenUml/conf-app/actions/runs/48791149679).
- Headless Chromium, viewport 1180 × 900, two independent internal Lite environments. The same two synthetic embed conditions were created in each environment. Screenshots are cropped to the macro content, so site layout differences can change the crop width.

| Probe | Baseline | Candidate |
| --- | --- | --- |
| Embed with a configured custom-content ID that responds 404 | Error panel, 0 capture nodes, one `convert_to_png / toPng_failed / external_icons` TypeError, one PNG-state property, no attachment | Same error panel, 0 capture nodes, no `convert_to_png` error, no PNG-state property, no attachment |
| Embed referencing a newly created PlantUML diagram | Rendered the diagram, one `plantuml_png_produced`, one persisted `image/png` attachment (96,792 bytes) | Same observed results |

## Steps and transport

1. Create a new page with one Embed macro pointing at a positively verified missing custom-content ID. On a second page, create an Embed pointing at new custom content with `diagramType: plantuml` and a simple Alice → Bob interaction. Use no pre-existing attachments.
2. Navigate to each page in headless Chromium. Observe the missing-embed panel and the healthy SVG, then take macro-only screenshots. List attachment and PNG-state properties via Confluence on the two newly created pages.
3. Each context was opened by `newMixpanelIsolatedContext`. Every matching browser analytics request was fulfilled locally. The accompanying log retains only the event names and a short allow-list of diagnostic properties. A bodyless or unrelated batch can have no retained rows. Zero counts are scoped to this probe and do not assert delivery to a production analytics sink.
4. The fixture pages were trashed after the probe. Permanent purge and deletion of all child custom content could not be verified from this session.

No customer environments or production writes. No claim is made about PDF/Word rendering, other Forge variants, or a production deploy.

## Additional candidate-only checks

Two healthy inline fixtures also produced real attachments on the same merge build. The [Graph](inline-graph.png) wrote a 4,635-byte PNG and [OpenAPI](inline-openapi.png) wrote a 19,374-byte PNG. Both rendered successfully. See the [intercepted request log and attachment assertions](inline-requests.json).
