import { mixpanelTrack } from '../service/mixpanelService';
import type { BundleCheckoutDeps } from '../service/bundleCheckout';
import { createBundleCheckoutSession } from '../service/bundleCheckoutSession';

export interface BundleCheckoutEnv {
  MIXPANEL_TOKEN?: string;
  /** Restricted Stripe key, Checkout Sessions write only. Pages secret. */
  STRIPE_CHECKOUT_KEY?: string;
  /** The Bundle's yearly price id (price_...). */
  STRIPE_BUNDLE_PRICE_ID?: string;
  /** Where Stripe returns the buyer after payment. */
  BUNDLE_CHECKOUT_SUCCESS_URL?: string;
}

/** Runtime wiring shared by /bundle-checkout and /bundle-checkout/go. */
export function bundleCheckoutDeps(env: BundleCheckoutEnv, waitUntil: (work: Promise<unknown>) => void): BundleCheckoutDeps {
  const { STRIPE_CHECKOUT_KEY, STRIPE_BUNDLE_PRICE_ID, BUNDLE_CHECKOUT_SUCCESS_URL } = env;
  return {
    track: async (event) => {
      if (env.MIXPANEL_TOKEN) await mixpanelTrack(event, env.MIXPANEL_TOKEN, env);
    },
    waitUntil,
    nonce: crypto.randomUUID().replace(/-/g, ''),
    // All three set: Phase 2 session. Any missing: the Payment Link, as before.
    ...(STRIPE_CHECKOUT_KEY && STRIPE_BUNDLE_PRICE_ID && BUNDLE_CHECKOUT_SUCCESS_URL
      ? {
        createCheckoutSession: (input) => createBundleCheckoutSession(
          { secretKey: STRIPE_CHECKOUT_KEY, priceId: STRIPE_BUNDLE_PRICE_ID, successUrl: BUNDLE_CHECKOUT_SUCCESS_URL },
          input,
        ),
      }
      : {}),
  };
}
