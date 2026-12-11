# PR #1620 evidence

- Baseline for unit expectations: `24a6f71e2fabb823e5957ac1a298ed4fee1a2865`
- PR head: `ce5b7d9c9cb6365cc048872aa3a96dbf07b266e2`
- CI-deployed Lite merge candidate: `66fb1ce3dc3e5572e12436bdbee8522a896d7122`
- Browser: Chromium headless at 1440 × 900, one inline diagram per page

Four synthetic fixtures, each loaded in a fresh browser context before any click or zoom: the repository's wide four-box Draw.io fixture, a single 120 × 60 Draw.io box, an 11-node left-to-right Mermaid flowchart, and a two-node Mermaid flowchart. Each page pinned the active Lite PR-slot Forge environment in the macro extension key. The request's `app_version` was checked against the deployed merge candidate.

A browser-context network interceptor covered the cross-origin Forge iframe, decoded Mixpanel's `/track/` request, matched the event to the fixture's custom-content ID, and locally fulfilled the request to prevent analytics delivery. The screenshot is a sanitized view of real intercepted HTTP requests, not a mocked event. The JSON retains only relevant public fields. This verifies the emitted payload, not ingestion into Mixpanel.

| Fixture | `initial_scale_ratio` |
| --- | ---: |
| Draw.io wide | 0.3184768498485504 |
| Draw.io small | 1 |
| Mermaid wide | 0.3 |
| Mermaid small | 1 |

[CI parent validation](https://github.com/ZenUml/conf-app/actions/runs/48782117601) · [Unit and build checks](https://github.com/ZenUml/conf-app/actions/runs/48782117437)
