#!/usr/bin/env node
// Removes per-PR Forge development environments (`pr-N`, created by
// .github/workflows/pr-dev-environment.yml) once their PR is closed.
//
//   node scripts/ci/pr-dev-env-sweep.mjs plan          list pr-N environments whose PR is closed
//   node scripts/ci/pr-dev-env-sweep.mjs cleanup <N>   uninstall pr-N from every site, delete it
//
// The close-triggered job in pr-dev-environment.yml runs `cleanup` once. The
// scheduled sweeper (pr-dev-environment-sweeper.yml) runs `plan`, then
// `cleanup` for each result, so a close-time run that failed or never ran is
// retried until the environment is gone.
//
// Unlike the shell version this replaced, every Forge call must succeed and
// parse: a failed `forge install list` stops the run instead of reading as
// "no installs", and an `environments list` table without its header stops the
// run instead of reading as "no environments".
//
// `forge install list` can also succeed and miss rows: Forge pages can shift
// during the read. So every read must match the API's own totalCount
// (readInstalls). If it still does not after READ_ATTEMPTS, the run fails and
// uninstalls and deletes nothing more; the next daily sweep tries again.
//
// Only names matching ^pr-[0-9]+$ are ever touched. The shared PR slot is
// named `pr` (no number) and never matches.
//
// Env: GH_TOKEN, GITHUB_REPOSITORY (GitHub API); FORGE_EMAIL, FORGE_API_TOKEN
// (Forge CLI); DRY_RUN=true logs what would be removed and changes nothing;
// GRACE_MINUTES (default 60) leaves recently closed PRs to the close-time job.
import { execFile } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import yaml from 'js-yaml';

const PR_ENV = /^pr-([0-9]+)$/;
const READ_ATTEMPTS = 3;
const COUNT_QUERY = `query installCount($filter: AppInstallationsByAppFilter!) {
  ecosystem { appInstallationsByApp(filter: $filter, first: 1) { totalCount } } }`;

export function parseEnvironmentNames(table) {
  // `forge environments list` has no --json (CLI 13.5). Its table columns are
  // Environment ID | Type | Name | Last deployed at, separated by `│`.
  if (!/Environment ID/.test(table) || !/│\s*Name\s*│/.test(table)) {
    throw new Error(`Unexpected \`forge environments list\` output:\n${table}`);
  }
  const names = [];
  for (const line of table.split('\n')) {
    const cells = line.split('│');
    // A data row: '', id, type, name, last deployed, ''.
    if (cells.length < 6) continue;
    const name = cells[3].trim();
    if (name && name !== 'Name') names.push(name);
  }
  return names;
}

export function prNumbersOf(environmentNames) {
  return [...new Set(environmentNames.map(name => PR_ENV.exec(name)?.[1]).filter(Boolean))]
    .map(Number)
    .sort((a, b) => a - b);
}

export function parseInstalls(json) {
  let installs;
  try {
    installs = JSON.parse(json);
  } catch {
    // The output can hold customer sites and Actions logs are public: do not print it.
    throw new Error(`\`forge install list --json\` did not return JSON (${json.length} characters)`);
  }
  if (!Array.isArray(installs)) throw new TypeError('`forge install list --json` did not return an array');
  return installs;
}

export class IncompleteRead extends Error {}

// Every installation of the app, in all environments. A read is complete only
// when totalCount, taken before and after the list, equals the number of unique
// installation IDs both times. Same rule as
// .claude/skills/forge-installs/scripts/check.py.
export async function readInstalls({ environment, forge, countInstalls, log }) {
  for (let attempt = 1; ; attempt++) {
    try {
      const before = await countInstalls();
      const rows = parseInstalls(await forge(['install', 'list', '--json']));
      const after = await countInstalls();
      if (!rows.every(row => row?.id && row.environment && row.site)) {
        throw new Error('a listed row has no id, environment or site');
      }
      const installs = [...new Map(rows.map(row => [JSON.stringify(row), row])).values()];
      const ids = new Set(installs.map(row => row.id)).size;
      if (ids !== installs.length) throw new Error('one installation ID is listed with different values');
      if (ids !== before || ids !== after) {
        throw new Error(`${rows.length} rows with ${ids} installation IDs, totalCount ${before} before and ${after} after`);
      }
      return installs;
    } catch (error) {
      log(`${environment}: install list read ${attempt} of ${READ_ATTEMPTS} is not complete: ${error.message}`);
      if (attempt === READ_ATTEMPTS) {
        throw new IncompleteRead(`${environment}: incomplete read, environment kept: ${error.message}`, { cause: error });
      }
    }
  }
}

export function sitesOf(installs, environment) {
  return [...new Set(installs.filter(i => i.environment === environment).map(i => i.site))].sort();
}

// Whether the sweeper should remove pr-N. `pull` is the GitHub pull object, or
// null when GitHub has no pull request with that number.
export function decide({ pull, now = Date.now(), graceMinutes = 60 }) {
  if (!pull) return { remove: false, reason: 'no pull request with this number; left for a person to check' };
  if (pull.state === 'open') return { remove: false, reason: 'PR is open' };
  const closedAt = Date.parse(pull.closed_at);
  if (Number.isNaN(closedAt)) return { remove: false, reason: `PR is ${pull.state} with no closed_at` };
  const minutes = Math.floor((now - closedAt) / 60_000);
  if (minutes < graceMinutes) {
    return { remove: false, reason: `PR closed ${minutes} min ago; the close-time job has ${graceMinutes} min` };
  }
  return { remove: true, reason: `PR ${pull.merged_at ? 'merged' : 'closed'} ${pull.closed_at}` };
}

export async function plan({ forge, fetchPull, now, graceMinutes, log = console.log }) {
  const numbers = prNumbersOf(parseEnvironmentNames(await forge(['environments', 'list', '--non-interactive'])));
  const rows = [];
  for (const pr of numbers) {
    const verdict = decide({ pull: await fetchPull(pr), now, graceMinutes });
    rows.push({ pr, ...verdict });
    log(`pr-${pr}: ${verdict.remove ? 'REMOVE' : 'keep'} (${verdict.reason})`);
  }
  return rows;
}

export async function cleanup({ pr, forge, fetchPull, countInstalls, dryRun = false, log = console.log }) {
  const environment = `pr-${pr}`;
  if (!PR_ENV.test(environment)) throw new Error(`Refusing to clean up ${environment}`);

  // Checked again here, not only in `plan`: the PR may have been reopened since.
  const pull = await fetchPull(pr);
  if (!pull) throw new Error(`GitHub has no pull request #${pr}; refusing to remove ${environment}`);
  if (pull.state === 'open') {
    log(`PR #${pr} is open again; keeping ${environment}`);
    return { removed: false };
  }

  const installed = async () => sitesOf(await readInstalls({ environment, forge, countInstalls, log }), environment);
  const sites = await installed();
  const exists = prNumbersOf(parseEnvironmentNames(await forge(['environments', 'list', '--non-interactive']))).includes(pr);
  log(`${environment}: installed on ${sites.length ? sites.join(', ') : 'no site'}; environment ${exists ? 'exists' : 'does not exist'}`);
  if (dryRun) {
    log(`DRY_RUN: would uninstall ${sites.length} install(s) and ${exists ? 'delete' : 'leave'} ${environment}`);
    return { removed: false, sites, exists };
  }

  for (const site of sites) {
    await forge(['uninstall', '--site', site, '--product', 'confluence', '-e', environment]);
    log(`Uninstalled ${environment} from ${site}`);
  }
  const left = await installed();
  if (left.length) throw new Error(`${environment} is still installed on ${left.join(', ')}`);

  if (exists) {
    await forge(['environments', 'delete', '-e', environment, '--non-interactive']);
    if (prNumbersOf(parseEnvironmentNames(await forge(['environments', 'list', '--non-interactive']))).includes(pr)) {
      throw new Error(`${environment} still exists after \`forge environments delete\``);
    }
    log(`Deleted Forge environment ${environment}`);
  }
  return { removed: true, sites, exists };
}

export function runForge(args) {
  return new Promise((resolve, reject) => {
    const child = execFile('pnpm', ['exec', 'forge', ...args], { maxBuffer: 64 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) reject(new Error(`forge ${args.join(' ')} failed (${error.code}):\n${stderr}\n${stdout}`));
      else resolve(stdout);
    });
    // `forge uninstall` waits on stdin for a confirmation it never needs here.
    child.stdin.end();
  });
}

// The same app, endpoint and credentials as the Forge CLI: APP_ID from the
// environment, else the default in manifest.yml.
async function countInstallsFromForge() {
  const { FORGE_EMAIL, FORGE_API_TOKEN, FORGE_GRAPHQL_GATEWAY } = process.env;
  if (!FORGE_EMAIL || !FORGE_API_TOKEN) throw new Error('no totalCount: FORGE_EMAIL or FORGE_API_TOKEN is not set');
  const manifest = yaml.load(readFileSync(new URL('../../manifest.yml', import.meta.url), 'utf8'));
  const appId = process.env.APP_ID ?? manifest.environment.variables.find(v => v.key === 'APP_ID').default;
  const response = await fetch(FORGE_GRAPHQL_GATEWAY || 'https://api.atlassian.com/graphql', {
    method: 'POST',
    headers: {
      authorization: `Basic ${Buffer.from(`${FORGE_EMAIL}:${FORGE_API_TOKEN}`).toString('base64')}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      query: COUNT_QUERY,
      variables: { filter: { apps: { ids: [`ari:cloud:ecosystem::app/${appId}`] } } },
    }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`no totalCount: Atlassian GraphQL returned ${response.status}`);
  const total = (await response.json())?.data?.ecosystem?.appInstallationsByApp?.totalCount;
  if (!Number.isInteger(total)) throw new TypeError('no totalCount: the API answer has none');
  return total;
}

async function fetchPullFromGitHub(pr) {
  const api = process.env.GITHUB_API_URL || 'https://api.github.com';
  const response = await fetch(`${api}/repos/${process.env.GITHUB_REPOSITORY}/pulls/${pr}`, {
    headers: { authorization: `Bearer ${process.env.GH_TOKEN}`, accept: 'application/vnd.github+json' },
    signal: AbortSignal.timeout(15_000),
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`GitHub API returned ${response.status} for PR #${pr}`);
  const pull = await response.json();
  // A proxied token can answer 200 with an error body; never read that as a PR.
  if (typeof pull?.state !== 'string') throw new TypeError(`GitHub API returned no PR state for #${pr}`);
  return pull;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [mode, arg] = process.argv.slice(2);
  const deps = { forge: runForge, fetchPull: fetchPullFromGitHub };
  if (mode === 'plan') {
    const rows = await plan({ ...deps, graceMinutes: Number(process.env.GRACE_MINUTES || 60) });
    const prs = JSON.stringify(rows.filter(r => r.remove).map(r => r.pr));
    console.log(`prs=${prs}`);
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `prs=${prs}\n`);
    if (process.env.GITHUB_STEP_SUMMARY) {
      const lines = ['## PR dev environments', '| Environment | Action | Reason |', '|---|---|---|'];
      for (const r of rows) lines.push(`| \`pr-${r.pr}\` | ${r.remove ? 'remove' : 'keep'} | ${r.reason} |`);
      if (!rows.length) lines.push('| none | | |');
      appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.join('\n')}\n`);
    }
  } else if (mode === 'cleanup' && /^[0-9]+$/.test(arg ?? '')) {
    try {
      await cleanup({ ...deps, countInstalls: countInstallsFromForge, pr: Number(arg), dryRun: process.env.DRY_RUN === 'true' });
    } catch (error) {
      if (error instanceof IncompleteRead && process.env.GITHUB_STEP_SUMMARY) {
        appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## PR dev environment kept\n${error.message}\n`);
      }
      throw error;
    }
  } else {
    console.error('usage: pr-dev-env-sweep.mjs plan | cleanup <PR number>');
    process.exit(2);
  }
}
