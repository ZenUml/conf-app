import { describe, it, expect, vi } from 'vitest';
import { authMiddleware } from '../_middleware';
import * as planUsage from './plan-usage';

const LITE_APP_ID = '8ad26115-211f-4216-971b-0540f606303d';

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
    data: { forgeContext: { forgeAppId: LITE_APP_ID, siteUrl: 'https://example-tenant.atlassian.net' } },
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
      data: { forgeContext: { forgeAppId: LITE_APP_ID, siteUrl: 'https://example-a.atlassian.net' } },
    });
    const body = await res.json();
    expect(body.domain).toBe('example-a');
    expect(body.spaces.map((s: { spaceKey: string }) => s.spaceKey)).toEqual(['AAA']);
    expect(env.confluence_plugin_features.get.mock.calls).toEqual([['metrics:example-a:lite', 'json']]);
  });

  it('answers 403 when the verified token names no site', async () => {
    const env = makeEnv(stored);
    const res = await (planUsage.onRequestGet as any)({
      request: new Request('https://x/api/plan-usage?client=example-b'), env, data: { forgeContext: { forgeAppId: LITE_APP_ID } },
    });
    expect(res.status).toBe(403);
    expect(env.confluence_plugin_features.get).not.toHaveBeenCalled();
  });

  it('sends no cross-origin headers and is not cached', async () => {
    const res = await (planUsage.onRequestGet as any)({
      request: new Request('https://x/api/plan-usage'),
      env: makeEnv(stored),
      data: { forgeContext: { forgeAppId: LITE_APP_ID, siteUrl: 'https://example-a.atlassian.net' } },
    });
    expect(res.headers.get('access-control-allow-origin')).toBeNull();
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(planUsage).not.toHaveProperty('onRequestOptions');
  });
});

describe('plan-usage product identity', () => {
  const site = (total: number) => ({ domain: 'example-a', spaces: { ENG: { space: 'ENG', total } } });
  const stored = {
    'metrics:example-a:lite': site(1090),
    'metrics:example-a:full': site(77),
    'metrics:example-a:diagramly': site(5),
    'metrics:example-a:asyncapi': site(6),
  };
  const callAs = async (forgeAppId: string | undefined) => {
    const env = makeEnv(stored);
    const res = await (planUsage.onRequestGet as any)({
      request: new Request('https://x/api/plan-usage?productType=lite'),
      env,
      data: { forgeContext: { forgeAppId, siteUrl: 'https://example-a.atlassian.net' } },
    });
    return { status: res.status, body: await res.json(), get: env.confluence_plugin_features.get };
  };

  it('gives a Lite token the Lite count when the site has counts for several products', async () => {
    const { status, body, get } = await callAs(LITE_APP_ID);
    expect(status).toBe(200);
    expect(body.totalMacros).toBe(1090);
    expect(get.mock.calls).toEqual([['metrics:example-a:lite', 'json']]);
  });

  it.each([
    ['Full', 'd9e4002b-120b-426b-834b-402a4a5adce7'],
    ['Diagramly', '01ede8b1-4e88-451a-b9ef-89eeef93afaf'],
    ['AsyncAPI', '49017727-af19-4ab6-8d5a-7d28108936b6'],
    ['an unknown app', 'example-app-id'],
    ['no app', undefined],
  ])('answers 403 and reads no count for a token of %s', async (_name, forgeAppId) => {
    const { status, body, get } = await callAs(forgeAppId);
    expect(status).toBe(403);
    expect(body).toEqual({ error: 'lite_only' });
    expect(get).not.toHaveBeenCalled();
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
