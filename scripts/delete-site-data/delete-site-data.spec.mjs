// @vitest-environment node
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { identityCacheKey } from '../../functions/agent-link/macroIdentity';
import { licenseKey } from '../../functions/api/space-license';
import { buildPageSnapshotKey } from '../../functions/forge-page-capture';
import { latestPointerKey } from '../../functions/metrics-cache/snapshot/common';
import { liteLicenceInactiveKey } from '../../functions/service/liteLicenceInactive';
import { deleteSiteData } from './delete.mjs';
import { currentInstalls, everything, installHistory, migratedSchema, NEIGHBOUR, NOW, openLocal, seed, TARGET } from './fixture.mjs';
import { NOT_DELETED, TARGETS } from './targets.mjs';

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
  it('places every table of the migrated schema in one list: deleted, or kept for a stated reason', () => {
    const tables = migratedSchema().filter(({ type }) => type === 'table').map(({ name }) => name);
    const listed = [...TARGETS.filter(({ kind }) => kind === 'd1').map(({ name }) => name), ...Object.keys(NOT_DELETED)];
    expect(listed.toSorted()).toEqual(tables.toSorted());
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
  });

  it('finds rows of the large tables through an index', async () => {
    for (const { name, where } of TARGETS.filter((t) => /^(?:CustomContent|CustomContentVersion|DiagramAudience|title_draft|ArchitectureTokenOccurrence|DailyBehaviorCounter)$/.test(t.name))) {
      const { results } = await local.env.DB.prepare(`EXPLAIN QUERY PLAN SELECT 1 FROM ${name} WHERE ${where}`).bind(TARGET).all();
      expect(results.map(({ detail }) => detail).join('\n'), name).not.toMatch(/\bSCAN\b/);
    }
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

  it('for a cloudId without a known site', async () => {
    expect(await refusalOf({ cloudId: '00000000-0000-4000-8000-00000000000c' })).toEqual(['site-unknown']);
  });

  it('when another cloudId has the same domain', async () => {
    await local.env.DB.prepare("UPDATE AtlassianInstance SET clientDomain = 'example-gone.atlassian.net' WHERE cloudId = ?").bind(NEIGHBOUR).run();
    expect(await refusalOf()).toEqual(['domain-shared']);
  });

  it('when the installation records show two domains for the cloudId', async () => {
    await local.env.DB.prepare("UPDATE ForgeInstallation SET clientDomain = 'example-new' WHERE cloudId = ?").bind(TARGET).run();
    expect(await refusalOf()).toEqual(['site-renamed']);
  });

  it('when an earlier install list has the same installation under another domain', async () => {
    const history = installHistory();
    history.full[0].rows[0].site = 'example-old.atlassian.net';
    expect(await refusalOf({ history })).toEqual(['site-renamed']);
  });

  it('when no complete list shows that the site is gone from one of the products', async () => {
    const history = installHistory();
    history.diagramly[1].complete = false;
    expect(await refusalOf({ history })).toEqual(['uninstall-date-unknown']);
  });

  it('before 90 days', async () => {
    expect(await refusalOf({ history: installHistory(89) })).toEqual(['uninstalled-too-recently']);
    expect((await run({ history: installHistory(90) })).refusals).toEqual([]);
  });
});

describe('an early request from the customer', () => {
  const early = { customerRequested: true, history: installHistory(1) };

  it('replaces the 90 days and the uninstall date, and the record says so', async () => {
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
    await local.env.DB.prepare("UPDATE ForgeInstallation SET clientDomain = 'example-new' WHERE cloudId = ?").bind(TARGET).run();
    expect(await refusalOf(early)).toEqual(['site-renamed']);
  });
});
