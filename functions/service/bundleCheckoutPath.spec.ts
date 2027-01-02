// @vitest-environment node
// One space key through the whole Bundle purchase: the link the app builds, the
// handoff page, its Continue link, the Stripe session, the webhook, the status
// the app reads back, and the link back from the page after payment. Each step has its own spec; this one fails when a
// step drops or changes the key between them (the Continue link did, #1653).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/model/globals/forgeGlobal', () => ({ default: {} }));
vi.mock('../utils/authenticate', () => ({ validateContextToken: vi.fn() }));
vi.mock('../utils/sentry', () => ({ captureError: vi.fn() }));

import { enterpriseBundleCheckout } from '../../src/utils/paywall/enterpriseBundleCheckout';
import { onRequest as spaceStatus } from '../api/space-status';
import { onRequest as stripeWebhook } from '../api/stripe-webhook';
import { validateContextToken } from '../utils/authenticate';
import { handleBundleCheckoutGo, handleBundleCheckoutPage } from './bundleCheckout';
import { createBundleCheckoutSession } from './bundleCheckoutSession';
import { handleBundleCheckoutThanks } from './bundleCheckoutThanks';

const HOST = 'https://conf-lite.zenuml.com';
const SECRET = 'whsec_test_secret';
const CLOUD_ID = 'cloud-example';
const SESSION_URL = 'https://checkout.stripe.com/c/pay/cs_test_example';
const track = async () => undefined;

function memoryKV() {
  const store: Record<string, string> = {};
  return {
    store,
    get: async (key: string) => store[key] ?? null,
    put: async (key: string, value: string) => { store[key] = value; },
  };
}

/** Opens the app's link and returns the address its Continue link points to. */
async function continueHref(appUrl: string): Promise<string> {
  const page = await handleBundleCheckoutPage(new Request(appUrl), { track, nonce: 'n0nce' });
  expect(page.status).toBe(200);
  const href = /id="go" href="([^"]+)"/.exec(await page.text())?.[1] ?? '';
  return new URL(href.replace(/&amp;/g, '&'), HOST).toString();
}

/** Follows Continue and returns the form body Stripe receives. */
async function sessionForm(goUrl: string): Promise<URLSearchParams> {
  const bodies: string[] = [];
  const stripeFetch = (async (_url: unknown, init?: RequestInit) => {
    bodies.push(String(init?.body));
    return new Response(JSON.stringify({ url: SESSION_URL }), { status: 200 });
  }) as typeof fetch;
  const res = await handleBundleCheckoutGo(new Request(goUrl), {
    track,
    createCheckoutSession: (input) => createBundleCheckoutSession(
      { secretKey: 'rk_test_example', priceId: 'price_example', successUrl: `${HOST}/bundle-checkout/thanks?session_id={CHECKOUT_SESSION_ID}`, fetch: stripeFetch },
      input,
    ),
  });
  expect(res.headers.get('location')).toBe(SESSION_URL);
  expect(bodies.length).toBe(1);
  return new URLSearchParams(bodies[0]);
}

/** Sends the event Stripe sends after payment, carrying what the form carried. */
async function payAndNotify(form: URLSearchParams, kv: ReturnType<typeof memoryKV>): Promise<Response> {
  const metadata: Record<string, string> = {};
  form.forEach((value, name) => {
    const key = /^metadata\[(.+)\]$/.exec(name)?.[1];
    if (key) metadata[key] = value;
  });
  const payload = JSON.stringify({
    type: 'checkout.session.completed',
    data: { object: {
      id: 'cs_test_example', customer_email: 'buyer@example.com', subscription: 'sub_example',
      client_reference_id: form.get('client_reference_id'), metadata,
    } },
  });
  const timestamp = Math.floor(Date.now() / 1000);
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', encoder.encode(SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = await crypto.subtle.sign('HMAC', key, encoder.encode(`${timestamp}.${payload}`));
  const v1 = Array.from(new Uint8Array(mac), (byte) => byte.toString(16).padStart(2, '0')).join('');
  return stripeWebhook({
    request: new Request(`${HOST}/api/stripe-webhook`, {
      method: 'POST', headers: { 'stripe-signature': `t=${timestamp},v1=${v1}` }, body: payload,
    }),
    env: { STRIPE_WEBHOOK_SECRET: SECRET, SPACE_LICENSE_KV: kv },
  } as any);
}

async function readStatus(spaceKeys: string[], kv: ReturnType<typeof memoryKV>): Promise<any> {
  const query = spaceKeys.map((key) => `spaceKey=${encodeURIComponent(key)}`).join('&');
  const response = await spaceStatus({
    request: new Request(`${HOST}/api/space-status?${query}`, { headers: { Authorization: 'Bearer valid-fit' } }),
    env: {
      ALLOWED_FORGE_APP_IDS: 'lite-id',
      SPACE_LICENSE_KV: kv,
      DB: { prepare: () => ({ bind: () => ({ first: async () => null }) }) },
    },
  } as any);
  expect(response.status).toBe(200);
  return response.json();
}

describe('Bundle purchase keeps the space key from the click to the licence', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.mocked(validateContextToken).mockResolvedValue(
      { cloudId: CLOUD_ID, payload: { principal: 'user-a', context: { cloudId: CLOUD_ID } } } as any,
    );
    // The webhook's only request: the site's tenant_info.
    globalThis.fetch = (async () => new Response(JSON.stringify({ cloudId: CLOUD_ID }), { status: 200 })) as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it.each([
    'ENG',
    'MY_SPACE',
    '~712020abc',
    '~first.last',
    '~first.last@example.com',
    '~first_last+tag@example.com',
  ])('unlocks %s and no other space', async (spaceKey) => {
    const kv = memoryKV();
    const { url } = enterpriseBundleCheckout('example-tenant', spaceKey, { surface: 'plan_usage', baseUrl: HOST });

    const form = await sessionForm(await continueHref(url));
    expect(form.get('metadata[bundleSpaceKey]')).toBe(spaceKey);

    expect((await payAndNotify(form, kv)).status).toBe(200);
    expect(Object.keys(kv.store).filter((key) => key.startsWith('license:'))).toEqual([`license:${CLOUD_ID}:${spaceKey}`]);

    // One space (the macro) and several at once (Plan and usage).
    expect((await readStatus([spaceKey], kv)).isPaid).toBe(true);
    const { statuses } = await readStatus([spaceKey, 'OTHER'], kv);
    expect(statuses[spaceKey].isPaid).toBe(true);
    expect(statuses.OTHER.isPaid).toBe(false);

    // Stripe replaces the placeholder and sends the buyer to the page after payment.
    const returnUrl = (form.get('success_url') ?? '').replace('{CHECKOUT_SESSION_ID}', 'cs_test_example1');
    const thanks = await handleBundleCheckoutThanks(new Request(returnUrl)).text();
    expect(thanks).toContain('class="ref">cs_test_example1<');
    const back = new URL(/<strong><a href="([^"]+)">Go back to Confluence/.exec(thanks)?.[1] ?? '');
    expect(back.origin).toBe('https://example-tenant.atlassian.net');
    expect(decodeURIComponent(back.pathname)).toBe(`/wiki/spaces/${spaceKey}`);
  });

  // The app cannot name a site on its own domain: PlanUsage and AppPage send the
  // placeholder, UpgradePrompt an empty name. The webhook opens no licence for
  // either, so neither may reach a payment page.
  it.each(['unknown_atlassian_domain', ''])('takes no payment for the site name "%s", which the webhook cannot unlock', async (domain) => {
    const { url, clientReferenceId } = enterpriseBundleCheckout(domain, 'ENG', { surface: 'plan_usage', baseUrl: HOST });
    const createCheckoutSession = vi.fn(async () => SESSION_URL);

    expect((await handleBundleCheckoutPage(new Request(url), { track, nonce: 'n0nce' })).status).toBe(400);
    const go = await handleBundleCheckoutGo(new Request(url.replace('/bundle-checkout?', '/bundle-checkout/go?')), { track, createCheckoutSession });
    expect(go.status).toBe(400);
    expect(go.headers.get('location')).toBeNull();
    expect(createCheckoutSession).not.toHaveBeenCalled();

    const kv = memoryKV();
    const paid = new URLSearchParams({ client_reference_id: clientReferenceId, 'metadata[bundleSpaceKey]': 'ENG' });
    expect((await payAndNotify(paid, kv)).status).toBe(400);
    expect(kv.store).toEqual({});
  });
});
