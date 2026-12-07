# PR #1490 evidence: sample page content fixes

- Code: branch head `030da6a46`. Forge functions ran from this checkout through `forge tunnel` on the Diagramly `development` environment (a local `forge deploy` failed 17 times on the S3 upload of the 208 MB package). Macro frontends came from the last deployed development bundle; this PR does not change them.
- Site: `lite-dev.atlassian.net`, fresh install 2026-12-07 22:54Z. The first install skipped with `no_space` (no space with two recent editors); after the admin and the member each edited one temporary page in team space OVNT, uninstall and reinstall created the page (`tunnel-events.txt`).
- Viewer: member account (robot), not the installer.

| Request | Observed |
|---|---|
| 1. Real titles for all four diagrams | Order Service, Idea to Ship, Web App Architecture, Greeting API (`sample-page-member-view.png`, `sample-page-graph-openapi.png`) |
| 2. Insert hint | Second paragraph: To add a diagram to any page, type /diagram in the editor and choose "Diagram (Mermaid, PlantUML & ZenUML)". Slash menu with `/diagram`: Diagramly development lists "Diagram (Mermaid, PlantUML & ZenUML) (Development)" (`slash-diagram-lite-dev.png`); Lite staging lists "Diagram (Mermaid, PlantUML & ZenUML) Lite (Staging)" (`slash-diagram-lite-stg.png`). Both appear second, after Confluence's own "Diagram" template. Non-production environments add the bracketed suffix. |
| 3. Neutral Graph | Browser → Web server → API service → Database |
| 4. No disclaimer in the first title | "Order Service" |
| 5. Neutral label | Label `sample-diagrams` in the page footer; page property `sample-diagrams` = `{samplePage: true, createdAt}` |

Cleanup: sample page and both temporary pages purged, Diagramly development uninstalled from lite-dev, tunnel stopped. The Lite `pr` install on lite-dev was not touched.
