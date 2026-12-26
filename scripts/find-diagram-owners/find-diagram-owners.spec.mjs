// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  connectApp, createDatabase, diagram, domainOf, FULL, generate, insertAll, LITE, oldDomainOf, pageOf, random, shuffled, site, viewed,
} from './fixture.mjs';
import { comparePlans, makePlan, normalizeDomain } from './plan.mjs';
import { openReadOnly, QUERIES, readInput } from './queries.mjs';

const folder = mkdtempSync(join(tmpdir(), 'find-diagram-owners-'));
afterAll(() => rmSync(folder, { recursive: true }));

const planOf = (db, pageSize) => makePlan(readInput(db, pageSize));
const plan = (...rows) => planOf(createDatabase(':memory:', rows));
const only = (...rows) => {
  const { results } = plan(...rows);
  expect(results).toHaveLength(1);
  return results[0];
};
const text = (value) => JSON.stringify(value, null, 2);
const P = { pageId: '900' };
const AFTER = '2026-10-01T00:00:00.000Z';

describe('one owner', () => {
  it('needs the content ID and the page to name the same site, and shows both', () => {
    expect(only(diagram('100', LITE, P), viewed(1, '100'), pageOf(1, '900'))).toEqual({
      contentId: '100', appId: LITE, result: 'owner', owner: site(1), candidates: [site(1)], reason: expect.any(String),
      evidence: [
        { field: 'content', value: '100', source: 'DiagramAudience', cloudId: site(1) },
        { field: 'page', value: '900', source: 'title_draft', cloudId: site(1) },
      ],
    });
  });

  it('needs the domain and the page for a Connect diagram', () => {
    expect(only(diagram('100', 7, P), connectApp(7, 'example-a'), domainOf(1, 'example-a.atlassian.net'), pageOf(1, '900', 'PreparedDiagram')))
      .toMatchObject({ result: 'owner', owner: site(1), evidence: [{ field: 'domain', value: 'example-a.atlassian.net' }, { field: 'page', source: 'PreparedDiagram' }] });
  });

  it('stays one owner with duplicate evidence', () => {
    const found = only(diagram('100', LITE, P), viewed(1, '100'), viewed(1, '100', LITE, { accountId: 'viewer-2' }),
      pageOf(1, '900'), ['title_draft', { cloud_id: site(1), forge_app_id: FULL, page_id: '900' }], pageOf(1, '900', 'PreparedDiagram'));
    expect(found).toMatchObject({ result: 'owner', owner: site(1), candidates: [site(1)] });
    expect(found.evidence).toHaveLength(3);
  });
});

describe('conflict', () => {
  const conflict = { result: 'conflict', owner: null, candidates: [site(1), site(2)] };

  it('when two sites have the content ID, even if the page agrees with one', () => {
    expect(only(diagram('100', LITE, P), viewed(2, '100'), viewed(1, '100'), pageOf(1, '900'))).toMatchObject(conflict);
  });
  it('when two sites have the domain', () => {
    expect(only(diagram('100', 7, P), connectApp(7, 'example-a'), domainOf(1, 'example-a.atlassian.net'), domainOf(2, 'example-a.atlassian.net'), pageOf(1, '900'))).toMatchObject(conflict);
  });
  it('when the content ID and the page name different sites', () => {
    expect(only(diagram('100', LITE, P), viewed(1, '100'), pageOf(2, '900'))).toMatchObject(conflict);
  });
  it('when the domain and the page name different sites', () => {
    expect(only(diagram('100', 7, P), connectApp(7, 'example-a'), domainOf(1, 'example-a'), pageOf(2, '900'))).toMatchObject(conflict);
  });
  it('when two sites have the page', () => {
    expect(only(diagram('100', LITE, P), viewed(1, '100'), pageOf(1, '900'), pageOf(2, '900', 'PreparedDiagram'))).toMatchObject(conflict);
  });
});

describe('not enough evidence', () => {
  const missing = { result: 'not-enough-evidence', owner: null, candidates: [site(1)] };

  it('for a single match on the content ID', () => {
    expect(only(diagram('100', LITE, P), viewed(1, '100'))).toMatchObject(missing);
    expect(only(diagram('100', LITE), viewed(1, '100'), pageOf(1, '900'))).toMatchObject(missing);
  });
  it('for a single match on the domain', () => {
    expect(only(diagram('100', 7, P), connectApp(7, 'example-a'), domainOf(1, 'example-a.atlassian.net'))).toMatchObject(missing);
  });
  it('for the page alone', () => {
    expect(only(diagram('100', LITE, P), pageOf(1, '900'))).toMatchObject(missing);
  });
});

describe('a filled diagram on the same page', () => {
  const neighbour = (createdAt) => diagram('101', FULL, { ...P, cloudId: site(1), createdAt });

  it('is evidence for the page only when it is newer than the backfill of migration 0023', () => {
    expect(only(diagram('100', LITE, P), viewed(1, '100'), neighbour(AFTER))).toMatchObject({ result: 'owner', owner: site(1) });
    for (const createdAt of ['2026-08-01T00:00:00.000Z', '2026-08-28T13:00:00.000Z', '', 'damaged']) {
      expect(only(diagram('100', LITE, P), viewed(1, '100'), neighbour(createdAt))).toMatchObject({ result: 'not-enough-evidence', owner: null });
    }
  });
  it('counts once, however many there are on the page', () => {
    const { evidence } = plan(diagram('100', LITE, P), viewed(1, '100'), neighbour(AFTER), diagram('102', LITE, { ...P, cloudId: site(1), createdAt: AFTER })).results[0];
    expect(evidence.map(({ source }) => source)).toEqual(['DiagramAudience', 'CustomContent']);
  });
  it('is no evidence when the time of the backfill is unknown', () => {
    const db = createDatabase(':memory:', [diagram('100', LITE, P), viewed(1, '100'), neighbour(AFTER)]);
    expect(planOf(db).results[0].result).toBe('owner');
    db.exec('DELETE FROM d1_migrations');
    expect(planOf(db).results[0].result).toBe('not-enough-evidence');
  });
});

describe('not found or invalid, with the reason', () => {
  it.each([
    ['nothing names a site', 'not-found', [diagram('100', LITE, P)]],
    ['no AppInstance', 'not-found', [diagram('100', 7, P)]],
    ['no site has the domain', 'not-found', [diagram('100', 7, P), connectApp(7, 'example-a')]],
    ['no content ID', 'invalid', [diagram(null, LITE, P)]],
    ['empty content ID', 'invalid', [diagram('', LITE, P)]],
    ['content ID "undefined"', 'invalid', [diagram('undefined', LITE, P), viewed(1, 'undefined'), pageOf(1, '900')]],
    ['damaged app ID', 'invalid', [diagram('100', 'undefined', P), viewed(1, '100', 'undefined'), pageOf(1, '900')]],
    ['damaged page ID', 'invalid', [diagram('100', LITE, { pageId: 'null' }), viewed(1, '100'), pageOf(1, 'null')]],
    ['empty domain', 'invalid', [diagram('100', 7, P), connectApp(7, ''), domainOf(1, '')]],
    ['domain on record without a cloudId', 'invalid', [diagram('100', 7, P), connectApp(7, 'example-a'), domainOf(1, 'example-a'), ['ForgeInstallation', { installationId: 'x', cloudId: null, clientDomain: 'example-a' }], pageOf(1, '900')]],
    ['damaged cloudId in the evidence', 'invalid', [diagram('100', LITE, P), viewed(1, '100'), pageOf(1, '900'), ['title_draft', { cloud_id: 'undefined', page_id: '900' }]]],
  ])('%s', (_name, result, rows) => {
    const found = only(...rows);
    expect(found).toMatchObject({ result, owner: null });
    expect(found.reason).not.toBe('');
  });

  it('keeps two rows without a content ID apart from the total check', () => {
    expect(plan(diagram(null, LITE), diagram(null, LITE), diagram('100', LITE)).totals).toMatchObject({ input: 3, withoutCloudId: 3, invalid: 2, 'not-found': 1 });
  });
});

describe('a row that has a cloudId', () => {
  it('is never proposed; evidence that names another site is listed apart', () => {
    const { results, existing, totals } = plan(
      diagram('100', LITE, { ...P, cloudId: site(1) }), viewed(1, '100'), pageOf(1, '900'),
      diagram('200', LITE, { pageId: '901', cloudId: site(1) }), viewed(2, '200'), pageOf(2, '901'),
      diagram('300', LITE, { cloudId: 'damaged' }),
    );
    expect(results).toEqual([]);
    expect(totals).toMatchObject({ input: 3, untouched: 3, withoutCloudId: 0 });
    expect(existing).toMatchObject([
      { contentId: '200', cloudId: site(1), finding: 'evidence-disagrees', candidates: [site(2)] },
      { contentId: '300', cloudId: 'damaged', finding: 'cloudId-damaged' },
    ]);
  });
  it('is listed as unproven when migration 0023 may have filled it from the content ID alone', () => {
    const { existing } = plan(diagram('100', LITE, { ...P, cloudId: site(1) }), viewed(1, '100'), diagram('101', LITE, { pageId: '902', cloudId: site(1), createdAt: AFTER }), viewed(1, '101'));
    expect(existing).toMatchObject([{ contentId: '100', finding: 'backfill-unproven', cloudId: site(1) }]);
  });
});

describe('rows with the same content ID', () => {
  it('never mix between two Forge apps', () => {
    const { results } = plan(diagram('100', LITE, P), diagram('100', FULL, { pageId: '901' }), viewed(1, '100'), viewed(2, '100', FULL), pageOf(1, '900'), pageOf(2, '901'));
    expect(results.map(({ appId, owner }) => [appId, owner])).toEqual([[LITE, site(1)], [FULL, site(2)]]);
  });
  it('never mix between two Connect sites, or between Connect and Forge', () => {
    const { results } = plan(diagram('100', 7, P), diagram('100', 8, { pageId: '901' }), diagram('100', LITE, { pageId: '902' }), viewed(3, '100'),
      connectApp(7, 'example-a'), connectApp(8, 'example-b'), domainOf(1, 'example-a'), domainOf(2, 'example-b'), pageOf(1, '900'), pageOf(2, '901'));
    expect(results.map(({ appId, result, candidates }) => [appId, result, candidates])).toEqual([
      [LITE, 'not-enough-evidence', [site(3)]], [7, 'owner', [site(1)]], [8, 'owner', [site(2)]],
    ]);
  });
});

describe('domains', () => {
  it.each([
    ['example-a', 'example-a.atlassian.net'],
    ['Example-A.Atlassian.NET', 'example-a.atlassian.net'],
    ['example-a.atlassian.net.', 'example-a.atlassian.net'],
    ['Wiki.Example-A.example.', 'wiki.example-a.example'],
    ['', null], [null, null], ['.', null], ['example-a..example', null], ['https://example-a.atlassian.net', null], [' example-a', null], ['example_a', null],
  ])('%j is read as %j', (given, expected) => expect([normalizeDomain(given)]).toEqual([expected]));

  it('do not match a longer name', () => {
    expect(only(diagram('100', 7), connectApp(7, 'example-a'), domainOf(1, 'example-a-too.atlassian.net'), domainOf(2, 'example-a.example'))).toMatchObject({ result: 'not-found' });
  });
  it('of a renamed site still need the page', () => {
    const renamed = [diagram('100', 7, P), connectApp(7, 'example-a'), domainOf(1, 'example-new.atlassian.net'), oldDomainOf(1, 'example-a')];
    expect(only(...renamed)).toMatchObject({ result: 'not-enough-evidence', candidates: [site(1)] });
    expect(only(...renamed, pageOf(1, '900'))).toMatchObject({ result: 'owner', owner: site(1) });
  });
  it('that another site took over are a conflict when both are on record', () => {
    expect(only(diagram('100', 7, P), connectApp(7, 'example-a'), oldDomainOf(1, 'example-a'), domainOf(2, 'EXAMPLE-A.atlassian.net.'), pageOf(2, '900')))
      .toMatchObject({ result: 'conflict', candidates: [site(1), site(2)] });
  });
});

describe('the whole synthetic set', () => {
  const { rows, key } = generate(538);
  const db = createDatabase(':memory:', rows);
  const first = planOf(db);

  it('has a result for each row without a cloudId, and totals that add up', () => {
    const { input, untouched, withoutCloudId, ...byResult } = first.totals;
    expect(input).toBe(key.size);
    expect(untouched + withoutCloudId).toBe(input);
    expect(Object.values(byResult).reduce((sum, n) => sum + n, 0)).toBe(withoutCloudId);
    expect(first.results).toHaveLength(withoutCloudId);
    expect(new Set(first.results.map(({ contentId, appId }) => `${contentId}/${appId}`)).size).toBe(withoutCloudId);
  });

  it.each([538, ...Array.from({ length: 20 }, (_, i) => i + 1)])('has no wrong owner and only expected results, seed %i', (seed) => {
    const set = generate(seed);
    const { results } = planOf(createDatabase(':memory:', set.rows));
    const answer = ({ contentId, appId }) => set.key.get(`${contentId}/${appId}`);
    expect(results.filter((row) => row.owner !== null && row.owner !== answer(row).owner)).toEqual([]);
    expect(results.filter((row) => row.result !== answer(row).result)).toEqual([]);
    expect(results.filter(({ owner }) => owner !== null).length).toBeGreaterThan(50);
  });

  it('gives the same bytes for a second run, any row order and any page size', () => {
    expect(first.results.length).toBeGreaterThan(100);
    expect(text(planOf(db))).toBe(text(first));
    for (const seed of [1, 2, 3]) expect(text(planOf(createDatabase(':memory:', shuffled(rows, random(seed))), 7 * seed))).toBe(text(first));
    const input = readInput(db);
    for (const name of ['diagrams', 'audience', 'appInstances', 'domains', 'pages']) input[name] = shuffled(input[name], random(4));
    expect(text(makePlan(input))).toBe(text(first));
  });

  it('proposes nothing new after the proposals are applied to a throwaway copy, and changes no other row', () => {
    const copy = createDatabase(':memory:', rows);
    const all = () => copy.prepare('SELECT * FROM CustomContent ORDER BY contentId, appId').all();
    const before = all();
    const proposals = new Map(first.results.filter(({ owner }) => owner).map((row) => [`${row.contentId}/${row.appId}`, row]));
    expect(proposals.size).toBeGreaterThan(50);
    for (const { contentId, appId, owner } of proposals.values()) {
      copy.prepare('UPDATE CustomContent SET cloudId = ? WHERE contentId = ? AND appId = ? AND cloudId IS NULL').run(owner, contentId, appId);
    }
    expect(all()).toEqual(before.map((row) => ({ ...row, cloudId: proposals.get(`${row.contentId}/${row.appId}`)?.owner ?? row.cloudId })));
    const again = planOf(copy);
    expect(again.results).toEqual(first.results.filter(({ owner }) => !owner));
    expect(again.totals.owner).toBe(0);
  });

  it('proposes nothing new after an applied row that is newer than the backfill', () => {
    const copy = createDatabase(':memory:', [
      diagram('100', LITE, { ...P, createdAt: AFTER }), viewed(1, '100'), pageOf(1, '900'), diagram('101', LITE, { pageId: '901', createdAt: AFTER }), viewed(1, '101'),
    ]);
    expect(planOf(copy).totals.owner).toBe(1);
    copy.prepare('UPDATE CustomContent SET cloudId = ? WHERE contentId = ?').run(site(1), '100');
    expect(planOf(copy).totals.owner).toBe(0);
  });
});

describe('a change of the evidence between two runs', () => {
  it('changes the result and says why', () => {
    const db = createDatabase(':memory:', [diagram('100', LITE, P), viewed(1, '100'), pageOf(1, '900'), diagram('200', LITE)]);
    const before = planOf(db);
    insertAll(db, [viewed(2, '100')]);
    const after = planOf(db);
    expect(after.results[0]).toMatchObject({ result: 'conflict', owner: null });
    expect(comparePlans(before, after)).toEqual([{
      contentId: '100', appId: LITE, before: { result: 'owner', owner: site(1) }, after: { result: 'conflict', owner: null }, reason: after.results[0].reason,
      added: [{ field: 'content', value: '100', source: 'DiagramAudience', cloudId: site(2) }], removed: [],
    }]);
    expect(comparePlans(after, after)).toEqual([]);
  });
});

describe('the planner only reads', () => {
  const file = join(folder, 'synthetic.sqlite');
  const { rows, key } = generate(538);
  createDatabase(file, rows).close();

  it('opens the database read-only, so a write is refused', () => {
    const db = openReadOnly(file);
    expect(planOf(db).totals.input).toBe(key.size);
    for (const sql of ["UPDATE CustomContent SET cloudId = 'x'", 'DELETE FROM CustomContent', 'DROP TABLE CustomContent', 'CREATE TABLE x (y)']) {
      expect(() => db.exec(sql)).toThrow('attempt to write a readonly database');
    }
    db.close();
  });

  it('runs only the listed statements: SELECT, never the body, never a scan of CustomContent rows', () => {
    const db = openReadOnly(file);
    const seen = new Set();
    const total = planOf({ prepare: (sql) => { seen.add(sql); return db.prepare(sql); } }).totals.input;
    expect(total).toBe(key.size);
    expect([...seen].toSorted()).toEqual(Object.values(QUERIES).toSorted());
    for (const sql of seen) {
      expect(sql).toMatch(/^SELECT /);
      expect(sql).not.toMatch(/\bbody\b|\*(?!\) AS total)|\b(INSERT|UPDATE|DELETE|REPLACE|CREATE|DROP|ALTER|PRAGMA|ATTACH)\b/i);
      const steps = db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all().map(({ detail }) => detail);
      expect(steps.filter((step) => /^SCAN CustomContent(?! USING COVERING INDEX)/.test(step))).toEqual([]);
    }
    db.close();
  });

  it('gives the same plan from the command line, in a process that can read only its three modules and the database', () => {
    const keyFile = join(folder, 'answer-key.json');
    writeFileSync(keyFile, JSON.stringify([...key]));
    const modules = ['cli.mjs', 'plan.mjs', 'queries.mjs'].map((name) => join(import.meta.dirname, name));
    const run = (...args) => execFileSync(process.execPath, ['--permission', ...[...modules, file].map((path) => `--allow-fs-read=${path}`), '--no-warnings', ...args], { encoding: 'utf8', stdio: 'pipe' });
    const bytes = readFileSync(file);
    const output = run(modules[0], file);
    expect(output).toBe(`${text(planOf(openReadOnly(file)))}\n`);
    expect(run(modules[0], file)).toBe(output);
    expect(readFileSync(file).equals(bytes)).toBe(true);
    expect(() => run('-e', `require('node:fs').readFileSync(${JSON.stringify(keyFile)})`)).toThrow('ERR_ACCESS_DENIED');
  });
});

describe('known limit', () => {
  it('names the wrong site when that site has both the same content ID and the same page ID and the true site left no evidence', () => {
    // The true owner is site 1. Nothing in the database can show it; the report lists this as an open risk.
    expect(only(diagram('100', LITE, P), viewed(2, '100'), pageOf(2, '900'))).toMatchObject({ result: 'owner', owner: site(2) });
  });
});
