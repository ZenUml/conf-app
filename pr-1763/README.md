# PR 1763: Mermaid module integrity

| Item | Value |
|---|---|
| Tested commit | `a4a16048d` |
| Forge | the PR's own environment `pr-1763` (Lite, development) |
| Baseline in Forge | the environment of PR 1761 (a CSS-only change, without this fix) |
| Browsers in Forge | Playwright Chromium 147, Firefox 148.0.2, WebKit 26.4, headless, 1440x900 |
| Local measurement | official Firefox 161.0 and Chromium 147 on macOS, local server |
| Data | made-up diagrams only |

| File | Content |
|---|---|
| `inline-*.png`, `fullscreen-*.png`, `editor-*.png` | the diagrams in Forge, with this PR |
| `forge-results.json` | normal page; one module changed (`tamper`); one module emptied (`empty`). The changes were made in the test browser only. Analytics requests were intercepted, not sent |
| `forge-rounds.txt` | 3 rounds per browser, this PR and baseline in turn, one browser at a time. `inline` = diagrams drawn out of 3, `ms` = time until then, `full` = drawn in Fullscreen |
| `local-fields.txt` | the event fields for each kind of failed download. `h1`/`h2` = protocol, `fix` = with the import map. `SENT` = the event; `drawn/probe` = the diagram was drawn, so no event is sent, and the fields were read separately |
| `scripts/` | local server and page |

Limits: in Forge the browser replaced the module (request interception), so those timing values are not natural ones. When three Firefox processes ran at the same time on the test computer, pages did not finish loading in time, with and without this PR. Those runs were discarded and repeated one at a time.
