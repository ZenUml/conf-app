# PR 1842 evidence

Baseline `af0a928d1`, candidate `74c7331f7`. Browser 1440x900, test account `robot1`. 2026-12-30.

| Files | Where | Account |
|---|---|---|
| 50, 51 | lite-stg, before (same UI as the baseline) | not an admin |
| 60 to 65 | lite-stg, candidate deployed by run 52730681771, links hidden | not an admin |
| 70 to 76 | lite-dev PR slot, candidate deployed by PR validation run 52730823030 | Confluence admin |
| 41, 44 | Storybook, candidate | fixture |

- 62: the read answer was changed in the browser so that a non-admin gets the switch. The click and the refused write (403 `not_admin`) are real.
- 72: the write request was blocked in the browser. "Try again" then saved for real.
- 74: "View as diagram (Development)" belongs to another app installed on lite-dev. The entries of this build carry "- pr (Dev)".

Admin run on lite-dev (`admin-run.mjs`), UTC:

```
10:36:38.938 PAGE  both entries of this build shown
10:36:41.795 read  -> 200 {"hidden":false,"canManage":true}
10:36:48.309 write blocked by the test -> card: "Your change was not saved, so the links are still shown."
10:36:53.811 write {"hidden":true}  -> 200 {"hidden":true}
10:37:00.584 PAGE  both entries of this build gone
10:37:02.170 read  -> 200 {"hidden":true,"canManage":true}   (admin settings page, switch Off)
10:37:07.737 write {"hidden":false} -> 200 {"hidden":false}  (from the admin settings page)
10:37:13.105 PAGE  both entries of this build shown again
```

Direct writes on lite-stg as a non-admin, through the app's own Forge call:

```
{"hidden":true}                                                        -> 403 {"error":"not_admin"}
{"hidden":false}                                                       -> 403 {"error":"not_admin"}
{"hidden":false,"cloudId":"<other>","accountId":"x","isAdmin":true}    -> 403 {"error":"not_admin"}
```
