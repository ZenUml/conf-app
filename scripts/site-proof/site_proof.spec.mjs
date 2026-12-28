// @vitest-environment node
/** The statements return only rows whose site is proven, and count the others. Synthetic data. */
import { execFileSync, spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { onRequest } from '../../functions/forge-custom-content';
import { getCustomContentFromConfluenceForForge } from '../../functions/utils/confluenceUtils';
import { saveWithOldRelease } from './old-writer.mjs';

vi.mock('../../functions/utils/confluenceUtils', () => ({ getCustomContentFromConfluenceForForge: vi.fn() }));

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');
const ROOT = join(import.meta.dirname, '../..');
const MIGRATIONS = join(ROOT, 'functions/migrations');
const BACKFILL = readFileSync(join(MIGRATIONS, '0023_backfill_custom_content_cloud_id.sql'), 'utf8');
const A = '00000000-0000-4000-8000-00000000000a';
const B = '00000000-0000-4000-8000-00000000000b';
const APP = '11111111-0000-4000-8000-000000000001';
const MADE = { [A]: '2026-10-05T08:00:00.123Z', [B]: '2026-10-07T09:30:00.456Z' };
const OLD = '2026-05-01T00:00:00.789Z';

/** Runs the command that the skill tells the operator to run, and returns the statement it prints. */
function commandOf(skill, query) {
  const text = readFileSync(join(ROOT, '.claude/skills', skill), 'utf8');
  const command = text.split('\n').find((line) => line.startsWith(`python3 scripts/site-proof/site_proof.py ${query} `));
  return (site) => execFileSync('python3', command.replace('<cloudId>', site.cloudId).replace('<appId>', site.appId).split(' ').slice(1), { cwd: ROOT, encoding: 'utf8' });
}
const newestDiagrams = commandOf('diagram-refinement/references/operations.md', 'newest-diagrams');
const countBySpace = commandOf('detect-bypassers/SKILL.md', 'count-by-space');

let db;
beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  db = new DatabaseSync(':memory:');
  for (const file of readdirSync(MIGRATIONS).filter((name) => name.endsWith('.sql')).sort()) db.exec(readFileSync(join(MIGRATIONS, file), 'utf8'));
  db.exec(`CREATE TABLE d1_migrations (id INTEGER PRIMARY KEY, name TEXT UNIQUE, applied_at TIMESTAMP NOT NULL);
    INSERT INTO d1_migrations VALUES (1, '0023_backfill_custom_content_cloud_id.sql', '2026-08-28 12:00:00')`);
});

const DB = {
  prepare: (sql) => {
    const bound = (values) => ({
      bind: (...next) => bound(next),
      first: async () => db.prepare(sql).get(...values) ?? null,
      all: async () => ({ results: db.prepare(sql).all(...values) }),
      run: async () => db.prepare(sql).run(...values),
    });
    return bound([]);
  },
};

/** Saves one version through the app's own writer, or as an `old` release did, whose rows stay in the table. With `names` false it
 * sends no macroUuid and no diagramType, and the row keeps the old ones. Without `savedAt` the version has the diagram's date, as before 2026-12. */
async function save(cloudId, version, { contentId = '100', spaceId = '7', createdAt = MADE[cloudId], savedAt = createdAt, old = false, names = true } = {}) {
  const macroUuid = names ? `macro of ${cloudId}` : '';
  const diagramType = names ? `type of ${cloudId}` : '';
  const content = {
    id: contentId, type: 'synthetic', spaceId, pageId: `page of ${cloudId}`, title: `title of ${cloudId}`, status: 'current', createdAt,
    body: { raw: { value: `diagram of ${cloudId}, version ${version}` } }, version: { number: version, authorId: 'account-1', createdAt: savedAt },
  };
  if (old) return saveWithOldRelease(DB, cloudId, APP, content, macroUuid, diagramType);
  vi.mocked(getCustomContentFromConfluenceForForge).mockResolvedValue(content);
  const request = new Request('https://local.invalid', { method: 'POST', headers: { 'x-forge-oauth-user': 'fake' }, body: JSON.stringify({ contentId, macroUuid, diagramType }) });
  const answer = await onRequest({ request, env: { DB }, data: { forgeContext: { apiBaseUrl: `https://api.atlassian.com/ex/confluence/${cloudId}`, forgeAppId: APP } } });
  expect(answer.status).toBe(200);
}
const view = (cloudId, contentId = '100') => db.prepare('INSERT INTO DiagramAudience VALUES (?, ?, ?, ?, ?, ?, 1)').run(cloudId, APP, contentId, 'viewer-1', MADE[cloudId], MADE[cloudId]);

/** What the operator of site `cloudId` gets from the statements that the skills name. */
function read(cloudId = A) {
  const rows = db.prepare(newestDiagrams({ cloudId, appId: APP })).all();
  const spaces = db.prepare(countBySpace({ cloudId, appId: APP })).all();
  return {
    rows: rows.filter(({ contentId }) => contentId),
    withheld: JSON.parse(rows[0]?.withheld ?? '{}'),
    counted: spaces.reduce((sum, { diagrams }) => sum + diagrams, 0),
    notCounted: spaces.reduce((sum, row) => sum + (row.withheld ?? 0), 0),
    text: JSON.stringify([rows, spaces]),
  };
}
function expectWithheld(code, cloudId = A) {
  const { rows, withheld, counted, notCounted, text } = read(cloudId);
  expect(text).not.toMatch(/(title|page|macro|type|diagram) of/);
  expect(rows).toEqual([]);
  expect(withheld).toEqual({ [code]: 1 });
  expect([counted, notCounted]).toEqual([0, 1]);
}
function expectRead(cloudId = A) {
  const { rows, withheld, counted, notCounted } = read(cloudId);
  const { withheld: _, v1CreatedAt, ...row } = rows[0];
  expect(rows).toHaveLength(1);
  expect(Object.keys(row)).toEqual(['contentId', 'type', 'latestVersionNumber', 'body', 'createdAt', 'appId', 'spaceId', 'title', 'pageId', 'status', 'cloudId']);
  expect(db.prepare("SELECT * FROM CustomContent WHERE contentId = '100'").get()).toMatchObject(row);
  expect(row).toMatchObject({ cloudId, title: `title of ${cloudId}`, pageId: `page of ${cloudId}` });
  expect(v1CreatedAt).toBe(row.createdAt);
  expect(withheld).toEqual({});
  expect([counted, notCounted]).toEqual([1, 0]);
}

describe('a diagram made after migration 0023', () => {
  it('is read when its own site saved it', async () => {
    await save(A, 1); await save(A, 2); await view(A);
    expectRead();
  });

  it('is read when it was edited after versions got their own date', async () => {
    await save(A, 1); await save(A, 2, { savedAt: '2026-12-26T00:00:00.000Z' }); await save(A, 3, { savedAt: '2026-12-27T00:00:00.000Z' });
    expectRead();
  });

  it('is withheld when no version was stored', async () => {
    await save(A, 1); db.exec('DELETE FROM CustomContentVersion');
    expectWithheld('version-unproven');
  });

  it('is withheld when only an edit with its own date was stored', async () => {
    await save(A, 2, { savedAt: '2026-12-26T00:00:00.000Z' });
    expectWithheld('version-unproven');
  });

  it.each(['2026-08-29T11:59:59.000Z', '', 'damaged'])('is withheld when it is less than a day newer than the migration, or has no valid date: "%s"', async (createdAt) => {
    await save(A, 1, { createdAt });
    expectWithheld('cloudid-unproven');
  });
});

describe('two sites with the same content ID and app', () => {
  it('different spaces: the row stays with the first site and is read; the second gets nothing of it', async () => {
    await save(A, 1); await save(B, 1, { spaceId: '8' }); await save(B, 3, { spaceId: '8' });
    expectRead(A);
    expect(read(B)).toMatchObject({ rows: [], counted: 0 });
  });

  it('same space number, and both sites saved', async () => {
    await save(B, 1, { old: true }); await save(B, 2, { old: true }); await save(A, 1, { old: true }); await save(A, 3, { old: true });
    expect(db.prepare('SELECT cloudId, title, pageId FROM CustomContent').get()).toMatchObject({ cloudId: A, title: `title of ${A}`, pageId: `page of ${B}` });
    expectWithheld('version-unproven');
  });

  it('same space number, and the first site made its diagram earlier', async () => {
    await save(A, 1, { old: true }); await save(B, 1, { old: true }); await save(B, 3, { old: true });
    expectWithheld('version-unproven', B);
  });

  it('same space number, and version 1 arrives after an edit of the other site', async () => {
    await save(B, 3, { savedAt: '2026-12-26T00:00:00.000Z', old: true }); await save(A, 1, { old: true });
    expectWithheld('version-unproven');
  });

  it('never gives the date of a version 1 of the other site', async () => {
    await save(A, 2); await save(B, 1, { spaceId: '8' });
    expect(read(A).rows).toMatchObject([{ title: `title of ${A}`, v1CreatedAt: null }]);
  });

  it('never gives a macroUuid or a diagramType: a save without them keeps those of the other site', async () => {
    await save(A, 1, { old: true }); await save(B, 1, { old: true }); await save(B, 3, { old: true }); await save(A, 2, { old: true, names: false });
    expect(db.prepare('SELECT title, macroUuid, diagramType FROM CustomContent').get()).toMatchObject({ title: `title of ${A}`, macroUuid: `macro of ${B}`, diagramType: `type of ${B}` });
    expectRead();
    expect(read().text).not.toContain(B);
  });

  it('is withheld when another site viewed the same ID', async () => {
    await save(A, 1); await view(B);
    expectWithheld('other-site-evidence');
  });

  it('never mixes the two, for every order of the saves, before and after an upgrade at any point, with and without version dates, with and without a macroUuid on an edit, and both kinds of space', async () => {
    const saves = [[A, 1], [A, 2], [B, 1], [B, 3]];
    const orders = (list) => (list.length === 0 ? [[]] : list.flatMap((item, i) => orders(list.toSpliced(i, 1)).map((rest) => [item, ...rest])));
    let n = 0;
    for (const order of orders(saves)) for (const spaceOfB of ['7', '8']) for (const dated of [false, true]) for (const named of [false, true]) for (let upgradeAt = 0; upgradeAt <= order.length; upgradeAt++) {
      const contentId = String(1000 + n++);
      for (const [i, [cloudId, version]] of order.entries()) {
        const savedAt = dated && version > 1 ? `2026-12-26T00:00:0${i}.000Z` : undefined;
        await save(cloudId, version, { contentId, spaceId: cloudId === A ? '7' : spaceOfB, savedAt, old: i < upgradeAt, names: named || version === 1 });
      }
    }
    expect(n).toBe(96 * 5 * 2);
    let shown = 0;
    for (const [mine, other] of [[A, B], [B, A]]) {
      const { rows, withheld } = read(mine);
      shown += rows.length;
      for (const row of rows) {
        expect(JSON.stringify(row)).not.toContain(other);
        expect([MADE[mine], null]).toContain(row.v1CreatedAt);
      }
      const all = db.prepare('SELECT count(*) AS n FROM CustomContent WHERE cloudId = ?').get(mine).n;
      expect(rows.length + Object.values(withheld).reduce((sum, count) => sum + count, 0)).toBe(all);
    }
    expect(shown).toBeGreaterThan(0);
  });
});

describe('a row from before the cloudId was saved', () => {
  async function backfilled(owner, viewers, spaceId) {
    await save(owner, 1, { createdAt: OLD, spaceId, old: true });
    db.exec('UPDATE CustomContent SET cloudId = NULL');
    for (const cloudId of viewers) view(cloudId);
    db.exec(BACKFILL);
    expect(db.prepare('SELECT cloudId FROM CustomContent').get().cloudId).toBe(A);
  }
  it('is withheld when migration 0023 chose a site that did not save it', async () => {
    await backfilled(B, [A]);
    expectWithheld('cloudid-unproven');
  });
  it('is withheld when the row is in a space of the other site and this site only viewed the ID', async () => {
    await backfilled(B, [A], '8');
    expectWithheld('cloudid-unproven');
  });
  it('is withheld when it named the right site: the row looks the same', async () => {
    await backfilled(A, [A]);
    expectWithheld('cloudid-unproven');
  });
  it('is withheld when two sites are candidates', async () => {
    await backfilled(B, [A, B]);
    expectWithheld('other-site-evidence');
  });
  it('is withheld, as every row, when the date of the migration is unknown', async () => {
    await save(A, 1);
    db.exec('DELETE FROM d1_migrations');
    expectWithheld('cloudid-unproven');
  });
});

describe('the statements', () => {
  it.each([['newest-diagrams', newestDiagrams], ['count-by-space', countBySpace]])('%s fails, and does not scan the view records, when their index is missing', (_name, statement) => {
    db.exec('DROP INDEX idx_diagram_audience_content');
    expect(() => db.prepare(statement({ cloudId: A, appId: APP }))).toThrow('no such index: idx_diagram_audience_content');
  });

  it('return the newest diagram first, and all correct diagrams', async () => {
    for (let i = 1; i <= 5; i++) await save(A, 1, { contentId: String(200 + i), createdAt: `2026-11-0${i}T00:00:00.000Z`, spaceId: String(i % 2) });
    const { rows, withheld, counted } = read();
    expect(rows.map(({ contentId }) => contentId)).toEqual(['205', '204', '203', '202', '201']);
    expect([withheld, counted]).toEqual([{}, 5]);
  });

  it.each([['--cloud-id', "x' OR 1=1 --"], ['--app-id', '%'], ['--content-id', '1 OR 1=1']])('refuse a value of %s that is not an ID', (option, value) => {
    const args = { '--cloud-id': A, '--app-id': APP, [option]: value };
    const { status, stdout } = spawnSync('python3', ['scripts/site-proof/site_proof.py', 'newest-diagrams', ...Object.entries(args).flat()], { cwd: ROOT, encoding: 'utf8' });
    expect([status, stdout]).toEqual([2, '']);
  });
});
