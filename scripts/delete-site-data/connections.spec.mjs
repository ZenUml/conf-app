// @vitest-environment node
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readCurrentInstalls, readInstallHistory } from './installs.mjs';
import { productionEnv } from './production.mjs';

const TARGET = '00000000-0000-4000-8000-00000000000a';
const NEIGHBOUR = '00000000-0000-4000-8000-00000000000b';

describe('reading the current installs', () => {
  const node = (n, cloudId = NEIGHBOUR) => ({ id: `i${n}`, installationContext: `ari:cloud:confluence::site/${cloudId}` });
  const api = (pages) => async (_url, { body }) => {
    const page = Number(JSON.parse(body).variables.after ?? 0);
    const [totalCount, nodes] = pages[page];
    return Response.json({ data: { ecosystem: { appInstallationsByApp: { totalCount, nodes, pageInfo: { hasNextPage: page + 1 < pages.length, endCursor: String(page + 1) } } } } });
  };
  const read = (pages) => readCurrentInstalls({ fetch: api(pages), email: 'bot@example.com', token: 'fake' });

  it('collects the cloudIds of all pages for the four products', async () => {
    const installs = await read([[2, [node(1)]], [2, [node(2, TARGET)]]]);
    expect(Object.keys(installs)).toEqual(['lite', 'full', 'diagramly', 'asyncapi']);
    expect(installs.asyncapi).toEqual(new Set([NEIGHBOUR, TARGET]));
  });

  it.each([
    ['a missing row', [[2, [node(1)]]]],
    ['a repeated row in place of another', [[2, [node(1), node(1)]]]],
    ['a total that changes between pages', [[2, [node(1)]], [3, [node(2)]]]],
    ['a row without a site', [[1, [{ id: 'i1', installationContext: null }]]]],
    ['an empty list', [[0, []]]],
  ])('rejects %s', async (_name, pages) => {
    await expect(read(pages)).rejects.toThrow(/^lite: /);
  });

  it('rejects an API error', async () => {
    const fetch = async () => Response.json({ errors: [{ message: 'no' }] }, { status: 401 });
    await expect(readCurrentInstalls({ fetch, email: 'bot@example.com', token: 'fake' })).rejects.toThrow('401');
  });
});

describe('reading the earlier install lists', () => {
  it('counts a snapshot as complete only when its recorded total matches, and skips other files', () => {
    const directory = mkdtempSync(join(tmpdir(), 'install-history-'));
    const save = (name, snapshot) => writeFileSync(join(directory, name), JSON.stringify({
      read_status: 'ok', app_id: '8ad26115-211f-4216-971b-0540f606303d', queried_at: '2027-01-01T00:00:00+00:00', rows: [{ id: 'i1', site: 'example-a.atlassian.net' }], ...snapshot,
    }));
    save('lite-1.json', { total_count: 1 });
    save('lite-2.json', {});
    save('lite-3.json', { total_count: 2 });
    save('lite-4.json', { read_status: 'failed' });
    writeFileSync(join(directory, 'lite-5.tsv'), 'old format');
    const history = readInstallHistory(directory);
    expect(history.lite.map(({ complete }) => complete)).toEqual([true, false, false]);
    expect(history.lite[0].at).toBe(Date.parse('2027-01-01'));
    expect(history.full).toEqual([]);
  });
});

describe('the production connection', () => {
  const connect = (answer) => {
    const calls = [];
    const fetch = async (url, { method, body, headers }) => {
      calls.push({ method, path: url.replace('https://api.cloudflare.com/client/v4/accounts/acc', ''), body: body && JSON.parse(body), headers });
      return Response.json({ success: true, ...answer(calls.length) });
    };
    return { env: productionEnv({ accountId: 'acc', token: 'fake', fetch }), calls };
  };

  it('sends a bound query to the production database', async () => {
    const { env, calls } = connect(() => ({ result: [{ success: true, results: [{ n: 2 }] }] }));
    expect(await env.DB.prepare('SELECT ?1').bind('x').all()).toEqual({ results: [{ n: 2 }] });
    const { env: other } = connect(() => ({ result: [{ results: [], meta: { rows_read: 3, duration: 1 } }] }));
    expect(await other.DB.prepare('SELECT 1').bind().all()).toEqual({ results: [], meta: { rows_read: 3, duration: 1 } });
    expect(calls[0]).toMatchObject({ method: 'POST', path: '/d1/database/2e34f32e-5ddd-40dc-9e3d-019f9b1d431f/query', body: { sql: 'SELECT ?1', params: ['x'] } });
  });

  it('pages through keys and objects, and encodes a key it deletes', async () => {
    const kv = connect((n) => ({ result: [{ name: `k${n}` }], result_info: { cursor: n === 1 ? 'next' : '' } }));
    expect(await kv.env.SPACE_LICENSE_KV.list({ prefix: 'license:x:' })).toEqual({ keys: [{ name: 'k1' }], cursor: 'next' });
    expect(kv.calls[0].path).toContain('/keys?prefix=license%3Ax%3A');
    await kv.env.SPACE_LICENSE_KV.delete('license:x:~a/b');
    expect(kv.calls[1]).toMatchObject({ method: 'DELETE', path: expect.stringMatching(/values\/license%3Ax%3A~a%2Fb$/) });
    const r2 = connect(() => ({ result: [{ key: 'a/b' }], result_info: { cursor: '' } }));
    expect(await r2.env.EVENT_BUCKET.list({ prefix: 'a/', cursor: 'c' })).toEqual({ keys: [{ name: 'a/b' }], cursor: '' });
    expect(r2.calls[0].path).toBe('/r2/buckets/atlassian-events/objects?prefix=a%2F&cursor=c');
  });

  it('reads and writes a KV value as it is stored, and reads a missing one as null', async () => {
    const calls = [];
    const fetch = async (url, { method, body }) => {
      calls.push({ method, body, path: url.split('/namespaces/')[1].replace(/^[0-9a-f]+/, '') });
      return url.endsWith('/none') ? Response.json({ success: false }, { status: 404 }) : new Response('[1]');
    };
    const { SPACE_LICENSE_KV: kv } = productionEnv({ accountId: 'acc', token: 'fake', fetch });
    expect([await kv.get('license-index'), await kv.get('none')]).toEqual(['[1]', null]);
    await kv.put('license-index', '[]');
    expect(calls.at(-1)).toEqual({ method: 'PUT', body: '[]', path: '/values/license-index' });
    const failing = productionEnv({ accountId: 'acc', token: 'fake', fetch: async () => new Response('', { status: 500 }) }).SPACE_LICENSE_KV;
    await expect(failing.get('license-index')).rejects.toThrow('500');
    await expect(failing.put('license-index', '[]')).rejects.toThrow('500');
  });

  it('has no KV or R2 when it is limited to D1', () => {
    expect(Object.keys(productionEnv({ accountId: 'acc', token: 'fake', onlyD1: true }))).toEqual(['DB']);
  });

  it('stops on a Cloudflare error', async () => {
    const { env } = connect(() => ({ success: false, errors: [{ message: 'no permission' }] }));
    await expect(env.DB.prepare('SELECT 1').bind().all()).rejects.toThrow('no permission');
  });
});
