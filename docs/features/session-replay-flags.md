# Mixpanel session-replay targeting (Forge feature flag)

One boolean Forge flag, `session-replay-full`, turns on 100% session replay for
a targeted customer without a deploy. Outside that targeting, the baseline is
0%. Forced and authoring replay sources are separate; see
`FORCED_REPLAY_SOURCES` and the authoring policy in
`src/utils/analytics/trackAnalyticsEvent.ts`.

Code: `src/utils/analytics/sessionReplayFlags.ts` (reads the flag), wired in
`src/utils/analytics/trackAnalyticsEvent.ts` (`_initMixpanel`).

From `2026-10-01T00:00:00Z` until `2026-11-01T00:00:00Z`, the app did not
evaluate the flag and set the baseline to 0%; see
`docs/ops/mixpanel-quota-check.md`.

## Resolution

```
isPageBanner                       ? 0     // banner iframe never records; flag fetch skipped
: checkFlag('session-replay-full') ? 100   // targeted customer
:                                    0     // off
```

## Operating it

- **Inspect a customer**: add their install (`installContext`) to the
  `session-replay-full` targeting rule. Remove it when done.
- Lite, Full and Diagramly are separate Forge apps; create the flag in each
  app's Developer Console where you need it. A missing flag evaluates to
  `false` (0%), never an error.

The general sampling flag `session-replay` (a rollout percentage) was retired
in December 2026; it had been at 0% in every environment.

## Caveats

- Fail-closed everywhere: standalone/non-Forge dev (no `cloudId`), bridge
  errors, and absent flags all give 0%.
- Zero Forge GB-seconds: the `@forge/bridge` `FeatureFlags` client evaluates
  through the bridge config download, not a Forge Function.

## Verification

Every event carries super-properties `session_replay_percent` (the resolved
number) and `session_replay_source` (`targeted` | `off` | `timeout`, or a
forced/authoring source), so targeting can be confirmed live in Mixpanel.
