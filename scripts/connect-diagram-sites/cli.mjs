#!/usr/bin/env node
/** Gives the diagrams of old Connect installations their site. Changes nothing without --execute. See docs/ops/connect-diagram-sites.md. */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { collect, QUERIES } from './evidence.mjs';
import { check, fill, undo } from './fill.mjs';
import { makePlan, withListedSites } from './plan.mjs';

// These files name sites. They stay on this computer, outside the repository.
const FOLDER = join(homedir(), '.local/share/zenuml/connect-diagram-sites');
const file = (name) => join(FOLDER, name);
const RECORD = file('record.jsonl');
const INSTALL_LISTS = join(homedir(), '.claude/cache/forge-installs');
const USAGE = `Usage: cli.mjs collect [--read]
       cli.mjs plan --licenses <Marketplace licence export.json>
       cli.mjs fill [--app-id <number> ...] [--execute --max-rows <number>]
       cli.mjs check
       cli.mjs undo [--app-id <number>] [--execute]`;

const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
function save(name, value) {
  mkdirSync(FOLDER, { recursive: true, mode: 0o700 });
  writeFileSync(file(name), `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
}
const record = (line) => appendFileSync(RECORD, `${JSON.stringify(line)}\n`, { mode: 0o600 });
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

/** The rows of all saved Forge install lists. */
async function listed() {
  const { readInstallHistory } = await import('../delete-site-data/installs.mjs');
  return Object.values(readInstallHistory(INSTALL_LISTS)).flat().flatMap((list) => list.rows);
}

const COMMANDS = {
  async collect({ read }) {
    if (!read) {
      for (const [name, { sql }] of Object.entries(QUERIES)) console.log(`${name}: ${sql.replace(/\s+/g, ' ')}`);
      console.log('Nothing was read. Add --read to send these statements to production D1 with the read-only token.');
      return;
    }
    save('evidence.json', await collect(await database()));
    console.log(`Saved ${file('evidence.json')}`);
  },
  async plan({ licenses }) {
    if (!licenses) throw new Error('--licenses needs a file.');
    const evidence = readJson(file('evidence.json'));
    const plan = makePlan({ ...evidence, sites: withListedSites(evidence.sites, await listed()) }, readJson(licenses));
    save('plan.json', plan);
    console.log(JSON.stringify(plan.totals, null, 2));
  },
  async fill({ execute, 'max-rows': maxRows, 'app-id': ids }) {
    const limit = execute ? number(maxRows, '--max-rows') : undefined;
    const plan = readJson(file('plan.json'));
    console.log(await fill({ plan, record, appIds: ids?.map((id) => number(id, '--app-id')), execute, maxRows: limit, db: execute ? await database({ write: true }) : undefined }));
    if (!execute) console.log('Nothing was written.');
  },
  async check() {
    const result = await check({ db: await database(), records: lines() });
    console.log(JSON.stringify(result, null, 2));
    if (!result.ok) process.exitCode = 1;
  },
  async undo({ execute, 'app-id': ids = [] }) {
    if (ids.length > 1) throw new Error('undo takes one --app-id.');
    const only = ids.length === 0 ? undefined : number(ids[0], '--app-id');
    console.log(await undo({ lines: lines(), record, execute, appId: only, db: execute ? await database({ write: true }) : undefined }));
    if (!execute) console.log('Nothing was written.');
  },
};

try {
  const { values, positionals: [command, ...rest] } = parseArgs({
    allowPositionals: true,
    options: { read: { type: 'boolean' }, execute: { type: 'boolean' }, licenses: { type: 'string' }, 'max-rows': { type: 'string' }, 'app-id': { type: 'string', multiple: true } },
  });
  if (!Object.hasOwn(COMMANDS, command ?? '') || rest.length > 0) throw new Error(USAGE);
  await COMMANDS[command](values);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
