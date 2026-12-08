import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { onRequest, MAX_ROWS_PER_DAY, MIXPANEL_MAX_PER_DAY, parseUserAgent, insertMenuExposureInsertId } from './[name]';
import { mixpanelImportServiceEvents } from '../service/mixpanelService';
import { AUTHENTICATED_PATHS } from '../_middleware';

vi.mock('../service/mixpanelService', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../service/mixpanelService')>()),
  mixpanelImportServiceEvents: vi.fn(),
}));

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
const CHROME_MAC =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

let insertFirst: ReturnType<typeof vi.fn>;
let countFirst: ReturnType<typeof vi.fn>;
let firstRowFirst: ReturnType<typeof vi.fn>;
let bind: ReturnType<typeof vi.fn>;
let prepare: ReturnType<typeof vi.fn>;
let assetsFetch: ReturnType<typeof vi.fn>;
let waitUntil: ReturnType<typeof vi.fn>;

function call(path: string, opts: { headers?: Record<string, string>; method?: string; cf?: any; db?: any; env?: Record<string, unknown> } = {}) {
  const request = new Request(`https://backend.example${path}`, { method: opts.method ?? 'GET', headers: opts.headers });
  if (opts.cf) (request as any).cf = opts.cf;
  const env: any = { ASSETS: { fetch: assetsFetch }, MIXPANEL_TOKEN: 'tok', ...(opts.env ?? {}) };
  if (opts.db !== null) env.DB = opts.db ?? { prepare };
  return onRequest({ request, env, waitUntil } as any);
}
const flush = () => Promise.all(waitUntil.mock.calls.map((c) => c[0]));
const ref = { referer: 'https://Example.atlassian.net/', 'user-agent': CHROME_MAC };

beforeEach(() => {
  insertFirst = vi.fn().mockReset().mockResolvedValue({ id: 42 });
  countFirst = vi.fn().mockReset().mockResolvedValue({ n: 1 });
  // Default: an earlier row exists today for this site and variant, so the
  // entry_point_exposed path stays quiet and the older tests see one send.
  firstRowFirst = vi.fn().mockReset().mockResolvedValue({ id: 1 });
  bind = vi.fn().mockReset();
  prepare = vi.fn().mockReset().mockImplementation((sql: string) => ({
    bind: (...args: unknown[]) => {
      bind(...args);
      return {
        first: () =>
          /^\s*INSERT/.test(sql) ? insertFirst() : /MIN\(id\)/.test(sql) ? firstRowFirst() : countFirst(),
      };
    },
  }));
  vi.mocked(mixpanelImportServiceEvents).mockReset().mockResolvedValue(undefined);
  assetsFetch = vi.fn().mockReset().mockImplementation(async () => new Response(PNG, { status: 200, headers: { 'content-type': 'application/octet-stream' } }));
  waitUntil = vi.fn().mockReset();
});

describe('macro icon endpoint', () => {
  it('is public and routed to the function', () => {
    expect(AUTHENTICATED_PATHS.some((p) => '/macro-icon/mermaid.png'.startsWith(p))).toBe(false);
    expect(JSON.parse(readFileSync('public/_routes.json', 'utf8')).include).toContain('/macro-icon/*');
  });

  it.each(['mermaid', 'swagger', 'drawio'])('serves %s as a PNG with the fixed headers', async (name) => {
    const res = await call(`/macro-icon/${name}.png`, { headers: ref });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/png');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('cross-origin-resource-policy')).toBe('cross-origin');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(PNG);
    expect(new URL(assetsFetch.mock.calls[0][0].url ?? assetsFetch.mock.calls[0][0]).pathname).toBe(`/image/macro_icon_${name}.png`);
  });

  it('answers 404 for an unknown name and 405 for other methods', async () => {
    expect((await call('/macro-icon/other.png')).status).toBe(404);
    expect((await call('/macro-icon/mermaid')).status).toBe(404);
    expect((await call('/macro-icon/mermaid.png', { method: 'POST' })).status).toBe(405);
    expect(assetsFetch).not.toHaveBeenCalled();
  });

  it('does not log without an atlassian.net Referer, but still serves the image', async () => {
    for (const headers of [{}, { referer: 'https://evil.example/' }, { referer: 'https://atlassian.net.evil.example/' }, { referer: 'not a url' }]) {
      const res = await call('/macro-icon/mermaid.png', { headers });
      expect(res.status).toBe(200);
    }
    await flush();
    expect(prepare).not.toHaveBeenCalled();
  });

  it('logs coarse values only: no raw User-Agent, no IP', async () => {
    const res = await call('/macro-icon/drawio.png?v=lite', {
      headers: { ...ref, 'cf-connecting-ip': '203.0.113.9' },
      cf: { city: 'Melbourne', region: 'Victoria', country: 'AU' },
    });
    expect(res.status).toBe(200);
    await flush();
    const args = bind.mock.calls[0];
    expect(args.slice(2, 11)).toEqual(['drawio', 'lite', 'example.atlassian.net', 'Chrome', 131, 'macOS', 'Melbourne', 'Victoria', 'AU']);
    expect(args[11]).toBe(args[1]);
    expect(args[12]).toBe(MAX_ROWS_PER_DAY);
    const [requestedAt, requestedDate] = args;
    expect(requestedAt).toMatch(/^\d{4}-\d{2}-\d{2}T.*Z$/);
    expect(requestedAt.startsWith(requestedDate)).toBe(true);
    const all = JSON.stringify(args);
    expect(all).not.toContain('Mozilla');
    expect(all).not.toContain('203.0.113.9');
  });

  it('stores an invalid variant as null', async () => {
    await call('/macro-icon/swagger.png?v=enterprise', { headers: ref });
    await flush();
    expect(bind.mock.calls[0][3]).toBeNull();
  });

  it('uses one statement that enforces the daily cap', async () => {
    await call('/macro-icon/mermaid.png', { headers: ref });
    await flush();
    const sql: string = prepare.mock.calls[0][0];
    expect(sql).toMatch(/INSERT INTO MacroIconRequest/);
    expect(sql).toMatch(/SELECT COUNT\(\*\) FROM MacroIconRequest WHERE requestedDate = \?\) < \?/);
    const args = bind.mock.calls[0];
    expect(args.at(-1)).toBe(MAX_ROWS_PER_DAY);
    expect(MAX_ROWS_PER_DAY).toBe(20000);
  });

  it('still returns the image when the insert throws', async () => {
    insertFirst.mockRejectedValue(new Error('D1 down'));
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await call('/macro-icon/mermaid.png', { headers: ref });
    await expect(flush()).resolves.toBeDefined();
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/png');
    err.mockRestore();
  });

  it('still returns the image when prepare throws or the DB binding is missing', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const bad = await call('/macro-icon/mermaid.png', { headers: ref, db: { prepare: () => { throw new Error('boom'); } } });
    await flush();
    expect(bad.status).toBe(200);
    const none = await call('/macro-icon/mermaid.png', { headers: ref, db: null });
    await flush();
    expect(none.status).toBe(200);
    expect(none.headers.get('content-type')).toBe('image/png');
    err.mockRestore();
  });
});

describe('macro_icon_requested (Mixpanel)', () => {
  const sent = () => vi.mocked(mixpanelImportServiceEvents).mock.calls;
  // Outside the December 2026 emergency window; that window is tested below.
  beforeEach(() => { vi.useFakeTimers({ now: Date.parse('2026-11-20T03:00:00Z'), toFake: ['Date'] }) });
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() });

  describe('December 2026 emergency window', () => {
    beforeEach(() => { vi.setSystemTime(Date.parse('2026-12-10T03:00:00Z')) });

    it('keeps 10% of icon requests, stamped sample_rate 0.1', async () => {
      vi.spyOn(Math, 'random').mockReturnValue(0.05);
      await call('/macro-icon/mermaid.png', { headers: ref });
      await flush();
      expect(sent()).toHaveLength(1);
      expect(sent()[0][0][0].properties).toMatchObject({ sample_rate: 0.1 });
    });

    it('drops the other 90%, but still logs the D1 row', async () => {
      vi.spyOn(Math, 'random').mockReturnValue(0.5);
      await call('/macro-icon/mermaid.png', { headers: ref });
      await flush();
      expect(sent()).toHaveLength(0);
      expect(insertFirst).toHaveBeenCalled();
    });
  });

  it('sends one service event after a successful insert, with site-scoped identity and coarse properties', async () => {
    const res = await call('/macro-icon/drawio.png?v=lite', {
      headers: { ...ref, 'cf-connecting-ip': '203.0.113.9' },
      cf: { city: 'Melbourne', region: 'Victoria', country: 'AU' },
    });
    expect(res.status).toBe(200);
    await flush();
    expect(sent()).toHaveLength(1);
    const [events, token, options] = sent()[0];
    expect(token).toBe('tok');
    expect(options).toMatchObject({ runtime: expect.objectContaining({ MIXPANEL_TOKEN: 'tok' }) });
    expect(events).toHaveLength(1);
    const e = events[0];
    expect(e.event).toBe('macro_icon_requested');
    expect(e.distinctId).toBe('site:example.atlassian.net');
    expect(e.insertId).toBe('macro-icon-42');
    expect(e.time).toBe(Math.floor(Date.parse(bind.mock.calls[0][0]) / 1000));
    expect(e.properties).toEqual({
      feature_area: 'insert_hint',
      surface: 'macro_icon',
      client_domain: 'example',
      icon: 'drawio',
      product_type: 'lite',
      event_source: 'backend',
      $browser: 'Chrome',
      $browser_version: 131,
      $os: 'macOS',
      $city: 'Melbourne',
      $region: 'Victoria',
      mp_country_code: 'AU',
    });
    const all = JSON.stringify(events);
    expect(all).not.toContain('Mozilla');
    expect(all).not.toContain('203.0.113.9');
    expect(e.properties).not.toHaveProperty('ip');
    expect(e.properties).not.toHaveProperty('user_account_id');
  });

  it('omits product_type for an invalid variant', async () => {
    await call('/macro-icon/swagger.png?v=enterprise', { headers: ref });
    await flush();
    expect(sent()[0][0][0].properties).not.toHaveProperty('product_type');
  });

  it('does not send when the D1 cap refused the insert (no row id)', async () => {
    insertFirst.mockResolvedValue(null);
    await call('/macro-icon/mermaid.png', { headers: ref });
    await flush();
    expect(sent()).toHaveLength(0);
    expect(countFirst).not.toHaveBeenCalled();
  });

  it('sends at the Mixpanel cap and stops above it', async () => {
    countFirst.mockResolvedValue({ n: MIXPANEL_MAX_PER_DAY });
    await call('/macro-icon/mermaid.png', { headers: ref });
    await flush();
    expect(sent()).toHaveLength(1);
    expect(MIXPANEL_MAX_PER_DAY).toBe(1000);

    vi.mocked(mixpanelImportServiceEvents).mockClear();
    countFirst.mockResolvedValue({ n: MIXPANEL_MAX_PER_DAY + 1 });
    await call('/macro-icon/mermaid.png', { headers: ref });
    await flush();
    expect(sent()).toHaveLength(0);
  });

  it('does not send without an atlassian.net Referer', async () => {
    await call('/macro-icon/mermaid.png', { headers: { referer: 'https://evil.example/' } });
    await flush();
    expect(sent()).toHaveLength(0);
  });

  it('does not send without a token or when Mixpanel is disabled on staging', async () => {
    await call('/macro-icon/mermaid.png', { headers: ref, env: { MIXPANEL_TOKEN: '' } });
    await call('/macro-icon/mermaid.png', {
      headers: ref,
      env: { MIXPANEL_DISABLED: 'true', EXPECTED_FORGE_ENVIRONMENT_TYPE: 'STAGING' },
    });
    await flush();
    expect(sent()).toHaveLength(0);
  });

  it('still returns the image, and keeps the D1 row, when Mixpanel throws', async () => {
    vi.mocked(mixpanelImportServiceEvents).mockRejectedValue(new Error('mixpanel down'));
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await call('/macro-icon/mermaid.png', { headers: ref });
    await expect(flush()).resolves.toBeDefined();
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/png');
    expect(insertFirst).toHaveBeenCalledTimes(1);
    err.mockRestore();
  });
});

describe('entry_point_exposed (insert menu)', () => {
  const sent = () => vi.mocked(mixpanelImportServiceEvents).mock.calls;
  const entryEvents = () => sent().flatMap((c) => c[0]).filter((e) => e.event === 'entry_point_exposed');
  beforeEach(() => { vi.useFakeTimers({ now: Date.parse('2026-12-10T03:00:00Z'), toFake: ['Date'] }) });
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() });

  it('sends one unsampled event for the first row of the UTC day for a site and variant', async () => {
    firstRowFirst.mockResolvedValue({ id: 42 });
    // December emergency sampling would drop macro_icon_requested here (0.5 >= 0.1).
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    await call('/macro-icon/mermaid.png?v=full', { headers: ref, cf: { country: 'AU' } });
    await flush();
    expect(entryEvents()).toHaveLength(1);
    const e = entryEvents()[0];
    expect(e.distinctId).toBe('site:example.atlassian.net');
    // Mixpanel accepts at most 36 characters of [A-Za-z0-9-] in $insert_id.
    expect(e.insertId).toMatch(/^ep-[0-9a-f]{32}$/);
    expect(e.insertId.length).toBeLessThanOrEqual(36);
    expect(e.insertId).toBe(await insertMenuExposureInsertId('example.atlassian.net', 'full', '2026-12-10'));
    expect(e.properties).toEqual({
      feature_area: 'entry_point',
      surface: 'macro_icon',
      entry_point_surface: 'insert_menu',
      client_domain: 'example',
      product_type: 'full',
      event_source: 'backend',
      exposure_window: 'site_variant_utc_day',
    });
    expect(e.properties).not.toHaveProperty('sample_rate');
    expect(e.properties).not.toHaveProperty('user_account_id');
    // macro_icon_requested keeps its own sampling: nothing else was sent.
    expect(sent().flatMap((c) => c[0]).map((x) => x.event)).toEqual(['entry_point_exposed']);
  });

  it('looks up the first row by site, variant and day', async () => {
    firstRowFirst.mockResolvedValue({ id: 42 });
    await call('/macro-icon/mermaid.png?v=lite', { headers: ref });
    await flush();
    const sqlIndex = prepare.mock.calls.findIndex((c) => /MIN\(id\)/.test(c[0]));
    expect(sqlIndex).toBeGreaterThan(0);
    expect(prepare.mock.calls[sqlIndex][0]).toMatch(/clientDomain = \? AND requestedDate = \? AND variant IS \?/);
    expect(bind.mock.calls[sqlIndex]).toEqual(['example.atlassian.net', '2026-12-10', 'lite']);
  });

  it('is not sent for later rows of the same day, even under the Mixpanel cap', async () => {
    firstRowFirst.mockResolvedValue({ id: 7 });
    vi.spyOn(Math, 'random').mockReturnValue(0.01);
    await call('/macro-icon/mermaid.png?v=lite', { headers: ref });
    await flush();
    expect(entryEvents()).toHaveLength(0);
    expect(sent().flatMap((c) => c[0]).map((x) => x.event)).toEqual(['macro_icon_requested']);
  });

  it('is sent even when the macro_icon_requested daily cap is exceeded', async () => {
    firstRowFirst.mockResolvedValue({ id: 42 });
    countFirst.mockResolvedValue({ n: MIXPANEL_MAX_PER_DAY + 500 });
    await call('/macro-icon/swagger.png?v=lite', { headers: ref });
    await flush();
    expect(entryEvents()).toHaveLength(1);
  });

  it('derives one insert id per site, variant and day', async () => {
    const a = await insertMenuExposureInsertId('example.atlassian.net', 'lite', '2026-12-10');
    expect(await insertMenuExposureInsertId('example.atlassian.net', 'lite', '2026-12-10')).toBe(a);
    expect(await insertMenuExposureInsertId('example.atlassian.net', 'full', '2026-12-10')).not.toBe(a);
    expect(await insertMenuExposureInsertId('example.atlassian.net', null, '2026-12-10')).not.toBe(a);
    expect(await insertMenuExposureInsertId('example.atlassian.net', 'lite', '2026-12-11')).not.toBe(a);
    expect(await insertMenuExposureInsertId('example-tenant.atlassian.net', 'lite', '2026-12-10')).not.toBe(a);
  });

  it('omits product_type when the variant is invalid', async () => {
    firstRowFirst.mockResolvedValue({ id: 42 });
    await call('/macro-icon/swagger.png?v=enterprise', { headers: ref });
    await flush();
    const e = entryEvents()[0];
    expect(e.insertId).toBe(await insertMenuExposureInsertId('example.atlassian.net', null, '2026-12-10'));
    expect(e.properties).not.toHaveProperty('product_type');
  });

  it('is not sent when the D1 cap refused the insert, without a token, or when disabled', async () => {
    firstRowFirst.mockResolvedValue({ id: 42 });
    insertFirst.mockResolvedValue(null);
    await call('/macro-icon/mermaid.png', { headers: ref });
    insertFirst.mockResolvedValue({ id: 42 });
    await call('/macro-icon/mermaid.png', { headers: ref, env: { MIXPANEL_TOKEN: '' } });
    await call('/macro-icon/mermaid.png', {
      headers: ref,
      env: { MIXPANEL_DISABLED: 'true', EXPECTED_FORGE_ENVIRONMENT_TYPE: 'STAGING' },
    });
    await flush();
    expect(entryEvents()).toHaveLength(0);
  });

  it('a failed send does not stop macro_icon_requested or the image', async () => {
    firstRowFirst.mockResolvedValue({ id: 42 });
    vi.spyOn(Math, 'random').mockReturnValue(0.01);
    vi.mocked(mixpanelImportServiceEvents).mockRejectedValueOnce(new Error('mixpanel down'));
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await call('/macro-icon/mermaid.png', { headers: ref });
    await flush();
    expect(res.status).toBe(200);
    expect(sent().flatMap((c) => c[0]).map((x) => x.event)).toEqual(['entry_point_exposed', 'macro_icon_requested']);
    err.mockRestore();
  });
});

describe('parseUserAgent', () => {
  it.each([
    [CHROME_MAC, 'Chrome', 131, 'macOS'],
    ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 Edg/130.0.2849.5', 'Edge', 130, 'Windows'],
    ['Mozilla/5.0 (X11; Linux x86_64; rv:132.0) Gecko/20100101 Firefox/132.0', 'Firefox', 132, 'Linux'],
    ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15', 'Safari', 17, 'macOS'],
    ['Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1', 'Safari', 17, 'iOS'],
    ['Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36', 'Chrome', 130, 'Android'],
    ['Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36', 'Chrome', 130, 'ChromeOS'],
    ['curl/8.0', 'Other', null, 'Other'],
    ['', 'Other', null, 'Other'],
  ])('%s', (ua, browser, major, os) => {
    expect(parseUserAgent(ua)).toEqual({ browser, browserMajor: major, os });
  });
});
