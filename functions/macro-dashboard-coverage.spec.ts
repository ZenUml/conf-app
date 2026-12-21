import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { D1Database } from '@cloudflare/workers-types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  hourKey, rollMacroDashboardCoverage, type HealthSignals,
} from '../workers/cron-aggregate/src/macroDashboardCoverage';

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');
const migrations = [
  '0049_macro_dashboard_coverage.sql',
  '0050_macro_dashboard_isolation.sql',
  '0051_macro_dashboard_receipt_time.sql',
  '0052_macro_dashboard_product_coverage.sql',
];
const retention = '2026-11-01T00:00:00.000Z';
let sqlite: InstanceType<typeof DatabaseSync>;

const sql = {
  prepare: (query: string) => ({
    bind: (...values: Array<string | null>) => ({
      all: async () => ({ results: sqlite.prepare(query).all(...values) }),
      run: () => ({ meta: sqlite.prepare(query).run(...values) }),
    }),
  }),
  batch: async (statements: { run: () => unknown }[]) => {
    sqlite.exec('BEGIN');
    try {
      const results = statements.map(statement => statement.run());
      sqlite.exec('COMMIT');
      return results;
    } catch (error) {
      sqlite.exec('ROLLBACK');
      throw error;
    }
  },
} as unknown as D1Database;

function migrate(file: string) {
  sqlite.exec(readFileSync(new URL('./migrations/' + file, import.meta.url), 'utf8'));
}

function seed() {
  sqlite.exec(`INSERT INTO MacroDashboardFirstIngest VALUES
    ('diagramly', '2026-12-21T11:16:59.271Z'),
    ('lite', '2026-12-21T11:34:30.187Z'),
    ('full', '2026-12-21T23:26:52.818Z'),
    ('asyncapi', '2026-12-21T11:33:49.818Z')`);
}

function rows(product: string) {
  return sqlite.prepare(`SELECT completeFrom, completeUntil FROM MacroDashboardCoverageInterval
    WHERE product = ? AND cloudId IS NULL ORDER BY completeFrom`).all(product);
}

const emptyHealth = async () => ({ routes: new Map(), views: new Map() });
const run = (now: string, signals = emptyHealth) =>
  rollMacroDashboardCoverage(sql, Date.parse(now), retention, signals);

beforeEach(() => {
  sqlite = new DatabaseSync(':memory:');
  migrate('0013_add_analytics_platform.sql');
  migrations.slice(0, -1).forEach(migrate);
  seed();
});
afterEach(() => sqlite.close());

describe('dashboard coverage migration', () => {
  it('preserves site interval IDs and bounds and enforces unique, bounded product rows', () => {
    sqlite.exec(`INSERT INTO MacroDashboardCoverageInterval VALUES
      (42, 'lite', 'example-site', '2026-12-21T12:00:00.000Z', '2026-12-21T13:00:00.000Z')`);
    migrate(migrations[3]);
    expect(sqlite.prepare('SELECT * FROM MacroDashboardCoverageInterval').get()).toEqual({
      id: 42, product: 'lite', cloudId: 'example-site', isComplete: 1,
      completeFrom: '2026-12-21T12:00:00.000Z', completeUntil: '2026-12-21T13:00:00.000Z',
    });
    const write = sqlite.prepare(`INSERT INTO MacroDashboardCoverageInterval
      (product, cloudId, completeFrom, completeUntil, isComplete) VALUES ('lite', NULL, ?, ?, ?)`);
    const start = '2026-12-21T12:00:00.000Z';
    expect(() => write.run(start, '2026-12-28T12:00:00.001Z', 1)).toThrow(/CHECK constraint failed/);
    expect(() => write.run(start, '2026-12-21T13:00:00.000Z', 0)).toThrow(/CHECK constraint failed/);
    write.run(start, '2026-12-28T12:00:00.000Z', 1);
    expect(() => write.run(start, '2026-12-21T13:00:00.000Z', 1)).toThrow(/UNIQUE constraint failed/);
  });
});

describe('scheduled product coverage', () => {
  beforeEach(() => migrate(migrations[3]));

  it('starts at the later timestamp, closes 48 hours back, and extends without duplicate rows', async () => {
    const firstRun = '2026-12-24T02:00:00.000Z';
    await run(firstRun);
    expect(rows('lite')).toEqual([
      { completeFrom: '2026-12-21T11:34:30.187Z', completeUntil: '2026-12-22T00:00:00.000Z' },
      { completeFrom: '2026-12-22T00:00:00.000Z', completeUntil: '2026-12-22T02:00:00.000Z' },
    ]);
    expect(rows('diagramly')[0].completeFrom).toBe('2026-12-21T11:16:59.271Z');
    expect(rows('full')[0].completeFrom).toBe('2026-12-21T23:27:13.687Z');
    expect(rows('asyncapi')).toEqual([]);
    await run('2026-12-25T02:00:00.000Z');
    expect(rows('lite')).toEqual([
      { completeFrom: '2026-12-21T11:34:30.187Z', completeUntil: '2026-12-22T00:00:00.000Z' },
      { completeFrom: '2026-12-22T00:00:00.000Z', completeUntil: '2026-12-23T00:00:00.000Z' },
      { completeFrom: '2026-12-23T00:00:00.000Z', completeUntil: '2026-12-23T02:00:00.000Z' },
    ]);
    const probe = vi.fn(emptyHealth);
    expect(await run(firstRun, probe)).toEqual([]);
    expect(probe).not.toHaveBeenCalled();
  });

  it('leaves product-specific holes and reports them without blocking a later interval', async () => {
    const health: HealthSignals = { routes: new Map(), views: new Map() };
    health.routes.set(hourKey('lite', Date.parse('2026-12-21T13:00:00Z')),
      { requests: 50, errors: 6, disabled: 0 });
    health.views.set(hourKey('lite', Date.parse('2026-12-21T14:00:00Z')), 5);
    health.views.set(hourKey('lite', Date.parse('2026-12-21T15:00:00Z')), 7);
    sqlite.exec(`INSERT INTO MacroDashboardEvent (eventId, product, event, cloudId, occurredAt, receivedAt)
      VALUES ('late', 'lite', 'macro_viewed', 'example-site', '2026-12-21T11:00:00.000Z', '2026-12-21T15:01:00.000Z')`);
    const report = await run('2026-12-23T16:00:00.000Z', async () => health);
    expect(report.find(row => row.product === 'lite')?.gaps).toMatchObject([
      { hour: '2026-12-21T13:00:00.000Z', reasons: ['route_5xx'] },
      { hour: '2026-12-21T14:00:00.000Z', reasons: ['no_d1_receipts_with_mixpanel_views'] },
    ]);
    expect(rows('lite')).toEqual([
      { completeFrom: '2026-12-21T11:34:30.187Z', completeUntil: '2026-12-21T13:00:00.000Z' },
      { completeFrom: '2026-12-21T15:00:00.000Z', completeUntil: '2026-12-21T16:00:00.000Z' },
    ]);
    expect(rows('diagramly')).toHaveLength(1);
    await run('2026-12-24T02:00:00.000Z');
    expect(rows('lite')[0].completeUntil).toBe('2026-12-21T13:00:00.000Z');
    expect(rows('lite')[1].completeFrom).toBe('2026-12-21T15:00:00.000Z');
  });

  it('bounds catch-up to seven UTC days without skipping an unprocessed day', async () => {
    await run('2027-01-06T02:00:00.000Z');
    const firstBatch = rows('lite');
    expect(firstBatch).toHaveLength(7);
    expect(firstBatch.at(-1)?.completeUntil).toBe('2026-12-28T00:00:00.000Z');
    await run('2027-01-07T02:00:00.000Z');
    expect(rows('lite')[7].completeFrom).toBe('2026-12-28T00:00:00.000Z');
  });

  it('keeps progress and rows untouched when either health source fails', async () => {
    const time = '2026-12-24T02:00:00.000Z';
    await expect(run(time, async () => { throw new Error('source unavailable'); })).rejects.toThrow('source unavailable');
    expect(rows('lite')).toEqual([]);
    expect(sqlite.prepare('SELECT count(*) AS n FROM MacroDashboardCoverageProgress').get()).toEqual({ n: 0 });
    await run(time);
    expect(rows('lite')).toHaveLength(2);
  });
});
