// @vitest-environment node
/** Only a diagram whose ownership is proven is deleted. Every other diagram stays whole and is counted. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { onRequest } from '../../functions/forge-custom-content';
import { getCustomContentFromConfluenceForForge } from '../../functions/utils/confluenceUtils';
import { completedDeletions, runDaily } from './daily.mjs';
import { deleteSiteData } from './delete.mjs';
import { currentInstalls, dailyHistory, everything, insert, installHistory, NEIGHBOUR, NOW, openMemory, seed, TARGET } from './fixture.mjs';
import { report } from './report.mjs';

vi.mock('../../functions/utils/confluenceUtils', () => ({ getCustomContentFromConfluenceForForge: vi.fn() }));
vi.spyOn(console, 'log').mockImplementation(() => {});

const APP = '8ad26115-211f-4216-971b-0540f606303d';
const FULL = 'd9e4002b-120b-426b-834b-402a4a5adce7';
const ID = 'checked';
const MADE = '2026-12-25T08:00:00.123Z';
const LATER = '2026-12-28T00:00:00.000Z';

let env;
beforeEach(async () => { env = openMemory(); await seed(env); });

/** Without `savedCloudId` as releases from before migration 0053 wrote it. */
const addVersion = (versionNumber, createdAt = MADE, appId = APP, savedCloudId = null) => insert(env.DB, 'CustomContentVersion', { savedCloudId, appId, contentId: ID, versionNumber, createdAt, seed: ID }).run();
const addView = (cloudId, forgeAppId = APP) => insert(env.DB, 'DiagramAudience', { cloudId, forgeAppId, customContentId: ID, seed: ID }).run();
/** One more diagram of the target, with two versions. */
async function addDiagram(createdAt = MADE, appId = APP, savedCloudId = TARGET) {
  await insert(env.DB, 'CustomContent', { cloudId: TARGET, savedCloudId, appId, contentId: ID, createdAt, seed: ID }).run();
  await addVersion(1, createdAt, appId);
  await addVersion(2, createdAt, appId);
}

/** Saves one version of the diagram through the app's own writer. */
async function save(version, savedAt, site = TARGET) {
  vi.mocked(getCustomContentFromConfluenceForForge).mockResolvedValue({
    id: ID, type: 'synthetic', spaceId: '7', pageId: '8', title: 'synthetic', status: 'current', createdAt: MADE,
    body: { raw: { value: 'synthetic diagram' } }, version: { number: version, authorId: 'account-1', createdAt: savedAt },
  });
  const request = new Request('https://local.invalid', { method: 'POST', headers: { 'x-forge-oauth-user': 'fake' }, body: JSON.stringify({ contentId: ID }) });
  const response = await onRequest({ request, env, data: { forgeContext: { apiBaseUrl: `https://api.atlassian.com/ex/confluence/${site}`, forgeAppId: APP } } });
  expect(response.status).toBe(200);
}

const checkedRows = async () => {
  const { CustomContent, CustomContentVersion } = await everything(env);
  return [CustomContent, CustomContentVersion].map((rows) => rows.filter(({ contentId }) => contentId === ID));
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

/** Counts, then deletes: the checked diagram stays whole, both runs say why, and the three proven diagrams go. */
async function expectKept(reason) {
  const before = await checkedRows();
  const versions = before[1].length;
  const planned = await run();
  const executed = await run({ execute: true });
  expect(await checkedRows()).toEqual(before);
  for (const { excluded, output, refusals } of [planned, executed]) {
    expect(refusals).toEqual([]);
    expect(excluded).toEqual({ diagrams: 1, versions, reasons: { [reason]: { diagrams: 1, versions } } });
    expect(output).toContain(`EXCLUDED 1 diagrams and ${versions} versions`);
    expect(output).toContain(`${reason}: 1 diagrams, ${versions} versions; `);
  }
  expect(executed.output).toMatch(/AtlassianInstance +1 +deleted 0, left 1/);
  expect(planned.counts).toMatchObject({ CustomContent: 3, CustomContentVersion: 6 });
  expect(executed.deleted).toMatchObject({ CustomContent: 3, CustomContentVersion: 6 });
  expect(executed.remaining).toMatchObject({ CustomContent: 1, CustomContentVersion: versions });
  expect(executed.records.at(-1)).toMatchObject({ event: 'incomplete', remaining: 1 + versions });
}

async function expectDeleted() {
  const { deleted, excluded, records } = await run({ execute: true });
  expect(await checkedRows()).toEqual([[], []]);
  expect(deleted).toMatchObject({ CustomContent: 4, CustomContentVersion: 8 });
  expect(excluded).toEqual({ diagrams: 0, versions: 0, reasons: {} });
  expect(records.at(-1)).toMatchObject({ event: 'completed' });
}

describe('a diagram is deleted', () => {
  it('when the app saved it with its cloudId and all records agree', async () => {
    await save(1, MADE);
    await save(2, MADE);
    await addView(TARGET);
    await expectDeleted();
  });

  it.each([[APP, '2026-12-24T00:00:00.000Z'], [FULL, '2026-12-27T00:00:00.000Z']])('when app %s made it at %s, the first moment that counts for that app', async (appId, createdAt) => {
    await addDiagram(createdAt, appId);
    await expectDeleted();
  });

  it('when it was edited later: each version names the site that saved it', async () => {
    await save(1, MADE);
    await save(2, LATER);
    await expectDeleted();
  });

  it('when an older release saved the first version and a later save names the site', async () => {
    await addDiagram();
    await env.DB.prepare('DELETE FROM CustomContentVersion WHERE contentId = ?1 AND versionNumber = 2').bind(ID).run();
    await save(2, LATER);
    await expectDeleted();
  });

  it('when only the view records of another app differ', async () => {
    await addDiagram();
    await addView(NEIGHBOUR, 'app-other');
    await expectDeleted();
  });
});

describe('a diagram stays', () => {
  it('when an older release saved a version later, with a date of its own and no site', async () => {
    await save(1, MADE);
    await addVersion(2, LATER);
    await expectKept('version-date-differs');
  });

  it('when its cloudId was filled in later: only a save writes savedCloudId', async () => {
    await addDiagram(MADE, APP, null);
    await expectKept('cloudid-not-saved');
  });

  it('when a save of another site wrote the row last', async () => {
    await addDiagram(MADE, APP, NEIGHBOUR);
    await expectKept('cloudid-not-saved');
  });

  it('when a save of another site wrote a version, also with the same date', async () => {
    await save(1, MADE);
    await addVersion(2, MADE, APP, NEIGHBOUR);
    await expectKept('version-site-differs');
  });

  it.each([['also', [TARGET, NEIGHBOUR]], ['only', [NEIGHBOUR]]])('when the view records %s name another cloudId', async (_word, viewers) => {
    await addDiagram();
    for (const cloudId of viewers) await addView(cloudId);
    await expectKept('audience-differs');
  });

  it.each(['2026-05-01T00:00:00.789Z', '2026-12-05T08:00:00.123Z', '2026-12-23T23:59:59.999Z', '', 'damaged'])('when it was made before versions had their own dates, or has no valid date: "%s"', async (createdAt) => {
    await addDiagram(createdAt);
    await expectKept('no-version-dates');
  });

  it.each([['Full, whose backend saves version dates later than Lite', FULL, '2026-12-26T23:59:59.999Z'], ['an unknown app', 'app-other', LATER]])('when it was made by %s', async (_name, appId, createdAt) => {
    await addDiagram(createdAt, appId);
    await expectKept('no-version-dates');
  });
});

describe('a site that is a full copy of another: same content ID, space, page and creation date', () => {
  it('loses nothing of the other site, which can still save its diagram', async () => {
    await save(1, MADE, NEIGHBOUR);
    // As a release from before migration 0053 left it.
    for (const table of ['CustomContent', 'CustomContentVersion']) await env.DB.prepare(`UPDATE ${table} SET savedCloudId = NULL WHERE contentId = ?1`).bind(ID).run();
    await save(2, LATER);
    const before = await checkedRows();
    await run({ execute: true });
    expect(await checkedRows()).toEqual(before);
    expect(before[0]).toMatchObject([{ cloudId: NEIGHBOUR, latestVersionNumber: 1 }]);
    await save(3, LATER, NEIGHBOUR);
    expect((await checkedRows())[0]).toMatchObject([{ cloudId: NEIGHBOUR, savedCloudId: NEIGHBOUR, latestVersionNumber: 3 }]);
  });
});

describe('a record that appears after the count', () => {
  /** Runs `change` right before the first statement that deletes from `table`. */
  function before(table, change) {
    let done = false;
    const wrap = (statement) => ({
      ...statement,
      bind: (...values) => wrap(statement.bind(...values)),
      all: async () => { if (!done) { done = true; await change(); } return statement.all(); },
    });
    const prepare = (sql) => (sql.startsWith(`DELETE FROM ${table} `) ? wrap(env.DB.prepare(sql)) : env.DB.prepare(sql));
    return { ...env, DB: { ...env.DB, prepare } };
  }

  it.each([
    ['a version, before the versions go', 'CustomContentVersion', () => addVersion(9, LATER), 3],
    ['a view, before the versions go', 'CustomContentVersion', () => addView(NEIGHBOUR), 2],
    ['a version, between the versions and the row', 'CustomContent', () => addVersion(9, LATER), 1],
  ])('still counts: %s', async (_name, table, change, versions) => {
    await addDiagram();
    let kept;
    const { excluded, remaining, records } = await run({ execute: true, env: before(table, async () => { await change(); kept = await checkedRows(); }) });
    expect(kept[1]).toHaveLength(versions);
    expect(await checkedRows()).toEqual(kept);
    expect(excluded).toMatchObject({ diagrams: 1, versions });
    expect(remaining).toMatchObject({ CustomContent: 1, CustomContentVersion: versions });
    expect(records.at(-1).event).toBe('incomplete');
  });
});

describe('the daily run', () => {
  const daily = (options) => runDaily({
    env, readInstalls: async () => currentInstalls(), history: dailyHistory((_product, daysAgo) => daysAgo > 80), now: NOW, completed: new Map(), record: () => {}, ...options,
  });

  it('reports the excluded diagrams when it only counts, with D1 alone', async () => {
    await addDiagram();
    await addVersion(3, LATER);
    const all = await everything(env);
    const { ok, sites } = await daily({ env: { DB: env.DB } });
    expect(ok).toBe(false);
    expect(sites[0].excluded).toMatchObject({ diagrams: 1, versions: 3 });
    expect(await everything(env)).toEqual(all);
  });

  it('changes nothing on a second run and never reports the site as finished', async () => {
    await addDiagram();
    await addVersion(3, LATER);
    const records = [];
    const execute = () => daily({ completed: completedDeletions(records), record: (line) => records.push(line), execute: true });
    const first = await execute();
    const after = await everything(env);
    const second = await execute();
    expect(await everything(env)).toEqual(after);
    for (const { ok, due, sites } of [first, second]) {
      expect({ ok, due }).toEqual({ ok: false, due: [TARGET] });
      expect(sites[0].excluded).toMatchObject({ diagrams: 1, versions: 3 });
    }
    expect(after.AtlassianInstance.map(({ cloudId }) => cloudId)).toContain(TARGET);
    expect(records.map(({ event }) => event)).not.toContain('completed');
    expect(records.filter(({ event }) => event === 'started').map(({ excluded }) => excluded)).toEqual([{ diagrams: 1, versions: 3 }, { diagrams: 1, versions: 3 }]);
    expect(JSON.stringify(records)).not.toMatch(/00000000-0000|example-gone|synthetic/);
  });
});

describe('data found only by a domain', () => {
  it('stays and is reported, because a domain does not prove whose data it is', async () => {
    await insert(env.DB, 'ClientInstallation', { clientDomain: 'example-gone', seed: 'second' }).run();
    const before = await everything(env);
    const { byDomain, output, refusals, records } = await run({ execute: true });
    const after = await everything(env);
    expect(refusals).toEqual([]);
    for (const table of ['ClientInstallation', 'AnalyticsDailyCsat', 'MacroIconRequest', 'confluence_plugin_features']) expect(after[table], table).toEqual(before[table]);
    expect(after.KV_FEATURE_FLAGS.filter((name) => name.includes('example-gone'))).toEqual(before.KV_FEATURE_FLAGS.filter((name) => name.includes('example-gone')));
    expect(byDomain).toEqual({ 'example-gone': { 'macro counts (domain)': 1, 'first email': 1, 'insert hint': 1, 'welcome pilot': 1, ClientInstallation: 2, AnalyticsDailyCsat: 1, MacroIconRequest: 1 } });
    expect(output).toContain('NOT DELETED, found only by the domain example-gone: ClientInstallation 2, ');
    expect(records.at(-1)).toMatchObject({ event: 'completed', byDomain: 8 });
  });
});
