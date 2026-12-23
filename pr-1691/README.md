# PR #1691 evidence (2026-12-23)

Baseline: `c38990abc` (main). Candidate: `f6d3a1188`.

| File | What it shows | Real | Simulated |
|---|---|---|---|
| `1-purchase-entry.png` | Purchase entry for a personal space over the limit | PR build (Forge env `pr-1691`) on our internal test site `whimet6`, our test account's own personal space, licence check | The diagram count: `/api/plan-usage` was answered in the browser with 104 of 100 (`init.js`), because no internal site has an over-limit personal space |
| `2-handoff.png` | Checkout handoff page after the click | All (staging backend); the countdown was stopped to take the picture | None |
| `3-payment-link.png`, `network.txt` | Payment link request with `client_reference_id` | URLs as recorded by the browser | The picture is a rendering of the recorded text. The request to Stripe was blocked in the browser, so the payment page was never opened |
| `4-webhook-before-after.png`, `webhook-output.txt` | The same reference through both versions of the webhook | Handler code of both commits, actual output | Event, signing secret, KV store and cloud id are local fakes (`run-webhook.mjs`) |

No event was sent to a deployed webhook, no deployed KV was written, and nothing was paid.

`run-webhook.mjs` imports `webhook-before.mjs` and `webhook-after.mjs`: an esbuild bundle, one per commit, of
`export { onRequest } from './functions/api/stripe-webhook'; export { licenseKey } from './functions/api/space-license'`.
