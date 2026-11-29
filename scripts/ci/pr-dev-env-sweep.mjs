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
// Only names matching ^pr-[0-9]+$ are ever touched. The shared PR slot is
// named `pr` (no number) and never matches.
//
// Env: GH_TOKEN, GITHUB_REPOSITORY (GitHub API); FORGE_EMAIL, FORGE_API_TOKEN
// (Forge CLI); DRY_RUN=true logs what would be removed and changes nothing;
// GRACE_MINUTES (default 60) leaves recently closed PRs to the close-time job.
import { execFile } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const PR_ENV = /^pr-([0-9]+)$/;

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
    throw new Error(`\`forge install list --json\` did not return JSON:\n${json}`);
  }
  if (!Array.isArray(installs)) throw new TypeError('`forge install list --json` did not return an array');
  return installs;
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

export async function cleanup({ pr, forge, fetchPull, dryRun = false, log = console.log }) {
  const environment = `pr-${pr}`;
  if (!PR_ENV.test(environment)) throw new Error(`Refusing to clean up ${environment}`);

  // Checked again here, not only in `plan`: the PR may have been reopened since.
  const pull = await fetchPull(pr);
  if (!pull) throw new Error(`GitHub has no pull request #${pr}; refusing to remove ${environment}`);
  if (pull.state === 'open') {
    log(`PR #${pr} is open again; keeping ${environment}`);
    return { removed: false };
  }

  const sites = sitesOf(parseInstalls(await forge(['install', 'list', '--json'])), environment);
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
  const left = sitesOf(parseInstalls(await forge(['install', 'list', '--json'])), environment);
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

function runForge(args) {
  return new Promise((resolve, reject) => {
    const child = execFile('pnpm', ['exec', 'forge', ...args], { maxBuffer: 64 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) reject(new Error(`forge ${args.join(' ')} failed (${error.code}):\n${stderr}\n${stdout}`));
      else resolve(stdout);
    });
    // `forge uninstall` waits on stdin for a confirmation it never needs here.
    child.stdin.end();
  });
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
    await cleanup({ ...deps, pr: Number(arg), dryRun: process.env.DRY_RUN === 'true' });
  } else {
    console.error('usage: pr-dev-env-sweep.mjs plan | cleanup <PR number>');
    process.exit(2);
  }
}
