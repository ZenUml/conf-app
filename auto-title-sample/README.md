# Auto-title kept the sample title

- BEFORE, live: internal test page, synthetic code, not published. Full v2026.12.261914; Lite as live on 2026-12-27 (v2026.12.270440, version not read in this run).
- BEFORE / AFTER, Storybook story `DiagramTitleInput / Sample Title Replaced` (mocked title service): two source files at `origin/main` a2b610125 vs 712360601.
- Steps: insert a new diagram, wait for the auto title, switch to Mermaid, replace the code, wait 9 s; then type a title, replace the code again, wait 6 s.
- Observed titles: Full "Order Creation Process via Order Service" before and after the replacement; Lite "Order Creation Flow from OrderController to PurchaseService" before and after; typed title "My own title" kept on both.

## AFTER, live (2026-12-27)

CI-deployed PR environment `pr-1788` (Lite), test site, desktop 1440x900, synthetic code, real title service. Debug bar: `L`, `221c14b`, the merge of PR commit `7fd150245` into `main`. The later PR commits add only an E2E spec, a map note and a merge of `main`.

| Step | Observed title |
|---|---|
| New Mermaid diagram on the sample | Request Approval and Execution Process |
| Sample replaced by a cart flow | Order Fulfillment Process |
| Code replaced again (login flow) | Order Fulfillment Process (replaced once only) |
| Title typed, code replaced again, 7 s | My own title; no title request sent |
| New diagram, Sequence tab, sample replaced, published | Checkout Process: Stock Reservation and Payment, in the editor and on the published page |

Not covered: PlantUML live, Full and Diagramly live.
