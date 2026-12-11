# More menu follow-up for PR #1615

PR head `052bc819e0562b7522322b65522b86e830f3b737`, CI merge candidate `e71c35684d8e7ea336a7a5e6a8977cf65b5b4670`, live asset `index-D6yQFHqc.js`. [PR deployment](https://github.com/ZenUml/conf-app/actions/runs/48755024950).
Internal Lite staging main `3fc99f7d79a5da09a7a4613e62983c4c53dfa504`, live asset `index-DNif1_Sm.js`. Synthetic diagrams only, headless Chromium at 1440 × 900.

Each cell links to a real screenshot of the menu, first the PR and then main. **Pass** covers render readiness, exact target width, iframe/menu bounds, word boundaries, unobscured labels and unchanged row on opening. **Scroll** marks a menu with content below the fold. **Bottom** shows a short menu after scrolling. This is a menu regression matrix, not an exhaustive action suite.

## Natural frame height

| Viewer | Diagram | 99 px | 112 px | 197 px | 316 px | 686 px |
| --- | --- | --- | --- | --- | --- | --- |
| Inline | Sequence | [Pass](pr/sequence-inline-99.png) · [main](main/sequence-inline-99.png) · scroll | [Pass](pr/sequence-inline-112.png) · [main](main/sequence-inline-112.png) · scroll | [Pass](pr/sequence-inline-197.png) · [main](main/sequence-inline-197.png) | [Pass](pr/sequence-inline-316.png) · [main](main/sequence-inline-316.png) | [Pass](pr/sequence-inline-686.png) · [main](main/sequence-inline-686.png) |
| Embed | Sequence | [Pass](pr/sequence-embed-99.png) · [main](main/sequence-embed-99.png) | [Pass](pr/sequence-embed-112.png) · [main](main/sequence-embed-112.png) | [Pass](pr/sequence-embed-197.png) · [main](main/sequence-embed-197.png) | [Pass](pr/sequence-embed-316.png) · [main](main/sequence-embed-316.png) | [Pass](pr/sequence-embed-686.png) · [main](main/sequence-embed-686.png) |
| Inline | Mermaid | [Pass](pr/mermaid-inline-99.png) · [main](main/mermaid-inline-99.png) · scroll | [Pass](pr/mermaid-inline-112.png) · [main](main/mermaid-inline-112.png) · scroll | [Pass](pr/mermaid-inline-197.png) · [main](main/mermaid-inline-197.png) · scroll | [Pass*](pr/mermaid-inline-316.png) · [main](main/mermaid-inline-316.png) · scroll | [Pass](pr/mermaid-inline-686.png) · [main](main/mermaid-inline-686.png) |
| Embed | Mermaid | [Pass](pr/mermaid-embed-99.png) · [main](main/mermaid-embed-99.png) · scroll | [Pass](pr/mermaid-embed-112.png) · [main](main/mermaid-embed-112.png) · scroll | [Pass](pr/mermaid-embed-197.png) · [main](main/mermaid-embed-197.png) · scroll | [Pass*](pr/mermaid-embed-316.png) · [main](main/mermaid-embed-316.png) · scroll | [Pass](pr/mermaid-embed-686.png) · [main](main/mermaid-embed-686.png) |
| Inline | PlantUML | [Pass](pr/plantuml-inline-99.png) · [main](main/plantuml-inline-99.png) · scroll | [Pass](pr/plantuml-inline-112.png) · [main](main/plantuml-inline-112.png) · scroll | [Pass](pr/plantuml-inline-197.png) · [main](main/plantuml-inline-197.png) | [Pass](pr/plantuml-inline-316.png) · [main](main/plantuml-inline-316.png) | [Pass](pr/plantuml-inline-686.png) · [main](main/plantuml-inline-686.png) |
| Embed | PlantUML | [Pass](pr/plantuml-embed-99.png) · [main](main/plantuml-embed-99.png) · scroll | [Pass](pr/plantuml-embed-112.png) · [main](main/plantuml-embed-112.png) · scroll | [Pass](pr/plantuml-embed-197.png) · [main](main/plantuml-embed-197.png) | [Pass](pr/plantuml-embed-316.png) · [main](main/plantuml-embed-316.png) | [Pass](pr/plantuml-embed-686.png) · [main](main/plantuml-embed-686.png) |
| Inline | Markdown | [Pass](pr/markdown-inline-99.png) · [main](main/markdown-inline-99.png) | [Pass](pr/markdown-inline-112.png) · [main](main/markdown-inline-112.png) | [Pass](pr/markdown-inline-197.png) · [main](main/markdown-inline-197.png) | [Pass](pr/markdown-inline-316.png) · [main](main/markdown-inline-316.png) | [Pass](pr/markdown-inline-686.png) · [main](main/markdown-inline-686.png) |
| Embed | Markdown | [Pass](pr/markdown-embed-99.png) · [main](main/markdown-embed-99.png) | [Pass](pr/markdown-embed-112.png) · [main](main/markdown-embed-112.png) | [Pass](pr/markdown-embed-197.png) · [main](main/markdown-embed-197.png) | [Pass](pr/markdown-embed-316.png) · [main](main/markdown-embed-316.png) | [Pass](pr/markdown-embed-686.png) · [main](main/markdown-embed-686.png) |
| Inline | Draw.io graph | [Pass](pr/graph-inline-99.png) · [main](main/graph-inline-99.png) · scroll | [Pass](pr/graph-inline-112.png) · [main](main/graph-inline-112.png) · scroll | [Pass](pr/graph-inline-197.png) · [main](main/graph-inline-197.png) | [Pass](pr/graph-inline-316.png) · [main](main/graph-inline-316.png) | [Pass](pr/graph-inline-686.png) · [main](main/graph-inline-686.png) |
| Embed | Draw.io graph | [Pass](pr/graph-embed-99.png) · [main](main/graph-embed-99.png) · scroll | [Pass](pr/graph-embed-112.png) · [main](main/graph-embed-112.png) · scroll | [Pass](pr/graph-embed-197.png) · [main](main/graph-embed-197.png) | [Pass](pr/graph-embed-316.png) · [main](main/graph-embed-316.png) | [Pass](pr/graph-embed-686.png) · [main](main/graph-embed-686.png) |
| Inline | OpenAPI | [Pass](pr/openapi-inline-99.png) · [main](main/openapi-inline-99.png) | [Pass](pr/openapi-inline-112.png) · [main](main/openapi-inline-112.png) | [Pass](pr/openapi-inline-197.png) · [main](main/openapi-inline-197.png) | [Pass](pr/openapi-inline-316.png) · [main](main/openapi-inline-316.png) | [Pass](pr/openapi-inline-686.png) · [main](main/openapi-inline-686.png) |
| Embed | OpenAPI | [Pass](pr/openapi-embed-99.png) · [main](main/openapi-embed-99.png) | [Pass](pr/openapi-embed-112.png) · [main](main/openapi-embed-112.png) | [Pass](pr/openapi-embed-197.png) · [main](main/openapi-embed-197.png) | [Pass](pr/openapi-embed-316.png) · [main](main/openapi-embed-316.png) | [Pass](pr/openapi-embed-686.png) · [main](main/openapi-embed-686.png) |
| Inline | AsyncAPI | [Pass](pr/asyncapi-inline-99.png) · [main](main/asyncapi-inline-99.png) | [Pass](pr/asyncapi-inline-112.png) · [main](main/asyncapi-inline-112.png) | [Pass](pr/asyncapi-inline-197.png) · [main](main/asyncapi-inline-197.png) | [Pass](pr/asyncapi-inline-316.png) · [main](main/asyncapi-inline-316.png) | [Pass](pr/asyncapi-inline-686.png) · [main](main/asyncapi-inline-686.png) |
| Embed | AsyncAPI | N/A | N/A | N/A | N/A | N/A |

**Summary.** 65 paired cells. 35 main menus fit horizontally without wrapping, and 35 kept main width, single-line labels and the same visible labels at equivalent card and iframe heights. 28 PR menus wrapped at word boundaries.

## Mermaid at exactly 146 px high

| Viewer | Diagram | 99 px | 112 px | 197 px | 316 px | 686 px |
| --- | --- | --- | --- | --- | --- | --- |
| Inline | Mermaid | [Pass](pr/height-146/mermaid-inline-99.png) · [main](main/height-146/mermaid-inline-99.png) · scroll · [bottom](pr/height-146/mermaid-inline-99-bottom.png) | [Pass](pr/height-146/mermaid-inline-112.png) · [main](main/height-146/mermaid-inline-112.png) · scroll · [bottom](pr/height-146/mermaid-inline-112-bottom.png) | [Pass](pr/height-146/mermaid-inline-197.png) · [main](main/height-146/mermaid-inline-197.png) · scroll · [bottom](pr/height-146/mermaid-inline-197-bottom.png) | [Pass*](pr/height-146/mermaid-inline-316.png) · [main](main/height-146/mermaid-inline-316.png) · scroll · [bottom](pr/height-146/mermaid-inline-316-bottom.png) | [Pass](pr/height-146/mermaid-inline-686.png) · [main](main/height-146/mermaid-inline-686.png) |
| Embed | Mermaid | [Pass](pr/height-146/mermaid-embed-99.png) · [main](main/height-146/mermaid-embed-99.png) · scroll · [bottom](pr/height-146/mermaid-embed-99-bottom.png) | [Pass](pr/height-146/mermaid-embed-112.png) · [main](main/height-146/mermaid-embed-112.png) · scroll · [bottom](pr/height-146/mermaid-embed-112-bottom.png) | [Pass](pr/height-146/mermaid-embed-197.png) · [main](main/height-146/mermaid-embed-197.png) · scroll · [bottom](pr/height-146/mermaid-embed-197-bottom.png) | [Pass*](pr/height-146/mermaid-embed-316.png) · [main](main/height-146/mermaid-embed-316.png) · scroll · [bottom](pr/height-146/mermaid-embed-316-bottom.png) | [Pass](pr/height-146/mermaid-embed-686.png) · [main](main/height-146/mermaid-embed-686.png) |

**Summary.** 10 paired cells. 4 main menus fit horizontally without wrapping, and 4 kept main width, single-line labels and the same visible labels at equivalent card and iframe heights. 6 PR menus wrapped at word boundaries.

## Why the 316 px Mermaid captures differ at first

The staging page has a site-specific License notice below the diagram. Before opening More, that makes the staging card 377.19 px high versus 111.19 px on the PR site, even inside the same forced 146 px iframe. Both versions cap the menu at the earlier of the card and iframe bottoms. Test-only hiding of the staging notice matched the card heights at 111.19 px. The menu was then identical on both surfaces: 214.81 px wide, 66 px visible scroll area, “Relationship highlights” and “Source” above the fold. The PR does not change license behavior or the height bound for an unwrapped menu.

| Viewer at 316 × 146 px | Main, matching the short card | PR, actual short card |
| --- | --- | --- |
| Inline | [Main](matched-card/main/mermaid-inline-316.png) | [PR](matched-card/pr/mermaid-inline-316.png) |
| Embed | [Main](matched-card/main/mermaid-embed-316.png) | [PR](matched-card/pr/mermaid-embed-316.png) |

At 686 × 146 px on both viewers, the 214.81 px menu matches main and all four labels are visible without wrapping. Both builds show the same Mermaid Embed items at all tested widths after the highlight renderer attaches. The earlier missing toggle did not reproduce with renderer readiness confirmed.

## Sampled pointer actions

| Check | Result |
| --- | --- |
| mermaid zoom round trip | Pass after reopening More · [screenshot](actions/pr/mermaid-zoom-reopen.png) The item stayed disabled while the original menu remained open. 0.155×, 0.171×, 0.188×, 0.171×, 0.155× |
| plantuml zoom round trip | Pass after reopening More · [screenshot](actions/pr/plantuml-zoom-reopen.png) The item stayed disabled while the original menu remained open. 0.318×, 0.349×, 0.384×, 0.349×, 0.318× |
| sequence spilled Edit | Pass · [screenshot](actions/sequence-spilled-edit-after.png)  |
| graph spilled Edit | Pass · [screenshot](actions/graph-spilled-edit-after.png) Graph editor modal and its iframe opened. The inner editor canvas was not verified. |
| natural full-width inline Mermaid | Pass · [screenshot](actions/inline-mermaid-1-columns.png) Natural width 760 px. |
| natural 2-column inline Mermaid | Pass · [screenshot](actions/inline-mermaid-2-columns.png) Natural width 356 px. |
| natural 3-column inline Mermaid | Pass · [screenshot](actions/inline-mermaid-3-columns.png) Natural width 221 px. |
| natural full-width embed Sequence | Pass · [screenshot](actions/embed-sequence-1-columns.png) Natural width 760 px. |
| natural 2-column embed Sequence | Pass · [screenshot](actions/embed-sequence-2-columns.png) Natural width 356 px. |
| natural 3-column embed Sequence | Pass · [screenshot](actions/embed-sequence-3-columns.png) Natural width 221 px. |

Zoom out initially stayed disabled in the open menu after Zoom in, even after the native viewport button enabled. Closing and reopening More enabled the item and allowed Zoom out. [PR zoom measurements](actions/zoom-reopen-pr.json) and [main zoom measurements](actions/zoom-reopen-main.json).

[Action measurements](actions/results.json). Individual actions were sampled, not executed at every width. Previously verified fullscreen, normal Embed Edit, keyboard, and remaining sampled actions are documented in the independent report.

## Storybook

[Narrow regression before the fix](storybook/red.log), [wide regression before the fix](storybook/red-wide.log), [four passing tests](storybook/green-final.log), and [menu-helper unit tests](storybook/unit-menu-final.log).

## Fixture cleanup

- Verified purge recorded for main staging (20/20 verified absent).
- Verified purge recorded for interim PR build (22/22 verified absent).
- Verified purge recorded for final PR build (26/26 verified absent).
- Verified purge recorded for matched-card staging probe (3/3 verified absent).

No production or customer tenant was touched. AsyncAPI Embed is unavailable in the Lite slot.
