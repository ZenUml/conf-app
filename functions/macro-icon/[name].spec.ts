import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { onRequest, MAX_ROWS_PER_DAY, parseUserAgent } from './[name]';
import { AUTHENTICATED_PATHS } from '../_middleware';

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
const CHROME_MAC =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

let run: ReturnType<typeof vi.fn>;
let bind: ReturnType<typeof vi.fn>;
let prepare: ReturnType<typeof vi.fn>;
let assetsFetch: ReturnType<typeof vi.fn>;
let waitUntil: ReturnType<typeof vi.fn>;

function call(path: string, opts: { headers?: Record<string, string>; method?: string; cf?: any; db?: any } = {}) {
  const request = new Request(`https://backend.example${path}`, { method: opts.method ?? 'GET', headers: opts.headers });
  if (opts.cf) (request as any).cf = opts.cf;
  const env: any = { ASSETS: { fetch: assetsFetch } };
  if (opts.db !== null) env.DB = opts.db ?? { prepare };
  return onRequest({ request, env, waitUntil } as any);
}
const flush = () => Promise.all(waitUntil.mock.calls.map((c) => c[0]));
const ref = { referer: 'https://Example.atlassian.net/', 'user-agent': CHROME_MAC };

beforeEach(() => {
  run = vi.fn().mockReset().mockResolvedValue({});
  bind = vi.fn().mockReset().mockImplementation(() => ({ run }));
  prepare = vi.fn().mockReset().mockImplementation(() => ({ bind }));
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
    run.mockRejectedValue(new Error('D1 down'));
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
