// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { insert, migratedSchema, openLocal, openMemory } from '../delete-site-data/fixture.mjs';
import { collect, QUERIES } from './evidence.mjs';
import { inReleaseWindow } from './careful.mjs';
import { check, clearColumn, fill, review, undo } from './fill.mjs';
import { makePlan, RULE, withListedSites } from './plan.mjs';

const LITE = 'com.zenuml.confluence-addon-lite';
const FULL = 'com.zenuml.confluence-addon';
const FORGE = '8ad26115-211f-4216-971b-0540f606303d';
const A = '00000000-0000-4000-8000-00000000000a';
const B = '00000000-0000-4000-8000-00000000000b';
const NOW = Date.parse('2026-12-28T03:00:00Z'); // 14:00 in Melbourne

/** One old installation on example-a, site A on record for it, and a licence of A that is older than the installation. */
const evidence = (change = {}) => ({
  collectedAt: new Date(NOW).toISOString(),
  licencesAt: new Date(NOW).toISOString(),
  installListsAt: new Date(NOW).toISOString(),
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
    expect(plan()).toMatchObject({ fills: [{ appId: 7, cloudId: A, diagrams: 12, proof: 'license' }], held: [] });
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
    // A content ID is unique only inside one site, so a site that took over the domain can have the same IDs.
    ['only views of its content IDs name the site', 'only-domain', { views: [viewed(A, 12)] }, []],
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
/** A plan whose three sources are all from the time of the collection, unless `times` says otherwise. */
const planned = async ({ times, ...options } = {}) => {
  const found = await collect(measured(db), { ...quick, ...options });
  return makePlan({ ...found, licencesAt: found.collectedAt, installListsAt: found.collectedAt, ...times }, [licence(A, { addonKey: LITE })]);
};

describe('collecting the evidence', () => {
  it('reads what the plan needs, and no secret, title or body', async () => {
    const found = await collect(measured(db), quick);
    expect(found).toMatchObject({ collectedAt: new Date(NOW).toISOString(), diagrams: [{ appId: 7, diagrams: 12 }, { appId: 8, diagrams: 1 }], views: [{ appId: 7, cloudId: A, diagrams: 4 }, { appId: 8, cloudId: A, diagrams: 1 }] });
    expect(JSON.stringify(found)).not.toMatch(/top-secret|title|body/);
    expect((await planned()).fills).toEqual([{ appId: 7, cloudId: A, diagrams: 12, proof: 'license' }]);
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
  const result = await action({ db: watched, record: (line) => records.push(line), backup: () => {}, maxDiagrams: 1000, batchSize: 5, ...quick, ...options });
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
    expect(result).toEqual({ executed: true, batch: BATCH, installs: 1, diagrams: 12, revokedBefore: [] });
    const row = { appId: 7, cloudId: A, diagrams: 12, rule: RULE, proof: 'license', evidenceAt: BATCH, batch: BATCH, reviewedAt: BATCH, revokedAt: null };
    expect(await allRows(db)).toEqual({ ...before, ConnectSiteProof: [row] });
    expect((await run(check)).result).toEqual({ ok: true, installs: [{ appId: 7, batch: BATCH, reviewedAt: BATCH, expected: 12, empty: 12, filled: 0, viewedElsewhere: 0 }] });

    expect((await run(undo, { batch: BATCH })).result).toEqual({ executed: false, installs: 1, diagrams: 12 });
    expect((await proofs())[0].revokedAt).toBeNull();
    const later = () => NOW + 60_000;
    expect((await run(undo, { batch: BATCH, execute: true, clock: later })).result).toEqual({ executed: true, installs: 1, diagrams: 12 });
    expect(await allRows(db)).toEqual({ ...before, ConnectSiteProof: [{ ...row, revokedAt: new Date(NOW + 60_000).toISOString() }] });
    expect((await run(check)).result).toEqual({ ok: true, installs: [] });
  });

  it('takes back one batch, or one installation of it, and no other batch', async () => {
    const plan = await planned();
    plan.fills.push({ appId: 8, cloudId: B, diagrams: 1, proof: 'license' });
    await run(fill, { plan, appIds: [7], execute: true });
    const second = NOW + 3_600_000;
    expect((await run(fill, { plan, execute: true, clock: () => second })).result).toMatchObject({ installs: 1, diagrams: 1 });
    await expect(run(undo, { execute: true })).rejects.toThrow('--batch');
    expect((await run(undo, { batch: BATCH, appId: 8, execute: true })).result.installs).toBe(0);
    expect((await run(undo, { batch: new Date(second).toISOString(), execute: true })).result.installs).toBe(1);
    expect((await proofs()).map(({ appId, revokedAt }) => [appId, revokedAt === null])).toEqual([[7, true], [8, false]]);
  });

  it('does not prove a revoked installation again for the same site, unless it is named for that', async () => {
    const plan = await planned();
    await run(fill, { plan, execute: true });
    await run(undo, { batch: BATCH, execute: true });
    const clock = () => NOW + 60_000;
    const before = await proofs();
    for (const appIds of [undefined, [7]]) {
      expect((await run(fill, { plan, appIds, execute: true, clock })).result).toMatchObject({ installs: 0, diagrams: 0, revokedBefore: [7] });
    }
    expect(await proofs()).toEqual(before);
    expect((await run(fill, { plan, proveAgain: [7], execute: true, clock })).result).toMatchObject({ installs: 1, revokedBefore: [] });
    expect((await proofs()).map(({ revokedAt }) => revokedAt === null)).toEqual([false, true]);
    await expect(run(fill, { plan, proveAgain: [9], execute: true, clock })).rejects.toThrow('not in the plan');
  });

  it('writes only the installations that are named, and refuses one that is not in the plan', async () => {
    const plan = await planned();
    plan.fills.push({ appId: 8, cloudId: B, diagrams: 1, proof: 'license' });
    expect((await run(fill, { plan, appIds: [8] })).result).toEqual({ executed: false, installs: 1, diagrams: 1 });
    await run(fill, { plan, appIds: [8], execute: true });
    expect((await proofs()).map(({ appId, cloudId }) => [appId, cloudId])).toEqual([[8, B]]);
    await expect(run(fill, { plan, appIds: [8, 9], execute: true })).rejects.toThrow('not in the plan');
  });

  it('stops before the installation that goes over the limit, and continues in the next run', async () => {
    const plan = await planned();
    plan.fills.push({ appId: 8, cloudId: B, diagrams: 1, proof: 'license' });
    expect((await run(fill, { plan, execute: true, maxDiagrams: 12 })).result).toMatchObject({ installs: 1, diagrams: 12, stopped: 'The limit of 12 diagrams is reached.' });
    expect((await run(fill, { plan, execute: true })).result).toMatchObject({ installs: 1, diagrams: 1 });
    expect(await proofs()).toHaveLength(2);
  });

  it.each([
    ...['collectedAt', 'licencesAt', 'installListsAt'].flatMap((source) => [
      [`${source} of the plan is older than a day`, async (plan) => { plan[source] = '2026-12-26T00:00:00.000Z'; }, `${source} is 2026-12-26`],
      [`${source} of the plan is missing`, async (plan) => { delete plan[source]; }, `${source} is missing`],
      [`${source} of the plan is in the future`, async (plan) => { plan[source] = '2027-01-01T00:00:00.000Z'; }, `${source} is 2027-01-01`],
    ]),
    ['the installation has another number of diagrams', async () => { await insert(db, 'CustomContent', diagram('900', 7)[1]).run(); }, 'has 13 diagrams, the plan 12'],
    ['a row of the installation has another site', async () => { await db.prepare("UPDATE CustomContent SET cloudId = ? WHERE contentId = '105'").bind(B).run(); }, 'has 11 diagrams, the plan 12'],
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

  describe('a new plan reviews each valid proof', () => {
    const DAY = 86_400_000;
    const secondSite = () => insert(db, 'AtlassianInstance', { cloudId: B, clientDomain: 'example-a.atlassian.net', seed: 2 }).run();
    const reviewed = async () => (await proofs()).map(({ appId, reviewedAt }) => [appId, reviewedAt]);
    const later = (days) => ({ clock: () => NOW + days * DAY });

    it('and moves its review date', async () => {
      await run(fill, { plan: await planned(), execute: true });
      const plan = await planned(later(2));
      expect((await run(review, { plan, ...later(2) })).result).toEqual({ executed: false, reviewed: 1, contradicted: [] });
      expect(await reviewed()).toEqual([[7, BATCH]]);
      expect((await run(review, { plan, execute: true, ...later(2) })).result).toEqual({ executed: true, reviewed: 1, contradicted: [] });
      expect(await reviewed()).toEqual([[7, new Date(NOW + 2 * DAY).toISOString()]]);
    });

    it.each([
      ['a second site for the domain', 'two-sites', secondSite],
      ['a view at another site', 'viewed-at-other-site', () => insert(db, ...view(B, '105')).run()],
      ['another site', 'another site', async () => {}, (plan) => { plan.fills[0].cloudId = B; }],
      ['more diagrams', 'more diagrams', () => insert(db, 'CustomContent', diagram('900', 7)[1]).run()],
    ])('and stops when the plan has %s: nothing is recorded, and the proof has no review', async (_name, reason, change, changePlan = () => {}) => {
      await run(fill, { plan: await planned(), execute: true });
      await change();
      const plan = await planned(later(1));
      changePlan(plan);
      plan.fills.push({ appId: 8, cloudId: B, diagrams: 1, proof: 'license' });
      expect((await run(review, { plan, ...later(1) })).result).toMatchObject({ reviewed: 0, contradicted: [{ appId: 7, batch: BATCH }] });
      await expect(run(fill, { plan, appIds: [8], execute: true, ...later(1) })).rejects.toThrow(reason);
      expect(await reviewed()).toEqual([[7, null]]);
      expect((await run(check, later(1))).result.ok).toBe(false);
    });

    it('and a later plan that proves it again gives the review back', async () => {
      await run(fill, { plan: await planned(), execute: true });
      const damaged = await planned();
      damaged.fills = [];
      await expect(run(review, { plan: damaged, execute: true })).rejects.toThrow('not in the plan');
      await run(review, { plan: await planned(), execute: true });
      expect(await reviewed()).toEqual([[7, BATCH]]);
    });

    it.each(['collectedAt', 'licencesAt', 'installListsAt'])('with the time of its oldest source: %s', async (oldest) => {
      const early = new Date(NOW - 3_600_000).toISOString();
      await run(fill, { plan: await planned({ times: { [oldest]: early } }), execute: true });
      expect(await proofs()).toMatchObject([{ evidenceAt: early, reviewedAt: early }]);
      await run(review, { plan: await planned(), execute: true });
      expect(await reviewed()).toEqual([[7, BATCH]]);
      await run(review, { plan: await planned({ times: { [oldest]: early } }), execute: true });
      expect(await reviewed()).toEqual([[7, early]]);
    });

    it('but an installation whose diagrams are all deleted neither stops it nor gets a new date', async () => {
      const plan = await planned();
      plan.fills.push({ appId: 8, cloudId: B, diagrams: 1, proof: 'license' });
      await run(fill, { plan, execute: true });
      await db.prepare('DELETE FROM CustomContent WHERE appId = 7').bind().run();
      await db.prepare('DELETE FROM DiagramAudience').bind().run();
      const next = await planned(later(1));
      next.held = [];
      next.fills.push({ appId: 8, cloudId: B, diagrams: 1, proof: 'license' });
      expect((await run(review, { plan: next, execute: true, ...later(1) })).result).toEqual({ executed: true, reviewed: 1, contradicted: [] });
      expect(await reviewed()).toEqual([[7, BATCH], [8, new Date(NOW + DAY).toISOString()]]);
      expect((await run(check, later(1))).result).toMatchObject({ ok: true, installs: [{ appId: 7, expected: 12, empty: 0, filled: 0 }, { appId: 8 }] });
    });

    it('but an installation that is no longer on record stops it', async () => {
      await run(fill, { plan: await planned(), execute: true });
      await db.prepare('DELETE FROM AppInstance WHERE appId = 7').bind().run();
      await expect(run(review, { plan: await planned(), execute: true })).rejects.toThrow('not in the plan');
    });

    it('but not from evidence that is older than a day', async () => {
      await expect(run(review, { plan: await planned(), execute: true, ...later(2) })).rejects.toThrow('evidence of the last day');
    });
  });

  it('stops after the first statement that is too heavy, with a pause between statements', async () => {
    const watched = measured(db, (n) => (n === 2 ? { duration: 60_000 } : {}));
    const waits = [];
    await expect(run(fill, { plan: await planned(), execute: true, sleep: async (ms) => { waits.push(ms); } }, watched)).rejects.toThrow('ms');
    expect(watched.calls).toHaveLength(2);
    expect(waits).toEqual([2000]);
  });

  it.each([['empty', null], ['still the site from the first trial', A]])('the check finds a view at another site and a changed number of diagrams, when the cloudId is %s', async (_name, cloudId) => {
    await run(fill, { plan: await planned(), execute: true });
    await db.prepare('UPDATE CustomContent SET cloudId = ?1 WHERE appId = 7').bind(cloudId).run();
    await insert(db, ...view(B, '105')).run();
    await insert(db, 'CustomContent', diagram('900', 7)[1]).run();
    expect((await run(check)).result).toMatchObject({ ok: false, installs: [{ appId: 7, [cloudId ? 'filled' : 'empty']: cloudId ? 12 : 13, viewedElsewhere: 1 }] });
  });
});

describe('the first trial wrote CustomContent.cloudId', () => {
  const lines = [{ event: 'started', appId: 7, cloudId: A, diagrams: 12 }, { event: 'filled', appId: 7, rows: 12 }];
  const trial = () => db.prepare('UPDATE CustomContent SET cloudId = ?1 WHERE appId = 7').bind(A).run();
  const prove = async (options) => run(fill, { plan: await planned({ trial: lines }), execute: true, ...options });

  it('its installations get a proof first; then their rows are saved in a file and become empty again, in batches', async () => {
    const before = await allRows(db);
    await trial();
    expect((await planned()).fills).toEqual([]);
    expect((await prove()).result).toMatchObject({ installs: 1, diagrams: 12 });
    const dry = await run(clearColumn, { lines });
    expect(dry.result).toEqual({ executed: false, installs: [{ appId: 7, expected: 12, filled: 12, empty: 0 }] });
    expect(writes(dry)).toEqual([]);

    const events = [];
    const backup = (line) => events.push(['backup', line]);
    const record = ({ event, rows }) => events.push([event, rows]);
    expect((await run(clearColumn, { lines, backup, record, execute: true })).result).toEqual({ executed: true, installs: [{ appId: 7, expected: 12, filled: 0, empty: 12 }] });
    expect(events).toEqual([
      ['backup', { at: BATCH, appId: 7, cloudId: A, contentIds: Array.from({ length: 12 }, (_, i) => `${100 + i}`) }],
      ['cleared', 5], ['cleared', 5], ['cleared', 2],
    ]);
    expect({ ...await allRows(db), ConnectSiteProof: [] }).toEqual(before);
    expect((await run(check)).result).toMatchObject({ ok: true, installs: [{ appId: 7, empty: 12, filled: 0 }] });
  });

  it('an installation that the trial started twice is converted like all others', async () => {
    const twice = [lines[0], lines[1], lines[0]];
    await trial();
    const plan = await planned({ trial: twice });
    expect(plan.fills).toMatchObject([{ appId: 7, diagrams: 12 }]);
    await run(fill, { plan, execute: true });
    const saved = [];
    const { result } = await run(clearColumn, { lines: twice, backup: (line) => saved.push(line), execute: true });
    expect(result.installs).toEqual([{ appId: 7, expected: 12, filled: 0, empty: 12 }]);
    expect(saved).toHaveLength(1);
  });

  it('two sites for one installation in the record stay two, so nothing is cleared', async () => {
    await trial();
    await prove();
    await expect(run(clearColumn, { lines: [...lines, { ...lines[0], cloudId: B }], execute: true })).rejects.toThrow('Installation 7');
  });

  it.each([
    ['has a proof with a review date in the future', async () => { await prove(); await db.prepare('UPDATE ConnectSiteProof SET reviewedAt = ?1').bind('2030-01-01T00:00:00.000Z').run(); }],
    ['has no proof', async () => {}],
    ['has a revoked proof', async () => { await prove(); await run(undo, { batch: BATCH, execute: true }); }],
    ['has a proof that the last plan contradicts', async () => { await prove(); await db.prepare('UPDATE ConnectSiteProof SET reviewedAt = NULL').bind().run(); }],
    ['has a proof without a review in the last day', async () => { await prove(); await db.prepare('UPDATE ConnectSiteProof SET reviewedAt = ?1').bind('2026-12-26T00:00:00.000Z').run(); }],
    ['has a proof of an older rule', async () => { await prove(); await db.prepare("UPDATE ConnectSiteProof SET rule = 'connect-1'").bind().run(); }],
    ['has a proof for another site', async () => { await prove(); await db.prepare('UPDATE ConnectSiteProof SET cloudId = ?1').bind(B).run(); }],
  ])('clears nothing when one of them %s', async (_name, change) => {
    await trial();
    await change();
    const before = await allRows(db);
    const saved = [];
    await expect(run(clearColumn, { lines, backup: (line) => saved.push(line), execute: true })).rejects.toThrow('Installation 7');
    expect(await allRows(db)).toEqual(before);
    expect(saved).toEqual([]);
  });

  it('clears nothing when the values cannot be saved', async () => {
    await trial();
    await prove();
    const before = await allRows(db);
    await expect(run(clearColumn, { lines, backup: () => { throw new Error('disk full'); }, execute: true })).rejects.toThrow('disk full');
    expect(await allRows(db)).toEqual(before);
  });

  it('continues after an interruption, and clears no row that a save wrote, also when a whole batch of them comes first', async () => {
    await trial();
    await prove();
    await db.prepare("UPDATE CustomContent SET savedCloudId = ?1 WHERE contentId < '106' AND appId = 7").bind(A).run();
    const watched = measured(db, (n) => (n === 4 ? { duration: 60_000 } : {}));
    await expect(run(clearColumn, { lines, execute: true }, watched)).rejects.toThrow('ms');
    expect((await run(clearColumn, { lines, execute: true })).result.installs).toEqual([{ appId: 7, expected: 12, filled: 6, empty: 6 }]);
  });
});

it('finds all rows through an index; only the small proof table is read completely', async () => {
  const watched = measured(db);
  await run(fill, { plan: await planned(), execute: true }, watched);
  await run(review, { plan: await planned(), execute: true }, watched);
  await run(check, {}, watched);
  await run(clearColumn, { lines: [{ event: 'started', appId: 7, cloudId: A, diagrams: 12 }], execute: true }, watched);
  await run(undo, { batch: BATCH, execute: true }, watched);
  for (const sql of new Set(watched.calls)) {
    const parameters = Math.max(0, ...[...sql.matchAll(/\?(\d)/g)].map(([, n]) => Number(n)));
    const { results } = await db.prepare(`EXPLAIN QUERY PLAN ${sql}`).bind(...Array(parameters).fill(1)).all();
    expect(results.map(({ detail }) => detail).filter((detail) => /\bSCAN (?!CONSTANT ROW|s$|json_each VIRTUAL TABLE|ConnectSiteProof)/.test(detail)), sql).toEqual([]);
  }
});

it('works on a local D1, with the figures that D1 itself returns', async () => {
  const { env, dispose } = await openLocal();
  try {
    await seed(env.DB);
    const before = await allRows(env.DB);
    const lines = [{ event: 'started', appId: 7, cloudId: A, diagrams: 12 }];
    await env.DB.prepare('UPDATE CustomContent SET cloudId = ?1 WHERE appId = 7').bind(A).run();
    const plan = makePlan({ ...await collect(env.DB, { ...quick, trial: lines }), licencesAt: BATCH, installListsAt: BATCH }, [licence(A, { addonKey: LITE })]);
    const options = { db: env.DB, record: () => {}, backup: () => {}, maxDiagrams: 1000, execute: true, ...quick };
    expect(await fill({ ...options, plan })).toMatchObject({ executed: true, installs: 1, diagrams: 12 });
    expect(await review({ ...options, plan })).toMatchObject({ reviewed: 1 });
    await clearColumn({ ...options, batchSize: 5, lines });
    expect((await check(options)).ok).toBe(true);
    expect((await undo({ ...options, batch: BATCH })).installs).toBe(1);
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

describe('the plan command', () => {
  let home;
  let files;
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'connect-plan-'));
    files = { folder: join(home, '.local/share/zenuml/connect-diagram-sites'), lists: join(home, '.claude/cache/forge-installs'), licences: join(home, 'licences.json') };
    for (const folder of [files.folder, files.lists]) mkdirSync(folder, { recursive: true });
    writeFileSync(join(files.folder, 'evidence.json'), JSON.stringify(evidence()));
    writeFileSync(files.licences, JSON.stringify([licence()]));
    const { products } = JSON.parse(readFileSync(join(import.meta.dirname, '../../.claude/skills/customer-data/products.json'), 'utf8'));
    products.filter((product) => product.conf_app).forEach(({ key, forge_app_id: app_id }, i) => {
      const list = (hour, more) => writeFileSync(join(files.lists, `${key}-${hour}.json`), JSON.stringify({ app_id, product: key, queried_at: `2026-12-28T0${hour}:00:00Z`, read_status: 'ok', total_count: 1, rows: [{ id: `installation-${key}`, environment: 'production', site: 'example.atlassian.net' }], ...more }));
      list(1);
      // The first product has no complete list from 02:00.
      list(2, i === 0 ? { total_count: 5 } : {});
    });
    return () => rmSync(home, { recursive: true, force: true });
  });
  const plan = (savedAt) => {
    utimesSync(files.licences, new Date(savedAt), new Date(savedAt));
    execFileSync(process.execPath, [join(import.meta.dirname, 'cli.mjs'), 'plan', '--licenses', files.licences], { encoding: 'utf8', stdio: 'pipe', env: { PATH: process.env.PATH, HOME: home } });
    return JSON.parse(readFileSync(join(files.folder, 'plan.json'), 'utf8'));
  };

  it('saves when the licence export was saved, and the oldest of the last complete install lists', () => {
    expect(plan('2026-12-28T02:30:00.000Z')).toMatchObject({ collectedAt: BATCH, licencesAt: '2026-12-28T02:30:00.000Z', installListsAt: '2026-12-28T01:00:00.000Z' });
  });

  it('refuses a licence export that is older than the one of the last plan', () => {
    plan('2026-12-28T02:30:00.000Z');
    expect(() => plan('2026-12-28T02:29:00.000Z')).toThrow('older than');
    expect(plan('2026-12-28T02:30:00.000Z').licencesAt).toBe('2026-12-28T02:30:00.000Z');
  });

  it('has no time for the install lists when a product has no complete list', () => {
    rmSync(files.lists, { recursive: true });
    mkdirSync(files.lists);
    expect(plan('2026-12-28T02:30:00.000Z').installListsAt).toBeNull();
  });
});
