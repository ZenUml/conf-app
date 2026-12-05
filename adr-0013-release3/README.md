# ADR-0013 release 3 — staging recordings before the production flag change

- **Build:** `main` `38d7d51e5` (#1434), deployed to staging by CI run 47556189963 / staging validation 47556239545 (green), recorded 2026-12-05 19:10–19:56 UTC. No commit reached `main` after `38d7d51e5` (checked with `git log 38d7d51e5..origin/main` after recording), so staging served that build throughout.
- **Flag:** the real Forge flag `local-first-sync-enabled` (ON in development + staging on Full and Diagramly). **No override:** every run logs `localStorage['zenuml.localFirstSync']` in the macro iframes as `null`. Proof the flag read ON: the editor closes after a forced failure, and every new macro config carries `draftKey` (also on the successful create in the conflict run), which only happens with the flag ON.
- **Sites:** full-stg (Full, space SD) and dia-stg (Diagramly, space SD); author = robot test account (robot1 yanhui); other account = support@zenuml.com (display name "Peng Xiao", avatar PX; verified with `/wiki/rest/api/user/current` on both sites), separate persistent browser profile.
- **Forcing:** request override of `docs/adr/0013-assets/forced-failure-recording.md` (`scripts/rec4.mjs`, every hit in `logs/*.log`). The 5-minute sync waits are cut (captioned).
- **Conflict method:** while the author's editor was open, the robot account itself PUT a newer version of the custom content through the REST API (standing in for another person), then the author's own write was forced to fail; the same method as #1434.
- **Cleanup:** all 8 pages deleted (Diagramly purged; Full trashed, GET 404 after).

| Scenario | Full | Diagramly |
|---|---|---|
| Code editor: Publish fails → closes → icon + tooltip → 5 min later Syncing… → synced → failed edit | [MP4](video/stg-full-code-fail-close-sync-edit.mp4) | [MP4](video/stg-dia-code-fail-close-sync-edit.mp4) |
| Another account before / after the author synced | [MP4](video/stg-full-other-account.mp4) | [MP4](video/stg-dia-other-account.mp4) |
| Graph editor (no title) | [MP4](video/stg-full-graph-fail-close-sync.mp4) | [MP4](video/stg-dia-graph-fail-close-sync.mp4) |
| Conflict (newer version published meanwhile) | [MP4](video/stg-full-conflict.mp4) | [MP4](video/stg-dia-conflict.mp4) |
| E1 (no create permission) | [MP4](video/stg-full-e1.mp4) | [MP4](video/stg-dia-e1.mp4) |
| Anonymous reader | SKIPPED: site redirects to Atlassian login ([shot](shots/full-11-anonymous-login-redirect.png)) | SKIPPED: same ([shot](shots/dia-11-anonymous-login-redirect.png)) |

GIF versions sit next to each MP4. Stills: `shots/`.
