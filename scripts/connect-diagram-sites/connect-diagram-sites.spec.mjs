// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { insert, migratedSchema, openLocal, openMemory } from '../delete-site-data/fixture.mjs';
import { collect, QUERIES } from './evidence.mjs';
import { inReleaseWindow } from './careful.mjs';
import { check, clearColumn, fill, undo } from './fill.mjs';
import { makePlan, withListedSites } from './plan.mjs';

const LITE = 'com.zenuml.confluence-addon-lite';
const FULL = 'com.zenuml.confluence-addon';
const FORGE = '8ad26115-211f-4216-971b-0540f606303d';
const A = '00000000-0000-4000-8000-00000000000a';
const B = '00000000-0000-4000-8000-00000000000b';
const NOW = Date.parse('2026-12-28T03:00:00Z'); // 14:00 in Melbourne

/** One old installation on example-a, site A on record for it, and a licence of A that is older than the installation. */
const evidence = (change = {}) => ({
  collectedAt: new Date(NOW).toISOString(),
  installs: [{ appId: 7, clientKey: 'tenant-1', clientDomain: 'example-a', addonKey: FULL, createdAt: '2025-06-10 08:00:00' }],
  tenants: [{ clientKey: 'tenant-1', baseUrl: 'https://example-a.atlassian.net/wiki' }],
  sites: [{ cloudId: A, clientDomain: 'example-a.atlassian.net' }],
  diagrams: [{ appId: 7, diagrams: 12 }],
  views: [],
  ...change,
});
const licence = (cloudId = A, more = {}) => ({ cloudId, cloudSiteHostname: 'example-a.atlassian.net', addonKey: FULL, maintenanceStartDate: '2024-01-01', ...more });
const plan = (change, licences = [licence()]) => makePlan(evidence(change), licences);
const viewed = (cloudId, diagrams) => ({ appId: 7, cloudId, diagrams });

describe('an old installation gets a site', () => {
  it('when the domain names one site and a licence of that site for the same app is older than the installation', () => {
    expect(plan()).toMatchObject({ fills: [{ appId: 7, cloudId: A, diagrams: 12, proof: ['license'] }], held: [] });
  });
  it('when the domain names one site and three of its diagrams were viewed there', () => {
    expect(plan({ views: [viewed(A, 3)] }, [])).toMatchObject({ fills: [{ cloudId: A, proof: ['views'] }] });
  });
  it('the same for any order of the evidence', () => {
    const sites = [{ cloudId: A, clientDomain: 'example-a' }, { cloudId: A, clientDomain: 'EXAMPLE-A.atlassian.net.' }, { cloudId: B, clientDomain: 'example-b' }];
    expect(plan({ sites })).toEqual(plan({ sites: sites.toReversed() }));
    expect(plan({ sites }).fills).toHaveLength(1);
  });
});

describe('an old installation is held back', () => {
  const site = (cloudId, clientDomain) => ({ cloudId, clientDomain });
  const other = { appId: 8, clientKey: 'tenant-2', clientDomain: 'example-a', addonKey: LITE, createdAt: '2025-07-01 00:00:00' };
  it.each([
    ['only the domain matches', 'only-domain', {}, []],
    ['two diagrams were viewed there', 'only-domain', { views: [viewed(A, 2)] }, []],
    ['the licence started on the day of the installation', 'only-domain', {}, [licence(A, { maintenanceStartDate: '2025-06-10' })]],
    ['the licence has no date', 'only-domain', {}, [licence(A, { maintenanceStartDate: undefined })]],
    ['the licence is for another app', 'only-domain', {}, [licence(A, { addonKey: LITE })]],
    ['the installation has no date', 'only-domain', { installs: [{ ...evidence().installs[0], createdAt: '' }] }, [licence()]],
    ['no site has the domain', 'no-site', { sites: [] }, []],
    ['two sites had the domain', 'two-sites', { sites: [site(A, 'example-a'), site(B, 'example-a')] }, [licence()]],
    ['a licence names a second site for the domain', 'two-sites', {}, [licence(), licence(B)]],
    ['the site also had another domain', 'site-had-other-domain', { sites: [site(A, 'example-a'), site(A, 'example-new')] }, [licence()]],
    ['two tenants had the domain', 'domain-shared', { tenants: [...evidence().tenants, { clientKey: 'tenant-2', baseUrl: 'https://example-a.atlassian.net/wiki' }] }, [licence()]],
    ['a second installation of another tenant has the domain', 'domain-shared', { installs: [...evidence().installs, other] }, [licence()]],
    ['the tenant was renamed', 'tenant-had-other-domain', { tenants: [{ clientKey: 'tenant-1', baseUrl: 'https://example-new.atlassian.net/wiki' }] }, [licence()]],
    ['one of its diagrams was viewed at another site', 'viewed-at-other-site', { views: [viewed(A, 9), viewed(B, 1)] }, [licence()]],
    ['the domain is damaged', 'damaged', { installs: [{ ...evidence().installs[0], clientDomain: 'https://' }] }, [licence()]],
    ['an installation on the domain has no site on record', 'site-not-recorded', { sites: [site(A, 'example-a'), site(null, 'example-a')] }, [licence()]],
    ['a cloudId on record is damaged', 'damaged', { sites: [site('undefined', 'example-a')] }, []],
  ])('when %s', (_name, reason, change, licences) => {
    const { fills, held } = plan(change, licences);
    expect(fills).toEqual([]);
    expect(held[0]).toEqual({ appId: 7, reason, diagrams: 12 });
  });

  it('and the totals add up; an installation without diagrams is left out', () => {
    const installs = [...evidence().installs, { ...other, clientDomain: 'example-c' }, { ...other, appId: 9 , clientKey: 'tenant-3', clientDomain: 'example-d' }];
    const { totals, held } = plan({ installs, diagrams: [{ appId: 7, diagrams: 12 }, { appId: 8, diagrams: 5 }, { appId: 9, diagrams: 0 }] });
    expect(held).toEqual([{ appId: 8, reason: 'no-site', diagrams: 5 }]);
    expect(totals).toEqual({ installs: 2, diagrams: 17, fill: { installs: 1, diagrams: 12 }, held: { 'no-site': { installs: 1, diagrams: 5 } } });
  });

  it('unless a Forge install list has the site of the installation that has none on record', () => {
    const sites = [{ cloudId: A, clientDomain: 'example-a' }, { installationId: 'i1', cloudId: null, clientDomain: 'example-a' }];
    const row = (id, cloudId) => ({ id, cloudId, site: 'example-other.atlassian.net' });
    const result = (...rows) => {
      const { fills, held } = plan({ sites: withListedSites(sites, rows).filter(({ clientDomain }) => clientDomain === 'example-a') });
      return held[0]?.reason ?? fills[0].cloudId;
    };
    expect(result(row('i1', A))).toBe(A);
    expect(result(row('i1', B))).toBe('two-sites');
    expect(result(row('i2', A))).toBe('site-not-recorded');
    expect(result(row('i1', A), row('i1', B))).toBe('site-not-recorded');
    // The lists are also records of the domains themselves.
    expect(withListedSites([], [row('i1', A), row('i1', A), row('i2', undefined)])).toEqual([{ cloudId: A, clientDomain: 'example-other.atlassian.net' }]);
  });

  it('refuses the app ID of a Forge app', () => {
    expect(() => plan({ installs: [{ ...evidence().installs[0], appId: FORGE }] })).toThrow('appId');
  });
});

const diagram = (contentId, appId, more = {}) => ['CustomContent', { contentId, appId, cloudId: null, savedCloudId: null, createdAt: '2025-08-01T00:00:00.000Z', seed: `${contentId}-${appId}`, ...more }];
const view = (cloudId, customContentId) => ['DiagramAudience', { cloudId, forgeAppId: FORGE, customContentId, seed: customContentId }];
/** 12 diagrams of installation 7 (four viewed at A), and rows that must stay as they are. */
const ROWS = [
  ['ForgeApp', { appId: FORGE, seed: 1 }],
  ['AppInstance', { appId: 7, clientKey: 'tenant-1', clientDomain: 'example-a', addonKey: LITE, createdAt: '2025-06-10 08:00:00', seed: 7 }],
  ['AppInstance', { appId: 8, clientKey: 'tenant-2', clientDomain: 'example-b', addonKey: LITE, createdAt: '2025-06-10 08:00:00', seed: 8 }],
  ['ClientInstallation', { key: LITE, clientKey: 'tenant-1', baseUrl: 'https://example-a.atlassian.net/wiki', sharedSecret: 'top-secret', seed: 1 }],
  ['AtlassianInstance', { cloudId: A, clientDomain: 'example-a.atlassian.net', seed: 1 }],
  ['ForgeInstallation', { installationId: 'i1', cloudId: A, clientDomain: 'example-a', appId: FORGE, context: `ari:cloud:confluence::site/${A}`, seed: 1 }],
  // An old row: only `context` has the site.
  ['ForgeInstallation', { installationId: 'i2', cloudId: null, clientDomain: 'example-a', appId: FORGE, context: `ari:cloud:confluence::site/${A}`, seed: 2 }],
  ...Array.from({ length: 12 }, (_, i) => diagram(`${100 + i}`, 7)),
  ...[100, 101, 102, 103].map((id) => view(A, `${id}`)),
  diagram('100', FORGE), diagram('100', 8), diagram('300', FORGE, { cloudId: A, savedCloudId: A }), diagram('301', FORGE, { cloudId: A }),
];
const seed = (db) => db.batch(ROWS.map(([table, values]) => insert(db, table, values)));
const allRows = async (db) => Object.fromEntries(await Promise.all(migratedSchema().filter(({ type }) => type === 'table')
  .map(async ({ name }) => [name, (await db.prepare(`SELECT * FROM ${name}`).all()).results])));

/** The database with the read and time figures that D1 returns, and a list of the statements. */
function measured(db, figures = {}) {
  const calls = [];
  const wrap = (sql, given = []) => ({
    bind: (...values) => wrap(sql, values),
    all: async () => {
      calls.push(sql);
      const { results } = await db.prepare(sql).bind(...given).all();
      return { results, meta: { rows_read: 10, duration: 1, ...(typeof figures === 'function' ? figures(calls.length) : figures) } };
    },
  });
  return { prepare: wrap, calls };
}

let db;
beforeEach(async () => { db = openMemory().DB; await seed(db); });
const quick = { sleep: async () => {}, clock: () => NOW };
const planned = async () => makePlan(await collect(measured(db), quick), []);

describe('collecting the evidence', () => {
  it('reads what the plan needs, and no secret, title or body', async () => {
    const found = await collect(measured(db), quick);
    expect(found).toMatchObject({ collectedAt: new Date(NOW).toISOString(), diagrams: [{ appId: 7, diagrams: 12 }, { appId: 8, diagrams: 1 }], views: [{ appId: 7, cloudId: A, diagrams: 4 }, { appId: 8, cloudId: A, diagrams: 1 }] });
    expect(JSON.stringify(found)).not.toMatch(/top-secret|title|body/);
    expect((await planned()).fills).toEqual([{ appId: 7, cloudId: A, diagrams: 12, proof: ['views'] }]);
  });

  it('uses only SELECT, by key or index: no scan of a table', async () => {
    for (const [name, { sql, first }] of Object.entries(QUERIES)) {
      expect(sql, name).toMatch(/^SELECT /);
      expect(sql, name).not.toMatch(/sharedSecret|publicKey|\bbody\b|title|spaceId|\*(?!\))/);
      const { results } = await db.prepare(`EXPLAIN QUERY PLAN ${sql}`).bind(...first).all();
      expect(results.map(({ detail }) => detail).filter((detail) => /\bSCAN (?!i VIRTUAL TABLE)/.test(detail)), name).toEqual([]);
    }
  });

  it('takes the site of a Forge installation from its context, and keeps a row that has none', async () => {
    await insert(db, 'ForgeInstallation', { installationId: 'i3', cloudId: null, clientDomain: 'example-a', appId: FORGE, context: 'damaged', seed: 3 }).run();
    const found = await collect(measured(db), quick);
    expect(found.sites.map(({ installationId, cloudId }) => [installationId, cloudId])).toEqual([[undefined, A], ['i1', A], ['i2', A], ['i3', null]]);
    expect(makePlan(found, []).held).toMatchObject([{ appId: 7, reason: 'site-not-recorded' }, { appId: 8 }]);
  });

  it('reads every page', async () => {
    const more = Array.from({ length: 450 }, (_, i) => insert(db, 'AppInstance', { appId: 1000 + i, clientKey: `t${i}`, clientDomain: `example-${i}`, seed: i }));
    await db.batch(more);
    expect((await collect(measured(db), quick)).installs).toHaveLength(452);
  });

  it.each([
    ['reads too many rows', { rows_read: 1_000_000 }, 'rows'], ['takes too long', { duration: 60_000 }, 'ms'], ['reports no figures', { rows_read: undefined }, 'figures'],
  ])('stops at the first statement that %s', async (_name, figures, message) => {
    const watched = measured(db, figures);
    await expect(collect(watched, quick)).rejects.toThrow(message);
    expect(watched.calls).toHaveLength(1);
  });

  it('stops in a release window', async () => {
    const watched = measured(db);
    await expect(collect(watched, { ...quick, clock: () => Date.parse('2026-12-28T12:10:00Z') })).rejects.toThrow('release window');
    expect(watched.calls).toEqual([]);
  });
});

it.each([
  ['2026-12-28T11:59:00Z', false], ['2026-12-28T12:00:00Z', true], ['2026-12-28T12:45:00Z', true], ['2026-12-28T12:46:00Z', false],
  ['2026-12-28T14:19:00Z', false], ['2026-12-28T14:20:00Z', true], ['2026-12-28T15:00:00Z', true], ['2026-12-28T15:01:00Z', false], ['2026-07-01T13:10:00Z', true],
])('%s is in a release window: %s', (at, expected) => expect(inReleaseWindow(Date.parse(at))).toBe(expected));

const run = async (action, options = {}, watched = measured(db)) => {
  const records = options.records ?? [];
  const result = await action({ db: watched, record: (line) => records.push(line), maxDiagrams: 1000, batchSize: 5, ...quick, ...options });
  return { result, records, calls: watched.calls };
};
const writes = ({ calls }) => calls.filter((sql) => /^(INSERT|UPDATE|DELETE)/.test(sql));
const BATCH = new Date(NOW).toISOString();
const proofs = async () => (await db.prepare('SELECT * FROM ConnectSiteProof ORDER BY appId, batch').all()).results;

describe('recording the proof', () => {
  it('is a dry run by default: no statement', async () => {
    const { result, calls } = await run(fill, { plan: await planned() });
    expect(result).toEqual({ executed: false, installs: 1, diagrams: 12 });
    expect(calls).toEqual([]);
    expect(await proofs()).toEqual([]);
  });

  it('adds one row for each installation and changes no other table; undo only marks it as revoked', async () => {
    const before = await allRows(db);
    const { result } = await run(fill, { plan: await planned(), execute: true });
    expect(result).toEqual({ executed: true, batch: BATCH, installs: 1, diagrams: 12 });
    const row = { appId: 7, cloudId: A, diagrams: 12, rule: 'connect-1', proof: 'views', evidenceAt: BATCH, batch: BATCH, revokedAt: null };
    expect(await allRows(db)).toEqual({ ...before, ConnectSiteProof: [row] });
    expect((await run(check)).result).toEqual({ ok: true, installs: [{ appId: 7, batch: BATCH, expected: 12, empty: 12, filled: 0, viewedElsewhere: 0 }] });

    expect((await run(undo, { batch: BATCH })).result).toEqual({ executed: false, installs: 1, diagrams: 12 });
    expect((await proofs())[0].revokedAt).toBeNull();
    const later = () => NOW + 60_000;
    expect((await run(undo, { batch: BATCH, execute: true, clock: later })).result).toEqual({ executed: true, installs: 1, diagrams: 12 });
    expect(await allRows(db)).toEqual({ ...before, ConnectSiteProof: [{ ...row, revokedAt: new Date(NOW + 60_000).toISOString() }] });
    expect((await run(check)).result).toEqual({ ok: true, installs: [] });
  });

  it('takes back one batch, or one installation of it, and no other batch', async () => {
    const plan = await planned();
    plan.fills.push({ appId: 8, cloudId: B, diagrams: 1, proof: ['license', 'views'] });
    await run(fill, { plan, appIds: [7], execute: true });
    const second = NOW + 3_600_000;
    expect((await run(fill, { plan, execute: true, clock: () => second })).result).toMatchObject({ installs: 1, diagrams: 1 });
    await expect(run(undo, { execute: true })).rejects.toThrow('--batch');
    expect((await run(undo, { batch: BATCH, appId: 8, execute: true })).result.installs).toBe(0);
    expect((await run(undo, { batch: new Date(second).toISOString(), execute: true })).result.installs).toBe(1);
    expect((await proofs()).map(({ appId, revokedAt }) => [appId, revokedAt === null])).toEqual([[7, true], [8, false]]);
    // A revoked installation can be proven again later.
    expect((await run(fill, { plan, execute: true, clock: () => second + 1 })).result.installs).toBe(1);
  });

  it('writes only the installations that are named, and refuses one that is not in the plan', async () => {
    const plan = await planned();
    plan.fills.push({ appId: 8, cloudId: B, diagrams: 1, proof: ['views'] });
    expect((await run(fill, { plan, appIds: [8] })).result).toEqual({ executed: false, installs: 1, diagrams: 1 });
    await run(fill, { plan, appIds: [8], execute: true });
    expect((await proofs()).map(({ appId, cloudId }) => [appId, cloudId])).toEqual([[8, B]]);
    await expect(run(fill, { plan, appIds: [8, 9], execute: true })).rejects.toThrow('not in the plan');
  });

  it('stops before the installation that goes over the limit, and continues in the next run', async () => {
    const plan = await planned();
    plan.fills.push({ appId: 8, cloudId: B, diagrams: 1, proof: ['views'] });
    expect((await run(fill, { plan, execute: true, maxDiagrams: 12 })).result).toMatchObject({ installs: 1, diagrams: 12, stopped: 'The limit of 12 diagrams is reached.' });
    expect((await run(fill, { plan, execute: true })).result).toMatchObject({ installs: 1, diagrams: 1 });
    expect(await proofs()).toHaveLength(2);
  });

  it.each([
    ['the plan is older than a day', async (plan) => { plan.collectedAt = '2026-12-26T00:00:00.000Z'; }, 'older than'],
    ['the installation has another number of diagrams', async () => { await insert(db, 'CustomContent', diagram('900', 7)[1]).run(); }, 'has 13 diagrams, the plan 12'],
    ['a row of the installation has another site', async () => { await db.prepare("UPDATE CustomContent SET cloudId = ? WHERE contentId = '105'").bind(B).run(); }, 'has 11 diagrams, the plan 12'],
    ['the installation is proven for another site', async (plan) => { await run(fill, { plan: { ...plan, fills: [{ ...plan.fills[0], cloudId: B }] }, execute: true }); }, 'another site'],
    ['the plan names a Forge app', async (plan) => { plan.fills[0].appId = FORGE; }, 'appId'],
    ['the plan has a damaged cloudId', async (plan) => { plan.fills[0].cloudId = 'x'; }, 'cloudId'],
  ])('writes nothing when %s', async (_name, change, message) => {
    const plan = await planned();
    await change(plan);
    const before = await allRows(db);
    const watched = measured(db);
    await expect(run(fill, { plan, execute: true }, watched)).rejects.toThrow(message);
    expect(writes(watched)).toEqual([]);
    expect(await allRows(db)).toEqual(before);
  });

  it('stops after the first statement that is too heavy, with a pause between statements', async () => {
    const watched = measured(db, (n) => (n === 2 ? { duration: 60_000 } : {}));
    const waits = [];
    await expect(run(fill, { plan: await planned(), execute: true, sleep: async (ms) => { waits.push(ms); } }, watched)).rejects.toThrow('ms');
    expect(watched.calls).toHaveLength(2);
    expect(waits).toEqual([2000]);
  });

  it('the check finds a view at another site and a changed number of diagrams', async () => {
    await run(fill, { plan: await planned(), execute: true });
    await insert(db, ...view(B, '105')).run();
    await insert(db, 'CustomContent', diagram('900', 7)[1]).run();
    expect((await run(check)).result).toMatchObject({ ok: false, installs: [{ appId: 7, empty: 13, viewedElsewhere: 1 }] });
  });
});

describe('the first trial wrote CustomContent.cloudId', () => {
  const lines = [{ event: 'started', appId: 7, cloudId: A, diagrams: 12 }, { event: 'filled', appId: 7, rows: 12 }];
  const trial = () => db.prepare('UPDATE CustomContent SET cloudId = ?1 WHERE appId = 7').bind(A).run();

  it('its rows become empty again, in batches, and then get a proof like all others', async () => {
    const before = await allRows(db);
    await trial();
    const dry = await run(clearColumn, { lines });
    expect(dry.result).toEqual({ executed: false, installs: [{ appId: 7, expected: 12, filled: 12, empty: 0 }] });
    expect(writes(dry)).toEqual([]);

    const records = [];
    expect((await run(clearColumn, { lines, records, execute: true })).result).toEqual({ executed: true, installs: [{ appId: 7, expected: 12, filled: 0, empty: 12 }] });
    expect(records.map(({ event, rows }) => [event, rows])).toEqual([['cleared', 5], ['cleared', 5], ['cleared', 2]]);
    expect(await allRows(db)).toEqual(before);
    await run(fill, { plan: await planned(), execute: true });
    expect((await run(check)).result).toMatchObject({ ok: true, installs: [{ appId: 7, empty: 12, filled: 0 }] });
  });

  it('continues after an interruption, and clears no row that a save wrote', async () => {
    await trial();
    await db.prepare("UPDATE CustomContent SET savedCloudId = ?1 WHERE contentId = '100' AND appId = 7").bind(A).run();
    const watched = measured(db, (n) => (n === 2 ? { duration: 60_000 } : {}));
    await expect(run(clearColumn, { lines, execute: true }, watched)).rejects.toThrow('ms');
    expect((await run(clearColumn, { lines, execute: true })).result.installs).toEqual([{ appId: 7, expected: 12, filled: 1, empty: 11 }]);
  });
});

it('finds all rows through an index', async () => {
  const watched = measured(db);
  await run(fill, { plan: await planned(), execute: true }, watched);
  await run(check, {}, watched);
  await run(undo, { batch: BATCH, execute: true }, watched);
  await run(clearColumn, { lines: [{ event: 'started', appId: 7, cloudId: A, diagrams: 12 }], execute: true }, watched);
  for (const sql of new Set(watched.calls)) {
    const parameters = Math.max(0, ...[...sql.matchAll(/\?(\d)/g)].map(([, n]) => Number(n)));
    const { results } = await db.prepare(`EXPLAIN QUERY PLAN ${sql}`).bind(...Array(parameters).fill(1)).all();
    expect(results.map(({ detail }) => detail).filter((detail) => /\bSCAN (?!CONSTANT ROW|ConnectSiteProof USING INDEX)/.test(detail)), sql).toEqual([]);
  }
});

it('works on a local D1, with the figures that D1 itself returns', async () => {
  const { env, dispose } = await openLocal();
  try {
    await seed(env.DB);
    const plan = makePlan(await collect(env.DB, quick), []);
    const before = await allRows(env.DB);
    const options = { db: env.DB, record: () => {}, maxDiagrams: 1000, execute: true, ...quick };
    expect(await fill({ ...options, plan })).toMatchObject({ executed: true, installs: 1, diagrams: 12 });
    expect((await check(options)).ok).toBe(true);
    expect((await undo({ ...options, batch: BATCH })).installs).toBe(1);
    expect({ ...await allRows(env.DB), ConnectSiteProof: [] }).toEqual(before);
    await env.DB.prepare('UPDATE CustomContent SET cloudId = ?1 WHERE appId = 7').bind(A).run();
    await clearColumn({ ...options, batchSize: 5, lines: [{ event: 'started', appId: 7, cloudId: A, diagrams: 12 }] });
    expect({ ...await allRows(env.DB), ConnectSiteProof: [] }).toEqual(before);
  } finally {
    await dispose();
  }
}, 60_000);

it('the command line reads and writes nothing without its flags', () => {
  const cli = (...args) => execFileSync(process.execPath, [join(import.meta.dirname, 'cli.mjs'), ...args], { encoding: 'utf8', stdio: 'pipe', env: { PATH: process.env.PATH, HOME: '/nonexistent' } });
  expect(cli('collect')).toContain('Nothing was read');
  expect(cli('collect')).toContain('INDEXED BY idx_custom_content_cloud_id');
  expect(() => cli('fill', '--execute')).toThrow('--max-diagrams');
  expect(() => cli('undo', '--execute')).toThrow('--batch');
  expect(() => cli('nonsense')).toThrow('Usage');
});
