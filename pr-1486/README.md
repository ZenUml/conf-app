# PR #1486 evidence: sample page for newly installed sites

- Code tested end to end: `5e400bbeb` (scenarios 1–2), plus the removal-trigger log commit (scenario 3) and the trash-guard fix (scenario 4 rerun); branch head at capture `ae1720cc8`.
- Environment: Diagramly app, Forge `development` environment, installed on the owner's dev site `lite-dev.atlassian.net` (2026-12-07 UTC). Forge variable `SAMPLE_PAGE_HOLDOUT=off` (development only; the site hashes into the holdout arm). Flag `sample-page-enabled` on for development and staging, off for production.
- Editors: admin and member each last-edited one temporary page in team space OVNT (removed afterwards).

| # | Scenario | Observed |
|---|---|---|
| 1 | First install 12:40:43Z | 12:42:32 `sample_page_created` group treatment, OVNT, editors_30d 2, page 144998853 (`e2e-1-sample-page-member-view.png`: app byline, 4 macros render, footer, label) |
| 2 | Uninstall + reinstall, page present | 12:46:22 `sample_page_skipped` existing_usage; one sample page on the site |
| 3 | Trash sample page / trash unrelated page | 12:52:15 `removal_seen matches:true` then `sample_page_removed` trashed; unrelated page produced no invocation |
| 4 | Uninstall + reinstall, page in trash | before fix: page recreated (146407499). After fix: 12:58:11 `sample_page_skipped` existing_sample_page |

Logs: `forge-logs.txt` (all sample-page lines). Flag changes: `flag-*.png`.

Cleanup: Diagramly development uninstalled from the site; all four test pages purged; the site's Lite install untouched. Left in place: Forge variable `SAMPLE_PAGE_HOLDOUT=off` on Diagramly development, the new flag.
