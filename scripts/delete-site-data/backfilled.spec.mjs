// @vitest-environment node
/** Old Connect diagrams that a proof gives to a site. The proof can be revoked, and new evidence against it stops the deletion. */
import { beforeEach, describe, expect, it } from 'vitest';
import { countWithoutSite, deleteSiteData } from './delete.mjs';
import { currentInstalls, everything, insert, installHistory, NEIGHBOUR, NOW, openMemory, seed, TARGET } from './fixture.mjs';
import { report } from './report.mjs';

const APP = 101; // the target's old installation in the fixture, with one diagram and two versions
const FORGE = '8ad26115-211f-4216-971b-0540f606303d';
const ID = 'example-gone-connect';
const ROWS = 'CustomContent (backfilled)';
const VERSIONS = 'CustomContentVersion (backfilled)';

let env;
beforeEach(async () => { env = openMemory(); await seed(env); });
const sql = (text, ...values) => env.DB.prepare(text).bind(...values).run();
const addDiagram = (contentId, given = {}) => insert(env.DB, 'CustomContent', { contentId, appId: APP, cloudId: null, createdAt: '2025-08-01T00:00:00.000Z', seed: contentId, ...given }).run();
const addVersion = (given) => insert(env.DB, 'CustomContentVersion', { contentId: ID, appId: APP, versionNumber: 3, seed: 3, ...given }).run();
const addView = (cloudId, customContentId = ID) => insert(env.DB, 'DiagramAudience', { cloudId, customContentId, forgeAppId: FORGE, seed: 9 }).run();

const oldRows = async () => {
  const { CustomContent, CustomContentVersion, ConnectSiteProof } = await everything(env);
  return [CustomContent, CustomContentVersion, ConnectSiteProof].map((rows) => rows.filter(({ appId }) => appId === APP));
};
async function run(options = {}) {
  const records = [];
  const result = await deleteSiteData({
    cloudId: TARGET, env, readInstalls: async () => currentInstalls(), history: installHistory(),
    now: NOW, batchSize: 2, record: (line) => records.push(line), ...options,
  });
  const lines = [];
  report(result, (line) => lines.push(line));
  return { ...result, records, output: lines.join('\n') };
}

/** The old installation stays whole with its proof, the site is not finished, and what the app saved goes. */
async function expectKept(reason, diagrams, versions) {
  const before = await oldRows();
  const planned = await run();
  const executed = await run({ execute: true });
  expect(await oldRows()).toEqual(before);
  for (const { excludedBackfilled, output } of [planned, executed]) {
    expect(excludedBackfilled).toEqual({ diagrams, versions, reasons: { [reason]: { diagrams, versions } } });
    expect(output).toContain(`EXCLUDED ${diagrams} backfilled diagrams and ${versions} versions`);
    expect(output).toContain(`${reason}: ${diagrams} diagrams, ${versions} versions; `);
  }
  expect(executed.deleted).toMatchObject({ CustomContent: 3, CustomContentVersion: 6 });
  expect(executed.remaining).toMatchObject({ [ROWS]: diagrams, [VERSIONS]: versions });
  expect(executed.records[0].excludedBackfilled).toEqual({ diagrams, versions });
  expect(executed.records.at(-1).event).toBe('incomplete');
}

describe('a backfilled diagram is deleted', () => {
  it.each([['has no cloudId', null], ['has the same cloudId from the first trial', TARGET]])('when its row %s; saved and backfilled diagrams are counted and recorded apart', async (_name, cloudId) => {
    await sql('UPDATE CustomContent SET cloudId = ?1 WHERE appId = ?2', cloudId, APP);
    const others = await everything(env, TARGET);
    const planned = await run();
    expect(planned.counts).toMatchObject({ CustomContent: 3, CustomContentVersion: 6, [ROWS]: 1, [VERSIONS]: 2 });
    expect(planned.excluded.diagrams + planned.excludedBackfilled.diagrams).toBe(0);
    const { deleted, records } = await run({ execute: true });
    expect(deleted).toMatchObject({ CustomContent: 3, CustomContentVersion: 6, [ROWS]: 1, [VERSIONS]: 2, ConnectSiteProof: 1 });
    expect(records.filter(({ target }) => target === ROWS).map(({ rows }) => rows)).toEqual([1]);
    expect(records.at(-1)).toMatchObject({ event: 'completed', remaining: 0 });
    expect(await everything(env)).toEqual(others);
  });

  it('when a view at the same site is on record', async () => {
    await addView(TARGET);
    expect((await run({ execute: true })).deleted[ROWS]).toBe(1);
  });
});

describe('an old diagram stays', () => {
  it('when the proof is revoked: no run finds it, and it counts as without a site again', async () => {
    const { diagrams } = await countWithoutSite(env.DB);
    await sql('UPDATE ConnectSiteProof SET revokedAt = ?1 WHERE appId = ?2', '2026-12-30T00:00:00.000Z', APP);
    expect(await countWithoutSite(env.DB)).toEqual({ diagrams: diagrams + 1 });
    const [rows, versions] = await oldRows();
    const { counts, excludedBackfilled } = await run({ execute: true });
    expect([counts[ROWS], counts[VERSIONS], excludedBackfilled.diagrams]).toEqual([0, 0, 0]);
    expect((await oldRows()).slice(0, 2)).toEqual([rows, versions]);
  });

  it('with the whole installation, when another site viewed one of its diagrams', async () => {
    await addDiagram('second');
    await addView(NEIGHBOUR, 'second');
    await expectKept('backfill-audience-differs', 2, 2);
  });

  it('when another site saved a version', async () => {
    await addVersion({ savedCloudId: NEIGHBOUR });
    await expectKept('backfill-version-site-differs', 1, 3);
  });

  it('when a save wrote the row: then it is not an old Connect row', async () => {
    await sql('UPDATE CustomContent SET cloudId = ?1, savedCloudId = ?1 WHERE appId = ?2', TARGET, APP);
    await expectKept('backfill-saved', 1, 2);
  });

  it('when its row names another site', async () => {
    await addDiagram('other-site', { cloudId: NEIGHBOUR });
    await run({ execute: true });
    expect((await oldRows())[0].map(({ contentId }) => contentId)).toEqual(['other-site']);
  });

  it('when a view at another site appears between the count and the deletion', async () => {
    let done = false;
    const prepare = (text) => {
      const wrap = (statement) => ({ ...statement, bind: (...values) => wrap(statement.bind(...values)), all: async () => { if (!done) { done = true; await addView(NEIGHBOUR); } return statement.all(); } });
      return text.startsWith('DELETE FROM CustomContentVersion ') ? wrap(env.DB.prepare(text)) : env.DB.prepare(text);
    };
    const before = await oldRows();
    const { deleted, remaining } = await run({ execute: true, env: { ...env, DB: { ...env.DB, prepare } } });
    expect(deleted[ROWS] ?? 0).toBe(0);
    expect(remaining[ROWS]).toBe(1);
    expect(await oldRows()).toEqual(before);
  });
});

describe('the proof table', () => {
  const add = (given) => insert(env.DB, 'ConnectSiteProof', { appId: APP, cloudId: NEIGHBOUR, diagrams: 1, batch: 'second', seed: 5, ...given }).run();
  it('takes one valid proof for each installation, and only the number of a Connect installation', async () => {
    await expect(add()).rejects.toThrow('UNIQUE');
    await expect(add({ appId: FORGE })).rejects.toThrow('CHECK');
    await sql('UPDATE ConnectSiteProof SET revokedAt = ?1 WHERE appId = ?2', '2026-12-30T00:00:00.000Z', APP);
    await add();
    expect((await oldRows())[2]).toHaveLength(2);
  });
});
