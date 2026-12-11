# PR #1622 follow-up verification

Candidate head `0f2cda48d749044ff469c54045d508126467d0ef`. Keep draft for independent retest.

## Draw.io math

Three component regressions failed first and passed after the fix. A Draw.io embed now waits for its own current GraphViewer instance to finish MathJax before it emits a capture-ready receipt. The bundled viewer hides the canvas while typesetting and signals queue drain through `Editor.onMathJaxDone`. The loader now also waits for an active typeset after a warm startup, covered by a separate failing-first test. A superseded or detached graph cannot report readiness. No sleep, retry or capture-pipeline change. The pre-existing math timeout still fails closed.

Storybook rendered two real math labels and reached its completing phase after the play assertion checked the receipt. Unit results: Math embed 3/3, Draw.io loader 18/18, bootstrap 30/30, inline Graph backup 2/2. Local lint passed.

## Live delayed MathJax and editor preview

The candidate preview bundle contained head `0f2cda48d749044ff469c54045d508126467d0ef` and tested merge `e09a7a15d1169f66dce3b763cd9630a875cd1c6d` ([deploy](https://github.com/ZenUml/conf-app/actions/runs/48795574279)). With an 870 ms delay before releasing the MathJax startup request, the downloaded 4,996-byte PNG matched main's labelled control **byte for byte** and differed from the prior candidate's blank-label 3,352-byte PNG. The revisit retained v1, the same image hash, and the same ready property revision. See the [PNG regression trace](math-regression.json), [before PNG](math-before.png), [after PNG](math-after.png), [labelled main control](math-labelled-main.png) and [replay assertion](assert-math-backup.py).

The site host's space-qualified editor route returned 200 and the page editor mounted. A page with initially zero attachments produced one ready v1 Graph PNG (5,598 bytes) and one ready v1 OpenAPI PNG (22,224 bytes) **without leaving page-editor preview**. Both traces identify merge `e09a7a1`. [Graph preview](editor-graph.png), [OpenAPI preview](editor-openapi.png), [intercepted trace and attachment reads](editor-preview-trace.json). This does not cover native configure/insert or a user-initiated document export.

[Mermaid controlled transport traces](mermaid-property-traces.json) and [final candidate control](mermaid-final-candidate.json). The original missing terminal write's exact cause remains unknown. Fixture pages were sent to Trash. No permanent custom-content purge was verified.

## Mermaid PNG state

| Probe | First view | Unchanged second view |
| --- | --- | --- |
| Independent candidate matrix | Valid 4,696-byte v1 PNG, `generating` property v1 | Same |
| Independent main matrix | Valid 4,696-byte v1 PNG, `ready` property v2 | Same |
| Fresh candidate at the independent-test head, no faults | Valid 4,696-byte v1 PNG, `ready` property v2. Traced generating POST and ready PUT, both successful. | Same |
| Fresh main, intentionally interrupt only the terminal ready PUT after PNG upload | Valid 4,696-byte v1 PNG, `generating` property v1 | Same |

The original candidate and main both entered backup with the rendered Mermaid text. The candidate matrix has no usable property request/response trace for that iframe, so the original PUT outcome is unknown. In the controlled probe, the upload and property update were separate and the dropped terminal write reproduced the exact state on main. When a same-source PNG already exists, `Attachment.ts` skips the upload block that writes `ready`, so an unchanged second view does not repair that property. `forgeIndex.ts`, `Attachment.ts`, and `pngExportState.js` are unchanged by #1622. Inline Mermaid backup receives `diagramLoaded`, not the `viewerContentReady` receipt whose payload is the only Mermaid source change. A fresh fixture on the final candidate also reached ready and retained its v1 attachment on the second view, with both property responses observed. There is no evidence this PR caused the anomaly. Do not infer that the original update was specifically aborted.

## Other renderer receipts

| Path | What is and is not guaranteed |
| --- | --- |
| ZenUML sequence | The hosted diagram font is configured before Core renders. Core awaits its face (or uses its fallback). The receipt requires valid source and actual participant DOM. It is not an all-page-fonts barrier. |
| Graph inline and external icons | Inline receipt can precede MathJax and proxy completion. Its backup callback already waits for math and capture separately awaits registered icon completion. The earlier independent proxy-success/failure controls both held. Graph embed's MathJax receipt was wrong and is fixed here. Graph embed still lacks registration for external icons on both branches, tracked in [#1625](https://github.com/ZenUml/conf-app/issues/1625). |
| Mermaid | Waits for asynchronous render, Vue DOM update, and viewport attach, and checks that the source and render generation are still current. There is no separate guarantee for arbitrary late stylesheet/fonts. No blank-label equivalent reproduced. |
| OpenAPI | Its receipt requires Swagger's completion callback, the exact parsed spec and no reported error. It does not claim user-expanded/lazy sections have rendered. Independent below-fold initial render stored a v1 PNG before scrolling and left it unchanged after scrolling. |
| PlantUML and Markdown | PlantUML waits for SVG and Vue DOM for the current source, and its backup still uses the dedicated raster path. Markdown waits for its rendered HTML and successful embedded render results before signaling. Neither receipt promises all unrelated browser assets have loaded. |

No production writes. Only synthetic fixtures on internal environments. No whole-suite E2E run.
