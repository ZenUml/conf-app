// @vitest-environment node
import { expect, it } from 'vitest';
import { completedDeletions, runDaily } from './daily.mjs';
import { currentInstalls, dailyHistory, NOW, openMemory, seed } from './fixture.mjs';

/** Tables that a statement may read from end to end. A new name here needs a reason why the table stays small. */
const SMALL = {
  ForgeInstallation: 'one row per installation, a few thousand',
  ConnectSiteProof: 'one row per old Connect installation and run, a few hundred',
  ClientInstallation: 'Connect installations, no new ones',
  AnalyticsDailyCsat: 'one row per site and day with a rating',
  FeedbackReport: 'reports that users typed',
  TargetedSurveyClaim: 'one survey',
  TargetedSurveyLease: 'one survey',
  TargetedSurveyResponse: 'one survey',
  FullscreenRecoveryMailWebhookReceipt: 'mail to people who asked for recovery',
  McpHeadlessSession: 'headless MCP users',
  LiteWelcomeClaim: 'one welcome experiment',
  MacroDashboardCoverageInterval: 'written by hand for verified sites',
};

it('reads no large table from end to end, neither to count a due site nor to delete it', async () => {
  const env = openMemory();
  await seed(env);
  const statements = new Set();
  const DB = { ...env.DB, prepare: (sql) => (statements.add(sql), env.DB.prepare(sql)) };
  const records = [];
  const result = await runDaily({
    env: { ...env, DB }, execute: true, now: NOW, completed: completedDeletions(records), record: (line) => records.push(line),
    readInstalls: async () => currentInstalls(), history: dailyHistory((_product, daysAgo) => daysAgo > 80),
  });
  expect(result.due).toHaveLength(1);

  const tables = (await env.DB.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all()).results.map(({ name }) => name);
  const scanned = new Set();
  for (const sql of statements) {
    const parameters = Math.max(0, ...[...sql.matchAll(/\?(\d)/g)].map(([, n]) => Number(n)));
    const { results } = await env.DB.prepare(`EXPLAIN QUERY PLAN ${sql}`).bind(...Array(parameters).fill('x')).all();
    for (const { detail } of results) {
      // SEARCH without USING is the min/max form of a full read.
      const table = /^SCAN (\w+)/.exec(detail)?.[1] ?? /^SEARCH (\w+)$/.exec(detail)?.[1];
      if (tables.includes(table)) scanned.add(table);
    }
  }
  expect([...scanned].filter((table) => !(table in SMALL))).toEqual([]);
});
