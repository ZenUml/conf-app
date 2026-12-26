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

  const LINE = 'Go back to Confluence and reload the page';

  it.each([
    ['ENG', 'ENG', 'https://example-tenant.atlassian.net/wiki/spaces/ENG'],
    ['MY_SPACE', 'MY_SPACE', 'https://example-tenant.atlassian.net/wiki/spaces/MY_SPACE'],
    ['~712020abc', '_712020abc', 'https://example-tenant.atlassian.net/wiki/spaces/~712020abc'],
    ['~first.last@example.com', '_first_last_example_com', 'https://example-tenant.atlassian.net/wiki/spaces/~first.last%40example.com'],
  ])('links the first step back to the space %s', async (space, refKey, href) => {
    const query = new URLSearchParams({ session_id: SESSION, ref: `example-tenant__${refKey}`, space });
    const html = await handleBundleCheckoutThanks(thanks(`?${query}`)).text();
    expect(html).toContain(`<strong><a href="${href}">${LINE}</a></strong>`);
  });

  it.each([
    ['no ref or space', {}],
    ['no space', { ref: 'example-tenant__ENG' }],
    ['no ref', { space: 'ENG' }],
    ['another space than the ref', { ref: 'example-tenant__ENG', space: 'OTHER' }],
    ['a site that is a full address', { ref: 'https://evil.example__ENG', space: 'ENG' }],
    ['a site with a dot', { ref: 'evil.example__ENG', space: 'ENG' }],
    ['a site with a slash', { ref: 'evil/x__ENG', space: 'ENG' }],
    ['a site with an @', { ref: 'a@evil__ENG', space: 'ENG' }],
    ['a space with a path', { ref: 'example-tenant__a_b', space: 'a/b' }],
    ['a space that is only dots', { ref: 'example-tenant____', space: '..' }],
    ['a space with markup', { ref: 'example-tenant__a__img_src_x_', space: 'a"<img src=x>' }],
  ])('keeps the first step as plain text for %s', async (_name, params) => {
    const res = handleBundleCheckoutThanks(thanks(`?${new URLSearchParams(params as Record<string, string>)}`));
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain(`<strong>${LINE}</strong>`);
    expect(html).not.toContain('https://');
    expect(html).not.toContain('evil');
    expect(html).not.toContain('<img');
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
