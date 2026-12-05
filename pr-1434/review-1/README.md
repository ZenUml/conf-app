# PR #1434 review round 1 — evidence

Review: https://github.com/ZenUml/conf-app/pull/1434#pullrequestreview-6202240738

- Builds: `aa7a439` (pr-1434 dev env on whimet6: E1, refusal, flag-off, conflict, lookup-failed, flag-off sync); `0d5c313` (lite-dev PR slot: second account, PDF export).
- Flag: release 3 is behind `local-first-sync-enabled`; these runs set `localStorage['zenuml.localFirstSync']` in the Forge iframe origin (`on`, or `off` where stated). The override is ignored in production.
- Failure forcing: request override of `docs/adr/0013-assets/forced-failure-recording.md` (`rec3.mjs`); every hit is in `logs/*.log`. The refusal answers HTTP 400 with `errors[0].status = 400`; the lookup-failed run answers the page's custom-content listing with 503 in the second browser only.
- Conflict: while the author's Edit dialog was open, the robot account PUT a newer version through the REST API (simulating another person), then the author's own write was forced to fail.
- Export: `exportpdf.mjs` exports the page to PDF through Confluence's own menu while the macro config holds only `{draftKey, updatedAt}` (see `logs/v3-export.log`). On the build before `0d5c313` the same export showed "Diagram image isn't available in this export yet." because the viewer's backup PNG was never written; `0d5c313` fixed the upload guard and the PNG is named after the content found by draftKey.
- Lookup cost: `lookupcost.mjs` (numbers in the PR body).
- Cleanup: every page created here was deleted and purged; the second browser and the support account only read.
