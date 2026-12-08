# PR #1492 evidence

Site: lite-dev (internal test site). App: Diagramly `development` environment, functions served from the PR checkout by `forge tunnel`.

- `probe.txt`: temporary probe (not committed), commit base 3d141e6fb, 2026-12-08 11:02 UTC. Requests are `asApp` from Diagramly. The control is `type = page`. The site has Lite installed with diagrams. Full is not installed.
- `skip.txt`: commit 16d843677, 2026-12-08 11:11 UTC, fresh install. Result: `sample_page_skipped`, `existing_usage`, `existing_product: lite`, `existing_via: content_type`. After it, no page titled "Sample diagrams from Diagramly" in any status, and 0 pages labelled `sample-diagrams`. Then Diagramly development was uninstalled from lite-dev.

Before (PR #1490 run, same site, same app): `sample_page_created`, page 148176906, later purged.
