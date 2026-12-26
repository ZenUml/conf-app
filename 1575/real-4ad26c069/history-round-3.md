Moved verbatim from the PR 1575 body on 2026-12-27 (body size limit).

### Round 3: user-test fixes and the 07.10 header entry (head `356ab492e`)

All checks below ran on whimet6, Lite PR env `pr-1575`, headless Chromium, the `Bundle` column names the macro iframe bundle each check ran on, read from the page before the check. F10 ran before bundle logging was added (build at or after `5656c75e0`, not logged). Evidence page 263421972 holds one macro per type: 0 Sequence, 1 Mermaid, 2 PlantUML, 3 Graph, 4 Graph with pages, 5 OpenAPI.

**F10 first: Resolve uses Confluence's own state.** API facts found while fixing it:

| Fact | How it was checked |
|---|---|
| `PUT /wiki/api/v2/footer-comments/{id}` with `{resolved: true/false}` resolves and reopens; the comment then carries `resolutionStatus`, `resolutionLastModifierId`, `resolutionLastModifiedAt` | REST read after each write on thread 264699913 (page 264732673) |
| A reader with only `create comment` (no page edit) may resolve and reopen; `resolutionLastModifierId` is that reader | support@ (comment-only in space QA1575U) resolved and reopened in the viewer; REST shows support@'s account id |
| Resolved in Confluence → pin gone in the viewer after reload | Resolve through Confluence REST as the page owner, then viewer reload: pin removed (`f10s-e-after-confluence-resolve.png`). This was a REST call, not a click in the Confluence UI |
| Resolve / Reopen in the viewer creates no page version and no watcher email | page version and mailbox checks under Storage and permission checks |

| Finding | Fix (commit) | Test first | Bundle | Product check | Evidence |
|---|---|---|---|---|---|
| F10 Resolve in the viewer ≠ resolve in Confluence | Confluence resolution fields; Resolve/Reopen for every reader who can comment (5656c75e0) | `confluenceComments.spec.ts`, `commentsStore.spec.ts`, `threadState.spec.ts` | not logged (≥ `5656c75e0`) | PASS (support@ comment-only; REST resolver id = support@) | [card](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-f10s-a-card.png?raw=true) · [resolved](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-f10s-b-resolved.png?raw=true) · [reopened](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-f10s-d-reopened.png?raw=true) · [Confluence resolve](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-f10s-e-after-confluence-resolve.png?raw=true) |
| F11 Resolve acts on a stale card | the card refreshes the thread before Resolve (5656c75e0) | `commentsStore.spec.ts`, `PinLayer.spec.ts` | `356ab492e` | PASS: Resolve on Sequence closed the card and removed its pin; Reopen from the Resolved tab brought the count back to 7 | [resolved](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-r3-f11-resolved.png?raw=true) · [Resolved tab](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-r3-reopen-resolved-card.png?raw=true) · [reopened](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-r3-reopen-reopened.png?raw=true) |
| F1 same-tab "view at pin" link did nothing | the viewer watches the page location (2bc8dbd1e) | `locationWatch.spec.ts`, `linkReveal.spec.ts`, `revealLinkedThread.spec.ts` | `356ab492e` | PASS: same-tab click on a footer-comment link opened the thread card in macro 0 | [card](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-r3-f1-opened.png?raw=true) |
| F22 list row "on page 2" stayed on page 1 | the row switches the draw.io page first (2bc8dbd1e) | `commentsStore.spec.ts` | `356ab492e` | PASS: "2 of 2", card open | [after](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-r3-f22-after.png?raw=true) |
| F25 modal Post showed an empty box | the modal shows the posted thread (0cd947fe5) | `CommentsModal.spec.ts` | `afdd0fdf7` | PASS: 221 px macro (page 264503380), click on the drawing opened the modal; after Post the modal shows the thread with the text, not an empty composer (test comment then deleted) | [modal](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-r4-f25-modal.png?raw=true) |
| F3 composer stayed 2 rows | grows with the text (ffc35898b) | `ThreadCard.spec.ts` | `356ab492e` | PASS: 22 → 95 px for 5 lines | [typed](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-r3-f3-typed.png?raw=true) |
| F4 blank lines collapsed | paragraph gaps kept (ffc35898b) | `commentBody.spec.ts`, `ThreadCard.spec.ts` | `afdd0fdf7` | PASS: posted 3 paragraphs with blank lines; the card shows 3 separate paragraphs | [posted](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-r4-f4-posted.png?raw=true) |
| F16 click on a Mermaid node also started "Highlighting connections" | comment mode keeps hover and click from the diagram (1eea3aecb) | `PinLayer.spec.ts` | `356ab492e` | PASS: click on a node in comment mode opened the composer, no highlight text | [click](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-r3-f16-click.png?raw=true) |
| F17 / F9 card over the title bar, opened below the fold | card stays below the header, prefers no growth, is brought into view (8bd33d1c3) | `pinGeometry.spec.ts`, `PinLayer.spec.ts`, `bringIntoView.spec.ts` | `356ab492e` | PASS on Sequence, Mermaid, Graph: card top ≥ header bottom (41 px), whole card in the 900 px viewport | [seq](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-r3-f17-card-0.png?raw=true) · [mermaid](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-r3-f17-card-1.png?raw=true) · [graph](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-r3-f17-card-3.png?raw=true) |
| F23 / F13 docked list clipped draw.io, title became "Arc…" | refit once, re-stage the header (5f6ef630b) | `GenericViewer.spec.ts`, `ForgeGraphViewer.spec.ts` | `356ab492e` | PASS: drawing refits 1038 → 706 px, title "Graph (edited)" in full, stage 0 | [docked](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-r3-f23-docked.png?raw=true) |
| **New, found in this round:** a list row's card opened over the docked list (right edge 819 px, list from 707 px) | the card's room ends at the drawing window while the list is docked (a037a1535) | `PinLayer.spec.ts` "with the list docked, the card stays beside the diagram" | `356ab492e` | PASS on `356ab492e`: card 26–386 px, list from 707 px, no overlap | [after](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-r3-f22-after.png?raw=true) |
| F9 (fresh load from a back-link) card below the fold | as F17 / F9 above (8bd33d1c3) | `bringIntoView.spec.ts` | `afdd0fdf7` | PASS: opening a "view at pin" link in a new load, the card is at page y 581–890 of a 900 px viewport | [viewport](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-r4-f9-viewport.png?raw=true) |
| F13 resolved card: who and when, title cut | resolution line from Confluence fields (5656c75e0); header re-stage (5f6ef630b) | `ThreadCard.spec.ts`, `GenericViewer.spec.ts` | `afdd0fdf7` | PASS: "Resolved by robot1 yanhui · just now"; title not truncated; Reopen restored the count | [resolved](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-r4-f13-resolved.png?raw=true) |
| **New:** with the list docked, a card could still cover the Report a bug tab at the right edge (card right 1030 > 1008 px) | the card's room ends 32 px before the edge while the tab exists (afdd0fdf7) | `PinLayer.spec.ts` "the card keeps clear of the Report a bug tab" | `afdd0fdf7` | PASS: card ends left of the tab | [before](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-ec-graph.png?raw=true) · [after](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-ecafter-graph.png?raw=true) |
| **New:** at 221 px the header picked its stage before the Comment button had loaded, then the button ran 33 px past the edge (row scroll 252 > 219) | the button reports `ready` when mounted and the header measures again (356ab492e) | `DiagramCommentEntry.spec.ts` "reports when it is in the row", `GenericViewer.spec.ts` "the header measures again once the Comment button is in the row" (both failed before the fix) | `356ab492e` | PASS: page 264503380 (iframe 221 px) loads at stage 4, row scroll 219 = width 219, last control ends 208 px (padded edge 208); Comment is first in More | [before](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-r4-f25-rest.png?raw=true) · [after](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-n221-rest.png?raw=true) · [More](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-n221-more.png?raw=true) |
| **New:** comment mode held its stage even when the row stopped fitting (list docks, first count appears) | hold only while the row fits; otherwise move up to the first stage that fits, never down (ffa313ebc) | `GenericViewer.spec.ts` "comment mode holds its stage only while the row fits" | `ffa313ebc` | PASS: at 359/340/320 px, 14 cases, stage unchanged in comment mode; entering at 760 px then shrinking to 340 px raised 0→3 and 2→3 with the row inside its edge | [340 Sequence](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-cm-a-w340-0.png?raw=true) · [shrink](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-cm-b-0-340.png?raw=true) |
| **New:** pins sat above the Source panel and the Connect MCP dialog | pin layer z-index 4 (c05e04d43) | `GenericViewer.spec.ts` "the comment pin layer sits above the diagram and header, below every overlay" | `356ab492e` | PASS: layer z-index 4; Sequence with the Source panel open: no pin above it; Connect MCP dialog covers all 7 pins, 0 on top | [Source panel](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-zsrc1040-2-source.png?raw=true) |
| F15 group (F15, F7, F28, F29, F18, F21) | Comment entry and hint in the header row (Figma 07.10) | `GenericViewer.spec.ts`, `DiagramCommentEntry.spec.ts` | `356ab492e` | see the header tables below | — |

**Open points (raised to the coordinator; all four decided in Round 4 above):**

| Point | Where | Seen on |
|---|---|---|
| The More menu popover is wider than a 221 px iframe and is cut at its right edge (menu 112–322 px). Same with comments off, so not added by this PR; below the 300–359 px range | page 264503380 | `356ab492e`, [on](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-n221-more-on.png?raw=true) · [off](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-n221-more-off.png?raw=true) |
| In comment mode at 221 px the hint shows "C…" (full text in tooltip and live region); at 300 px some hints are 0–20 px wide | 300 px sweep, 221 px page | `afdd0fdf7`, [221 mode](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-r4-f25-mode.png?raw=true) |
| While placing, the More item still reads "Comment (N)" (not "Leave comment mode") at stage 4 | 300 px graph with pages | `ffa313ebc` |
| A pin near the top can sit over the header title (layer above the header by design) | Graph, 1440 px | `356ab492e`, [graph](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-v07-desk356-3-rest.png?raw=true) |

#### Narrow macros: the 24 measurements (decision msg_31051e55c319)

Each macro set to the width (the viewer root inside the iframe) after load, comments on, bundle `356ab492e`. Setting the width after load forces a re-measure, so this sweep cannot catch a stage picked before the Comment button loads; the fresh-load proof is page 264503380 (221 px, Round 3 row "at 221 px the header picked its stage before the Comment button had loaded"). "Row end" is the right edge of the last control; "edge" is the row's padded edge. Pass = row end ≤ edge and the controls start right of the title. Stage 4 rows also open More and check "Comment (N)".

| Width | Macro | Stage | Row end / edge (px) | Title width (px) | Comment entry | Result | Screenshot |
|---|---|---|---|---|---|---|---|
| 359 | Sequence | 3 | 346 / 346 | 81 | icon + count in row | PASS | [row](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-h356-w359-0.png?raw=true) |
| 359 | Mermaid | 3 | 346 / 346 | 47 | icon + count in row | PASS | [row](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-h356-w359-1.png?raw=true) |
| 359 | PlantUML | 3 | 346 / 346 | 65 | icon + count in row | PASS | [row](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-h356-w359-2.png?raw=true) |
| 359 | Graph | 2 | 346 / 346 | 59 | icon + count in row | PASS | [row](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-h356-w359-3.png?raw=true) |
| 359 | Graph with pages | 3 | 346 / 346 | 29 | icon + count in row | PASS | [row](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-h356-w359-4.png?raw=true) |
| 359 | OpenAPI | 2 | 346 / 346 | 59 | icon + count in row | PASS | [row](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-h356-w359-5.png?raw=true) |
| 340 | Sequence | 3 | 327 / 327 | 62 | icon + count in row | PASS | [row](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-h356-w340-0.png?raw=true) |
| 340 | Mermaid | 3 | 327 / 327 | 28 | icon + count in row | PASS | [row](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-h356-w340-1.png?raw=true) |
| 340 | PlantUML | 3 | 327 / 327 | 65 | icon + count in row | PASS | [row](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-h356-w340-2.png?raw=true) |
| 340 | Graph | 2 | 327 / 327 | 40 | icon + count in row | PASS | [row](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-h356-w340-3.png?raw=true) |
| 340 | Graph with pages | 3 | 327 / 327 | 10 | icon + count in row | PASS | [row](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-h356-w340-4.png?raw=true) |
| 340 | OpenAPI | 2 | 327 / 327 | 59 | icon + count in row | PASS | [row](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-h356-w340-5.png?raw=true) |
| 320 | Sequence | 3 | 307 / 307 | 42 | icon + count in row | PASS | [row](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-h356-w320-0.png?raw=true) |
| 320 | Mermaid | 3 | 307 / 307 | 8 | icon + count in row | PASS | [row](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-h356-w320-1.png?raw=true) |
| 320 | PlantUML | 3 | 307 / 307 | 54 | icon + count in row | PASS | [row](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-h356-w320-2.png?raw=true) |
| 320 | Graph | 2 | 307 / 307 | 20 | icon + count in row | PASS | [row](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-h356-w320-3.png?raw=true) |
| 320 | Graph with pages | 4 | 307 / 307 | 52 | in More: "Comment (4)" | PASS | [row](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-h356-w320-4.png?raw=true) · [More](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-h356-w320-4-more.png?raw=true) |
| 320 | OpenAPI | 2 | 307 / 307 | 59 | icon + count in row | PASS | [row](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-h356-w320-5.png?raw=true) |
| 300 | Sequence | 3 | 287 / 287 | 22 | icon + count in row | PASS | [row](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-h356-w300-0.png?raw=true) |
| 300 | Mermaid | 3 | 287 / 287 | 0 | icon + count in row | PASS | [row](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-h356-w300-1.png?raw=true) |
| 300 | PlantUML | 3 | 287 / 287 | 34 | icon + count in row | PASS | [row](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-h356-w300-2.png?raw=true) |
| 300 | Graph | 2 | 287 / 287 | 0 | icon + count in row | PASS | [row](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-h356-w300-3.png?raw=true) |
| 300 | Graph with pages | 4 | 287 / 287 | 32 | in More: "Comment (4)" | PASS | [row](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-h356-w300-4.png?raw=true) · [More](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-h356-w300-4-more.png?raw=true) |
| 300 | OpenAPI | 2 | 287 / 287 | 59 | icon + count in row | PASS | [row](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-h356-w300-5.png?raw=true) |

Also: 5 px sweep (355 … 305 px, 9 widths × 6 macros) twice on `ffa313ebc` (also width set after load): 54/54 and 54/54 PASS. Stage 4, graph with pages at 300 px: More → "Comment (4)" starts comment mode (hint shown), Esc ends it ([comment mode](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-more2-w300-4-mode.png?raw=true)). Single-page graph now stays at stage 2 at every width (stage 3 only on overflow, `afc3c1d66`). The comment-mode hint at 300 px reads "Cli…"; its full text is its tooltip and its live-region announcement.

#### 1440 × 900, every macro (bundle `356ab492e`)

| Macro | Header (px) | Comment button (px) | Accessible name | Comment mode: hint, button unchanged, Esc ends it | Screenshot |
|---|---|---|---|---|---|
| Sequence | 40 | 102 + count 28 | "Comment (C), 7 open" | PASS | [rest](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-v07-desk356-0-rest.png?raw=true) · [mode](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-v07-desk356-0-mode.png?raw=true) |
| Mermaid | 40 | 102 + 28 | "Comment (C), 4 open" | PASS | [rest](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-v07-desk356-1-rest.png?raw=true) · [mode](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-v07-desk356-1-mode.png?raw=true) |
| PlantUML | 40 | 102 + 28 | "Comment (C), 6 open" | PASS | [rest](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-v07-desk356-2-rest.png?raw=true) · [mode](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-v07-desk356-2-mode.png?raw=true) |
| Graph | 40 | 102 + 28 | "Comment (C), 3 open" | PASS | [rest](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-v07-desk356-3-rest.png?raw=true) · [mode](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-v07-desk356-3-mode.png?raw=true) |
| Graph with pages | 40 | 102 + 28 | "Comment (C), 4 open" | PASS | [rest](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-v07-desk356-4-rest.png?raw=true) · [mode](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-v07-desk356-4-mode.png?raw=true) |
| OpenAPI (list only) | 40 | 102 | "Comments" | no comment mode by design | [rest](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-v07-desk356-5-rest.png?raw=true) |

#### Per surface: heights with comments on and off (condition 2, head `356ab492e`)

"Off" is the same reader with the cached flag answer for today set to off in the macro iframe's own `localStorage` (restored after); the Forge flag was not touched. The Comment entry uses the existing 40 px header row; no row or bar is added.

| Surface | Macro | Header on / off | Iframe height on / off | Entry on / off | Screenshots |
|---|---|---|---|---|---|
| Inline, page 263421972 | Sequence | 40 / 40 | 463 / 463 | yes / no | [on](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-ht-on-0.png?raw=true) · [off](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-ht-off-0.png?raw=true) |
| Inline, page 263421972 | Mermaid | 40 / 40 | 469 / 469 | yes / no | [on](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-ht-on-1.png?raw=true) · [off](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-ht-off-1.png?raw=true) |
| Inline, page 263421972 | PlantUML | 40 / 40 | 543 / 543 | yes / no | [on](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-ht-on-2.png?raw=true) · [off](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-ht-off-2.png?raw=true) |
| Inline, page 263421972 | Graph | 40 / 40 | 477 / 477 | yes / no | [on](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-ht-on-3.png?raw=true) · [off](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-ht-off-3.png?raw=true) |
| Inline, page 263421972 | Graph with pages | 40 / 40 | 477 / 477 | yes / no | [on](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-ht-on-4.png?raw=true) · [off](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-ht-off-4.png?raw=true) |
| Inline, page 263421972 | OpenAPI | 40 / 40 | 352 / 352 | yes / no | [on](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-ht-on-5.png?raw=true) · [off](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-ht-off-5.png?raw=true) |
| Embedded (macros embedded from 263421972), page 264732673 | Sequence | 40 / 40 | 463 / 463 | yes / no | [on](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-htemb-on-0.png?raw=true) · [off](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-htemb-off-0.png?raw=true) |
| Embedded (macros embedded from 263421972), page 264732673 | Mermaid | 40 / 40 | 469 / 469 | yes / no | [on](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-htemb-on-1.png?raw=true) · [off](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-htemb-off-1.png?raw=true) |
| Embedded (macros embedded from 263421972), page 264732673 | PlantUML | 40 / 40 | 498 / 498 | yes / no | [on](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-htemb-on-2.png?raw=true) · [off](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-htemb-off-2.png?raw=true) |
| Embedded (macros embedded from 263421972), page 264732673 | Graph | 40 / 40 | 477 / 477 | yes / no | [on](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-htemb-on-3.png?raw=true) · [off](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-htemb-off-3.png?raw=true) |
| Embedded (macros embedded from 263421972), page 264732673 | Graph with pages | 40 / 40 | 477 / 477 | yes / no | [on](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-htemb-on-4.png?raw=true) · [off](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-htemb-off-4.png?raw=true) |
| Embedded (macros embedded from 263421972), page 264732673 | OpenAPI | 40 / 40 | 349 / 349 | yes / no | [on](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-htemb-on-5.png?raw=true) · [off](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-htemb-off-5.png?raw=true) |
| Fullscreen | any | unchanged | unchanged | no entry, no pins (v1) | earlier row "Fullscreen" below |

#### Pins under overlays (found in this round, `c05e04d43`)

Pins were at z-index 10003, above every viewer overlay. Now the layer is at 4: above the diagram, the header (2) and the zoom hint (3); below pills and the Source panel (5), dialogs (6), menus (20) and the Report a bug overlay. The 10005 rule that only comments added to the More menu is gone.

| Check (Sequence, 7 pins, Connect MCP dialog open) | Before (`d070d4710`) | After (`356ab492e`) |
|---|---|---|
| Layer z-index | 10003 | 4 |
| Pins on top inside the dialog backdrop (hit test at each pin centre) | 7 of 7 | 0 of 7 |
| Pin pixels change when the dialog opens (backdrop tints them) | — | yes |
| Screenshot | [before](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-zbefore-0-mcp.png?raw=true) | [after](https://github.com/ZenUml/conf-app/blob/pr-assets/1575/1575/ev3-zafter-0-mcp.png?raw=true) |
| More menu over pins, stage 4 (hit test on "Comment (4)") | — | menu on top |


