# PR 1388 evidence — AsyncAPI dashboard pagination

Story: `AsyncAPI/Dashboard → More than 250 docs — all pages listed`
(`src/components/AsyncApiDashboard/AsyncApiDashboard.stories.ts`), Storybook 10.4.1, `PRODUCT_TYPE=lite`, 800×600 pane.

Fixture (fictional): 600 API docs served by the @forge/bridge stub as three
`/wiki/api/v2/custom-content` pages (250, 250, 100) linked by `_links.next`.
The newest doc, "Order Events API", is on the third page.

- `storybook-before.jpg` — same story with `src/model/ApWrapper2.ts` and
  `AsyncApiDashboard.vue` taken from `origin/main` (4535bd2ed): "250 documents
  found"; the play step waiting for "600 documents found" never completes.
  The "Page 1027" label is a stub artefact (main's per-page `/pages/{id}` call
  has no stub entry), not part of the bug.
- `storybook-after.jpg` — candidate cf554e9fe: play status PASS — "600 documents
  found", then search "Order" → "1 document found", "Order Events API", page
  link resolved from the bulk `/pages?id=` lookup.
