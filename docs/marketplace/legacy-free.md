# Marketplace `LEGACY_FREE` licence

What `licenseType = LEGACY_FREE` means in Atlassian Marketplace licence reports, how our tools treat it, and what we have observed for ZenUML apps.

## Definition

`LEGACY_FREE` is an expired or cancelled paid subscription whose app was not uninstalled. The licence row keeps its licence ID; only its type changes. The report `status` can still be `active`.

Sources: Atlassian [licence definitions](https://developer.atlassian.com/platform/marketplace/licenses/) and [MP-556](https://jira.atlassian.com/browse/MP-556), as already cited in `docs/features/license-notice-evidence.md`.

Rule: never read `LEGACY_FREE` + `status: active` as a valid free entitlement or as a paying customer. The site is not paying for this app.

| Case | licenseType | status | Paying? | Meaning |
|---|---|---|---|---|
| Paid subscription in force | COMMERCIAL | active | Yes | Current customer |
| Subscription ended, app still installed | LEGACY_FREE | active | No | Ex-payer or ex-trial still using the app |
| Subscription ended, app later removed | LEGACY_FREE | inactive | No | Gone |
| Trial running | EVALUATION | active | No | Trial, ends on the evaluation end date |
| Free tier (up to 10 users) | FREE | active | No | Valid free entitlement |

## How the product treats it

| Where | Behaviour |
|---|---|
| Forge `license.type` | `LEGACY_FREE` gives basis `forge_legacy_free` (`src/features/licenseNotice/licenseNotice.ts:42`) |
| Full licence notice | Shown for `LEGACY_FREE` when the `no-license-notice-enabled` flag is on, or from fresh Marketplace evidence in KV (`functions/api/license-notice.ts`, `docs/features/license-notice-evidence.md`) |
| Mixpanel `license_active` | Observed absent (not `false`) on active `LEGACY_FREE` sites, 2026-11-03..08, 8 sites (`docs/analytics/events-catalog.md:55`). A correlation, not a documented Forge rule |

## Observed numbers (Full, `com.zenuml.confluence-addon`, Marketplace export 2026-12-03)

- 79 `LEGACY_FREE` rows: 60 active, 19 inactive.
- Of the 60 active: 16 sites also have a `COMMERCIAL` row, 14 an `EVALUATION` row, 30 have no other row. Because the type changes on the same row, "no other row" does not mean "never paid".
- An earlier session (2026, date of snapshot not recorded) found 28 of the Full `LEGACY_FREE` sites had paid us before, USD 26,527 lifetime; the largest single site was about USD 7,127.

## Examples

Site names are placeholders (client-privacy rule); the real sites are in the private repo.

| Site | Row | Notes |
|---|---|---|
| example-tenant-a | LEGACY_FREE, active, 662 users, start 2020-01-17, no end date | Ex-payer (lifetime about USD 7,127). 4 authors and 25 viewers in Full, 2026-11-03..12-03 |
| example-tenant-b | Was LEGACY_FREE, 856 users (mid-2026) | Paid until 2023-11-23. Now EVALUATION active to 2026-12-24 through a Solution Partner |

## Open questions

- New installs sometimes appear as `LEGACY_FREE` with a recent start date (for example a Full row starting 2026-11-17, and a Diagramly row with 0 users starting 2026-11-23). The definition above does not explain these. Not yet checked.
- Earlier work called these sites "grandfathered" free users. That reading conflicts with the Atlassian definition and should not be used.
