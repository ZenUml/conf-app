# PR 1766 evidence

Tested head: 2f9dd625467bbb0be949086a314732db1cd4b0d3, merged with main by CI as 56201f210eace6226017e849f0684ebf9d0be5f2.
Where: PR slot (Forge environment `pr`, Lite, our own test site), a throwaway page with three diagrams, headless Chromium, 1440x1100.

Overrides in `probe.mjs`:
- The `/api/space-status` answer gets an invented site-policy notice (150 of 100), because the test site has none.
- Only the `Math.random()` call that follows the day claim returns a fixed value.
- Mixpanel requests are captured and answered in the browser. No event or replay reached the project.

| Case | Notices on page | `license_notice_shown` | Replay uploads |
|---|---|---|---|
| A. First notice, draw 0.99 | 3 | 1, `skipped_sampled` | 0 |
| B. Same day, per-user event record cleared | 3 | 1, `skipped_daily_cap` | 0 |
| C. Day record is older, draw 0.99 | 3 | 1, `skipped_sampled` | 0 |
| D. New browser profile, draw 0.01 | 3 | 1, `returned`, source `license_notice` | 1 |
| E. Feedback opened after the lost draw | - | `feedback_report_opened`: `returned`, source `feedback` | 2 |
| F. No overrides | 0 | none; `macro_viewed` is sent | 0 |

`failing-before-change.log`: the new unit tests on the old code.
The image joins two crops of one screenshot; the author line between them is left out.
