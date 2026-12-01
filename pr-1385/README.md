# PR #1385 evidence: start-up Wi-Fi wait and low-battery pause in board_pull.sh

- BEFORE: script from `main` (`7dadffc793d6844f996d77ab5e8e0fc2a8df8484`) with the specs of the PR head.
- AFTER: `46a3c91490c1eed7ceef4828d3c9efe41c3cac5a`.
- Captured 2026-12-02 on macOS with `python3 -m unittest test_device` in `ink-display/board`; the logs keep only the FAIL/ERROR and summary lines.

| File | What it shows |
|---|---|
| `before-unit.log` | The head's 65 specs run against the script from `main`: the new behaviour specs fail. |
| `after-unit.log` | 65 specs pass on the PR head. |
| `tablet-notice.log`, `tablet-notice-band.png` | The notice drawn on the real tablet with the head's exact fbink arguments, and the band read back from the framebuffer. |
| `tablet-boot-before.log` | The tablet's own log of the boot race, observed with the script from `main`. |

Limit: the notice was drawn by hand with the script's arguments; the script itself has not run on the tablet yet. That check follows the deploy.
