import { afterEach, describe, expect, it, vi } from 'vitest';
import { onRequest } from './forge-user-behavior';

const { validateContextToken } = vi.hoisted(() => ({ validateContextToken: vi.fn() }));
vi.mock('./utils/authenticate', () => ({ validateContextToken }));

const cloudId = 'test-cloud';
const domain = 'example.atlassian.net';
const apiBaseUrl = `https://api.atlassian.com/ex/confluence/${cloudId}`;
const event = {
  eventType: 'avi:confluence:updated:page',
  atlassianId: 'actor',
  siteUrl: 'https://untrusted.invalid',
  eventCreatedDate: '2026-12-11T11:00:00.000Z',
  content: { id: '42', type: 'page', version: { number: 2 } },
};

afterEach(() => vi.unstubAllGlobals());

describe('page-update attribution', () => {
  it.each([
    ['no row', null, null],
    ['stale row', 'old.invalid', domain],
    ['correct row', domain, domain],
  ])('records the current site and refreshes its mapping with %s', async (label, instance, installation) => {
    validateContextToken.mockResolvedValue({
      cloudId,
      apiBaseUrl,
      payload: { context: { cloudId }, app: { id: 'app' } },
    });
    // The deployed Workers compatibility date does not support redirect: 'error'.
    const fetch = vi.fn(async (_url: string, init: RequestInit) => {
      if (init.redirect === 'error') throw new TypeError('Unsupported redirect mode');
      return Response.json({ cloudId, baseUrl: `https://${domain}/wiki` });
    });
    vi.stubGlobal('fetch', fetch);
    const refreshes: unknown[][] = [];
    const facts: unknown[][] = [];
    const objects: any[] = [];
    const background: Promise<unknown>[] = [];
    const db = {
      prepare: (sql: string) => ({
        bind: (...values: unknown[]) => ({
          first: async () => {
            const value = sql.includes('FROM AtlassianInstance') ? instance : installation;
            return value ? { clientDomain: value } : null;
          },
          run: async () => {
            if (sql.includes('INSERT INTO AtlassianInstance')) refreshes.push(values);
            if (sql.includes('INSERT INTO AnalyticsEventFact')) facts.push(values);
            return { success: true };
          },
        }),
      }),
    };

    const response = await onRequest({
      request: new Request('https://backend.example/forge-user-behavior', {
        method: 'POST',
        headers: { Authorization: 'Bearer synthetic-fit', 'X-Forge-OAuth-System': 'synthetic-app-token' },
        body: JSON.stringify(event),
      }),
      env: {
        ALLOWED_FORGE_APP_IDS: 'app',
        DB: db,
        EVENT_BUCKET: { put: async (_: string, blob: string) => objects.push(JSON.parse(blob)) },
      },
      waitUntil: (promise: Promise<unknown>) => background.push(promise),
    } as unknown as Parameters<typeof onRequest>[0]);
    await Promise.all(background);

    expect(response.status).toBe(200);
    expect(objects).toHaveLength(1);
    const archived = objects[0];
    console.info(`${label}: archive=${archived.analyticsEvent.clientDomain}, instance refreshed=${refreshes.length > 0}`);
    expect(archived.analyticsEvent).toMatchObject({ event: 'page_updated', clientDomain: domain, cloudId });
    expect(archived.rawPayload).toMatchObject({ client_domain: domain, content_id: '42' });
    expect(archived.rawPayload).not.toHaveProperty('content_title');
    expect(facts).toHaveLength(1);
    expect(facts[0][9]).toBe(domain);
    expect(refreshes).toEqual([[cloudId, domain]]);
    expect(fetch).toHaveBeenCalledOnce();
    expect(fetch).toHaveBeenCalledWith(`${apiBaseUrl}/wiki/rest/api/settings/systemInfo`, {
      headers: { Authorization: 'Bearer synthetic-app-token' }, redirect: 'manual',
    });
  });
});
