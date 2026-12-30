#!/usr/bin/env node
/**
 * Hide or show both Lite links under page titles on one site. Runbook: docs/ops/byline-links.md.
 *
 *   node scripts/byline-links.mjs set    --env staging|production --cloud-id ID --state hidden|shown --by NAME --ref TICKET [--apply]
 *   node scripts/byline-links.mjs status --env staging|production --cloud-id ID
 *
 * `set` prints what it would write and changes nothing until --apply. It writes the D1 record first, then the list
 * entry in KV; the site changes on its next page update or daily job. To withdraw, set `shown`; do not delete the key.
 * --ref is a ticket or message number, not a customer name. Sign in with `npx wrangler login`;
 * set CLOUDFLARE_ACCOUNT_ID when that login has more than one account.
 */
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const ROOT = join(import.meta.dirname, '..');
/** KV_FEATURE_FLAGS and DB as in the wrangler file of the environment. */
export const TARGETS = {
  staging: { config: 'wrangler-stg.toml', namespace: 'fd87eed34f864190880a4b44d25c0e91' },
  production: { config: 'wrangler-prod.toml', namespace: 'fe9042cb20994651b0a2ef9e68f9037c' },
};
export const KEY_PREFIX = 'byline-links:';
const CLOUD_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** No quote and no control character: these values go into SQL text, which wrangler cannot bind. */
const PLAIN = /^[\p{L}\p{N}][\p{L}\p{N} ._:#/@+-]{1,99}$/u;

function wrangler(args) {
  const run = spawnSync('npx', ['wrangler', ...args], { cwd: ROOT, encoding: 'utf8' });
  if (run.error) throw run.error;
  return { ok: run.status === 0, stdout: run.stdout, stderr: run.stderr };
}

const d1 = (target, sql) => ['d1', 'execute', 'DB', '--remote', '--env', 'production', '--config', target.config, '--json', '--command', sql];
const kv = (target, ...args) => ['kv', 'key', args[0], '--namespace-id', target.namespace, '--remote', ...args.slice(1)];

export function main(argv, { run = wrangler, now = () => new Date(), log = console.log } = {}) {
  const { values, positionals: [action, ...rest] } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      env: { type: 'string' }, 'cloud-id': { type: 'string' }, state: { type: 'string' },
      by: { type: 'string' }, ref: { type: 'string' }, apply: { type: 'boolean', default: false },
    },
  });
  if ((action !== 'set' && action !== 'status') || rest.length) throw new Error('Use: set or status');
  if (!Object.hasOwn(TARGETS, values.env ?? '')) throw new Error('--env staging|production is required');
  const target = TARGETS[values.env];
  const cloudId = (values['cloud-id'] ?? '').trim().toLowerCase();
  if (!CLOUD_ID.test(cloudId)) throw new Error('--cloud-id must be the cloudId (UUID) of the site');
  const key = KEY_PREFIX + cloudId;
  const must = (args, what) => {
    const result = run(args);
    if (!result.ok) throw new Error(`${what}\n${(result.stderr || result.stdout).trim()}`);
    return result.stdout;
  };

  if (action === 'status') {
    for (const name of ['state', 'by', 'ref']) if (values[name]) throw new Error(`--${name} is only for set`);
    const rows = JSON.parse(must(d1(target, `SELECT step, state, setBy, ref, setAt, source, recordedAt FROM BylineLinksLog WHERE cloudId = '${cloudId}' ORDER BY id DESC LIMIT 20`), 'Could not read D1.'))[0].results;
    // `kv key get` fails, or prints a text, for a missing key; list answers exactly.
    const listed = JSON.parse(must(kv(target, 'list', '--prefix', key), 'Could not read KV.')).some(({ name }) => name === key);
    const entry = listed ? JSON.parse(must(kv(target, 'get', key), 'Could not read KV.')) : null;
    log(`List entry on ${values.env}: ${entry ? JSON.stringify(entry) : 'none, the site is left alone'}`);
    if (entry) {
      const applied = rows.find(({ step, state, setAt }) => step === 'applied' && state === entry.state && setAt === entry.at);
      log(applied ? `In effect since ${applied.recordedAt} (${applied.source})` : 'Not in effect yet: waiting for a page update or the daily job of the site');
    }
    for (const r of rows) log(`${r.recordedAt}  ${r.step}  ${r.state}  by ${r.setBy}  ref ${r.ref}  via ${r.source}`);
    return 0;
  }

  if (values.state !== 'hidden' && values.state !== 'shown') throw new Error('--state hidden|shown is required');
  for (const name of ['by', 'ref']) {
    if (!PLAIN.test(values[name] ?? '')) throw new Error(`--${name} is required: 2-100 letters, digits, spaces or ._:#/@+-`);
  }
  const { state, by, ref } = values;
  const at = now().toISOString();
  const value = JSON.stringify({ state, by, at, ref });
  log(`${values.env}  ${key} = ${value}`);
  if (!values.apply) {
    log('Dry run: nothing was written. Add --apply to write.');
    return 0;
  }
  must(d1(target, `INSERT INTO BylineLinksLog (cloudId, step, state, setBy, ref, setAt, source) VALUES ('${cloudId}', 'configured', '${state}', '${by}', '${ref}', '${at}', 'cli')`),
    'D1 refused the record, so the list was not changed.');
  must(kv(target, 'put', key, value), 'The D1 record is written, but the list entry is not. Run the same command again.');
  log('Written. KV can take a minute. The site changes on its next page update, or within a day; check with `status`.');
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
