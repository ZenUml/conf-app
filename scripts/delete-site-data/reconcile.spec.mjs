// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import { completedDeletions, runDaily } from './daily.mjs';
import { siteHash } from './delete.mjs';
import { currentInstalls, dailyHistory, insert, NEIGHBOUR, NOW, openMemory, seed, TARGET } from './fixture.mjs';
import { readInventory, readSiteRecords, selectOnly } from './inventory.mjs';
import { compareSites, formatReconcile, reconcile } from './reconcile.mjs';

const DAY = 86_400_000;
const APP = '8ad26115-211f-4216-971b-0540f606303d';
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const gone = (days) => dailyHistory((_product, daysAgo) => daysAgo > days);

let env;
let sent;
beforeEach(async () => { env = openMemory(); sent = []; await seed(env); });

/** D1 as the REST API answers: with `meta`. `change` can replace the answer to a page or throw. */
const remote = (change = (answer) => answer, plan = (steps) => steps) => ({
  prepare: (sql) => ({
    bind: (...params) => ({
      all: async () => {
        const { results } = await env.DB.prepare(sql).bind(...params).all();
        if (sql.startsWith('EXPLAIN')) return { results: plan(results) };
        sent.push({ sql, params });
        return change({ results, meta: { rows_read: results.length * 2 } }, sent.length, sql);
      },
    }),
  }),
});
const addSite = (n, given = {}) => env.DB.batch([
  insert(env.DB, 'AtlassianInstance', { cloudId: id(n), clientDomain: `example-${n}` }),
  insert(env.DB, 'ForgeInstallation', { installationId: `installation-${n}`, cloudId: id(n), clientDomain: `example-${n}`, appId: APP, createdAt: '2026-12-25T00:00:00.000Z', seed: n, ...given }),
]);
const run = (options) => reconcile({ db: remote(), readInstalls: async () => currentInstalls(), history: gone(80), now: NOW, ...options });

describe('the paged read', () => {
  it('reads every site once, whatever the page size, and waits between pages', async () => {
    for (let n = 100; n < 123; n++) await addSite(n);
    const pauses = [];
    const small = await readSiteRecords(remote(), { pageSize: 4, pause: 50, sleep: async (ms) => { pauses.push(ms); } });
    const large = await readSiteRecords(remote());
    expect(small.records).toEqual(large.records);
    expect(small.records.size).toBe(25);
    expect(pauses).toEqual(Array(small.pages - 1).fill(50));
  });

  it('goes on after a short page, which can be a cut answer', async () => {
    for (let n = 100; n < 110; n++) await addSite(n);
    const cut = remote((answer, request) => (request === 1 ? { ...answer, results: answer.results.slice(0, 2) } : answer));
    expect((await readSiteRecords(cut, { pageSize: 5 })).records.size).toBe(12);
  });

  it('counts rows without a cloudId instead of dropping them in silence', async () => {
    await insert(env.DB, 'ForgeInstallation', { installationId: 'installation-x', cloudId: null, appId: APP, seed: 'x' }).run();
    expect((await readSiteRecords(remote())).withoutCloudId).toBe(1);
  });

  it.each([
    ['a failed page', { change: () => { throw new Error('example-secret.atlassian.net'); } }, 'read-failed'],
    ['a failed last page', { change: (answer, _request, sql) => { if (sql.includes('ConnectSiteProof')) throw new Error('example-secret'); return answer; } }, 'read-failed'],
    ['an answer without rows', { change: () => ({ meta: {} }) }, 'read-failed'],
    ['a page that repeats', { change: (answer, request) => (request === 2 ? { results: [{ k: id(0), cloudId: id(0) }] } : answer) }, 'key-not-advancing'],
    ['a page out of order', { change: (answer) => ({ ...answer, results: answer.results.toReversed() }) }, 'key-not-advancing'],
    ['a full table read', { change: (answer) => ({ ...answer, meta: { rows_read: 90_000 } }) }, 'reads-too-much'],
    ['too many rows in total', { limits: { maxRowsRead: 3 } }, 'reads-too-much'],
    ['too many pages', { limits: { maxPages: 1 } }, 'too-many-pages'],
    ['a page that never answers', { change: () => new Promise(() => {}), limits: { timeout: 20 } }, 'timeout'],
  ])('is unknown after %s, with no part of the result and no site in the message', async (_name, { change, limits }, code) => {
    const result = await readInventory(remote(change), limits);
    expect(result).toEqual({ status: 'unknown', code, message: expect.any(String) });
    expect(JSON.stringify(result)).not.toMatch(/secret|0000-4000/);
  });

  it.each([
    ['a scan', () => [{ detail: 'SCAN AtlassianInstance' }]],
    ['an index without the key', () => [{ detail: 'SEARCH AtlassianInstance USING INDEX other (clientDomain=?)' }]],
    ['a sort of all rows', (steps) => [...steps, { detail: 'USE TEMP B-TREE FOR ORDER BY' }]],
    ['no plan', () => undefined],
  ])('reads no row when the database answers the plan question with %s', async (_name, plan) => {
    expect(await readInventory(remote(undefined, plan))).toMatchObject({ status: 'unknown', code: 'not-by-key' });
    expect(sent).toEqual([]);
  });

  it.each(['DELETE FROM ForgeInstallation', 'EXPLAIN QUERY PLAN DELETE FROM ForgeInstallation', 'SELECT 1; DELETE FROM ForgeInstallation', 'PRAGMA user_version = 1', 'WITH x AS (SELECT 1) DELETE FROM ForgeInstallation'])('never sends %s', (sql) => {
    expect(() => selectOnly(remote()).prepare(sql)).toThrow('Only one SELECT');
    expect(sent).toEqual([]);
  });
});

describe('the comparison', () => {
  it('has the same candidates as the daily run, sends only SELECT, and changes no row', async () => {
    const rows = () => env.DB.prepare('SELECT count(*) AS n, total_changes() AS changes FROM ForgeInstallation').all();
    const before = await rows();
    const result = await run();
    const daily = await runDaily({ env, readInstalls: async () => currentInstalls(), history: gone(80), completed: completedDeletions([]), record: () => {}, now: NOW });
    expect([...result.withD1.due.keys()]).toEqual(daily.due.map(siteHash));
    expect([result.withD1.waiting.size, result.withD1.nextDue]).toEqual([daily.waiting, daily.nextDue]);
    expect(sent.every(({ sql }) => sql.startsWith('SELECT'))).toBe(true);
    expect(await rows()).toEqual(before);
  });

  it('finds no difference when both sides agree', async () => {
    const { status, changes, differences } = await run();
    expect(status).toBe('read');
    expect(Object.values(changes).flatMap(Object.values).flat()).toEqual([]);
    expect(Object.values(differences).flat()).toEqual([]);
  });

  it('names each kind of difference', async () => {
    await addSite(100);
    await env.DB.prepare('UPDATE ForgeInstallation SET createdAt = ?1, clientDomain = ?2 WHERE cloudId = ?3').bind(new Date(NOW - 10 * DAY).toISOString(), 'example-renamed', TARGET).run();
    const others = (daysAgo) => (daysAgo > 90 ? [{ id: 'installation-200', site: 'example-200.atlassian.net', cloudId: id(200) }] : []);
    const installs = { ...currentInstalls(), lite: new Set([NEIGHBOUR, id(300)]) };
    const history = dailyHistory((_product, daysAgo) => daysAgo > 80, others);
    const { differences, changes } = await run({ readInstalls: async () => installs, history });
    expect(differences).toMatchObject({
      'only-in-lists': [siteHash(id(200))], 'only-in-d1': [siteHash(id(100))], 'installed-not-in-d1': [siteHash(id(300))],
      'installed-after-gone': [siteHash(TARGET)], 'domain-differs': [siteHash(TARGET)],
    });
    expect(changes.due.added.concat(changes.waiting.added)).toEqual([siteHash(id(100))]);
  });

  it('finds an unreadable date and an installation that the lists give to another site', async () => {
    await addSite(100, { installationId: 'installation-example-gone-2', createdAt: 'yesterday' });
    const others = () => [{ id: 'installation-example-gone-2', site: 'example-installed.atlassian.net', cloudId: NEIGHBOUR }];
    const { differences } = await run({ history: dailyHistory((_product, daysAgo) => daysAgo > 80, others) });
    expect(differences['date-unreadable']).toEqual([siteHash(id(100))]);
    expect(differences['installation-of-another-site']).toEqual([siteHash(id(100))]);
  });

  it('keeps the count from the lists and says unknown for the rest when D1 fails', async () => {
    const result = await run({ db: remote(() => { throw new Error('example-gone'); }) });
    expect(result).toMatchObject({ status: 'unknown', code: 'read-failed', withD1: null, changes: null, differences: null });
    expect(result.fromLists.due.size).toBe(1);
    expect(formatReconcile(result)).toContain('With D1: UNKNOWN (read-failed)');
  });

  it('reads nothing from D1 when a list of today is missing or the current list fails', async () => {
    const history = gone(80);
    history.full = history.full.filter(({ daysAgo }) => daysAgo > 1);
    expect(await run({ history })).toMatchObject({ status: 'unknown', code: 'lists-incomplete', fromLists: null });
    expect(await run({ readInstalls: async () => { throw new Error('HTTP 500'); } })).toMatchObject({ status: 'unknown', code: 'lists-incomplete' });
    expect(sent).toEqual([]);
  });

  it('prints numbers only', async () => {
    await addSite(100);
    const text = formatReconcile(await run());
    expect(text).toContain('only-in-d1: 1.');
    expect(text).not.toMatch(/example|[0-9a-f]{8}-|[0-9a-f]{64}/);
  });

  it('compares two runs, for example of two computers', () => {
    expect(compareSites(new Map([['a', 1], ['b', 2], ['c', 3]]), new Map([['b', 2], ['c', 4], ['d', null]]))).toEqual({ added: ['d'], removed: ['a'], moved: ['c'] });
  });
});
