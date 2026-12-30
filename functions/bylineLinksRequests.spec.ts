import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ validateContextToken: vi.fn(), sync: vi.fn(), handleClaim: vi.fn() }));
vi.mock('./utils/authenticate', () => ({ validateContextToken: m.validateContextToken }));
vi.mock('./service/bylineLinks', () => ({ syncBylineLinks: m.sync }));
vi.mock('./metrics-cache/snapshot/service', () => ({ handleClaim: m.handleClaim }));
vi.mock('./utils/dbUtils', () => ({
  upsertForgeInstallation: vi.fn(async () => ({ cloudId: 'site-a', clientDomain: null })),
  upsertAtlassianInstance: vi.fn(async () => {}),
  getAtlassianInstanceClientDomain: vi.fn(async () => null),
  getForgeInstallationClientDomain: vi.fn(async () => null),
}));
vi.mock('./utils/analytics', () => ({ normalizeMappedAnalyticsEvent: vi.fn(), normalizeForgeInstallAnalyticsEvent: vi.fn(), recordAnalyticsEvent: vi.fn() }));
vi.mock('./utils/sentry', () => ({ captureError: vi.fn() }));
import { onRequest as pageUpdated } from './forge-user-behavior';
import { onRequest as installed } from './forge-installed';
import { onRequest as claim } from './metrics-cache/snapshot/claim';

const LITE = '8ad26115-211f-4216-971b-0540f606303d';
const FIT = { cloudId: 'site-a', forgeAppId: LITE, apiBaseUrl: 'https://api.atlassian.com/ex/confluence/site-a', installationId: 'inst-1', environmentType: 'STAGING' };
const env = { ALLOWED_FORGE_APP_IDS: LITE, DB: {} };
const waitUntil = vi.fn();

async function send(handler: any, body: object, data: object = {}) {
  const request = new Request('https://x/', { method: 'POST', headers: { Authorization: 'Bearer fit' }, body: JSON.stringify(body) });
  const response: Response = await handler({ request, env, data, waitUntil });
  return { request, status: response.status };
}

beforeEach(() => {
  vi.clearAllMocks();
  m.validateContextToken.mockResolvedValue(FIT);
  m.handleClaim.mockImplementation(async () => new Response('{}'));
});

// The list is applied by these three requests only. Each must pass the identity of the token, not of the body.
describe('requests that apply the byline links list', () => {
  it('a page update', async () => {
    const { request, status } = await send(pageUpdated, { eventType: 'avi:confluence:updated:page', cloudId: 'site-b', content: { id: '1' } });
    expect(status).toBe(200);
    expect(m.sync.mock.calls).toEqual([[waitUntil, env, FIT, request, 'page_updated']]);
  });

  it('not a browser event, which has a viewer', async () => {
    await send(pageUpdated, { eventType: 'app_first_seen' });
    expect(m.sync).not.toHaveBeenCalled();
  });

  it('an install event that matches its token', async () => {
    const body = { id: 'inst-1', context: 'ari:cloud:confluence::site/site-a', app: { id: LITE } };
    const { request } = await send(installed, body);
    expect(m.sync.mock.calls).toEqual([[waitUntil, env, FIT, request, 'app_installed']]);
    m.sync.mockClear();
    expect((await send(installed, { ...body, context: 'ari:cloud:confluence::site/site-b' })).status).toBe(403);
    expect(m.sync).not.toHaveBeenCalled();
  });

  it('the daily job, with the context the middleware verified', async () => {
    const { request, status } = await send(claim, { cloudId: 'site-b' }, { forgeContext: FIT });
    expect(status).toBe(200);
    expect(m.sync.mock.calls).toEqual([[waitUntil, env, FIT, request, 'daily_job']]);
  });
});
