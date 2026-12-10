# PR 1583 evidence

Site: lite-stg (Diagrams Lite Staging). Code under test: deployed staging build before this PR (BEFORE, main `c1111f675`).
Browser: headless agent-browser, viewport 1280x577. Viewer: robot test account. Page owner: owner test account ("user 1").

## Item 2: snapshot write is denied (BEFORE)

| Page | Edit restriction | Viewer | User-side PNG POST | App-side snapshot JSON POST |
|---|---|---|---|---|
| COPY6 | user 1 only | robot | 403 | 403 PermissionException |
| COPY7 | user 1 + robot | robot | 200 | 403 PermissionException |

`permission/check` operation `update`: false on COPY6, true on COPY7. The app identity cannot write
the attachment on an edit-restricted page even when the viewer can; the user can. Captured from HAR
files of the page view (not published: they hold session tokens).

- `i2_copy6_robot.png`, `i2_copy7_robot.png`: the page views the HARs were taken from.

## Item 1: editing a copied macro (current behaviour, no code change)

| Page | Situation | Result |
|---|---|---|
| COPY7 | editor can read the source custom content | fork works: new custom content under COPY7, macro relinked, page v2, source unchanged (`i1_copy7_after_update.png`) |
| COPY8 | source read-restricted, snapshot exists | editor loads the diagram from the snapshot; fork and relink on publish (`i1_copy8_editor.png`) |
| COPYPAGE3 | no snapshot, editor cannot read the source | editor opens EMPTY (`i1_copy3_editor.png`); closed without saving, page unchanged v1 (`i1_copy3_closed.png`). Tracked as a separate data-loss fix. |
