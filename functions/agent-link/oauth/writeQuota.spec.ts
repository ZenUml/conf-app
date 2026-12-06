import { describe, it, expect } from 'vitest';
import { sqliteD1 } from '../../../tests/unit/fixtures/sqliteD1';
import {
  countsAsWrite,
  DEFAULT_WRITE_QUOTA,
  monthOf,
  parseWriteQuotaConfig,
  recordWrite,
  WRITE_QUOTA_CONFIG_KEY,
  wouldBlock,
  writeQuotaProps,
  type WriteQuotaEnv,
} from './writeQuota';

const CLOUD = '11111111-2222-4333-8444-555555555555';
const OTHER = '99999999-2222-4333-8444-555555555555';
const FULL_APP_ID = 'd9e4002b-120b-426b-834b-402a4a5adce7';
const LITE_APP_ID = '8ad26115-211f-4216-971b-0540f606303d';
const DAY = 24 * 60 * 60 * 1000;
const T0 = Date.parse('2026-12-10T12:00:00.000Z');
const ADDED = { result: 'added' };

function quotaDb({ forgeTable = true } = {}) {
  const migrations = ['0041_mcp_write_usage.sql'];
  if (forgeTable) migrations.unshift('0006_add_forge_installation.sql', '0007_drop_unique_constraints.sql', '0009_add_forge_cloudid.sql');
  return sqliteD1(migrations);
}

function install(sqlite: ReturnType<typeof quotaDb>['sqlite'], cloudId: string, appId: string) {
  sqlite.prepare(`INSERT OR IGNORE INTO ForgeApp (appId, name, ownerAccountId, version) VALUES (?, 'app', 'o', '1')`).run(appId);
  sqlite.prepare(`INSERT INTO ForgeInstallation (installationId, context, installerAccountId, appId, environmentId, permissions, cloudId)
    VALUES (?, ?, 'acct', ?, 'env', '{}', ?)`).run(`inst-${cloudId}-${appId}`, `ari:cloud:confluence::site/${cloudId}`, appId, cloudId);
}

/** Seed a site whose first write was long ago and whose month already holds `count` writes. */
function seedUsage(sqlite: ReturnType<typeof quotaDb>['sqlite'], cloudId: string, nowMs: number, count: number, firstWriteAgoDays = 90) {
  const first = new Date(nowMs - firstWriteAgoDays * DAY).toISOString();
  sqlite.prepare(`INSERT INTO McpWriteUsage (cloudId, month, writeCount, firstWriteAt, lastWriteAt) VALUES (?, ?, 1, ?, ?)`)
    .run(cloudId, monthOf(nowMs - firstWriteAgoDays * DAY), first, first);
  if (count > 0) {
    sqlite.prepare(`INSERT INTO McpWriteUsage (cloudId, month, writeCount, firstWriteAt, lastWriteAt) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(cloudId, month) DO UPDATE SET writeCount = excluded.writeCount`)
      .run(cloudId, monthOf(nowMs), count, new Date(nowMs).toISOString(), new Date(nowMs).toISOString());
  }
}

function envWith(db: unknown, config?: string): WriteQuotaEnv {
  return {
    DB: db as WriteQuotaEnv['DB'],
    KV_FEATURE_FLAGS: { get: async (key) => (key === WRITE_QUOTA_CONFIG_KEY ? config ?? null : null) },
  };
}

describe('which calls count', () => {
  it('counts the four write tools only when they changed Confluence', () => {
    for (const tool of ['create_diagram', 'update_diagram', 'create_page', 'update_page']) {
      expect(countsAsWrite(tool, { result: 'added' })).toBe(true);
      expect(countsAsWrite(tool, { result: 'updated' })).toBe(true);
      expect(countsAsWrite(tool, { result: 'conflict' })).toBe(false);
      expect(countsAsWrite(tool, { result: 'already_present' })).toBe(false);
    }
    expect(countsAsWrite('read_diagram', { result: 'updated' })).toBe(false);
    expect(countsAsWrite('update_diagram', undefined)).toBe(false);
  });

  it('records nothing for a call that does not count', async () => {
    const { db, sqlite } = quotaDb();
    expect(await recordWrite(envWith(db), 'create_diagram', CLOUD, { result: 'conflict' }, T0)).toBeUndefined();
    expect(await recordWrite(envWith(db), 'create_diagram', undefined, ADDED, T0)).toBeUndefined();
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM McpWriteUsage').get()).toEqual({ n: 0 });
  });
});

describe('counting', () => {
  it('numbers each write of the month, per site', async () => {
    const { db } = quotaDb();
    const env = envWith(db);
    const counts = [];
    for (let i = 0; i < 3; i++) counts.push((await recordWrite(env, 'update_diagram', CLOUD, { result: 'updated' }, T0 + i))?.monthWriteCount);
    expect(counts).toEqual([1, 2, 3]);
    expect((await recordWrite(env, 'create_page', OTHER, ADDED, T0))?.monthWriteCount).toBe(1);
  });

  it('loses no write when calls arrive together', async () => {
    const { db, sqlite } = quotaDb();
    const env = envWith(db);
    const results = await Promise.all(Array.from({ length: 25 }, () => recordWrite(env, 'create_diagram', CLOUD, ADDED, T0)));
    expect(results.map((r) => r?.monthWriteCount).sort((a, b) => a! - b!)).toEqual(Array.from({ length: 25 }, (_, i) => i + 1));
    expect(sqlite.prepare('SELECT writeCount FROM McpWriteUsage WHERE cloudId = ?').get(CLOUD)).toEqual({ writeCount: 25 });
  });

  it('starts a new count on the first UTC instant of the month, keeping the trial start', async () => {
    const { db } = quotaDb();
    const env = envWith(db);
    const lastMs = Date.parse('2026-11-30T23:59:59.999Z');
    await recordWrite(env, 'create_diagram', CLOUD, ADDED, lastMs - 1);
    expect((await recordWrite(env, 'create_diagram', CLOUD, ADDED, lastMs))?.monthWriteCount).toBe(2);
    const next = await recordWrite(env, 'create_diagram', CLOUD, ADDED, lastMs + 1);
    expect(next?.monthWriteCount).toBe(1);
    expect(next?.inTrial).toBe(true);
  });
});

describe('trial', () => {
  it('runs for trialDays from the first counted write, to the millisecond', async () => {
    const { db } = quotaDb();
    const env = envWith(db);
    expect((await recordWrite(env, 'create_diagram', CLOUD, ADDED, T0))?.inTrial).toBe(true);
    expect((await recordWrite(env, 'create_diagram', CLOUD, ADDED, T0 + 30 * DAY - 1))?.inTrial).toBe(true);
    expect((await recordWrite(env, 'create_diagram', CLOUD, ADDED, T0 + 30 * DAY))?.inTrial).toBe(false);
  });

  it('measures any write past the limit inside the trial as not blocked', async () => {
    const { db, sqlite } = quotaDb();
    seedUsage(sqlite, CLOUD, T0, 100, 10);
    const quota = await recordWrite(envWith(db), 'create_diagram', CLOUD, ADDED, T0);
    expect(quota).toMatchObject({ monthWriteCount: 101, inTrial: true, wouldBlock: false });
  });
});

describe('would_block', () => {
  it('blocks the 31st write after the trial on a site without Full, not the 30th', async () => {
    const { db, sqlite } = quotaDb();
    install(sqlite, CLOUD, LITE_APP_ID);
    seedUsage(sqlite, CLOUD, T0, 29);
    const env = envWith(db);
    expect(await recordWrite(env, 'update_page', CLOUD, { result: 'updated' }, T0)).toEqual({
      monthWriteCount: 30, inTrial: false, fullStatus: 'not_installed', wouldBlock: false,
    });
    expect(await recordWrite(env, 'update_page', CLOUD, { result: 'updated' }, T0)).toEqual({
      monthWriteCount: 31, inTrial: false, fullStatus: 'not_installed', wouldBlock: true,
    });
  });

  it('never blocks a site with a Full install record, bare id or ARI', async () => {
    for (const appId of [FULL_APP_ID, `ari:cloud:ecosystem::app/${FULL_APP_ID}`]) {
      const { db, sqlite } = quotaDb();
      install(sqlite, CLOUD, appId);
      seedUsage(sqlite, CLOUD, T0, 200);
      expect(await recordWrite(envWith(db), 'create_diagram', CLOUD, ADDED, T0)).toMatchObject({ fullStatus: 'installed', wouldBlock: false });
    }
  });

  it('says unknown, and leaves would_block out, when Full cannot be looked up and only Full would decide', async () => {
    const { db, sqlite } = quotaDb({ forgeTable: false });
    seedUsage(sqlite, CLOUD, T0, 40);
    const quota = await recordWrite(envWith(db), 'create_diagram', CLOUD, ADDED, T0);
    expect(quota).toMatchObject({ monthWriteCount: 41, fullStatus: 'unknown' });
    expect(quota?.wouldBlock).toBeUndefined();
    expect(writeQuotaProps(quota)).toEqual({
      quota_month_write_count: 41, quota_in_trial: false, quota_full_status: 'unknown', quota_would_block: undefined,
    });
  });

  it('still says not blocked under the limit when Full is unknown', () => {
    expect(wouldBlock(30, false, 'unknown', 30)).toBe(false);
    expect(wouldBlock(31, true, 'unknown', 30)).toBe(false);
    expect(wouldBlock(31, false, 'unknown', 30)).toBeUndefined();
  });
});

describe('config', () => {
  it('reads the limit and trial length from KV_FEATURE_FLAGS', async () => {
    const { db, sqlite } = quotaDb();
    seedUsage(sqlite, CLOUD, T0, 2, 3);
    const quota = await recordWrite(envWith(db, '{"monthlyWriteLimit":2,"trialDays":2}'), 'create_diagram', CLOUD, ADDED, T0);
    expect(quota).toMatchObject({ monthWriteCount: 3, inTrial: false, fullStatus: 'not_installed', wouldBlock: true });
  });

  it('keeps the default for any missing or invalid field', () => {
    expect(parseWriteQuotaConfig(null)).toEqual(DEFAULT_WRITE_QUOTA);
    expect(parseWriteQuotaConfig('not json')).toEqual(DEFAULT_WRITE_QUOTA);
    expect(parseWriteQuotaConfig('[1]')).toEqual(DEFAULT_WRITE_QUOTA);
    expect(parseWriteQuotaConfig('{"monthlyWriteLimit":50}')).toEqual({ monthlyWriteLimit: 50, trialDays: 30 });
    expect(parseWriteQuotaConfig('{"monthlyWriteLimit":0,"trialDays":"7"}')).toEqual(DEFAULT_WRITE_QUOTA);
    expect(DEFAULT_WRITE_QUOTA).toEqual({ monthlyWriteLimit: 30, trialDays: 30 });
  });

  it('measures against the defaults when the KV read throws', async () => {
    const { db } = quotaDb();
    const env: WriteQuotaEnv = { DB: db as never, KV_FEATURE_FLAGS: { get: async () => { throw new Error('kv down'); } } };
    expect((await recordWrite(env, 'create_diagram', CLOUD, ADDED, T0))?.monthWriteCount).toBe(1);
  });
});

describe('failure', () => {
  it('returns nothing, and does not throw, when the count cannot be written', async () => {
    const broken = { prepare: () => ({ bind() { return this; }, first: async () => null }), batch: async () => { throw new Error('D1 down'); } };
    expect(await recordWrite(envWith(broken), 'create_diagram', CLOUD, ADDED, T0)).toBeUndefined();
    expect(await recordWrite(envWith({ prepare: () => ({}) }), 'create_diagram', CLOUD, ADDED, T0)).toBeUndefined();
    expect(writeQuotaProps(undefined)).toEqual({});
  });
});
