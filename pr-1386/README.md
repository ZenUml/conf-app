# PR #1386 evidence: reMarkable board on system 3.29.1.0

- BEFORE: `00117aa6f7e31ba7fe567443c5a9fda4c4770466` (`main`).
- AFTER: `4ea1217dd7b3633663e908bf4af7f879cb936ae9`.
- Tablet: reMarkable 2, system 3.29.1.0 (kernel 5.4.70-v1.6.4-rm11x), 2026-12-02.

| File | What it shows |
|---|---|
| `before-unit.log` | The head's 72 specs run against `board_pull.sh` from `main`: the new 3.29 specs fail. |
| `after-unit.log` | 72 specs pass on the PR head. |
| `tablet-before.log` | On the tablet with the script from `main`: `fbink failed`, and the display server ends with SEGV when started directly on 3.29. |
| `tablet-cold-start.log` | On the tablet with the PR head: cold start of the service, first full draw 9 s after the start, units and mounts after it, heartbeat without help. |
| `tablet-after-cold-start-tokens.png` | Top section of the tablet's screen buffer after that draw. |

Limits: no reboot of the tablet was done with these files, so the start at boot is not observed. The suspend between
polls (on battery) is not observed on the 3.29 kernel; the tablet was on USB power for all of this.
