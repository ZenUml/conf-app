# PR 1795: Graph drag then Export PNG

- BEFORE: main 95e7bc83d. AFTER: 53c315bd4.
- Real GraphViewer in Storybook, Chromium, 1280x800, synthetic graphs. Temporary story that reads the XML from localStorage (not committed). `probe.py` is the drive script (imports local helpers around agent-browser).

| Case | BEFORE | AFTER |
|---|---|---|
| Two-page graph, one `Text` node, drag -40,-10 / -220,-120 / +300,+200: exported PNG | blank, 759 bytes, all three | byte-identical to the undragged export (1631 bytes), all three |
| 3000x1500 graph, zoom to the ceiling, five drags past the edges: export | identical to the undragged export | identical to the undragged export |
| Same graph: does the view follow the drags | first drag only; later drags left the view's translate unchanged | every drag, stopping at the edges |
| Page link: drag starting on it, then a click | not measured | drag stays on the page; click opens page 2 |
