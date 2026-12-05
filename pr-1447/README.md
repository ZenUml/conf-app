# PR #1447 — flag OFF = release 2: BEFORE / AFTER recordings

- **BEFORE:** Lite staging (`lite-stg`), build `main` `38d7d51e5`. Lite has no `local-first-sync-enabled` flag, so it reads OFF; the override is `null` in every macro iframe (logged). This is what production gets if `38d7d51e5` is released as is.
- **AFTER:** PR slot (`lite-dev`, Forge env `pr`) holding #1447 head `ce8740a59` (PR validation run 47569784999, the last slot deploy). Same: no flag, override `null`, real OFF. The staging recording follows the merge (staging only receives `main`).
- **Driver:** `scripts/rec5.mjs` (Playwright Chromium, robot account). AI title failure forced with a 503 route; the P3 case makes `localStorage.setItem` throw for `zenuml.draft.*` keys in the macro iframes; the old-draft case writes a 31-day-old draft for the saved content into the iframe origin before reopening.
- **Cleanup:** every page and draft deleted (logs).

| Row | BEFORE (main, flag OFF) | AFTER (#1447, flag OFF) |
|---|---|---|
| Publish with no title | enabled, publishes with an auto title | disabled, "Add a diagram title to publish" |
| Graph, empty, no title | publishes an untitled graph | stays open, title field in error |
| 31-day-old draft on open | conflict banner offers it | no banner, draft removed |
| Draft cannot be written while typing (P3) | toast | none |
| Backup PNG capture fails | — | SKIPPED: cannot force the capture failure in the browser; unit-tested |
| Publish error path order, Byline toast | — | SKIPPED: no visible difference on screen; unit-tested |
