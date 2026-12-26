#!/usr/bin/env node
// Creates the Forge environment of a PR (pr-dev-environment.yml) unless it
// exists.
//
//   node scripts/ci/pr-dev-env-create.mjs pr-<N>
//
// The app allows 25 Forge environments in total. When all are taken, that is a
// capacity fact and not a fault of the PR: the run stays green, says so in a
// warning annotation and in the job summary, and the deploy and install steps
// are skipped (output `ready=false`). Every other Forge error still fails.
//
// Env: FORGE_EMAIL, FORGE_API_TOKEN (Forge CLI).
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { parseEnvironmentNames, prNumbersOf, runForge } from './pr-dev-env-sweep.mjs';

const LIMIT = /exceeds the maximum number of allowed environments/i;

export async function ensureEnvironment({ environment, forge, log = console.log }) {
  const list = async () => parseEnvironmentNames(await forge(['environments', 'list', '--non-interactive']));
  const names = await list();
  if (names.includes(environment)) {
    log(`Forge environment ${environment} exists`);
    return { ready: true };
  }
  try {
    await forge(['environments', 'create', '-e', environment, '--non-interactive']);
  } catch (error) {
    if (!LIMIT.test(error.message)) throw error;
    const prEnvironments = prNumbersOf(names).map(number => `pr-${number}`);
    log(`::warning title=No PR dev environment::${environment} was not created: the app has no free Forge environment (${names.length} exist, ${prEnvironments.length} of them for PRs). Nothing was deployed. Close a PR that no longer needs its environment, then re-run this job.`);
    return { ready: false, total: names.length, prEnvironments };
  }
  log(`Created Forge environment ${environment}`);
  return { ready: true };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const environment = process.argv[2];
  if (!/^pr-[0-9]+$/.test(environment ?? '')) {
    console.error('usage: pr-dev-env-create.mjs pr-<PR number>');
    process.exit(2);
  }
  const result = await ensureEnvironment({ environment, forge: runForge });
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `ready=${result.ready}\n`);
  if (!result.ready && process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, [
      '## PR dev environment not built',
      `\`${environment}\` was not created: the app is at its 25-environment limit, so this commit is **not** on the dev site.`,
      `PR environments in use: ${result.prEnvironments.map(name => `#${name.slice(3)}`).join(', ')}.`,
      'Close one of those PRs that is finished, then re-run this job.',
      '',
    ].join('\n'));
  }
}
