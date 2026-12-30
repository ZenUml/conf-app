import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bylineLinksKey, parseBylineLinksEntry, syncBylineLinks, type BylineLinksSource } from './bylineLinks';

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');
const MIGRATION = readFileSync(resolve(process.cwd(), 'functions/migrations/0056_byline_links_log.sql'), 'utf8');
const LITE = '8ad26115-211f-4216-971b-0540f606303d';
const SITE = { cloudId: '00000000-0000-4000-8000-00000000000A', forgeAppId: LITE, apiBaseUrl: 'https://api.atlassian.com/ex/confluence/site-a', environmentType: 'STAGING' };
const KEY = 'byline-links:00000000-0000-4000-8000-00000000000a';
const PROPERTY = `${SITE.apiBaseUrl}/api/v2/app/properties/zenuml-byline-off`;
const entry = (state: string, at = 'T1') => JSON.stringify({ state, by: 'support', at, ref: 'TICKET-1' });

let sqlite: InstanceType<typeof DatabaseSync>;
let list: Map<string, string>;
/** The app property in Confluence. */
let marker: boolean;
let refuse: string[];
let env: any;
const fetchMock = vi.fn();
const kvGet = vi.fn();

beforeEach(() => {
  sqlite = new DatabaseSync(':memory:');
  sqlite.exec(MIGRATION);
  list = new Map();
  marker = false;
  refuse = [];
  kvGet.mockReset().mockImplementation(async (key: string) => list.get(key) ?? null);
  env = {
    KV_FEATURE_FLAGS: { get: kvGet },
    DB: { prepare: (sql: string) => ({ bind: (...values: any[]) => ({ run: async () => sqlite.prepare(sql).run(...values) }) }) },
    EXPECTED_FORGE_ENVIRONMENT_TYPE: 'STAGING',
  };
  fetchMock.mockReset().mockImplementation(async (_url: string, init: RequestInit) => {
    const method = init.method ?? 'GET';
    if (refuse.includes(method)) return new Response('{}', { status: 500 });
    if (method === 'PUT') marker = true;
    else if (!marker) return new Response(JSON.stringify({ errors: [{ code: 'connect.rest.add_on_properties.property_not_found' }] }), { status: 404 });
    if (method === 'DELETE') marker = false;
    return method === 'DELETE' ? new Response(null, { status: 204 }) : new Response('{}');
  });
  vi.stubGlobal('fetch', fetchMock);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

async function sync(opts: { site?: object; token?: string | null; source?: BylineLinksSource } = {}) {
  const background: Promise<unknown>[] = [];
  const headers: Record<string, string> = opts.token === null ? {} : { 'x-forge-oauth-system': opts.token ?? 'app-token' };
  syncBylineLinks((p) => background.push(p), env, { ...SITE, ...opts.site }, new Request('https://x/', { headers }), opts.source ?? 'page_updated');
  await Promise.all(background);
  return background.length;
}
const methods = () => fetchMock.mock.calls.map(([, init]) => init.method ?? 'GET');
const applied = () => sqlite.prepare('SELECT cloudId, step, state, setBy, ref, setAt, source FROM BylineLinksLog ORDER BY id').all().map((r) => ({ ...r }));

describe('syncBylineLinks', () => {
  it('hides the links of a listed site with its own app token, records it once, then only reads', async () => {
    list.set(KEY, entry('hidden'));
    await sync();
    expect(marker).toBe(true);
    expect(fetchMock.mock.calls.every(([url, init]) => url === PROPERTY && init.headers.Authorization === 'Bearer app-token')).toBe(true);
    await sync({ source: 'daily_job' });
    expect(methods()).toEqual(['GET', 'PUT', 'GET']);
    expect(applied()).toEqual([{ cloudId: SITE.cloudId.toLowerCase(), step: 'applied', state: 'hidden', setBy: 'support', ref: 'TICKET-1', setAt: 'T1', source: 'page_updated' }]);
  });

  it('shows them again for `shown`, and records it', async () => {
    marker = true;
    list.set(KEY, entry('shown', 'T2'));
    await sync();
    await sync();
    expect(marker).toBe(false);
    expect(methods()).toEqual(['GET', 'DELETE', 'GET']);
    expect(applied()).toMatchObject([{ state: 'shown', setAt: 'T2' }]);
  });

  it('records a new entry that asks for the state the site is already in', async () => {
    list.set(KEY, entry('hidden'));
    await sync();
    list.set(KEY, entry('hidden', 'T2'));
    await sync();
    expect(applied().map((r) => r.setAt)).toEqual(['T1', 'T2']);
  });

  it('hides again and records again after a reinstall lost the property', async () => {
    list.set(KEY, entry('hidden'));
    await sync();
    marker = false;
    await sync({ source: 'app_installed' });
    expect(marker).toBe(true);
    expect(applied().map((r) => r.source)).toEqual(['page_updated', 'app_installed']);
  });

  it.each([['no entry', null], ['a broken entry', '{'], ['an unknown state', entry('off')], ['an entry without a reference', JSON.stringify({ state: 'hidden', by: 'a', at: 'b' })]])(
    'leaves a site with %s alone', async (_name, raw) => {
      if (raw) list.set(KEY, raw);
      list.set('byline-links:00000000-0000-4000-8000-00000000000b', entry('hidden'));
      await sync();
      expect(kvGet).toHaveBeenCalledWith(KEY);
      expect(fetchMock).not.toHaveBeenCalled();
      expect(applied()).toEqual([]);
    });

  it.each([
    ['Full', { site: { forgeAppId: 'd9e4002b-120b-426b-834b-402a4a5adce7' } }],
    ['Diagramly', { site: { forgeAppId: '01ede8b1-4e88-451a-b9ef-89eeef93afaf' } }],
    ['AsyncAPI', { site: { forgeAppId: '49017727-af19-4ab6-8d5a-7d28108936b6' } }],
    ['another Forge environment', { site: { environmentType: 'DEVELOPMENT' } }],
    ['a request without an app token', { token: null }],
    ['a token that names no site', { site: { cloudId: undefined } }],
  ])('does nothing for %s', async (_name, opts) => {
    list.set(KEY, entry('hidden'));
    expect(await sync(opts)).toBe(0);
    expect(kvGet).not.toHaveBeenCalled();
  });

  it.each([['the read', 'GET'], ['the write', 'PUT']])('records nothing when %s fails, and tries again next time', async (_name, method) => {
    list.set(KEY, entry('hidden'));
    refuse = [method];
    await sync();
    expect([marker, applied()]).toEqual([false, []]);
    refuse = [];
    await sync();
    expect([marker, applied().length]).toEqual([true, 1]);
  });

  it('never throws, and adds a record that D1 missed on the next request', async () => {
    list.set(KEY, entry('hidden'));
    const { DB } = env;
    env.DB = { prepare: () => { throw new Error('D1 down'); } };
    await sync();
    kvGet.mockRejectedValueOnce(new Error('KV down'));
    await sync();
    env.DB = DB;
    await sync();
    expect([marker, applied().length]).toEqual([true, 1]);
  });
});

it('names the key by the lowercase cloudId and accepts only complete entries', () => {
  expect(bylineLinksKey(SITE.cloudId)).toBe(KEY);
  expect(parseBylineLinksEntry(entry('shown'))).toEqual({ state: 'shown', by: 'support', at: 'T1', ref: 'TICKET-1' });
  expect(parseBylineLinksEntry('null')).toBeNull();
});
