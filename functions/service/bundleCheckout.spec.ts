// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import {
  BUNDLE_PAYMENT_LINK,
  handoffCountdown,
  handleBundleCheckoutGo,
  handleBundleCheckoutPage,
  type BundleCheckoutEvent,
} from './bundleCheckout';

const REF = 'example-tenant__ENG';
const CLICK = 'c1d2e3f4-0000-4000-8000-000000000001';

function page(query: string, method = 'GET') {
  return new Request(`https://conf-lite.zenuml.com/bundle-checkout?${query}`, { method });
}

function go(query: string, method = 'GET') {
  return new Request(`https://conf-lite.zenuml.com/bundle-checkout/go?${query}`, { method });
}

function recorder() {
  const events: BundleCheckoutEvent[] = [];
  return { events, track: vi.fn(async (event: BundleCheckoutEvent) => { events.push(event); }) };
}

const validQuery = `ref=${REF}&space=ENG&surface=plan_usage&click=${CLICK}`;

describe('handoff countdown', () => {
  it('starts at 0 and reaches the 06.15 sample of 40% with 6 seconds left', () => {
    expect(handoffCountdown(0)).toEqual({ ratio: 0, secondsLeft: 10, done: false });
    expect(handoffCountdown(4000)).toEqual({ ratio: 0.4, secondsLeft: 6, done: false });
    expect(handoffCountdown(9000).secondsLeft).toBe(1);
    expect(handoffCountdown(10000)).toEqual({ ratio: 1, secondsLeft: 0, done: true });
  });
});

describe('GET /bundle-checkout (handoff page)', () => {
  it('serves the value-first handoff: 10 second bar driven by elapsed time, and 5 Diagramly seats', async () => {
    const { track } = recorder();
    const html = await (await handleBundleCheckoutPage(page(validQuery), { track, nonce: 'n0nce' })).text();
    expect(html).toContain('Unlimited diagrams in ENG');
    expect(html).toContain('example-tenant.atlassian.net · Stripe handles the payment for ZenUML');
    expect(html).toContain('No diagram limit in this space');
    expect(html).toContain('Covers ENG only');
    expect(html).toContain('No Confluence admin needed');
    expect(html).toContain('5 seats on diagramly.ai');
    expect(html).toContain('>$299<');
    expect(html).toContain('per year');
    expect(html).toContain('plus tax where applicable');
    expect(html).toContain('Pay by card on Stripe');
    expect(html).toContain('Continue to Stripe now');
    expect(html).toContain('Opening Stripe in <span id="n">10 seconds</span>');
    expect(html).toContain('Stay on this page');
    expect(html).not.toContain('transition:');
    const script = html.slice(html.indexOf('<script'), html.indexOf('</script>'));
    expect(script).toContain('requestAnimationFrame');
    expect(script).toContain("bar.style.width='0%'");
    expect(script).toContain('elapsed/TOTAL');
    expect(script.indexOf("bar.style.width='0%'")).toBeLessThan(script.indexOf('elapsed/TOTAL'));
  });

  it('serves the handoff page with the space, site, price and a no-JS Continue link', async () => {
    const { track } = recorder();
    const res = await handleBundleCheckoutPage(page(validQuery), { track, nonce: 'n0nce' });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/html');
    const html = await res.text();
    expect(html).toContain('Unlimited diagrams in ENG');
    expect(html).toContain('ENG');
    expect(html).toContain('example-tenant.atlassian.net');
    expect(html).toContain('>$299<');
    expect(html).toContain('per year');
    expect(html).toContain('plus tax where applicable');
    expect(html).toContain('No Confluence admin needed');
    // A plain link, so the page works with scripts blocked.
    expect(html).toContain(`href="/bundle-checkout/go?ref=${REF}&amp;space=ENG&amp;surface=plan_usage&amp;click=${CLICK}&amp;trigger=button"`);
  });

  it('allows only its own inline script, by nonce', async () => {
    const { track } = recorder();
    const res = await handleBundleCheckoutPage(page(validQuery), { track, nonce: 'n0nce' });
    const csp = res.headers.get('content-security-policy') ?? '';
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("script-src 'nonce-n0nce'");
    expect(await res.text()).toContain('<script nonce="n0nce">');
    expect(res.headers.get('cache-control')).toBe('no-store, no-transform');
    expect(res.headers.get('x-robots-tag')).toBe('noindex');
    expect(res.headers.get('referrer-policy')).toBe('no-referrer');
  });

  it('records bundle_checkout_redirected with the funnel join keys', async () => {
    const { track, events } = recorder();
    await handleBundleCheckoutPage(page(validQuery), { track, nonce: 'n' });
    expect(events).toEqual([{
      event: 'bundle_checkout_redirected',
      feature_area: 'upgrade',
      checkout_surface: 'plan_usage',
      client_reference_id: REF,
      client_domain: 'example-tenant',
      checkout_click_id: CLICK,
      handoff_outcome: 'served',
    }]);
  });

  it('escapes the displayed space key', async () => {
    const { track } = recorder();
    const res = await handleBundleCheckoutPage(
      page(`ref=${REF}&space=${encodeURIComponent('<img src=x>')}&surface=plan_usage&click=${CLICK}`),
      { track, nonce: 'n' },
    );
    const html = await res.text();
    expect(html).not.toContain('<img src=x>');
  });

  it('falls back to the space key in the ref when no display key is given', async () => {
    const { track } = recorder();
    const html = await (await handleBundleCheckoutPage(page(`ref=${REF}`), { track, nonce: 'n' })).text();
    expect(html).toContain('Unlimited diagrams in ENG');
  });

  it.each([
    ['missing ref', 'surface=plan_usage'],
    ['bad characters', 'ref=example.com__ENG'],
    ['no space part', 'ref=example-tenant'],
    ['too long', `ref=${'a'.repeat(201)}`],
  ])('answers 400 for %s and records invalid_ref', async (_name, query) => {
    const { track, events } = recorder();
    const res = await handleBundleCheckoutPage(page(query), { track, nonce: 'n' });
    expect(res.status).toBe(400);
    expect(await res.text()).toContain('This checkout link is not valid');
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ event: 'bundle_checkout_redirected', handoff_outcome: 'invalid_ref' });
    expect(events[0]).not.toHaveProperty('client_reference_id');
  });

  it('drops a surface or click id that does not match the allowed shape', async () => {
    const { track, events } = recorder();
    await handleBundleCheckoutPage(page(`ref=${REF}&surface=evil&click=${'x'.repeat(100)}`), { track, nonce: 'n' });
    expect(events[0]).not.toHaveProperty('checkout_surface');
    expect(events[0]).not.toHaveProperty('checkout_click_id');
  });

  it('does not record a HEAD request', async () => {
    const { track } = recorder();
    const res = await handleBundleCheckoutPage(page(validQuery, 'HEAD'), { track, nonce: 'n' });
    expect(res.status).toBe(200);
    expect(track).not.toHaveBeenCalled();
  });

  it('rejects other methods', async () => {
    const { track } = recorder();
    const res = await handleBundleCheckoutPage(page(validQuery, 'POST'), { track, nonce: 'n' });
    expect(res.status).toBe(405);
  });
});

describe('GET /bundle-checkout/go', () => {
  it('redirects to the fixed Payment Link with the ref as client_reference_id', async () => {
    const { track } = recorder();
    const res = await handleBundleCheckoutGo(go(`${validQuery}&trigger=auto`), { track });
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe(`${BUNDLE_PAYMENT_LINK}?client_reference_id=${REF}`);
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('records bundle_checkout_continued with the trigger and Stop state', async () => {
    const { track, events } = recorder();
    await handleBundleCheckoutGo(go(`${validQuery}&trigger=button&stopped=1`), { track });
    expect(events).toEqual([{
      event: 'bundle_checkout_continued',
      feature_area: 'upgrade',
      checkout_surface: 'plan_usage',
      client_reference_id: REF,
      client_domain: 'example-tenant',
      checkout_click_id: CLICK,
      checkout_trigger: 'button',
      countdown_stopped: true,
      checkout_target: 'payment_link',
    }]);
  });

  it('treats an unknown trigger as a button press', async () => {
    const { track, events } = recorder();
    await handleBundleCheckoutGo(go(`ref=${REF}&trigger=whatever`), { track });
    expect(events[0]).toMatchObject({ checkout_trigger: 'button', countdown_stopped: false });
  });

  it('never redirects anywhere but the Payment Link', async () => {
    const { track } = recorder();
    const res = await handleBundleCheckoutGo(go(`ref=${REF}&next=https://evil.example`), { track });
    expect(res.headers.get('location')?.startsWith(`${BUNDLE_PAYMENT_LINK}?`)).toBe(true);
  });

  it('answers 400 for a bad ref and does not redirect', async () => {
    const { track, events } = recorder();
    const res = await handleBundleCheckoutGo(go('ref=bad.ref'), { track });
    expect(res.status).toBe(400);
    expect(res.headers.get('location')).toBeNull();
    expect(events).toEqual([]);
  });

  it('still redirects when analytics fails', async () => {
    const track = vi.fn(async () => { throw new Error('mixpanel down'); });
    const res = await handleBundleCheckoutGo(go(validQuery), { track });
    expect(res.status).toBe(302);
  });
});

describe('GET /bundle-checkout/go with a server-created session (Phase 2)', () => {
  const SESSION_URL = 'https://checkout.stripe.com/c/pay/cs_test_example';

  it('sends the buyer to the session and passes the ref, site and space', async () => {
    const { track, events } = recorder();
    const createCheckoutSession = vi.fn(async () => SESSION_URL);
    const res = await handleBundleCheckoutGo(go(validQuery), { track, createCheckoutSession });
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe(SESSION_URL);
    expect(createCheckoutSession).toHaveBeenCalledWith({ clientReferenceId: REF, clientDomain: 'example-tenant', spaceKey: 'ENG' });
    expect(events[0]).toMatchObject({ event: 'bundle_checkout_continued', checkout_target: 'session' });
  });

  it('passes the real space key, not the sanitised one', async () => {
    const { track } = recorder();
    const createCheckoutSession = vi.fn(async () => SESSION_URL);
    await handleBundleCheckoutGo(go(`ref=example-tenant___abc123&space=~abc123`), { track, createCheckoutSession });
    expect(createCheckoutSession).toHaveBeenCalledWith(expect.objectContaining({ spaceKey: '~abc123' }));
  });

  it('falls back to the Payment Link when the session fails', async () => {
    const { track, events } = recorder();
    const res = await handleBundleCheckoutGo(go(validQuery), { track, createCheckoutSession: vi.fn(async () => null) });
    expect(res.headers.get('location')).toBe(`${BUNDLE_PAYMENT_LINK}?client_reference_id=${REF}`);
    expect(events[0]).toMatchObject({ checkout_target: 'payment_link' });
  });

  it('falls back to the Payment Link when the session throws', async () => {
    const { track } = recorder();
    const createCheckoutSession = vi.fn(async () => { throw new Error('stripe down'); });
    const res = await handleBundleCheckoutGo(go(validQuery), { track, createCheckoutSession });
    expect(res.headers.get('location')).toBe(`${BUNDLE_PAYMENT_LINK}?client_reference_id=${REF}`);
  });

  it('makes no session for HEAD', async () => {
    const { track } = recorder();
    const createCheckoutSession = vi.fn(async () => SESSION_URL);
    const res = await handleBundleCheckoutGo(go(validQuery, 'HEAD'), { track, createCheckoutSession });
    expect(createCheckoutSession).not.toHaveBeenCalled();
    expect(res.headers.get('location')?.startsWith(BUNDLE_PAYMENT_LINK)).toBe(true);
  });

  it('makes no session for a bad ref', async () => {
    const { track } = recorder();
    const createCheckoutSession = vi.fn(async () => SESSION_URL);
    const res = await handleBundleCheckoutGo(go('ref=bad.ref'), { track, createCheckoutSession });
    expect(res.status).toBe(400);
    expect(createCheckoutSession).not.toHaveBeenCalled();
  });
});

describe('Black Friday offer', () => {
  const offerQuery = `${validQuery}&offer=black_friday_2026`;
  const start = Date.parse('2026-11-20T00:00:00+11:00');
  const end = Date.parse('2026-11-30T23:59:00+11:00');

  it('shows the first-year terms and forwards the prefilled code and unchanged space reference', async () => {
    const { track, events } = recorder();
    const deps = { track, now: () => start, stripePromotionCode: 'TEST-OFFER' };
    const handoff = await handleBundleCheckoutPage(page(offerQuery), deps);
    const html = await handoff.text();
    expect(handoff.status).toBe(200);
    expect(html).toContain('US$149.50 first year');
    expect(html).toContain('Then US$299/year per space');
    expect(html).toContain('offer=black_friday_2026');
    const redirect = await handleBundleCheckoutGo(go(offerQuery), deps);
    expect(redirect.status).toBe(302);
    const target = new URL(redirect.headers.get('location')!);
    expect(target.searchParams.get('prefilled_promo_code')).toBe('TEST-OFFER');
    expect(target.searchParams.get('client_reference_id')).toBe(REF);
    expect(events.map(event => event.bundle_offer)).toEqual(['black_friday_2026', 'black_friday_2026']);
  });

  it.each([start - 1, end])('requires standard checkout confirmation outside the offer window (%s)', async (now) => {
    const { track } = recorder();
    const deps = { track, now: () => now, stripePromotionCode: 'TEST-OFFER' };
    const redirect = await handleBundleCheckoutGo(go(offerQuery), deps);
    expect(redirect.status).toBe(409);
    expect(redirect.headers.get('location')).toBeNull();
    expect(await redirect.text()).toContain('Review standard checkout');
    const standard = await handleBundleCheckoutGo(go(validQuery), deps);
    expect(standard.headers.get('location')).toBe(`${BUNDLE_PAYMENT_LINK}?client_reference_id=${REF}`);
  });

  it('requires standard checkout confirmation when no Stripe promotion is configured', async () => {
    const { track } = recorder();
    const response = await handleBundleCheckoutPage(page(offerQuery), {
      track, now: () => end - 1, stripePromotionCode: null,
    });
    expect(response.status).toBe(409);
    expect(await response.text()).not.toContain('US$149.50');
  });
});
