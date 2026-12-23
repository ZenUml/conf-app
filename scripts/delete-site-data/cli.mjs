#!/usr/bin/env node
/** Deletes the data of one uninstalled site. See docs/ops/delete-site-data.md. */
import { appendFileSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { deleteSiteData } from './delete.mjs';
import { readCurrentInstalls, readInstallHistory } from './installs.mjs';
import { productionEnv } from './production.mjs';
import { report } from './report.mjs';

const SNAPSHOTS = join(homedir(), '.claude/cache/forge-installs');
const RECORD = join(homedir(), '.local/share/zenuml/site-deletions.jsonl');

function setting(name) {
  if (!process.env[name]) throw new Error(`Set ${name}.`);
  return process.env[name];
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { execute: { type: 'boolean' }, 'customer-requested': { type: 'boolean' }, rehearse: { type: 'boolean' } },
  });
  if (values.rehearse) {
    const { rehearse } = await import('./rehearse.mjs');
    await rehearse();
    return;
  }
  if (positionals.length !== 1) throw new Error('Usage: cli.mjs <cloudId> [--customer-requested] [--execute] | cli.mjs --rehearse');
  mkdirSync(dirname(RECORD), { recursive: true });
  const result = await deleteSiteData({
    cloudId: positionals[0],
    execute: values.execute,
    customerRequested: values['customer-requested'],
    env: productionEnv({ accountId: setting('CLOUDFLARE_ACCOUNT_ID'), token: setting('CLOUDFLARE_API_TOKEN') }),
    readInstalls: () => readCurrentInstalls({ email: setting('FORGE_EMAIL'), token: setting('FORGE_API_TOKEN') }),
    history: readInstallHistory(SNAPSHOTS),
    record: (line) => appendFileSync(RECORD, `${JSON.stringify(line)}\n`, { mode: 0o600 }),
  });
  report(result);
  if (result.remaining) console.log(`  Record: ${RECORD}`);
  else console.log(result.refusals.length > 0 ? '  Nothing was deleted.' : '  Nothing was deleted. Add --execute to delete.');
  if (result.refusals.length > 0) process.exitCode = 1;
  if (result.remaining && Object.values(result.remaining).some((n) => n > 0)) {
    console.log('  Some data is left. Run the same command again.');
    process.exitCode = 1;
  }
}

try {
  await main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
