import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AUTHENTICATED_PATHS, authMiddleware } from '../_middleware';
import * as endpoint from './byline-visibility';

const LITE = '8ad26115-211f-4216-971b-0540f606303d';
const API = 'https://api.atlassian.com/ex/confluence/cloud-a';
const ctx = { forgeAppId: LITE, cloudId: 'cloud-a', accountId: 'acc-1', apiBaseUrl: API };
const TOKENS = { 'x-forge-oauth-user': 'user-token', 'x-forge-oauth-system': 'app-token' };
const fetchMock = vi.fn();

beforeEach(() => { vi.stubGlobal('fetch', fetchMock.mockReset()); });
afterEach(() => vi.unstubAllGlobals());

async function get(forgeContext: object = ctx, headers: Record<string, string> = TOKENS) {
  const request = new Request('https://x/api/byline-visibility?cloudId=cloud-b', { headers });
  const res: Response = await (endpoint.onRequestGet as any)({ request, env: {}, data: { forgeContext } });
  return { status: res.status, body: await res.json() };
}

describe('byline-visibility', () => {
  it.each([
    [true, new Response('{"value":{"off":"true"}}')],
    [false, new Response('{"errors":[{"code":"connect.rest.add_on_properties.property_not_found"}]}', { status: 404 })],
  ])('answers hidden: %s, reading the site of the token with the app token', async (hidden, answer) => {
    fetchMock.mockResolvedValue(answer);
    expect(await get()).toEqual({ status: 200, body: { hidden } });
    expect(fetchMock.mock.calls).toEqual([[`${API}/api/v2/app/properties/zenuml-byline-off`, expect.objectContaining({ headers: expect.objectContaining({ Authorization: 'Bearer app-token' }) })]]);
  });

  it.each<[string, Response | Error]>([
    ['a server error', new Response('{}', { status: 500 })],
    ['a refusal', new Response('{}', { status: 403 })],
    ['a 404 that is not about the property', new Response('{"message":"site not found"}', { status: 404 })],
    ['a network failure', new Error('down')],
  ])('answers 502, not a state, on %s', async (_name, reply) => {
    if (reply instanceof Error) fetchMock.mockRejectedValue(reply);
    else fetchMock.mockResolvedValue(reply);
    expect(await get()).toEqual({ status: 502, body: { error: 'setting_unreadable' } });
  });

  it('refuses other products and viewers without a user token', async () => {
    expect(await get({ ...ctx, forgeAppId: 'd9e4002b-120b-426b-834b-402a4a5adce7' })).toEqual({ status: 403, body: { error: 'lite_only' } });
    expect(await get(ctx, { 'x-forge-oauth-system': 'app-token' })).toEqual({ status: 403, body: { error: 'no_user_credential' } });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('is read only, routed to the backend, and requires a Forge token', async () => {
    expect(Object.keys(endpoint)).toEqual(['onRequestGet']);
    expect(JSON.parse(readFileSync(resolve(__dirname, '../../public/_routes.json'), 'utf8')).include).toContain('/api/byline-visibility');
    expect(AUTHENTICATED_PATHS).toContain('/api/byline-visibility');
    const next = vi.fn();
    const res = await (authMiddleware as any)({ request: new Request('https://x/api/byline-visibility'), env: { ALLOWED_FORGE_APP_IDS: LITE }, data: {}, next });
    expect(res.status).toBe(401);
    expect(next).not.toHaveBeenCalled();
  });
});
