import { describe, it, expect, vi } from 'vitest';
import { authMiddleware } from '../_middleware';
import * as planUsage from './plan-usage';

function makeEnv(stored: Record<string, unknown>) {
  return {
    ALLOWED_FORGE_APP_IDS: 'example-app-id',
    confluence_plugin_features: {
      get: vi.fn(async (key: string, _type: string) => stored[key] ?? null),
    },
  };
}

async function call(domainData: unknown) {
  const res = await (planUsage.onRequestGet as any)({
    request: new Request('https://x/api/plan-usage'),
    env: makeEnv({ 'metrics:example-tenant:lite': domainData }),
    data: { forgeContext: { siteUrl: 'https://example-tenant.atlassian.net' } },
  });
  return { status: res.status, body: await res.json() };
}

describe('plan-usage site identity', () => {
  const site = (domain: string, space: string) => ({ domain, spaces: { [space]: { space, total: 5, isLite: true } } });
  const stored = {
    'metrics:example-a:lite': site('example-a', 'AAA'),
    'metrics:example-b:lite': site('example-b', 'BBB'),
  };

  it('answers 401 and reads nothing when the request has no Forge token', async () => {
    const env = makeEnv(stored);
    const data = {};
    const request = new Request('https://x/api/plan-usage?client=example-b');
    const res = await authMiddleware({
      request, env, data, next: () => (planUsage.onRequestGet as any)({ request, env, data }),
    } as never);
    expect(res.status).toBe(401);
    expect(env.confluence_plugin_features.get).not.toHaveBeenCalled();
  });

  it('takes the site from the verified token and ignores the client parameter', async () => {
    const env = makeEnv(stored);
    const res = await (planUsage.onRequestGet as any)({
      request: new Request('https://x/api/plan-usage?client=example-b'),
      env,
      data: { forgeContext: { siteUrl: 'https://example-a.atlassian.net' } },
    });
    const body = await res.json();
    expect(body.domain).toBe('example-a');
    expect(body.spaces.map((s: { spaceKey: string }) => s.spaceKey)).toEqual(['AAA']);
    expect(env.confluence_plugin_features.get.mock.calls).toEqual([['metrics:example-a:lite', 'json']]);
  });

  it('answers 403 when the verified token names no site', async () => {
    const env = makeEnv(stored);
    const res = await (planUsage.onRequestGet as any)({
      request: new Request('https://x/api/plan-usage?client=example-b'), env, data: { forgeContext: {} },
    });
    expect(res.status).toBe(403);
    expect(env.confluence_plugin_features.get).not.toHaveBeenCalled();
  });

  it('sends no cross-origin headers and is not cached', async () => {
    const res = await (planUsage.onRequestGet as any)({
      request: new Request('https://x/api/plan-usage'),
      env: makeEnv(stored),
      data: { forgeContext: { siteUrl: 'https://example-a.atlassian.net' } },
    });
    expect(res.headers.get('access-control-allow-origin')).toBeNull();
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(planUsage).not.toHaveProperty('onRequestOptions');
  });
});

describe('plan-usage spaces', () => {
  it('lists every space with a stored-diagram count, largest first, for "Where diagrams are used"', async () => {
    const { body } = await call({
      domain: 'example-tenant',
      spaces: {
        ENG: { space: 'ENG', total: 120, isLite: true, lastUpdated: '2026-10-22T00:00:00.000Z' },
        HR: { space: 'HR', total: 3, isLite: true },
        OPS: { space: 'OPS', total: 3, isLite: true, lastUpdated: '2026-10-21T00:00:00.000Z' },
        EMPTY: { space: 'EMPTY', total: 0, isLite: true },
      },
    });
    expect(body.spaces).toEqual([
      { spaceKey: 'ENG', macroCount: 120, lastUpdated: '2026-10-22T00:00:00.000Z' },
      { spaceKey: 'HR', macroCount: 3, lastUpdated: null },
      { spaceKey: 'OPS', macroCount: 3, lastUpdated: '2026-10-21T00:00:00.000Z' },
    ]);
    // The existing fields are untouched.
    expect(body.totalMacros).toBe(126);
    expect(body.overLimitSpaces).toEqual([{ spaceKey: 'ENG', macroCount: 120 }]);
  });

  it('is an empty list when KV holds nothing for the domain', async () => {
    const { body } = await call(null);
    expect(body.hasData).toBe(false);
    expect(body.spaces).toEqual([]);
  });
});
