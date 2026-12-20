# Stable Lite welcome previews

Storybook story `modal-welcome--welcome`, Chrome at 950 × 460 CSS pixels. Open the story and select Mermaid, draw.io and OpenAPI in order. The screenshots use the same viewport and fixture. Measurements are in CSS pixels.

| Build | Tab | Tab top | Row height | Card top | Card height | Dialog height |
|---|---|---:|---:|---:|---:|---:|
| 0f37628b3 | Mermaid and draw.io | 69.40625 | 42.5 | 130.90625 | 277.671875 | 460 |
| 0f37628b3 | OpenAPI | 77 | 42.5 | 138.5 | 262.5 | 460 |
| f907742db | All three | 69.40625 | 42.5 | 130.90625 | 277.671875 | 460 |

The shorter API preview moved the vertically centered group down. The shared preview now reserves the SVG drawing ratio for every tab. The Playwright test in `tests/e2e-tests/tests/insert/lite-welcome-gallery.spec.ts` compares the active panel, tab row and dialog across all three states. The same test failed against 0f37628b3 with only the test added and passed against f907742db using the loopback Forge iframe fixture. See [failure](red.log), [pass](green.log), [before measurements](before/measure.log) and [after measurements](after/measure.log).

Local Storybook also verified keyboard and pointer switching, all six examples, API docs, focus restoration and independent entry. No live Forge Tunnel or CI staging result is claimed here.
