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
  it('when its proof is valid; saved and backfilled diagrams are counted and recorded apart', async () => {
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
  const ago = (days) => new Date(Date.now() - days * 86_400_000).toISOString();
  it.each([
    ['a plan last confirmed the proof more than 3 days ago', 'reviewedAt', ago(3.1)],
    ['the review date is in the future', 'reviewedAt', ago(-1)],
    ['the review date is damaged', 'reviewedAt', 'x'],
    ['the last plan contradicts the proof', 'reviewedAt', null],
    ['the proof is from an older rule', 'rule', 'connect-1'],
  ])('when %s', async (_name, column, value) => {
    await sql(`UPDATE ConnectSiteProof SET ${column} = ?1 WHERE appId = ?2`, value, APP);
    await expectKept('backfill-not-reviewed', 1, 2);
  });

  it('but not when the review is almost 3 days old', async () => {
    await sql('UPDATE ConnectSiteProof SET reviewedAt = ?1 WHERE appId = ?2', ago(2.9), APP);
    expect((await run({ execute: true })).deleted[ROWS]).toBe(1);
  });

  it.each([['with a proof', false], ['without one', true]])('with all other data of the site, while rows of the first trial still have the cloudId, %s', async (_name, revoke) => {
    await sql('UPDATE CustomContent SET cloudId = ?1 WHERE appId = ?2', TARGET, APP);
    if (revoke) await sql('DELETE FROM ConnectSiteProof WHERE appId = ?1', APP);
    const before = await everything(env);
    for (const customerRequested of [false, true]) {
      const { refusals, records, output } = await run({ execute: true, customerRequested });
      expect(refusals.map(({ code }) => code)).toEqual(['connect-trial-not-converted']);
      expect(records).toEqual([]);
      expect(output).toContain('REFUSED connect-trial-not-converted');
    }
    expect(await everything(env)).toEqual(before);
  });

  it('when the proof is revoked: no run finds it, and it counts as without a site again', async () => {
    const { diagrams } = await countWithoutSite(env.DB);
    await sql('UPDATE ConnectSiteProof SET revokedAt = ?1 WHERE appId = ?2', '2026-12-30T00:00:00.000Z', APP);
    expect(await countWithoutSite(env.DB)).toEqual({ diagrams: diagrams + 1 });
    const [rows, versions] = await oldRows();
    const { counts, excludedBackfilled } = await run({ execute: true });
    expect([counts[ROWS], counts[VERSIONS], excludedBackfilled.diagrams]).toEqual([0, 0, 0]);
    // The revoked proof also stays, so that no later run records the same site again.
    expect(await oldRows()).toEqual([rows, versions, [expect.objectContaining({ appId: APP, cloudId: TARGET, revokedAt: '2026-12-30T00:00:00.000Z' })]]);
    expect(counts.ConnectSiteProof).toBe(0);
  });

  it('with the whole installation, when another site viewed one of its diagrams', async () => {
    await addDiagram('second');
    await addView(NEIGHBOUR, 'second');
    await expectKept('backfill-audience-differs', 2, 2);
  });

  it('with the whole installation, when another site saved a version', async () => {
    await addDiagram('second');
    await addVersion({ savedCloudId: NEIGHBOUR });
    await expectKept('backfill-version-site-differs', 2, 3);
  });

  it('when a save wrote the row: then it is not an old Connect row', async () => {
    await sql('UPDATE CustomContent SET savedCloudId = ?1 WHERE appId = ?2', TARGET, APP);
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
