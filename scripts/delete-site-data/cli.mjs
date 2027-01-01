#!/usr/bin/env node
/** Deletes the data of uninstalled sites: one by cloudId, or each day those that are due. See docs/ops/delete-site-data.md. */
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { completedDeletions, runDaily } from './daily.mjs';
import { countWithoutSite, deleteSiteData } from './delete.mjs';
import { readCurrentInstalls, readInstallHistory } from './installs.mjs';
import { productionEnv } from './production.mjs';
import { formatReconcile, reconcile } from './reconcile.mjs';
import { report, reportDaily } from './report.mjs';

const SNAPSHOTS = process.env.CONF_APP_INSTALL_LISTS || join(homedir(), '.claude/cache/forge-installs');
const RECORD = join(homedir(), '.local/share/zenuml/site-deletions.jsonl');
const READ_ONLY_D1 = process.env.CONF_APP_D1_READONLY_CONFIG || join(homedir(), '.config/zenuml/d1-readonly.json');
const FORGE_ENV = join(import.meta.dirname, '../../.env.forge.local');

function setting(name) {
  if (!process.env[name]) throw new Error(`Set ${name}.`);
  return process.env[name];
}

const readInstalls = () => readCurrentInstalls({ email: setting('FORGE_EMAIL'), token: setting('FORGE_API_TOKEN') });
const record = (line) => appendFileSync(RECORD, `${JSON.stringify(line)}\n`, { mode: 0o600 });
const fullAccess = () => productionEnv({ accountId: setting('CLOUDFLARE_ACCOUNT_ID'), token: setting('CLOUDFLARE_API_TOKEN') });

/** A daily count uses the read-only D1 token, so it cannot delete anything. */
function readOnlyD1() {
  const { account_id: accountId, api_token: token } = JSON.parse(readFileSync(READ_ONLY_D1, 'utf8'));
  return productionEnv({ accountId, token, onlyD1: true });
}

const readRecord = () => (existsSync(RECORD) ? readFileSync(RECORD, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)) : []);

/** Compares the lists with D1 and prints numbers only. Without the deletion record it says so: finished sites then look due. */
async function compare() {
  if (!existsSync(RECORD)) console.log('NO DELETION RECORD on this computer: a site that was already deleted can be in these numbers.');
  const result = await reconcile({
    db: readOnlyD1().DB, readInstalls, history: readInstallHistory(SNAPSHOTS), completed: completedDeletions(readRecord()), limits: { pause: 250 },
  });
  console.log(formatReconcile(result));
  if (result.status !== 'read') process.exitCode = 1;
}

async function daily({ execute, expected }) {
  if (expected !== undefined && !/^\d+$/.test(expected)) throw new Error('--expected needs a number.');
  const result = await runDaily({
    env: execute ? fullAccess() : readOnlyD1(), readInstalls, history: readInstallHistory(SNAPSHOTS),
    completed: completedDeletions(readRecord()), record, execute, expected: expected === undefined ? undefined : Number(expected),
  });
  reportDaily(result);
  if (!result.ok) process.exitCode = 1;
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { execute: { type: 'boolean' }, 'customer-requested': { type: 'boolean' }, rehearse: { type: 'boolean' }, daily: { type: 'boolean' }, reconcile: { type: 'boolean' }, expected: { type: 'string' } },
  });
  if (values.rehearse) {
    const { rehearse } = await import('./rehearse.mjs');
    await rehearse();
    return;
  }
  if (values.reconcile && (positionals.length > 0 || Object.keys(values).length > 1)) throw new Error('--reconcile takes nothing else.');
  if (!values.reconcile && (positionals.length !== (values.daily ? 0 : 1) || (values.daily ? values['customer-requested'] : values.expected !== undefined))) {
    throw new Error('Usage: cli.mjs <cloudId> [--customer-requested] [--execute] | cli.mjs --daily [--execute [--expected <number>]] | cli.mjs --reconcile | cli.mjs --rehearse');
  }
  if (existsSync(FORGE_ENV)) process.loadEnvFile(FORGE_ENV);
  if (values.reconcile) {
    await compare();
    return;
  }
  mkdirSync(dirname(RECORD), { recursive: true });
  if (values.daily) {
    await daily(values);
    return;
  }
  const env = fullAccess();
  const result = await deleteSiteData({
    cloudId: positionals[0],
    execute: values.execute,
    customerRequested: values['customer-requested'],
    env,
    readInstalls,
    history: readInstallHistory(SNAPSHOTS),
    record,
  });
  report({ ...result, withoutSite: await countWithoutSite(env.DB) });
  if (result.remaining) console.log(`  Record: ${RECORD}`);
  else console.log(result.refusals.length > 0 ? '  Nothing was deleted.' : '  Nothing was deleted. Add --execute to delete.');
  if (result.refusals.length > 0) process.exitCode = 1;
  if (result.remaining && Object.values(result.remaining).some((n) => n > 0)) {
    console.log(result.excluded.diagrams + result.excludedBackfilled.diagrams > 0 ? '  Excluded diagrams are left. A new run does not delete them.' : '  Some data is left. Run the same command again.');
    process.exitCode = 1;
  }
}

try {
  await main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
