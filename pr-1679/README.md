# Macro version history · PR 1679

Baseline `8267c6e8f798cca640dea8d77ec8e424cfefe5c0` and candidate `e816bed36e9cbb54ca0ab5d12ad30a3ee4c04c48`. The images use Storybook Lite fixtures in Chrome at 1440 × 900. Menu images crop to the toolbars. No customer data is used.

## Reproduce

1. Serve the baseline on port 6174 and the candidate on 6181 with Storybook. Use `PRODUCT_TYPE=lite pnpm exec storybook dev --ci --no-open -p PORT` on each snapshot.
2. Run the [Playwright CLI capture](./capture.js) in an empty local directory with a 1440 × 900 test page. For example, after opening a blank local session, run `playwright-cli resize 1440 900` and `playwright-cli run-code --filename=capture.js`. The test uses only the two fixture servers.
3. The same GenericViewer stories open More on both builds. Inline uses Auth token refresh and fullscreen uses Checkout service. The candidate adds Version history ahead of Download debug info in each menu. [Observed menu labels](./menus.json).
4. In Viewer/VersionHistory, open From page and Editor. Both show the published four-revision example. Only the in-place viewer has Back. From V1 select Compare, deselect V4, select V3, compare and move to edit 2. Collapse the summary. On the editor fixture open the restore confirmation for V2. In View only the same menu lacks Restore. First save, Unavailable and Graph exercise their respective states. No baseline screen exists beyond the More menu.

## Local verification

The candidate was committed from the unchanged working sources tested over the baseline. The matching candidate Storybook server was restarted on the commit for these images. [Local check totals](./checks.txt). The UI tests used Lite in this order.

| Surface | Observed before submission |
|---|---|
| Storybook | Inline and fullscreen, keyboard focus across collapse and expand, V2 code, V1 → V3, second edit retained |
| Forge Tunnel | Actual Confluence macro on the same source tree, localhost iframe, matching base revision and branch, V8 current. Inline had one host close and no back arrow. Fullscreen had one back arrow returning to the viewer. V2 and V1 → V3 state persisted in both paths. |
| Hosted personal development build 3.36.0 | With Tunnel stopped, both paths loaded from the Atlassian CDN and repeated the checks. Entry and history JS were byte-identical to the build. |

The local checks do not establish CI staging coverage or event delivery. No live write was performed in this verification pass. The screenshots illustrate fixture behavior. See the PR for CI and staging evidence.
