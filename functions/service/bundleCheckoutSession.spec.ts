// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { checkoutSessionForm, createBundleCheckoutSession, type BundleCheckoutSessionConfig } from './bundleCheckoutSession';

const INPUT = { clientReferenceId: 'example-tenant__ENG', clientDomain: 'example-tenant', spaceKey: 'ENG' };

function config(fetchImpl: typeof fetch): BundleCheckoutSessionConfig {
  return { secretKey: 'rk_test_example', priceId: 'price_example', successUrl: 'https://zenuml.com/bundle/thanks', fetch: fetchImpl };
}

describe('checkoutSessionForm', () => {
  it('asks Stripe for a subscription to the Bundle price with no custom fields', () => {
    const form = checkoutSessionForm(config(fetch), INPUT);
    expect(form.get('mode')).toBe('subscription');
    expect(form.get('line_items[0][price]')).toBe('price_example');
    expect(form.get('line_items[0][quantity]')).toBe('1');
    expect(form.get('client_reference_id')).toBe('example-tenant__ENG');
    expect(form.get('success_url')).toBe('https://zenuml.com/bundle/thanks?ref=example-tenant__ENG&space=ENG');
    expect([...form.keys()].some((k) => k.startsWith('custom_fields'))).toBe(false);
  });

  it('adds the site and space to the success URL and keeps the Stripe placeholder as it is', () => {
    const successUrl = 'https://conf-lite.zenuml.com/bundle-checkout/thanks?session_id={CHECKOUT_SESSION_ID}';
    const form = checkoutSessionForm({ ...config(fetch), successUrl }, {
      clientReferenceId: 'example-tenant___first_last_example_com', clientDomain: 'example-tenant', spaceKey: '~first.last@example.com',
    });
    expect(form.get('success_url')).toBe(`${successUrl}&ref=example-tenant___first_last_example_com&space=%7Efirst.last%40example.com`);
  });

  it('stamps the site and space on the session and the subscription, without a cloudId', () => {
    const form = checkoutSessionForm(config(fetch), INPUT);
    expect(form.get('metadata[clientDomain]')).toBe('example-tenant');
    expect(form.get('metadata[bundleSpaceKey]')).toBe('ENG');
    expect(form.get('subscription_data[metadata][bundleSpaceKey]')).toBe('ENG');
    // The webhook trusts metadata only when it carries cloudId; without it the
    // site is resolved from client_reference_id, as for the Payment Link.
    expect(form.has('metadata[cloudId]')).toBe(false);
    expect(form.has('metadata[spaceKey]')).toBe(false);
  });
});

describe('createBundleCheckoutSession', () => {
  it('posts the form with the key and returns the session URL', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ url: 'https://checkout.stripe.com/c/pay/cs_test_1' }), { status: 200 }));
    const url = await createBundleCheckoutSession(config(fetchImpl as unknown as typeof fetch), INPUT);
    expect(url).toBe('https://checkout.stripe.com/c/pay/cs_test_1');
    const [endpoint, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(endpoint).toBe('https://api.stripe.com/v1/checkout/sessions');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer rk_test_example');
    expect(String(init.body)).toContain('client_reference_id=example-tenant__ENG');
  });

  it('returns null when Stripe refuses', async () => {
    const fetchImpl = vi.fn(async () => new Response('{"error":{}}', { status: 400 }));
    expect(await createBundleCheckoutSession(config(fetchImpl as unknown as typeof fetch), INPUT)).toBeNull();
  });

  it('returns null when the request fails', async () => {
    const fetchImpl = vi.fn(async () => { throw new Error('network'); });
    expect(await createBundleCheckoutSession(config(fetchImpl as unknown as typeof fetch), INPUT)).toBeNull();
  });

  it('returns null for a URL that is not Stripe Checkout', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ url: 'https://evil.example/pay' }), { status: 200 }));
    expect(await createBundleCheckoutSession(config(fetchImpl as unknown as typeof fetch), INPUT)).toBeNull();
  });
});
