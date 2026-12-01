# PR #1385 evidence: start-up Wi-Fi wait and low-battery pause in board_pull.sh

- BEFORE: script from `main` (`7dadffc793d6844f996d77ab5e8e0fc2a8df8484`) with the specs of commit `c6f0a15a2`.
- AFTER: `19dfea63a`.
- Captured 2026-12-02 on macOS with `python3 -m unittest test_device` in `ink-display/board`; the logs keep only the FAIL/ERROR and summary lines.

| File | What it shows |
|---|---|
| `before-unit.log` | 7 of 63 specs fail against the script from `main`. |
| `after-unit.log` | 63 specs pass on the PR head. |
| `tablet-boot-before.log` | The tablet's own log of the boot race, observed with the script from `main`. |

Limit: nothing here was captured on the tablet with the new script. That check follows the deploy.
