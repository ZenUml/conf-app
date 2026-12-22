# History preview regression checks for PR #1679

Tested Lite Storybook from `97bdbfdf0259fb8c33bb68b8445289e12875ffd6` in Chrome at 1440 × 900 and 1728 × 1117. All inputs are fictional. These screenshots cover local rendering. See the PR for hosted checks.

## Draw.io

The before screenshots run the renderer from `7602f2057` with the same rich-label fixture as the corrected version. They show the heading markup printed in the drawing. The after screenshots preserve the heading, line breaks, emphasis and edge label.

| Fixture | Before | After |
|---|---|---|
| Heading | [V2](before-graph-2.png) | [V2](1440-graph-2.png) |
| Heading, body, shapes and edge | [V4](before-graph-4.png) | [V4](1440-graph-4.png) |

[V1 plain text](1440-graph-1.png) · [V3 multiline](1440-graph-3.png) · [V4 wide](1728-graph-4.png)

## Other formats

The script switches revisions, checks rendered content, toggles Code and compares V1 with V3. It verifies the embedded Mermaid SVG and Markdown heading sizes and list markers. The API previews show local outlines.

| Type | Progression | 1440 × 900 | 1728 × 1117 |
|---|---|---|---|
| Sequence | A single call, inventory reservation, nested checkout conditions | [V3](1440-sequence-3.png) | [V3](1728-sequence-3.png) |
| Mermaid | Simple flow, retry branch, authentication sequence | [V3](1440-mermaid-3.png) | [V3](1728-mermaid-3.png) |
| PlantUML | Sign-in, token exchange, alternate outcomes | [V3](1440-plant-uml-3.png) | [V3](1728-plant-uml-3.png) |
| Markdown | Paragraph, checklist, incident guide with a diagram | [V3](1440-markdown-3.png) | [V3](1728-markdown-3.png) |
| OpenAPI | 1, 4 and 10 operations | [V3](1440-open-api-3.png) | [V3](1728-open-api-3.png) |
| AsyncAPI | 1, 2 and 6 channels | [V3](1440-async-api-3.png) | [V3](1728-async-api-3.png) |

[Untyped YAML OpenAPI](1440-legacy-api.png) · [Correct source label](1440-legacy-source.png) · [Page comparison](1440-from-page.png) · [Fullscreen comparison](1440-editor.png)

## Reproduce

Start `PRODUCT_TYPE=lite pnpm exec storybook dev -p 6181 --ci --no-open` in the repository. From this evidence directory with Playwright CLI available, use a local, signed-out browser.

```sh
mkdir -p matrix
playwright-cli -s=history open about:blank --browser=chrome
playwright-cli -s=history run-code --filename=matrix.js
playwright-cli -s=history run-code --filename=probeGraph.js
playwright-cli -s=history run-code --filename=check.js
playwright-cli -s=history close
```

[Matrix](matrix.json) records 14 format and viewport combinations, 44 revision previews and 12 comparisons. Every group must report `ok`. [Resource check](probeGraph.json) verifies the text remains visible and no request hits the synthetic image host. [Navigation checks](results.json) cover panel focus, selected version, non-adjacent comparison, restore confirmation and load failures. No restore is executed.

Local lint and Lite build passed. The initial concurrent Vitest run reported worker RPC timeouts. The full rerun with four workers completed with 12,331 passing tests and 3 skips. The advisory type check exceeded the same six per-file baselines as main. No baseline was changed.

