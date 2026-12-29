#!/usr/bin/env node
/** Gives the diagrams of old Connect installations their site. Changes nothing without --execute. See docs/ops/connect-diagram-sites.md. */
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { collect, QUERIES } from './evidence.mjs';
import { check, clearColumn, fill, review, undo } from './fill.mjs';
import { makePlan, withListedSites } from './plan.mjs';

// These files name sites. They stay on this computer, outside the repository.
const FOLDER = join(homedir(), '.local/share/zenuml/connect-diagram-sites');
const file = (name) => join(FOLDER, name);
// Only the first trial, which wrote CustomContent.cloudId, has this record.
const RECORD = file('record.jsonl');
const BACKUP = file('trial-backup.jsonl');
const INSTALL_LISTS = join(homedir(), '.claude/cache/forge-installs');
const USAGE = `Usage: cli.mjs collect [--read]
       cli.mjs plan --licenses <Marketplace licence export.json>
       cli.mjs fill [--app-id <number> ...] [--prove-again <number> ...] [--execute --max-diagrams <number>]
       cli.mjs review [--execute]
       cli.mjs check
       cli.mjs undo --batch <time of the run> [--app-id <number>] [--execute]
       cli.mjs clear-column [--app-id <number>] [--execute]`;

const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
function save(name, value) {
  mkdirSync(FOLDER, { recursive: true, mode: 0o700 });
  writeFileSync(file(name), `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
}
const appendTo = (path) => (line) => appendFileSync(path, `${JSON.stringify(line)}\n`, { mode: 0o600 });
const lines = () => (existsSync(RECORD) ? readFileSync(RECORD, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)) : []);

function setting(name) {
  if (!process.env[name]) throw new Error(`Set ${name}.`);
  return process.env[name];
}

async function database({ write = false } = {}) {
  const { account_id: account, api_token: readToken } = write ? {} : readJson(join(homedir(), '.config/zenuml/d1-readonly.json'));
  const accountId = write ? setting('CLOUDFLARE_ACCOUNT_ID') : account;
  const token = write ? setting('CLOUDFLARE_API_TOKEN') : readToken;
  const { productionEnv } = await import('../delete-site-data/production.mjs');
  return productionEnv({ accountId, token, onlyD1: true }).DB;
}

function number(value, name) {
  if (!/^[1-9]\d*$/.test(value ?? '')) throw new Error(`${name} needs a number.`);
  return Number(value);
}

function oneApp(ids = []) {
  if (ids.length > 1) throw new Error('This command takes one --app-id.');
  return ids.length === 0 ? undefined : number(ids[0], '--app-id');
}

/** The rows of all saved Forge install lists, and the time of the oldest among the last complete lists of the products. */
async function listed() {
  const { readInstallHistory } = await import('../delete-site-data/installs.mjs');
  const products = Object.values(readInstallHistory(INSTALL_LISTS));
  const last = products.map((lists) => Math.max(0, ...lists.filter(({ complete }) => complete).map(({ at }) => at)));
  return { rows: products.flat().flatMap((list) => list.rows), installListsAt: last.every((at) => at > 0) ? new Date(Math.min(...last)).toISOString() : null };
}

const COMMANDS = {
  async collect({ read }) {
    if (!read) {
      for (const [name, { sql }] of Object.entries(QUERIES)) console.log(`${name}: ${sql.replace(/\s+/g, ' ')}`);
      console.log('Nothing was read. Add --read to send these statements to production D1 with the read-only token.');
      return;
    }
    save('evidence.json', await collect(await database(), { trial: lines() }));
    console.log(`Saved ${file('evidence.json')}`);
  },
  async plan({ licenses }) {
    if (!licenses) throw new Error('--licenses needs a file.');
    const evidence = readJson(file('evidence.json'));
    const { rows, installListsAt } = await listed();
    // The export has no time inside, so this is when its file was saved.
    const licencesAt = statSync(licenses).mtime.toISOString();
    const before = existsSync(file('plan.json')) ? readJson(file('plan.json')).licencesAt : undefined;
    if (before > licencesAt) throw new Error(`This licence export is from ${licencesAt}, older than the one of the last plan, ${before}. Use the newest export.`);
    const plan = makePlan({ ...evidence, licencesAt, installListsAt, sites: withListedSites(evidence.sites, rows) }, readJson(licenses));
    save('plan.json', plan);
    console.log(JSON.stringify(plan.totals, null, 2));
  },
  async fill({ execute, 'max-diagrams': max, 'app-id': ids, 'prove-again': again = [] }) {
    const maxDiagrams = execute ? number(max, '--max-diagrams') : undefined;
    const plan = readJson(file('plan.json'));
    const result = await fill({
      plan, appIds: ids?.map((id) => number(id, '--app-id')), proveAgain: again.map((id) => number(id, '--prove-again')),
      execute, maxDiagrams, db: execute ? await database({ write: true }) : undefined,
    });
    console.log(result);
    if (result.revokedBefore?.length > 0) console.log(`Not recorded, because it was revoked for the same site: ${result.revokedBefore.join(', ')}. Name an installation with --prove-again to record it.`);
    if (!execute) console.log('Nothing was written.');
  },
  async review({ execute }) {
    const result = await review({ plan: readJson(file('plan.json')), execute, db: await database({ write: execute }) });
    console.log(JSON.stringify(result, null, 2));
    if (!execute) console.log('Nothing was written.');
    if (result.contradicted.length > 0) process.exitCode = 1;
  },
  async check() {
    const result = await check({ db: await database() });
    console.log(JSON.stringify(result, null, 2));
    if (!result.ok) process.exitCode = 1;
  },
  async undo({ execute, batch, 'app-id': ids }) {
    if (!batch) throw new Error('undo needs --batch.');
    console.log(await undo({ batch, appId: oneApp(ids), execute, db: await database({ write: execute }) }));
    if (!execute) console.log('Nothing was written.');
  },
  async 'clear-column'({ execute, 'app-id': ids }) {
    console.log(JSON.stringify(await clearColumn({ lines: lines(), record: appendTo(RECORD), backup: appendTo(BACKUP), appId: oneApp(ids), execute, db: await database({ write: execute }) }), null, 2));
    if (!execute) console.log('Nothing was written.');
  },
};

try {
  const { values, positionals: [command, ...rest] } = parseArgs({
    allowPositionals: true,
    options: { read: { type: 'boolean' }, execute: { type: 'boolean' }, licenses: { type: 'string' }, 'max-diagrams': { type: 'string' }, batch: { type: 'string' }, 'app-id': { type: 'string', multiple: true }, 'prove-again': { type: 'string', multiple: true } },
  });
  if (!Object.hasOwn(COMMANDS, command ?? '') || rest.length > 0) throw new Error(USAGE);
  await COMMANDS[command](values);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
