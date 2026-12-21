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
  migrate('0050_macro_dashboard_isolation.sql');
  migrate('0051_macro_dashboard_receipt_time.sql');
  migrate('0052_macro_dashboard_product_coverage.sql');
});

afterEach(() => {
  vi.restoreAllMocks();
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
  options: { events?: unknown; disabled?: string; writeDataPoint?: ReturnType<typeof vi.fn> } = {},
) {
  validateContextToken.mockResolvedValue({ cloudId: 'fit-site', forgeAppId, payload: { principal, context: { siteUrl } } });
  const response = await onRequest({
    request: new Request('https://test.invalid/forge-user-behavior', {
      method: 'POST',
      headers: { Authorization: 'Bearer synthetic-fit' },
      body: JSON.stringify({
        eventType: 'macro_dashboard_batch',
        events: options.events ?? [{ eventType, idempotencyKey: key, occurredAt: new Date().toISOString() }],
        cloudId: 'spoof-site', atlassianId: 'spoof-user', addonKey: 'spoof-product',
        eventCreatedDate: '2000-01-01T00:00:00Z',
      }),
    }),
    env: {
      DB: db,
      ALLOWED_FORGE_APP_IDS: forgeAppId,
      MACRO_DASHBOARD_CAPTURE_DISABLED: options.disabled,
      MACRO_DASHBOARD_ROUTE_METRICS: { writeDataPoint: options.writeDataPoint ?? (() => {}) },
    },
    waitUntil: () => {},
  } as unknown as Parameters<typeof onRequest>[0]);
  return response;
}

function facts() {
  return sqlite.prepare(
    'SELECT event, occurredAt, cloudId, accountId, product FROM MacroDashboardEvent ORDER BY id',
  ).all();
}

describe('dashboard macro ingest', () => {
  it('keeps old Fact writes out of both the event reader and the trusted watermark', async () => {
    sqlite.exec(`INSERT INTO AnalyticsEventFact (
      eventId,event,action,sourceType,eventTime,eventDate,cloudId,addonKey,eventSource,r2Key
    ) VALUES ('legacy','macro_viewed','macro_viewed','frontend','2026-12-20T13:00:00.000Z',
      '2026-12-20','legacy-site','lite','forge_dashboard','')`);
    expect(await (await read('kind=events&' + range)).json()).toEqual({ rows: [], nextCursor: null });
    expect(await (await read('kind=coverage&' + range)).json()).toMatchObject({ firstVerifiedIngestAt: null });
  });

  it('writes a bounded batch with one D1 statement and can disable writes independently', async () => {
    const events = ['macro_viewed', 'macro_save_succeeded'].map(eventType => ({ eventType, idempotencyKey, occurredAt: now }));
    const prepare = vi.spyOn(db, 'prepare');
    expect((await ingest('macro_dashboard_batch', products[0][0], undefined, idempotencyKey, undefined,
      { events, disabled: 'true' })).status).toBe(204);
    expect(prepare).not.toHaveBeenCalled();
    expect((await ingest('macro_dashboard_batch', products[0][0], undefined, idempotencyKey, undefined,
      { events })).status).toBe(200);
    expect(prepare).toHaveBeenCalledTimes(1);
    expect((await ingest('macro_dashboard_batch', products[0][0], undefined, idempotencyKey, undefined,
      { events: Array.from({ length: 51 }, () => events[0]) })).status).toBe(400);
    expect(prepare).toHaveBeenCalledTimes(1);
  });

  it('returns 500 when the D1 write fails', async () => {
    sqlite.exec('DROP TABLE MacroDashboardEvent');
    expect((await ingest('macro_dashboard_batch', products[0][0], undefined, idempotencyKey, undefined,
      { events: [{ eventType: 'macro_viewed', idempotencyKey, occurredAt: now }] })).status).toBe(500);
  });

  it.each(products)('uses only the verified FIT for %s', async (appId, product) => {
    expect((await ingest('macro_viewed', appId, 'fit-user')).status).toBe(200);
    expect(facts()).toEqual([{
      event: 'macro_viewed', occurredAt: now,
      cloudId: 'fit-site', product, accountId: 'fit-user',
    }]);
  });

  it('records product-level outcomes even when the dashboard DB write fails', async () => {
    const writeDataPoint = vi.fn();
    const options = { writeDataPoint };
    await ingest('macro_viewed', products[1][0], undefined, idempotencyKey, undefined, options);
    await ingest('macro_viewed', products[1][0], undefined, idempotencyKey, undefined, { ...options, disabled: 'true' });
    sqlite.exec('DROP TABLE MacroDashboardEvent');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await ingest('macro_viewed', products[1][0], undefined, idempotencyKey, undefined, options);
    expect(writeDataPoint.mock.calls).toEqual([
      [{ indexes: ['full'], blobs: ['full'], doubles: [0, 0] }],
      [{ indexes: ['full'], blobs: ['full'], doubles: [0, 1] }],
      [{ indexes: ['full'], blobs: ['full'], doubles: [1, 0] }],
    ]);
  });

  it('accepts exactly the three dashboard names and deduplicates retries per event', async () => {
    for (const event of ['macro_viewed', 'macro_create_succeeded', 'macro_save_succeeded']) {
      expect((await ingest(event)).status).toBe(200);
      expect((await ingest(event)).status).toBe(200);
    }
    expect((await ingest('macro_save_failed')).status).toBe(400);
    expect(facts().map((row) => [row.event, row.accountId])).toEqual([
      ['macro_viewed', null],
      ['macro_create_succeeded', null],
      ['macro_save_succeeded', null],
    ]);
  });

  it('retains first verified ingest after fact expiration and records an earlier request that commits later', async () => {
    await ingest('macro_viewed');
    const earlier = '2026-12-20T12:59:58.000Z';
    vi.setSystemTime(new Date(earlier));
    await ingest('macro_viewed');
    expect(sqlite.prepare('SELECT firstVerifiedIngestAt FROM MacroDashboardFirstIngest LIMIT 1').get())
      .toEqual({ firstVerifiedIngestAt: now });
    await ingest('macro_create_succeeded');
    sqlite.exec('DELETE FROM MacroDashboardEvent');
    expect(sqlite.prepare('SELECT firstVerifiedIngestAt FROM MacroDashboardFirstIngest LIMIT 1').get())
      .toEqual({ firstVerifiedIngestAt: earlier });
  });

  it('keeps the occurrence time and uses server receipt time for the watermark', async () => {
    const event = { eventType: 'macro_viewed', idempotencyKey, occurredAt: '2026-12-18T13:00:00.000Z' };
    const send = (occurredAt: string) =>
      ingest('macro_viewed', products[0][0], undefined, idempotencyKey, undefined, { events: [{ ...event, occurredAt }] });
    expect((await send('2026-12-18T12:59:59.999Z')).status).toBe(400);
    expect((await send(event.occurredAt)).status).toBe(200);
    expect(facts()[0]).toMatchObject({ occurredAt: event.occurredAt });
    expect(sqlite.prepare('SELECT firstVerifiedIngestAt FROM MacroDashboardFirstIngest LIMIT 1').get())
      .toEqual({ firstVerifiedIngestAt: now });
  });

  it('rejects a previously accepted receipt after retention removed its UUID', async () => {
    const event = { eventType: 'macro_viewed', idempotencyKey, occurredAt: now };
    expect((await ingest('macro_viewed', products[0][0], undefined, idempotencyKey, undefined, { events: [event] })).status).toBe(200);
    sqlite.exec('DELETE FROM MacroDashboardEvent');
    vi.setSystemTime(45 * 86_400_000 + Date.parse(now));
    expect((await ingest('macro_viewed', products[0][0], undefined, idempotencyKey, undefined, { events: [event] })).status).toBe(400);
    expect(facts()).toEqual([]);
  });

  it('rejects an invalid idempotency key and an unmapped app', async () => {
    expect((await ingest('macro_viewed', products[0][0], 'fit-user', 'bad')).status).toBe(400);
    expect((await ingest('macro_viewed', 'other-app')).status).toBe(403);
    expect(facts()).toEqual([]);
  });
});


const range = 'product=lite&start=2026-12-20T12:59:00Z&end=2026-12-21T00:00:00Z';

function read(query: string, token = 'reader-token', method = 'GET', readKey: string | null = 'reader-token') {
  return readDashboard({
    request: new Request('https://test.invalid/api/macro-dashboard?' + query, {
      method, headers: { Authorization: 'Bearer ' + token },
    }),
    env: { DB: db, MACRO_DASHBOARD_READ_TOKEN: readKey },
  } as unknown as Parameters<typeof readDashboard>[0]);
}

describe('dashboard reader', () => {
  it('returns 503 without touching D1 if the reader secret is absent', async () => {
    const prepare = vi.spyOn(db, 'prepare');
    expect((await read('kind=events&' + range, 'reader-token', 'GET', null)).status).toBe(503);
    expect(prepare).not.toHaveBeenCalled();
  });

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
    sqlite.exec(`INSERT INTO MacroDashboardCoverageInterval (product, cloudId, completeFrom, completeUntil)
      VALUES ('lite', 'quiet-site', '2026-12-20T13:00:00.000Z', '2026-12-20T14:00:00.000Z'),
             ('lite', 'quiet-site', '2026-12-20T15:00:00.000Z', '2026-12-20T16:00:00.000Z')`);
    const first = await (await read(query)).json();
    expect(first).toEqual({
      rows: [{ cloudId: 'quiet-site', scope: 'site', start: now, end: '2026-12-20T14:00:00.000Z' }],
      nextCursor: expect.any(String), firstVerifiedIngestAt: now, lastCompleteAt: '2026-12-20T16:00:00.000Z',
    });
    const second = await (await read(query + '&cursor=' + encodeURIComponent(first.nextCursor))).json();
    expect(second).toEqual({
      rows: [{ cloudId: 'quiet-site', scope: 'site', start: '2026-12-20T15:00:00.000Z', end: '2026-12-20T16:00:00.000Z' }],
      nextCursor: null, firstVerifiedIngestAt: now, lastCompleteAt: '2026-12-20T16:00:00.000Z',
    });
  });
  it('distinguishes all-site coverage and site exclusions and excludes the latter from the watermark', async () => {
    await ingest('macro_viewed');
    sqlite.exec(`INSERT INTO MacroDashboardCoverageInterval (product, cloudId, completeFrom, completeUntil, isComplete)
      VALUES ('lite', NULL, '2026-12-20T13:00:00.000Z', '2026-12-20T16:00:00.000Z', 1),
             ('lite', 'example-site', '2026-12-20T15:00:00.000Z', '2026-12-20T17:00:00.000Z', 0)`);
    expect(await (await read('kind=coverage&' + range)).json()).toEqual({
      rows: [
        { scope: 'product', cloudId: null, start: now, end: '2026-12-20T16:00:00.000Z' },
        { scope: 'site_exclusion', cloudId: 'example-site', start: '2026-12-20T15:00:00.000Z', end: '2026-12-20T17:00:00.000Z' },
      ],
      nextCursor: null, firstVerifiedIngestAt: now, lastCompleteAt: '2026-12-20T16:00:00.000Z',
    });
  });
});
