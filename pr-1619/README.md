# PR 1619 validation evidence

- Baseline: `24a6f71e2`. Regression tests ran against the unmodified capture implementation before the fix.
- PR head: `2d6ae06d6`. Staging deployed `0b4275c9f`. The intervening changes only affect unit-test fixtures and explicitly cover an unset capture switch.
- The two staging deployments are [non-listed fixture](https://github.com/ZenUml/conf-app/actions/runs/48780021797) and [listed fixture](https://github.com/ZenUml/conf-app/actions/runs/48780088743).
- Created one synthetic page on each internal site. With the corresponding staging deployment's log stream active, updated the pages in separate observation windows. Kept timestamps, request outcomes, and request counts. Removed site and page identifiers and request values.
- Checked whether a snapshot exists for each exact updated version. For the listed fixture, checked that the exact synthetic update appears in the stored snapshot. No production site was touched.
- The live trace observes backend requests. The trigger unit tests separately verify whether a Confluence body read is attempted.

See [staging terminal output](staging.txt), [its capture](staging.png), and [unit test excerpts](unit.txt).
