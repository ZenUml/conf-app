// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { handleBundleCheckoutThanks } from './bundleCheckoutThanks';

const SESSION = 'cs_test_a1B2c3D4e5F6';

function thanks(query = '', method = 'GET') {
  return new Request(`https://conf-lite.zenuml.com/bundle-checkout/thanks${query}`, { method });
}

describe('GET /bundle-checkout/thanks', () => {
  it('says what happens next in Confluence and how to get help', async () => {
    const res = handleBundleCheckoutThanks(thanks(`?session_id=${SESSION}`));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/html');
    const html = await res.text();
    expect(html).toContain('Thanks for your purchase');
    expect(html).toContain('The space unlocks automatically once Stripe confirms the payment.');
    expect(html).toContain('Go back to Confluence and reload the page');
    expect(html).toContain('Covered by a paid license');
    expect(html).toContain('Instructions for the 5 seats arrive within 1 business day.');
    expect(html).toContain('mailto:support@zenuml.com');
  });

  it('shows the Checkout Session id as the support reference', async () => {
    const html = await handleBundleCheckoutThanks(thanks(`?session_id=${SESSION}`)).text();
    expect(html).toContain(`with the space key and this reference:<span class="ref">${SESSION}</span>`);
  });

  it.each([
    ['no session id', ''],
    ['an unreplaced Stripe placeholder', '?session_id={CHECKOUT_SESSION_ID}'],
    ['markup', `?session_id=${encodeURIComponent('cs_test_<img src=x>')}`],
    ['another kind of id', '?session_id=sub_123'],
    ['an id that is too long', `?session_id=cs_live_${'a'.repeat(201)}`],
  ])('leaves the reference out for %s', async (_name, query) => {
    const res = handleBundleCheckoutThanks(thanks(query));
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('with the space key.</p>');
    expect(html).not.toContain('class="ref"');
    expect(html).not.toContain('<img');
    expect(html).not.toContain('CHECKOUT_SESSION_ID');
  });

  it('does not claim a verified payment, because the page checks none', async () => {
    const html = await handleBundleCheckoutThanks(thanks(`?session_id=${SESSION}`)).text();
    expect(html).not.toMatch(/payment (?:was |is )?(?:successful|received|verified|complete)/i);
  });

  it('runs no script, and is not cached, indexed or sent as a referrer', async () => {
    const res = handleBundleCheckoutThanks(thanks(`?session_id=${SESSION}`));
    const csp = res.headers.get('content-security-policy') ?? '';
    expect(csp).toContain("default-src 'none'");
    expect(csp).not.toContain('script-src');
    // no-transform keeps the support address readable behind Cloudflare.
    expect(res.headers.get('cache-control')).toBe('no-store, no-transform');
    expect(res.headers.get('x-robots-tag')).toBe('noindex');
    expect(res.headers.get('referrer-policy')).toBe('no-referrer');
    expect(await res.text()).not.toContain('<script');
  });

  it('answers HEAD and rejects other methods', () => {
    expect(handleBundleCheckoutThanks(thanks('', 'HEAD')).status).toBe(200);
    expect(handleBundleCheckoutThanks(thanks('', 'POST')).status).toBe(405);
  });
});
