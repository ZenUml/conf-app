# CSAT conversation live validation

## Lite PR slot

[PR deployment](https://github.com/ZenUml/conf-app/actions/runs/48898510452) served the Forge build and Pages backend for merge candidate `53c82efd57472b018a4d4854d624a0a0451a02e1`, with the same product source as head `f85d7ae9ecfcefea2f8fb9d043016011816dc79d`.

Headless Chromium used the robot on the SD Overview page of lite-dev and intercepted Mixpanel before navigation. It primed the existing CSAT save marker, sent a rating of 2, and checked A1. A2 validated the address, retained the row when the test intercepted the save with HTTP 503, and confirmed a successful retry. The support command rejected an invalid bearer token and then posted a reply using the Cloudflare operator credential. The robot dismissed B1 once, opened B2 on the next load and sent a reply. A further team reply appeared exactly three times, including after the user opened and closed the thread. A new team reply reset that counter. Resolving the thread cleared the reminder.

The expanded thread measured 245 px in both the product and the actual Forge iframe. For a separate browser-only sizing probe, the host resized the iframe through 900 px. The screenshots were captured at normal product size before applying probe heights.

The Pages binding for both the PR slot and Lite staging points to `conf-zenuml-stg` (`5894387c-08be-43d7-b8dc-0b7b8eb7c264`), separate from production D1 `conf-zenuml-prod` (`2e34f32e-5ddd-40dc-9e3d-019f9b1d431f`). The conversation API and team reply command only write D1. [The PR-slot D1 output](pr-d1.json) contains synthetic messages, fixture email and conversation status. It is scoped to the test conversation, and the site and account IDs are omitted.

## Lite staging

[Staging deployment](https://github.com/ZenUml/conf-app/actions/runs/48899192348) served head `f85d7ae9ecfcefea2f8fb9d043016011816dc79d`. Both Pages version and the Forge client commit marker matched. The robot repeated the full flow on lite-stg, including an invalid bearer denial, email validation, forced save failure, a user reply, three reminders, reset on a new team reply, and resolution. [The staging D1 output](staging-d1.json) includes the null email after both failure cases and the final status.

On staging the normal expanded thread and its iframe measured 245 px. Neither the iframe nor its wrapper had a CSS maximum height. The iframe followed each requested height through 1,800 px at a 1,440 × 900 desktop viewport. [Atlassian's page-banner reference](https://developer.atlassian.com/platform/forge/manifest-reference/modules/confluence-page-banner/) does not specify a numeric ceiling. Screenshots use the normal product height, and the app caps the scrollable message list at 140 px.

| State | PR slot | Staging |
|---|---|---|
| A1 | [Conversation opened](pr-a1.png) | [Conversation opened](staging-a1.png) |
| A2 | [Optional email](pr-a2.png) | [Optional email](staging-a2.png) |
| Email saved | [Confirmation](pr-email-saved.png) | [Confirmation](staging-email-saved.png) |
| Invalid email | [Validation](pr-email-invalid.png) | [Validation](staging-email-invalid.png) |
| Failed save | [Forced HTTP 503](pr-email-error.png) | [Forced HTTP 503](staging-email-error.png) |
| B1 | [Team reply](pr-b1.png) | [Team reply](staging-b1.png) |
| B2 | [Conversation](pr-b2.png) | [Conversation](staging-b2.png) |
| Sent | [Reply sent](pr-sent.png) | [Reply sent](staging-sent.png) |

The selected PR regression passed in [PR E2E](https://github.com/ZenUml/conf-app/actions/runs/48899018131). Forge Tunnel is inapplicable for these headless checks because it only serves its authenticated CLI account.
