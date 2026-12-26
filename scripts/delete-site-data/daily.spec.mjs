// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import { completedDeletions, runDaily } from './daily.mjs';
import { currentInstalls, dailyHistory, everything, NEIGHBOUR, NOW, openMemory, seed, TARGET } from './fixture.mjs';

// Each test has its own stores and record. The limit tests delete 21 sites; on a local D1 that alone took the 5 s of a test.
let env;
let records;
beforeEach(async () => { env = openMemory(); records = []; await seed(env); });

const run = (options) => {
  const lines = records; // The record of this test, also when the run outlives it.
  return runDaily({
    env, readInstalls: async () => currentInstalls(), history: dailyHistory(goneFor(80)), now: NOW,
    completed: completedDeletions(lines), record: (line) => lines.push(line), ...options,
  });
};
/** On the lists of all four products until it is absent from the list of `days` days ago. */
const goneFor = (days) => (_product, daysAgo) => daysAgo > days;
const without = (history, drop) => Object.fromEntries(Object.entries(history).map(([product, lists]) => [product, lists.filter((list) => !drop(list, product))]));
const incomplete = (history, days) => { for (const list of Object.values(history).flat()) if (days.includes(list.daysAgo)) list.complete = false; return history; };
/** `count` more sites that left the lists 90 days ago. */
const bulk = (count) => (daysAgo) => (daysAgo > 90 ? Array.from({ length: count }, (_, i) => ({
  id: `bulk-${i}`, site: `example-bulk-${i}.atlassian.net`, cloudId: `00000000-0000-4000-8000-${String(100 + i).padStart(12, '0')}`,
})) : []);
const due = async (options) => (await run(options)).due;

describe('when a site is due', () => {
  it('waits on day 79 and is due on day 80, and still on day 89', async () => {
    expect(await due({ history: dailyHistory(goneFor(79)) })).toEqual([]);
    expect(await due()).toEqual([TARGET]);
    expect(await due({ history: dailyHistory(goneFor(89)) })).toEqual([TARGET]);
  });

  it('starts again after a new installation', async () => {
    const back = (_product, daysAgo) => daysAgo > 85 || (daysAgo <= 40 && daysAgo > 30);
    expect(await due({ history: dailyHistory(back) })).toEqual([]);
  });

  it('starts again when only one product comes back for a while', async () => {
    const back = (product, daysAgo) => daysAgo > 85 || (product === 'full' && daysAgo <= 40 && daysAgo > 30);
    expect(await due({ history: dailyHistory(back) })).toEqual([]);
  });

  it('waits while one product stays installed', async () => {
    const readInstalls = async () => ({ ...currentInstalls(), full: new Set([NEIGHBOUR, TARGET]) });
    expect(await due({ readInstalls, history: dailyHistory((product, daysAgo) => product === 'full' || daysAgo > 85) })).toEqual([]);
  });

  it.each([
    ['missing', (days) => without(dailyHistory(goneFor(80)), ({ daysAgo }) => days.includes(daysAgo))],
    ['incomplete', (days) => incomplete(dailyHistory(goneFor(80)), days)],
  ])('takes a %s list neither as a return nor as proof of the uninstall', async (_name, history) => {
    expect(await due({ history: history([60, 59, 58]) })).toEqual([TARGET]);
    expect(await due({ history: history([80]) })).toEqual([]);
  });
});

describe('a day without four complete lists', () => {
  it('counts and deletes nothing, and says since when', async () => {
    const before = await everything(env);
    for (const history of [without(dailyHistory(goneFor(80)), ({ daysAgo }, product) => product === 'lite' && daysAgo < 3), (() => {
      const lists = dailyHistory(goneFor(80));
      for (const list of lists.lite) if (list.daysAgo < 3) list.complete = false;
      return lists;
    })()]) {
      await expect(run({ history, execute: true })).rejects.toThrow('lite: last complete list 3 days ago');
    }
    await expect(run({ readInstalls: async () => { throw new Error('lite: 99 installations listed, totalCount 100'); }, execute: true })).rejects.toThrow('totalCount');
    expect(records).toEqual([]);
    expect(await everything(env)).toEqual(before);
  });
});

describe('what the daily run does', () => {
  it('only counts by default, and needs a person because a due site is not deleted', async () => {
    const before = await everything(env);
    const { sites, ok } = await run();
    expect(sites[0]).toMatchObject({ cloudId: TARGET, refusals: [], deleted: {} });
    expect(sites[0].counts.CustomContent).toBe(3);
    expect(ok).toBe(false);
    expect(await everything(env)).toEqual(before);
  });

  it('counts D1 alone when it has no access to KV and R2, and names what it did not count', async () => {
    const { sites } = await run({ env: { DB: env.DB } });
    expect(sites[0].counts.CustomContent).toBe(3);
    expect(sites[0].counts).not.toHaveProperty('space licenses');
    expect(sites[0].notCounted).toContain('space licenses');
    expect((await run({ env: { DB: env.DB }, execute: true })).sites[0].error).toMatch('KV and R2');
    expect(records).toEqual([]);
  });

  it('deletes the due site with execute, leaves every other row, and has nothing to do the next time', async () => {
    const others = await everything(env, TARGET);
    expect((await run({ execute: true })).ok).toBe(true);
    expect(await everything(env)).toEqual(others);
    expect(await run({ execute: true })).toMatchObject({ due: [], ok: true });
  });

  it('completes on the next run after an interruption', async () => {
    const others = await everything(env, TARGET);
    let batches = 0;
    const record = (line) => { records.push(line); if (line.event === 'deleted' && ++batches === 20) throw new Error('interrupted'); };
    const first = await run({ execute: true, record });
    expect(first).toMatchObject({ ok: false, sites: [{ error: 'interrupted' }] });
    expect(await run({ execute: true })).toMatchObject({ due: [TARGET], ok: true });
    expect(await everything(env)).toEqual(others);
  });

  it('keeps a site findable until nothing else is left', async () => {
    const stuck = { ...env, KV_FEATURE_FLAGS: { list: (o) => env.KV_FEATURE_FLAGS.list(o), delete: async () => {} } };
    expect((await run({ execute: true, env: stuck })).ok).toBe(false);
    const { results } = await env.DB.prepare('SELECT cloudId FROM AtlassianInstance WHERE cloudId = ?').bind(TARGET).all();
    expect(results).toHaveLength(1);
    expect(await run({ execute: true })).toMatchObject({ due: [TARGET], ok: true });
  });

  it('is due again when a deleted site installs, saves and uninstalls again', async () => {
    await run({ execute: true });
    records[records.length - 1].at = new Date(NOW - 100 * 86_400_000).toISOString();
    expect(await due()).toEqual([TARGET]);
  });

  it('refuses a site that comes back during the run', async () => {
    let reads = 0;
    const readInstalls = async () => ({ ...currentInstalls(), ...(++reads > 1 && { lite: new Set([NEIGHBOUR, TARGET]) }) });
    const { sites, ok } = await run({ execute: true, readInstalls });
    expect(sites[0].refusals.map(({ code }) => code)).toEqual(['still-installed']);
    expect(ok).toBe(false);
  });

  it('deletes a renamed site by cloudId and reports the domain data it left', async () => {
    const history = dailyHistory(goneFor(80));
    for (const list of history.lite) if (list.daysAgo > 100) for (const row of list.rows) if (row.cloudId === TARGET) row.site = 'example-old.atlassian.net';
    const { sites, ok } = await run({ execute: true, history });
    expect(sites[0].deleted.CustomContent).toBe(3);
    expect(sites[0].deleted).not.toHaveProperty('insert hint');
    expect(sites[0].domainDataSkipped).toMatch('2 domains');
    expect(ok).toBe(true);
  });
});

describe('the limit of 10 sites', () => {
  // The target is not due in these runs.
  const history = (count) => dailyHistory(goneFor(5), bulk(count));

  it('handles 10 sites and stops at 11', async () => {
    expect(await run({ execute: true, history: history(10) })).toMatchObject({ ok: true });
    expect(records.filter(({ event }) => event === 'completed')).toHaveLength(10);
    records = [];
    const { sites, ok, stopped } = await run({ execute: true, history: history(11) });
    expect({ sites, ok }).toEqual({ sites: [], ok: false });
    expect(stopped).toMatch('11 sites are due');
    expect(records).toEqual([]);
  });

  it('passes a larger number only when --expected gives exactly that number', async () => {
    for (const expected of [10, 12]) {
      expect(await run({ execute: true, history: history(11), expected })).toMatchObject({ sites: [], ok: false });
    }
    expect(await run({ execute: true, history: history(3), expected: 4 })).toMatchObject({ sites: [], ok: false });
    expect(records).toEqual([]);
    expect(await run({ execute: true, history: history(11), expected: 11 })).toMatchObject({ ok: true });
  });

  it('rejects --expected without --execute', async () => {
    await expect(run({ history: history(11), expected: 11 })).rejects.toThrow('--execute');
  });
});
