# Lite warning evidence for PR #1663

The screenshots show `Page banner/PaywallWarningBanner` in a fresh local Storybook browser session at 1280 × 577. The fictional site has a space administrator with no recent authoring marker and a local record with 120 diagrams. The age of the record models a browser that has not opened a macro since the site was exempted.

| File | Source | Observed result |
|---|---|---|
| [before.png](before.png) | `da5c63b7c` plus `StaleMarkerExemptSite` test fixture | The yellow banner appears and offers Plan and usage. |
| [after.png](after.png) | Browser code in `2d34ee901` | The banner is absent. The marker still contains 120 and the browser log shows the status request and close. |
| [ordinary.png](ordinary.png) | Browser code in `2d34ee901` | The ordinary over-limit space still shows the yellow banner. |

At the baseline, save the candidate Storybook story file into a local fixture-only patch and start `pnpm storybook --no-open`. Open `/iframe.html?id=page-banner-paywallwarningbanner--stale-marker-exempt-site&viewMode=story`. On the candidate, open the same story at the same viewport. For the ordinary control, change the story ID to `page-banner-paywallwarningbanner--space-admin`.

The isolated Storybook stub returns a confirmed manual exemption in the stale-marker story. The ordinary story returns a confirmed unpaid, non-exempt status. Neither story visits an Atlassian site. Browser console analytics stubs logged an initialization error on the baseline, and the banner still rendered. The live Forge bridge, real Marketplace export, candidate CI and remaining surfaces are outside this capture.

The pre-fix command `pnpm exec vitest --run src/components/UpgradePrompt/PaywallWarningBanner.spec.ts functions/api/space-status.spec.ts` reported 2 regressions failed and 37 passing. The rendered banner was still present, and the API had no `paywallExempt` response field. The new assertions stay in the candidate.
