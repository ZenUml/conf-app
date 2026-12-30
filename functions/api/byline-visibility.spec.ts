import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AUTHENTICATED_PATHS, authMiddleware } from '../_middleware';
import { onRequestGet, onRequestPost } from './byline-visibility';

const LITE = '8ad26115-211f-4216-971b-0540f606303d';
const OTHER_PRODUCTS = {
  full: 'd9e4002b-120b-426b-834b-402a4a5adce7',
  diagramly: '01ede8b1-4e88-451a-b9ef-89eeef93afaf',
  asyncapi: '49017727-af19-4ab6-8d5a-7d28108936b6',
};
const SITE_A = 'https://api.atlassian.com/ex/confluence/cloud-a';
const PROPERTY = `${SITE_A}/api/v2/app/properties/zenuml-byline-off`;
const ADMIN_OPS = [{ operation: 'use', targetType: 'application' }, { operation: 'administer', targetType: 'application' }];
const USER_OPS = [{ operation: 'use', targetType: 'application' }, { operation: 'create_space', targetType: 'application' }];
const NOT_FOUND = { errors: [{ status: 404, code: 'connect.rest.add_on_properties.property_not_found' }] };

type Reply = { status?: number; body?: unknown } | Error;
let me: Reply;
let property: Reply;
const fetchMock = vi.fn();
const answer = (r: Reply) => {
  if (r instanceof Error) throw r;
  const status = r.status ?? 200;
  return new Response(status === 204 ? null : JSON.stringify(r.body ?? {}), { status });
};

beforeEach(() => {
  me = { body: { accountId: 'acc-1', operations: ADMIN_OPS } };
  property = { status: 404, body: NOT_FOUND };
  fetchMock.mockReset().mockImplementation(async (url: string) => answer(url.includes('/user/current') ? me : property));
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

const ctx = { forgeAppId: LITE, cloudId: 'cloud-a', accountId: 'acc-1', apiBaseUrl: SITE_A };
const TOKENS = { 'x-forge-oauth-user': 'user-token', 'x-forge-oauth-system': 'app-token' };

async function call(method: 'GET' | 'POST', opts: { body?: unknown; forgeContext?: object; headers?: Record<string, string> } = {}) {
  const request = new Request('https://x/api/byline-visibility', {
    method,
    headers: opts.headers ?? TOKENS,
    ...(method === 'POST' ? { body: JSON.stringify(opts.body ?? { hidden: true }) } : {}),
  });
  const handler: any = method === 'GET' ? onRequestGet : onRequestPost;
  const res: Response = await handler({ request, env: {}, data: { forgeContext: opts.forgeContext ?? ctx } });
  return { status: res.status, body: await res.json() as any };
}
const writes = () => fetchMock.mock.calls.filter(([, init]) => init.method === 'PUT' || init.method === 'DELETE');

describe('byline-visibility: who may change it', () => {
  it('lets a Confluence admin hide the entries, writing with the app token', async () => {
    property = { status: 201, body: {} };
    expect(await call('POST', { body: { hidden: true } })).toEqual({ status: 200, body: { hidden: true } });
    expect(writes()).toEqual([[PROPERTY, expect.objectContaining({ method: 'PUT', headers: expect.objectContaining({ Authorization: 'Bearer app-token' }) })]]);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(`${SITE_A}/rest/api/user/current?expand=operations`);
    expect(init.headers.Authorization).toBe('Bearer user-token');
  });

  it('shows them again by deleting the property, also when it is already gone', async () => {
    property = { status: 204 };
    expect(await call('POST', { body: { hidden: false } })).toEqual({ status: 200, body: { hidden: false } });
    expect(writes()[0]).toEqual([PROPERTY, expect.objectContaining({ method: 'DELETE' })]);
    property = { status: 404, body: NOT_FOUND };
    expect((await call('POST', { body: { hidden: false } })).status).toBe(200);
  });

  it('refuses a non-admin who calls the endpoint directly', async () => {
    me = { body: { accountId: 'acc-1', operations: USER_OPS } };
    expect(await call('POST')).toEqual({ status: 403, body: { error: 'not_admin' } });
    expect(writes()).toEqual([]);
  });

  it('refuses a space admin: only administer on the application counts', async () => {
    me = { body: { accountId: 'acc-1', operations: [{ operation: 'administer', targetType: 'space' }] } };
    expect((await call('POST')).status).toBe(403);
    expect(writes()).toEqual([]);
  });

  it.each<[string, Reply]>([
    ['times out', new DOMException('timed out', 'TimeoutError') as unknown as Error],
    ['errors', { status: 500 }],
    ['is refused', { status: 401 }],
    ['has no operations', { body: { accountId: 'acc-1' } }],
    ['names another person', { body: { accountId: 'acc-2', operations: ADMIN_OPS } }],
  ])('writes nothing when the admin check %s', async (_name, reply) => {
    me = reply;
    expect(await call('POST')).toEqual({ status: 502, body: { error: 'admin_check_failed' } });
    expect(writes()).toEqual([]);
  });

  it('ignores a site, app or person named in the request', async () => {
    property = { status: 201, body: {} };
    await call('POST', { body: { hidden: true, cloudId: 'cloud-b', apiBaseUrl: 'https://api.atlassian.com/ex/confluence/cloud-b', accountId: 'acc-9', forgeAppId: OTHER_PRODUCTS.full } });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    for (const [url] of fetchMock.mock.calls) expect(url.startsWith(`${SITE_A}/`)).toBe(true);
  });

  it.each(Object.entries(OTHER_PRODUCTS))('refuses %s', async (_name, forgeAppId) => {
    for (const method of ['GET', 'POST'] as const) {
      expect(await call(method, { forgeContext: { ...ctx, forgeAppId } })).toEqual({ status: 403, body: { error: 'lite_only' } });
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('answers 403 no_user_credential for a viewer without a user token, never using the app token', async () => {
    for (const method of ['GET', 'POST'] as const) {
      expect(await call(method, { headers: { 'x-forge-oauth-system': 'app-token' } })).toEqual({ status: 403, body: { error: 'no_user_credential' } });
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([{}, { hidden: 'true' }, { hidden: null }])('rejects body %j', async (body) => {
    expect((await call('POST', { body })).status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('reports a failed write', async () => {
    property = { status: 500 };
    expect(await call('POST', { body: { hidden: true } })).toEqual({ status: 502, body: { error: 'write_failed' } });
    expect(await call('POST', { body: { hidden: false } })).toEqual({ status: 502, body: { error: 'write_failed' } });
  });
});

describe('byline-visibility: reading', () => {
  it('reads hidden, shown, and whether the viewer may change it', async () => {
    expect(await call('GET')).toEqual({ status: 200, body: { hidden: false, canManage: true } });
    property = { body: { off: 'true' } };
    me = { body: { accountId: 'acc-1', operations: USER_OPS } };
    expect(await call('GET')).toEqual({ status: 200, body: { hidden: true, canManage: false } });
    me = { status: 500 };
    expect(await call('GET')).toEqual({ status: 200, body: { hidden: true, canManage: null } });
  });

  it.each<[string, Reply]>([
    ['a server error', { status: 500 }],
    ['a refusal', { status: 403 }],
    ['a 404 that is not about the property', { status: 404, body: { message: 'site not found' } }],
    ['a network failure', new Error('down')],
  ])('answers 502, not a state, on %s', async (_name, reply) => {
    property = reply;
    expect(await call('GET')).toEqual({ status: 502, body: { error: 'setting_unreadable' } });
  });
});

describe('byline-visibility: routing', () => {
  it('is routed to the backend and requires a Forge token', async () => {
    const routes = JSON.parse(readFileSync(resolve(__dirname, '../../public/_routes.json'), 'utf8'));
    expect(routes.include).toContain('/api/byline-visibility');
    expect(AUTHENTICATED_PATHS).toContain('/api/byline-visibility');
    const next = vi.fn();
    const res = await (authMiddleware as any)({ request: new Request('https://x/api/byline-visibility', { method: 'POST' }), env: { ALLOWED_FORGE_APP_IDS: LITE }, data: {}, next });
    expect(res.status).toBe(401);
    expect(next).not.toHaveBeenCalled();
  });
});
