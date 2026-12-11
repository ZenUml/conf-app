# Live CSAT follow-up, pull request 1628

## Lite PR slot

The [PR validation deployment](https://github.com/ZenUml/conf-app/actions/runs/48894268910) installed Lite on `lite-dev.atlassian.net`. The browser loaded Forge build `ci-d77ab9315a0601eb149ddf7a624d6e628b6447f5-lite` and the Pages version response carried the same SHA. Its tree matches PR head `d48271a678811b2fc43518110f00bb13902e686f`.

The headless robot session blocked Mixpanel and used the SD Overview page at 1440 × 900. The test armed the existing local CSAT save marker in the verified Lite iframe. It submitted a 2 with a fixture comment, collected the inline invalid-email and saved-email states, and checked the banner closed. It then submitted a 5 with a fixture comment and reloaded the page to see the one-time return prompt. A browser route intercepted one CSAT answer PATCH and returned HTTP 503 without forwarding it. Retrying after the override was removed saved the email. A later load did not show the return prompt again.

Both the PR preview and the Lite staging backend bind D1 to `conf-zenuml-stg` (`5894387c-08be-43d7-b8dc-0b7b8eb7c264`). Production binds D1 to `conf-zenuml-prod` (`2e34f32e-5ddd-40dc-9e3d-019f9b1d431f`). The endpoint writes only D1. The read-only query used the fixture tenant, account, comment and time window and omitted the identity fields from the export. All content and email addresses in [the D1 results](pr-d1.json) were supplied by this test.

## Screenshots

| State | Lite PR slot |
|---|---|
| Initial email prompt | [1a](pr-1a.png) |
| Saved confirmation | [1b](pr-1b.png) |
| Return prompt | [2a](pr-2a.png) |
| Invalid email | [Validation error](pr-validation-error.png) |
| Forced save failure | [Save error](pr-save-error.png) |
