// Server-created Stripe Checkout Session for the Enterprise Bundle
// (spec: docs/superpowers/specs/2026-11-20-bundle-checkout-path-design.md, Phase 2).
//
// Why: the Payment Link asks the buyer to type "Confluence Domain" and
// "Confluence Space" again, although client_reference_id already carries both
// (observed on lite-stg 2026-12-19: the domain box shows
// your-company.atlassian.net and the space box is empty). A session created
// here has no custom fields, carries the space in metadata, and returns to our
// own success URL. The Payment Link stays as the fallback, so a missing key,
// a Stripe error or a timeout never blocks checkout.
//
// Trust: `ref` comes from the client, exactly as it does for the Payment Link
// today. The webhook resolves the site from it the same way, so this changes
// no trust boundary. The Stripe key needs only Checkout Session write.

const STRIPE_SESSIONS_URL = 'https://api.stripe.com/v1/checkout/sessions';
const TIMEOUT_MS = 3000;

export interface BundleCheckoutSessionConfig {
  /** Restricted Stripe key with Checkout Sessions write. */
  secretKey: string;
  /** The Bundle's recurring yearly price (price_...). */
  priceId: string;
  /** Where Stripe returns the buyer after payment. `ref` and `space` are added. */
  successUrl: string;
  fetch?: typeof fetch;
}

export interface BundleCheckoutSessionInput {
  clientReferenceId: string;
  clientDomain: string;
  spaceKey: string;
}

/**
 * The success URL plus the site and space just bought, so the page after
 * payment can link back to that space. Joined as text: a URL object would
 * encode the braces of Stripe's {CHECKOUT_SESSION_ID} and Stripe would then
 * leave it unreplaced.
 */
function successUrlFor(successUrl: string, input: BundleCheckoutSessionInput): string {
  const bought = new URLSearchParams({ ref: input.clientReferenceId, space: input.spaceKey });
  return `${successUrl}${successUrl.includes('?') ? '&' : '?'}${bought.toString()}`;
}

/** Form body for POST /v1/checkout/sessions. Exported for tests. */
export function checkoutSessionForm(config: BundleCheckoutSessionConfig, input: BundleCheckoutSessionInput): URLSearchParams {
  const form = new URLSearchParams();
  form.set('mode', 'subscription');
  form.set('line_items[0][price]', config.priceId);
  form.set('line_items[0][quantity]', '1');
  form.set('client_reference_id', input.clientReferenceId);
  // Not `cloudId`: the webhook only trusts metadata that carries cloudId, and
  // otherwise resolves the site from client_reference_id, as for the link.
  for (const prefix of ['metadata', 'subscription_data[metadata]']) {
    form.set(`${prefix}[clientDomain]`, input.clientDomain);
    form.set(`${prefix}[bundleSpaceKey]`, input.spaceKey);
    form.set(`${prefix}[source]`, 'bundle_checkout_session');
  }
  form.set('success_url', successUrlFor(config.successUrl, input));
  form.set('allow_promotion_codes', 'true');
  form.set('automatic_tax[enabled]', 'true');
  form.set('tax_id_collection[enabled]', 'true');
  form.set('billing_address_collection', 'auto');
  return form;
}

/**
 * Creates the session and returns its URL, or null on any failure (no key
 * problem, Stripe error, malformed answer or timeout). Never throws.
 */
export async function createBundleCheckoutSession(
  config: BundleCheckoutSessionConfig,
  input: BundleCheckoutSessionInput,
): Promise<string | null> {
  const doFetch = config.fetch ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await doFetch(STRIPE_SESSIONS_URL, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${config.secretKey}`,
        'content-type': 'application/x-www-form-urlencoded',
      },
      body: checkoutSessionForm(config, input).toString(),
      signal: controller.signal,
    });
    if (!res.ok) {
      console.error(`bundle checkout session: Stripe answered ${res.status}`);
      return null;
    }
    const body = (await res.json()) as { url?: unknown };
    return typeof body.url === 'string' && body.url.startsWith('https://checkout.stripe.com/') ? body.url : null;
  } catch (error) {
    console.error('bundle checkout session: request failed', error);
    return null;
  } finally {
    clearTimeout(timer);
  }
}
