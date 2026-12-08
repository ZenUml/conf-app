# PR #1492 evidence

Site: lite-dev, an internal test site. App: Diagramly `development` environment. `forge tunnel` served the functions from the PR checkout. Times are UTC; the log lines are stamped in local time (UTC+11).

- `probe.txt`: a temporary probe, not committed, on base 3d141e6fb, run 2026-12-08 00:02 UTC. Every request is made `asApp` from Diagramly. The control query is `type = page`. On this site Lite is installed with diagrams; Full is not installed.
- `skip.txt`: commit 16d843677, fresh install at 00:11 UTC.
  - Logged: `sample_page_skipped`, `existing_usage`, `existing_product: lite`, `existing_via: content_type`.
  - Afterwards: no page titled "Sample diagrams from Diagramly" in any status, and 0 pages with the `sample-diagrams` label.
- `skip-trashed-title.txt`: same code, fresh install at 00:22 UTC.
  - Setup: the admin user (not the app) created a page titled "Sample diagrams from ZenUML for Confluence Lite", with no label, and trashed it.
  - Logged: `sample_page_skipped`, `existing_sample_page`. So `asApp` finds another account's trashed page by title.
  - The page was then purged.

Diagramly development was uninstalled from lite-dev after each run.

Before this change (PR #1490 run, same site, same app): `sample_page_created`, page 148176906. That page was later purged.
