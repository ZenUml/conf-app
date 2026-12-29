// @vitest-environment node
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { identityCacheKey } from '../../functions/agent-link/macroIdentity';
import { licenseKey } from '../../functions/api/space-license';
import { buildPageSnapshotKey } from '../../functions/forge-page-capture';
import { latestPointerKey, metricsKvKey } from '../../functions/metrics-cache/snapshot/common';
import { insertHintAutoKey } from '../../functions/service/insertHintAuto';
import { liteLicenceInactiveKey } from '../../functions/service/liteLicenceInactive';
import { runDaily } from './daily.mjs';
import { deleteSiteData } from './delete.mjs';
import { currentInstalls, dailyHistory, everything, installHistory, migratedSchema, NEIGHBOUR, NOW, openLocal, openMemory, seed, TARGET } from './fixture.mjs';
import { BY_DOMAIN, EXCLUDED, EXCLUDED_BACKFILLED, NOT_DELETED, TARGETS, WITHOUT_SITE } from './targets.mjs';

let local;
beforeAll(async () => { local = await openLocal(); }, 60_000);
afterAll(() => local.dispose());
beforeEach(() => seed(local.env));

const run = async (options = {}) => {
  const records = [];
  const result = await deleteSiteData({
    cloudId: TARGET, env: local.env, readInstalls: async () => currentInstalls(), history: installHistory(),
    now: NOW, batchSize: 2, record: (line) => records.push(line), ...options,
  });
  return { ...result, records };
};
const total = (counts) => Object.values(counts).reduce((sum, n) => sum + n, 0);
const refusalOf = async (options) => {
  const before = await everything(local.env);
  const { refusals, deleted, records } = await run({ execute: true, ...options });
  expect(deleted).toEqual({});
  expect(records).toEqual([]);
  expect(await everything(local.env)).toEqual(before);
  return refusals.map(({ code }) => code);
};

describe('what the tool covers', () => {
  it('places every table of the migrated schema in one list: deleted, reported by domain, or kept for a stated reason', () => {
    const tables = migratedSchema().filter(({ type }) => type === 'table').map(({ name }) => name);
    const listed = [...[...TARGETS, ...BY_DOMAIN].filter(({ kind }) => kind === 'd1').map(({ name }) => name), ...Object.keys(NOT_DELETED)];
    expect([...new Set(listed)].toSorted()).toEqual(tables.toSorted());
  });

  it('uses the key formats that the app writes', () => {
    const written = {
      'page snapshots': buildPageSnapshotKey(TARGET, '1', 1),
      'macro counts (lite)': latestPointerKey('lite', TARGET),
      'space licenses': licenseKey(TARGET, 'SPACE', 'user'),
      'inactive Lite license': liteLicenceInactiveKey(TARGET),
      'Agent Link macro identity': identityCacheKey(TARGET),
    };
    for (const [name, key] of Object.entries(written)) {
      expect(key.startsWith(TARGETS.find((target) => target.name === name).prefix(TARGET)), name).toBe(true);
    }
    const byDomain = (name) => BY_DOMAIN.find((target) => target.name === name).prefix('example-gone');
    expect(metricsKvKey({ clientDomain: 'example-gone', productType: 'lite' }).startsWith(byDomain('macro counts (domain)'))).toBe(true);
    expect(insertHintAutoKey('example-gone')).toBe(byDomain('insert hint'));
  });

  it('finds rows of the large tables through an index', async () => {
    for (const { name, where } of [...TARGETS, ...BY_DOMAIN].filter((t) => /^(?:CustomContent|CustomContentVersion|DiagramAudience|title_draft|ArchitectureTokenOccurrence|DailyBehaviorCounter|MacroIconRequest)$/.test(t.name))) {
      const { results } = await local.env.DB.prepare(`EXPLAIN QUERY PLAN SELECT 1 FROM ${name} WHERE ${where}`).bind(TARGET).all();
      expect(results.map(({ detail }) => detail).filter((detail) => /\bSCAN (?!CONSTANT ROW|\(|s$)/.test(detail)), name).toEqual([]);
    }
    for (const excluded of [EXCLUDED, EXCLUDED_BACKFILLED]) {
      const { results } = await local.env.DB.prepare(`EXPLAIN QUERY PLAN SELECT ${excluded}`).bind(TARGET).all();
      expect(results.map(({ detail }) => detail).filter((detail) => /\bSCAN (?!CONSTANT ROW|\(|s$)/.test(detail))).toEqual([]);
    }
  });

  it('counts diagrams without a recorded site from the index alone, and fails instead of reading the table without it', async () => {
    const plan = async () => (await local.env.DB.prepare(`EXPLAIN QUERY PLAN ${WITHOUT_SITE}`).all()).results.map(({ detail }) => detail);
    expect((await plan()).filter((detail) => detail.includes('CustomContent'))).toEqual(['SEARCH CustomContent USING COVERING INDEX idx_custom_content_cloud_id (cloudId=?)']);
    const { DB } = openMemory();
    await DB.prepare('DROP INDEX idx_custom_content_cloud_id').run();
    await expect(DB.prepare(WITHOUT_SITE).all()).rejects.toThrow('no such index');
  });
});

describe('deleting one site', () => {
  it('only counts by default: every target has rows and nothing changes', async () => {
    const before = await everything(local.env);
    const { counts, deleted, refusals, records } = await run();
    expect(refusals).toEqual([]);
    expect(Object.keys(counts)).toHaveLength(TARGETS.length);
    expect(Object.entries(counts).filter(([, n]) => n === 0)).toEqual([]);
    expect(counts.CustomContentVersion).toBe(6);
    expect(deleted).toEqual({});
    expect(records).toEqual([]);
    expect(await everything(local.env)).toEqual(before);
  });

  it('deletes the site everywhere, reads back zero and leaves every other row as it was', async () => {
    const others = await everything(local.env, TARGET);
    const planned = (await run()).counts;
    const { deleted, remaining } = await run({ execute: true });
    expect(deleted).toEqual(planned);
    expect(total(remaining)).toBe(0);
    expect(await everything(local.env)).toEqual(others);
    expect(total((await run({ cloudId: NEIGHBOUR })).counts)).toBeGreaterThan(0);
  });

  it('does the same from the daily run, which finds the site itself', async () => {
    const others = await everything(local.env, TARGET);
    const history = dailyHistory((_product, daysAgo) => daysAgo > 80);
    const { due, ok } = await runDaily({
      env: local.env, readInstalls: async () => currentInstalls(), history, now: NOW, completed: new Map(), record: () => {}, execute: true,
    });
    // A person still has to check the data found by domain.
    expect({ due, ok }).toEqual({ due: [TARGET], ok: false });
    expect(await everything(local.env)).toEqual(others);
  });

  it('completes on a second run after an interruption at any batch', async () => {
    for (const stopAt of [1, 9, 17, 25, 33, 'ForgeInstallation']) {
      await seed(local.env);
      const others = await everything(local.env, TARGET);
      let batches = 0;
      const record = ({ event, target }) => {
        if (event !== 'deleted') return;
        batches += 1;
        if (batches === stopAt || target === stopAt) throw new Error('interrupted');
      };
      await expect(run({ execute: true, record })).rejects.toThrow('interrupted');
      expect(total((await run()).counts), `rows left after batch ${stopAt}`).toBeGreaterThan(0);
      const { refusals, remaining } = await run({ execute: true });
      expect(refusals).toEqual([]);
      expect(total(remaining)).toBe(0);
      expect(await everything(local.env)).toEqual(others);
    }
  }, 60_000);

  it('records what it did without the site, its domain or any content', async () => {
    const { records } = await run({ execute: true });
    expect(records[0]).toMatchObject({ event: 'started', customerRequested: false });
    expect(records.at(-1)).toMatchObject({ event: 'completed', remaining: 0 });
    expect(new Set(records.map(({ site }) => site)).size).toBe(1);
    expect(JSON.stringify(records)).not.toMatch(/00000000-0000|example-gone|synthetic/);
  });
});

describe('refusals change nothing', () => {
  it.each(['lite', 'full', 'diagramly', 'asyncapi'])('while %s is still installed', async (product) => {
    const installs = { ...currentInstalls(), [product]: new Set([NEIGHBOUR, TARGET]) };
    expect(await refusalOf({ readInstalls: async () => installs })).toEqual(['still-installed']);
  });

  it('when the current list cannot be read completely', async () => {
    const readInstalls = async () => { throw new Error('lite: 99 installations listed, totalCount 100'); };
    expect(await refusalOf({ readInstalls })).toEqual(['install-list-incomplete']);
  });

  it('for a domain instead of a cloudId', async () => {
    await expect(run({ cloudId: 'example-gone.atlassian.net', execute: true })).rejects.toThrow('cloudId');
  });

  it('for a cloudId that no record or install list has', async () => {
    expect(await refusalOf({ cloudId: '00000000-0000-4000-8000-00000000000c' })).toEqual(['site-unknown']);
  });

  it('when no complete list shows that the site is gone from one of the products', async () => {
    const history = installHistory();
    history.diagramly[1].complete = false;
    expect(await refusalOf({ history })).toEqual(['uninstall-date-unknown']);
  });

  it('before 80 days', async () => {
    expect(await refusalOf({ history: installHistory(79) })).toEqual(['uninstalled-too-recently']);
    expect((await run({ history: installHistory(80) })).refusals).toEqual([]);
  });
});

describe('data that names the site only by domain', () => {
  it('stays and is counted for each domain the site had; the data found by cloudId goes', async () => {
    const history = installHistory();
    history.full[0].rows[0].site = 'example-installed.atlassian.net';
    const others = await everything(local.env, TARGET);
    const { byDomain, deleted, remaining } = await run({ execute: true, history });
    expect(Object.keys(deleted)).toHaveLength(TARGETS.length);
    expect(total(remaining)).toBe(0);
    expect(Object.keys(byDomain)).toEqual(['example-gone', 'example-installed']);
    for (const places of Object.values(byDomain)) expect(places).toEqual(Object.fromEntries(BY_DOMAIN.map(({ name }) => [name, 1])));
    expect(await everything(local.env)).toEqual(others);
  });
});

describe('signs that the site came back while no list was saved', () => {
  const later = new Date(NOW - 50 * 86_400_000).toISOString();
  it.each([
    ['an installation', 'UPDATE ForgeInstallation SET createdAt = ? WHERE cloudId = ?'],
    ['a new diagram', 'UPDATE CustomContent SET createdAt = ? WHERE cloudId = ?'],
    ['a new diagram version', 'UPDATE CustomContentVersion SET createdAt = ? WHERE versionNumber = 2 AND contentId IN (SELECT contentId FROM CustomContent WHERE cloudId = ?)'],
  ])('refuses when D1 has %s later than the first list without the site', async (_name, sql) => {
    await local.env.DB.prepare(sql).bind(later, TARGET).run();
    expect(await refusalOf()).toEqual(['active-after-uninstall']);
  });
});

describe('install lists without cloudIds', () => {
  const withoutIds = (history) => { for (const { rows } of Object.values(history).flat()) for (const row of rows) delete row.cloudId; return history; };

  it('count when the site is matched by domain', async () => {
    expect((await run({ history: withoutIds(installHistory()) })).refusals).toEqual([]);
  });

  it('prove nothing for a site without a domain while they have rows that no cloudId claims', async () => {
    await local.env.DB.batch(['AtlassianInstance', 'ForgeInstallation'].map((table) => local.env.DB.prepare(`UPDATE ${table} SET clientDomain = NULL WHERE cloudId = ?`).bind(TARGET)));
    const history = withoutIds(installHistory());
    for (const list of Object.values(history)) list[0].rows.shift();
    expect(await refusalOf({ history })).toEqual(['uninstall-date-unknown']);
  });
});

describe('an early request from the customer', () => {
  const early = { customerRequested: true, history: installHistory(1) };

  it('replaces the 80 days and the uninstall date, and the record says so', async () => {
    const { refusals, remaining, records } = await run({ ...early, execute: true });
    expect(refusals).toEqual([]);
    expect(total(remaining)).toBe(0);
    expect(records[0].customerRequested).toBe(true);
    expect((await run({ ...early, cloudId: NEIGHBOUR })).refusals.map(({ code }) => code)).toEqual(['still-installed']);
  });

  it('replaces no other condition', async () => {
    const incomplete = async () => { throw new Error('incomplete'); };
    expect(await refusalOf({ ...early, readInstalls: incomplete })).toEqual(['install-list-incomplete']);
    expect(await refusalOf({ ...early, cloudId: '00000000-0000-4000-8000-00000000000c' })).toEqual(['site-unknown']);
  });
});
