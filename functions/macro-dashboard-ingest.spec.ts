import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { onRequest } from './forge-user-behavior';
import { onRequest as readDashboard } from './api/macro-dashboard';

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');
const { validateContextToken } = vi.hoisted(() => ({ validateContextToken: vi.fn() }));
vi.mock('./utils/authenticate', () => ({ validateContextToken }));

const products = [
  ['8ad26115-211f-4216-971b-0540f606303d', 'lite'],
  ['d9e4002b-120b-426b-834b-402a4a5adce7', 'full'],
  ['01ede8b1-4e88-451a-b9ef-89eeef93afaf', 'diagramly'],
  ['49017727-af19-4ab6-8d5a-7d28108936b6', 'asyncapi'],
] as const;
const now = '2026-12-20T13:00:00.000Z';
const idempotencyKey = '5af712a1-4c0e-4625-888a-da02cc5d0d05';
let sqlite: InstanceType<typeof DatabaseSync>;

function migrate(file: string) {
  sqlite.exec(readFileSync(new URL('./migrations/' + file, import.meta.url), 'utf8'));
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(now));
  sqlite = new DatabaseSync(':memory:');
  migrate('0013_add_analytics_platform.sql');
  migrate('0049_macro_dashboard_coverage.sql');
});

afterEach(() => {
  sqlite.close();
  vi.useRealTimers();
});

const db = {
  prepare: (sql: string) => ({
    bind: (...values: Array<string | number>) => ({
      all: async () => ({ results: sqlite.prepare(sql).all(...values) }),
      first: async () => sqlite.prepare(sql).get(...values),
      run: async () => ({ success: true, meta: sqlite.prepare(sql).run(...values) }),
    }),
  }),
};

async function ingest(
  eventType: string, forgeAppId: string = products[0][0], principal?: string,
  key: unknown = idempotencyKey, siteUrl?: string,
) {
  validateContextToken.mockResolvedValue({ cloudId: 'fit-site', forgeAppId, payload: { principal, context: { siteUrl } } });
  const response = await onRequest({
    request: new Request('https://test.invalid/forge-user-behavior', {
      method: 'POST',
      headers: { Authorization: 'Bearer synthetic-fit' },
      body: JSON.stringify({
        eventType, idempotencyKey: key,
        cloudId: 'spoof-site', atlassianId: 'spoof-user', addonKey: 'spoof-product',
        eventCreatedDate: '2000-01-01T00:00:00Z',
      }),
    }),
    env: { DB: db, ALLOWED_FORGE_APP_IDS: forgeAppId },
    waitUntil: () => {},
  } as unknown as Parameters<typeof onRequest>[0]);
  return response;
}

function facts() {
  return sqlite.prepare(
    'SELECT event, eventTime, eventDate, cloudId, canonicalUserId, distinctId, userAccountId, addonKey FROM AnalyticsEventFact ORDER BY id',
  ).all();
}

describe('dashboard macro ingest', () => {
  it.each(products)('uses only the verified FIT for %s and the server clock', async (appId, product) => {
    expect((await ingest('macro_viewed', appId, 'fit-user')).status).toBe(200);
    expect(facts()).toEqual([{
      event: 'macro_viewed', eventTime: now, eventDate: '2026-12-20',
      cloudId: 'fit-site', addonKey: product,
      canonicalUserId: 'fit-user', distinctId: null, userAccountId: 'fit-user',
    }]);
  });

  it('accepts exactly the three dashboard names and deduplicates retries per event', async () => {
    for (const event of ['macro_viewed', 'macro_create_succeeded', 'macro_save_succeeded']) {
      expect((await ingest(event)).status).toBe(200);
      expect((await ingest(event)).status).toBe(200);
    }
    await ingest('macro_save_failed');
    expect(facts().map((row) => [row.event, row.canonicalUserId, row.userAccountId, row.distinctId])).toEqual([
      ['macro_viewed', null, null, null],
      ['macro_create_succeeded', null, null, null],
      ['macro_save_succeeded', null, null, null],
    ]);
  });

  it('retains first verified ingest after fact expiration and records an earlier request that commits later', async () => {
    await ingest('macro_viewed');
    const earlier = '2026-12-20T12:59:58.000Z';
    vi.setSystemTime(new Date(earlier));
    await ingest('macro_viewed');
    expect(sqlite.prepare('SELECT firstVerifiedIngestAt FROM MacroDashboardIngestStart LIMIT 1').get())
      .toEqual({ firstVerifiedIngestAt: now });
    await ingest('macro_create_succeeded');
    sqlite.exec('DELETE FROM AnalyticsEventFact');
    expect(sqlite.prepare('SELECT firstVerifiedIngestAt FROM MacroDashboardIngestStart LIMIT 1').get())
      .toEqual({ firstVerifiedIngestAt: earlier });
  });

  it('rejects an invalid idempotency key and an unmapped app', async () => {
    expect((await ingest('macro_viewed', products[0][0], 'fit-user', 'bad')).status).toBe(400);
    expect((await ingest('macro_viewed', 'other-app')).status).toBe(403);
    expect(facts()).toEqual([]);
  });
});


const range = 'product=lite&start=2026-12-20T12:59:00Z&end=2026-12-21T00:00:00Z';

function read(query: string, token = 'reader-token', method = 'GET') {
  return readDashboard({
    request: new Request('https://test.invalid/api/macro-dashboard?' + query, {
      method, headers: { Authorization: 'Bearer ' + token },
    }),
    env: { DB: db, MACRO_DASHBOARD_READ_TOKEN: 'reader-token' },
  } as unknown as Parameters<typeof readDashboard>[0]);
}

describe('dashboard reader', () => {
  it('requires the dedicated bearer token, GET and a bounded date range', async () => {
    expect((await read('kind=events&' + range, 'wrong')).status).toBe(401);
    expect((await read('kind=events&' + range, 'reader-token', 'POST')).status).toBe(405);
    expect((await read('kind=events&product=lite')).status).toBe(400);
    expect((await read('kind=events&' + range.replace('12-21', '12-30'))).status).toBe(400);
  });

  it('pages across UTC dates and preserves the site name at ingest', async () => {
    await ingest('macro_viewed', products[0][0], 'fit-user', idempotencyKey, 'https://example-original.atlassian.net/wiki');
    await ingest('macro_save_succeeded', products[0][0], 'fit-user', idempotencyKey, 'https://example-renamed.atlassian.net/wiki');
    await ingest('macro_viewed', products[1][0], 'fit-user');
    vi.setSystemTime(new Date('2026-12-21T00:00:00Z'));
    await ingest('macro_create_succeeded');
    const query = 'kind=events&limit=1&' + range;
    const first = await read(query);
    expect(first.headers.get('Cache-Control')).toBe('no-store');
    const page = await first.json();
    expect(page.rows).toEqual([{
      event: 'macro_viewed', eventTime: now, product: 'lite', cloudId: 'fit-site',
      siteName: 'example-original', eventId: expect.any(String),
    }]);
    const next = await read(query + '&cursor=' + encodeURIComponent(page.nextCursor));
    const last = await next.json();
    expect(last).toEqual({ rows: [{
      event: 'macro_save_succeeded', eventTime: now, product: 'lite', cloudId: 'fit-site',
      siteName: 'example-renamed', eventId: expect.any(String),
    }], nextCursor: null });
    expect(last.rows[0].eventId).not.toBe(page.rows[0].eventId);

    const extendedQuery = query.replace('12-21T00:00:00Z', '12-21T01:00:00Z');
    const extended = await read(extendedQuery + '&cursor=' + encodeURIComponent(page.nextCursor));
    const secondPage = await extended.json();
    expect(secondPage.nextCursor).not.toBeNull();
    const third = await read(extendedQuery + '&cursor=' + encodeURIComponent(secondPage.nextCursor));
    expect(await third.json()).toMatchObject({ rows: [{ event: 'macro_create_succeeded', siteName: null }], nextCursor: null });
  });

  it('returns certified sites with no events and keeps holes between intervals unknown', async () => {
    await ingest('macro_viewed');
    const query = 'kind=coverage&limit=1&' + range;
    expect(await (await read(query)).json()).toEqual({
      rows: [], nextCursor: null, firstVerifiedIngestAt: now, lastCompleteAt: null,
    });
    sqlite.exec(`INSERT INTO MacroDashboardCompleteInterval (product, cloudId, completeFrom, completeUntil)
      VALUES ('lite', 'quiet-site', '2026-12-20T13:00:00.000Z', '2026-12-20T14:00:00.000Z'),
             ('lite', 'quiet-site', '2026-12-20T15:00:00.000Z', '2026-12-20T16:00:00.000Z')`);
    const first = await (await read(query)).json();
    expect(first).toEqual({
      rows: [{ cloudId: 'quiet-site', start: now, end: '2026-12-20T14:00:00.000Z' }],
      nextCursor: expect.any(String), firstVerifiedIngestAt: now, lastCompleteAt: '2026-12-20T16:00:00.000Z',
    });
    const second = await (await read(query + '&cursor=' + encodeURIComponent(first.nextCursor))).json();
    expect(second).toEqual({
      rows: [{ cloudId: 'quiet-site', start: '2026-12-20T15:00:00.000Z', end: '2026-12-20T16:00:00.000Z' }],
      nextCursor: null, firstVerifiedIngestAt: now, lastCompleteAt: '2026-12-20T16:00:00.000Z',
    });
  });
});
