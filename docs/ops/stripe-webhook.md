# Stripe webhook (`/api/stripe-webhook`)

Activates a space license in `SPACE_LICENSE_KV` when Stripe sends `checkout.session.completed`, and extends it when Stripe sends `invoice.paid` for a yearly renewal. Handler: `functions/api/stripe-webhook.ts`.

**Mandatory bindings:** `STRIPE_WEBHOOK_SECRET` and `SPACE_LICENSE_KV`. Without either, the function returns `500 server_configuration`.

Cloudflare project names: [cloudflare-pages.md](cloudflare-pages.md).

## Stripe-side configuration

Test and Live webhooks are separate:

| Stripe mode | Endpoint URL | Cloudflare project for the secret |
|-------------|--------------|-----------------------------------|
| Test | `https://conf-stg-lite.pages.dev/api/stripe-webhook` | `conf-stg-lite` |
| Live | `https://conf-lite.zenuml.com/api/stripe-webhook` | `conf-lite` |

**Required events:** `checkout.session.completed` and `invoice.paid`. Without `invoice.paid`, a customer is charged for the second year and the license still expires.

**API version:** the endpoint must stay on a version before `2025-03-31.basil` (the account uses `2018-11-08`). Later versions move `invoice.subscription` and the line `type` under `parent` and remove the line's `plan`, and the handler reads the old places.

The Stripe Checkout session must include `cloudId` and `spaceKey` in `session.metadata` — without them the webhook returns `400 missing_metadata` and no license is activated.

## How long a license lasts

The license keeps the Stripe subscription id (`sub_…`) in `paymentReference`. A renewal invoice names no site or space, so the handler finds the license by that id. When you write a paid license by hand, set `paymentReference` to the subscription id, or renewals will not find it.

| Stripe event | License |
|---|---|
| First payment (`checkout.session.completed`) | Active for 365 days plus 3 days |
| Renewal paid (`invoice.paid`, `billing_reason` `subscription_cycle`) | Extended to the end of the paid year (`period.end` of the subscription line) plus 3 days |
| First invoice, or a plan change (`invoice.paid`, other `billing_reason`) | No change |
| Same event again, or an older renewal arriving late | No change: an active license never gets shorter |
| Renewal charge fails | No change; the license ends 3 days after the paid year. If a retry succeeds later, `invoice.paid` reopens it |
| Subscription cancelled | No change: the paid year runs out |
| Refund | No change. To close the space, cancel the subscription and call `DELETE /api/space-license` |
| Renewal of a Bundle subscription with no license | `200 no_matching_license`, nothing written, reported to Sentry |
| Renewal of another product in the same Stripe account | `200 ignored`: licenses are not read, nothing is reported |

A renewal counts as a Bundle when an invoice line's `plan.product` is in `BUNDLE_PRODUCTS` (`functions/api/stripe-webhook.ts`). **When you sell the Bundle under a new Stripe product, add its id there**, or its renewals are ignored and the license expires. The list holds live-mode products only. Test mode has no Bundle product yet, so a test-mode renewal is ignored.

The 3 days cover the time between the start of a new year and its charge (about an hour, or up to 72 hours when an endpoint fails) and the extra day of a leap year.

## Page after payment

`GET /bundle-checkout/thanks` (`functions/service/bundleCheckoutThanks.ts`) tells the buyer what happens next. It only shows text: it does not check the payment with Stripe and never writes a license. As the after-payment URL, use `https://<host>/bundle-checkout/thanks?session_id={CHECKOUT_SESSION_ID}`. Stripe replaces the placeholder, and the page shows the session id as the reference a buyer sends to support.

A server-created session adds `ref` and `space` to this URL, so the first step on the page links back to the space just bought (`https://<site>.atlassian.net/wiki/spaces/<key>`). Do not put them in `BUNDLE_CHECKOUT_SUCCESS_URL` yourself. Without them, or when they are not valid, the step is plain text.

## Links that never reach payment

`/bundle-checkout` and `/bundle-checkout/go` read `ref` with the webhook's own `parseClientReference`. When the webhook could not open a license for it, they answer `400` with a page that says nothing was charged and gives the support address. This covers a Confluence site on its own domain, where the app has no `<name>.atlassian.net` name to send ([#1515](https://github.com/ZenUml/conf-app/issues/1515)).

## Smoke test (no Stripe needed)

Confirms the function is deployed, `public/_routes.json` routes it through Pages Functions, and secret + KV bindings are set:

```bash
curl -i -X POST "https://conf-stg-lite.pages.dev/api/stripe-webhook" \
  -H "Content-Type: application/json" -d '{}'
```

| Response | Meaning |
|----------|---------|
| HTTP 400 `{"error":"missing_signature"}` | Expected — function live, secret bound |
| HTTP 500 `server_configuration` | Secret or KV binding missing |
| HTTP 405 empty body | Route not in `_routes.json` |
| HTTP 200 `text/html` | SPA fallback — function not deployed |

## Verify license after a real event

```bash
# Find the SPACE_LICENSE_KV namespace ID in wrangler-stg.toml (Test) or wrangler-prod.toml (Live)
npx wrangler kv key get --namespace-id <SPACE_LICENSE_KV_ID> --remote \
  "license:<cloudId>:<spaceKey>"
```

Each mode writes its own license store: the Test endpoint writes the staging `SPACE_LICENSE_KV` (`wrangler-stg.toml`), the Live endpoint writes the production one (`wrangler-prod.toml`). The Bundle Payment Link in the app is a Live link on every environment, so a purchase started from a staging site charges a real card and activates in production.

## Server-created Checkout Session (Bundle, Phase 2)

`/bundle-checkout/go` creates a Stripe Checkout Session instead of using the Payment Link when the Pages project has all three of:

| Variable | Value |
|---|---|
| `STRIPE_CHECKOUT_KEY` | Restricted key with Checkout Sessions write only (secret) |
| `STRIPE_BUNDLE_PRICE_ID` | The Bundle's yearly price (`price_...`) |
| `BUNDLE_CHECKOUT_SUCCESS_URL` | Where Stripe returns the buyer after payment: the address in [Page after payment](#page-after-payment) |

Any one missing, a Stripe error or a 3-second timeout falls back to the Payment Link. The session has no custom fields, carries `client_reference_id` as before, and stamps `metadata.bundleSpaceKey` with the unsanitised space key, which the webhook uses for personal spaces. Staging should get a test-mode key and price, so a staging test never charges a real card. `bundle_checkout_continued.checkout_target` says which path each buyer took.
