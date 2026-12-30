# PR 1842: list-driven hiding, checked on lite-stg

Candidate `fa0968e40`, Lite staging 17.779.0. Two rounds on 2026-12-30, times in UTC. The page is an ordinary page without a macro, updated through the Confluence REST API by a non-admin account. Lite was not opened between the list write and the check.

| Time | Step | Result |
|---|---|---|
| 13:07:45 | `set --state hidden` without `--apply` | Preview only; `status` still says there is no entry |
| 13:07:47 | `set --state hidden --apply` | D1 row `configured hidden`; `status`: not in effect yet; both links still show |
| 13:08:57 | Page updated | 13:09:01 D1 row `applied hidden` via `page_updated` |
| 13:09:07 | Page opened | "Diagrams Lite" and "View as diagram" are gone; the items of other apps still show |
| 13:09:18 | `set --state shown --apply` | `status`: not in effect yet; both links still hidden |
| 13:10:25 | Page updated | 13:10:27 D1 row `applied shown` |
| 13:10:36 | Page opened | Both links are back |

The second round (13:10:47 to 13:12:15) gave the same result and has the Apps page screenshot. The list key, the D1 test rows and the test page were deleted afterwards.
