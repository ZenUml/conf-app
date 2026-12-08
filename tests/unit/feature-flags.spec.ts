import { describe, expect, it } from 'vitest';
import { onRequestGet } from '../../functions/feature-flags';

class MockKV {
  private store = new Map<string, string>();

  async get(key: string): Promise<string | null> {
    return this.store.get(key) ?? null;
  }

  async put(key: string, value: string): Promise<void> {
    this.store.set(key, value);
  }

  async delete(key: string): Promise<void> {
    this.store.delete(key);
  }
}

function makeKV(data: Record<string, string> = {}): MockKV {
  const kv = new MockKV();
  for (const [k, v] of Object.entries(data)) {
    kv.put(k, v);
  }
  return kv;
}

function makeRequest(params: Record<string, string>): Request {
  const url = new URL('https://example.com/feature-flags');
  for (const [k, v] of Object.entries(params)) {
    url.searchParams.set(k, v);
  }
  return new Request(url.toString());
}

function makeContext(params: Record<string, string>, kvData: Record<string, string> = {}) {
  return {
    request: makeRequest(params),
    env: { KV_FEATURE_FLAGS: makeKV(kvData) as unknown as KVNamespace },
  };
}

describe('feature-flags onRequestGet', () => {
  describe('validation', () => {
    it('returns 400 when client is missing', async () => {
      const ctx = makeContext({ features: 'TEST' });
      const response = await onRequestGet(ctx);
      expect(response.status).toBe(400);
    });

    it('returns 400 when features is missing', async () => {
      const ctx = makeContext({ client: 'example.atlassian.net' });
      const response = await onRequestGet(ctx);
      expect(response.status).toBe(400);
    });
  });

  describe('CUSTOMER_SUCCESS_SERVICE', () => {
    it('returns CUSTOMER_SUCCESS_SERVICE for matching domain', async () => {
      const cssValue = { 'example.atlassian.net': { plan: 'enterprise' } };
      const ctx = makeContext(
        { client: 'example.atlassian.net', features: 'CUSTOMER_SUCCESS_SERVICE' },
        { CUSTOMER_SUCCESS_SERVICE: JSON.stringify(cssValue) },
      );
      const response = await onRequestGet(ctx);
      expect(response.status).toBe(200);
      const body = await response.json() as Record<string, unknown>;
      expect(body.CUSTOMER_SUCCESS_SERVICE).toEqual({ plan: 'enterprise' });
    });

    it('returns empty object when client does not match CUSTOMER_SUCCESS_SERVICE', async () => {
      const cssValue = { 'other.atlassian.net': { plan: 'enterprise' } };
      const ctx = makeContext(
        { client: 'example.atlassian.net', features: 'CUSTOMER_SUCCESS_SERVICE' },
        { CUSTOMER_SUCCESS_SERVICE: JSON.stringify(cssValue) },
      );
      const response = await onRequestGet(ctx);
      const body = await response.json() as Record<string, unknown>;
      expect(body.CUSTOMER_SUCCESS_SERVICE).toBeUndefined();
    });
  });

  describe('unknown features', () => {
    it('returns an empty object for a feature name the endpoint does not serve', async () => {
      const ctx = makeContext({ client: 'example.atlassian.net', features: 'LITE_PNG_EXPORT,TEST' });
      const response = await onRequestGet(ctx);
      const body = await response.json() as Record<string, unknown>;
      expect(body).toEqual({});
    });
  });

  describe('PAYWALL_EXEMPT', () => {
    function ctxWith(exemptionsValue: string, client = 'example-tenant') {
      return makeContext(
        { client, features: 'PAYWALL_EXEMPT' },
        { PAYWALL_EXEMPTIONS: exemptionsValue },
      );
    }

    it('valid map + unlisted domain returns PAYWALL_EXEMPT: false', async () => {
      const response = await onRequestGet(ctxWith(JSON.stringify({ 'other-tenant': true })));
      const body = await response.json() as Record<string, unknown>;
      expect(body.PAYWALL_EXEMPT).toBe(false);
    });

    it('exact domain set to true returns PAYWALL_EXEMPT: true', async () => {
      const response = await onRequestGet(ctxWith(JSON.stringify({ 'example-tenant': true })));
      const body = await response.json() as Record<string, unknown>;
      expect(body.PAYWALL_EXEMPT).toBe(true);
    });

    it('wildcard "*": true returns PAYWALL_EXEMPT: true', async () => {
      const response = await onRequestGet(ctxWith(JSON.stringify({ '*': true })));
      const body = await response.json() as Record<string, unknown>;
      expect(body.PAYWALL_EXEMPT).toBe(true);
    });

    it('exact domain set to false does not exempt', async () => {
      const response = await onRequestGet(ctxWith(JSON.stringify({ 'example-tenant': false })));
      const body = await response.json() as Record<string, unknown>;
      expect(body.PAYWALL_EXEMPT).toBe(false);
    });

    it('wildcard set to false does not exempt', async () => {
      const response = await onRequestGet(ctxWith(JSON.stringify({ '*': false, 'example-tenant': false })));
      const body = await response.json() as Record<string, unknown>;
      expect(body.PAYWALL_EXEMPT).toBe(false);
    });

    it('missing KV key omits the property', async () => {
      const ctx = makeContext({ client: 'example-tenant', features: 'PAYWALL_EXEMPT' });
      const response = await onRequestGet(ctx);
      const body = await response.json() as Record<string, unknown>;
      expect(body.PAYWALL_EXEMPT).toBeUndefined();
      expect('PAYWALL_EXEMPT' in body).toBe(false);
    });

    it('malformed JSON omits the property', async () => {
      const response = await onRequestGet(ctxWith('{not valid json'));
      const body = await response.json() as Record<string, unknown>;
      expect('PAYWALL_EXEMPT' in body).toBe(false);
    });

    it('a JSON array omits the property', async () => {
      const response = await onRequestGet(ctxWith(JSON.stringify(['example-tenant'])));
      const body = await response.json() as Record<string, unknown>;
      expect('PAYWALL_EXEMPT' in body).toBe(false);
    });

    it('a JSON null omits the property', async () => {
      const response = await onRequestGet(ctxWith(JSON.stringify(null)));
      const body = await response.json() as Record<string, unknown>;
      expect('PAYWALL_EXEMPT' in body).toBe(false);
    });

    it('a non-object JSON scalar omits the property', async () => {
      const response = await onRequestGet(ctxWith(JSON.stringify('true')));
      const body = await response.json() as Record<string, unknown>;
      expect('PAYWALL_EXEMPT' in body).toBe(false);
    });

    it('a non-boolean map value makes the whole map invalid and omits the property', async () => {
      const response = await onRequestGet(ctxWith(JSON.stringify({ 'example-tenant': 'true' })));
      const body = await response.json() as Record<string, unknown>;
      expect('PAYWALL_EXEMPT' in body).toBe(false);
    });

    it('a rejected KV read omits the property', async () => {
      const ctx = makeContext({ client: 'example-tenant', features: 'PAYWALL_EXEMPT' });
      const kv = ctx.env.KV_FEATURE_FLAGS as unknown as { get: () => Promise<string | null> };
      kv.get = () => Promise.reject(new Error('KV unavailable'));
      const response = await onRequestGet(ctx);
      const body = await response.json() as Record<string, unknown>;
      expect('PAYWALL_EXEMPT' in body).toBe(false);
    });

    it('leaves the existing CSS response untouched when both features are requested', async () => {
      const cssValue = { 'example-tenant': { plan: 'enterprise' } };
      const ctx = makeContext(
        { client: 'example-tenant', features: 'CUSTOMER_SUCCESS_SERVICE,PAYWALL_EXEMPT' },
        {
          CUSTOMER_SUCCESS_SERVICE: JSON.stringify(cssValue),
          PAYWALL_EXEMPTIONS: JSON.stringify({ 'example-tenant': true }),
        },
      );
      const response = await onRequestGet(ctx);
      const body = await response.json() as Record<string, unknown>;
      expect(body.CUSTOMER_SUCCESS_SERVICE).toEqual({ plan: 'enterprise' });
      expect(body.PAYWALL_EXEMPT).toBe(true);
    });
  });

  // New installs that the first-touch worker enabled for the insert hint
  // (docs/features/insert-hint.md, "New installs"). One key per site:
  // `insert-hint:site:<subdomain>` = { products: [...] , ... }.
  describe('INSERT_HINT_AUTO', () => {
    const ask = (kv: Record<string, string>, client = 'example-tenant') =>
      onRequestGet(makeContext({ client, features: 'INSERT_HINT_AUTO' }, kv)).then((r) => r.json() as Promise<Record<string, unknown>>);

    it('returns the products the site was enabled for', async () => {
      const body = await ask({ 'insert-hint:site:example-tenant': JSON.stringify({ products: ['lite'], enabled_at: '2026-12-08T00:00:00Z' }) });
      expect(body.INSERT_HINT_AUTO).toEqual(['lite']);
    });

    it('keeps only known product names', async () => {
      const body = await ask({ 'insert-hint:site:example-tenant': JSON.stringify({ products: ['diagramly', 'nope', 3] }) });
      expect(body.INSERT_HINT_AUTO).toEqual(['diagramly']);
    });

    it('omits the property for a site without a key', async () => {
      const body = await ask({ 'insert-hint:site:other-tenant': JSON.stringify({ products: ['lite'] }) });
      expect('INSERT_HINT_AUTO' in body).toBe(false);
    });

    it('omits the property for a malformed value', async () => {
      for (const raw of ['{bad', JSON.stringify({ products: 'lite' }), JSON.stringify(['lite']), JSON.stringify(null)]) {
        const body = await ask({ 'insert-hint:site:example-tenant': raw });
        expect('INSERT_HINT_AUTO' in body, raw).toBe(false);
      }
    });

    it('a rejected KV read omits the property', async () => {
      const ctx = makeContext({ client: 'example-tenant', features: 'INSERT_HINT_AUTO' });
      const kv = ctx.env.KV_FEATURE_FLAGS as unknown as { get: () => Promise<string | null> };
      kv.get = () => Promise.reject(new Error('KV unavailable'));
      const body = await (await onRequestGet(ctx)).json() as Record<string, unknown>;
      expect('INSERT_HINT_AUTO' in body).toBe(false);
    });

    it('is not read unless asked for', async () => {
      const ctx = makeContext({ client: 'example-tenant', features: 'PAYWALL_EXEMPT' }, {
        'insert-hint:site:example-tenant': JSON.stringify({ products: ['lite'] }),
      });
      const body = await (await onRequestGet(ctx)).json() as Record<string, unknown>;
      expect('INSERT_HINT_AUTO' in body).toBe(false);
    });
  });

  describe('LITE_LICENCE_INACTIVE', () => {
    const ask = (kv: Record<string, string>, client = 'example-tenant') =>
      onRequestGet(makeContext({ client, features: 'LITE_LICENCE_INACTIVE' }, kv)).then((r) => r.json() as Promise<Record<string, unknown>>);

    it('returns the stored record for the site', async () => {
      const body = await ask({ 'lite-licence-inactive:example-tenant': JSON.stringify({ predictedUninstall: '2026-12-13' }) });
      expect(body.LITE_LICENCE_INACTIVE).toEqual({ predictedUninstall: '2026-12-13' });
    });

    it('matches the client case-insensitively', async () => {
      const body = await ask({ 'lite-licence-inactive:example-tenant': JSON.stringify({ predictedUninstall: '2026-12-13' }) }, 'Example-Tenant');
      expect(body.LITE_LICENCE_INACTIVE).toEqual({ predictedUninstall: '2026-12-13' });
    });

    it('omits the property for a site without a key', async () => {
      const body = await ask({ 'lite-licence-inactive:other-tenant': JSON.stringify({ predictedUninstall: '2026-12-13' }) });
      expect('LITE_LICENCE_INACTIVE' in body).toBe(false);
    });

    it('omits the property for a malformed value or date', async () => {
      for (const raw of ['{bad', JSON.stringify(null), JSON.stringify(['2026-12-13']), JSON.stringify({}),
        JSON.stringify({ predictedUninstall: '13 December' }), JSON.stringify({ predictedUninstall: '2026-02-30' }),
        JSON.stringify({ predictedUninstall: 20261213 })]) {
        const body = await ask({ 'lite-licence-inactive:example-tenant': raw });
        expect('LITE_LICENCE_INACTIVE' in body, raw).toBe(false);
      }
    });

    it('a rejected KV read omits the property', async () => {
      const ctx = makeContext({ client: 'example-tenant', features: 'LITE_LICENCE_INACTIVE' });
      const kv = ctx.env.KV_FEATURE_FLAGS as unknown as { get: () => Promise<string | null> };
      kv.get = () => Promise.reject(new Error('KV unavailable'));
      const body = await (await onRequestGet(ctx)).json() as Record<string, unknown>;
      expect('LITE_LICENCE_INACTIVE' in body).toBe(false);
    });

    it('is not read unless asked for', async () => {
      const ctx = makeContext({ client: 'example-tenant', features: 'INSERT_HINT_AUTO' }, {
        'lite-licence-inactive:example-tenant': JSON.stringify({ predictedUninstall: '2026-12-13' }),
      });
      const body = await (await onRequestGet(ctx)).json() as Record<string, unknown>;
      expect('LITE_LICENCE_INACTIVE' in body).toBe(false);
    });
  });
});
