# Auto-title kept the sample title

- BEFORE, live: internal test page, synthetic code, not published. Full v2026.12.261914; Lite as live on 2026-12-27 (v2026.12.270440, version not read in this run).
- BEFORE / AFTER, Storybook story `DiagramTitleInput / Sample Title Replaced` (mocked title service): two source files at `origin/main` a2b610125 vs 712360601.
- Steps: insert a new diagram, wait for the auto title, switch to Mermaid, replace the code, wait 9 s; then type a title, replace the code again, wait 6 s.
- Observed titles: Full "Order Creation Process via Order Service" before and after the replacement; Lite "Order Creation Flow from OrderController to PurchaseService" before and after; typed title "My own title" kept on both.
- Not covered: Forge tunnel and CI-deployed staging for the fix.
