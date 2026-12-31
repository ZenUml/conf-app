#!/usr/bin/env node
// Entry point of .github/workflows/spot-check-cloud.yml.
// Reads APP, SPOT_SPEC, EXPECTED_APP_VERSION and, for a PR build, PR_NUMBER from
// the environment, so that no workflow input reaches a shell. `--validate` stops
// before anything runs and passes the expected version on as `version`.
import { spawnSync } from 'node:child_process';
import { appendFileSync, cpSync, existsSync, readFileSync, rmSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { checkRows, parseRequest, passed, playwrightArgs, prBuildVersion, summary } from './request.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const report = `${root}/test-results/spot-results.json`;

const validating = process.argv.includes('--validate');

async function pullRequest(repository, number) {
  if (!/^[1-9]\d*$/.test(number)) return { head: {} }; // prBuildVersion names the fault
  const response = await fetch(`https://api.github.com/repos/${repository}/pulls/${number}`, {
    headers: { authorization: `Bearer ${process.env.GH_TOKEN}`, accept: 'application/vnd.github+json' },
  });
  if (!response.ok) throw new Error(`Cannot read PR ${number} (${response.status})`);
  return response.json();
}

let request;
try {
  let expectedVersion = process.env.EXPECTED_APP_VERSION;
  if (validating && process.env.APP?.endsWith('@pr')) {
    const repository = process.env.GITHUB_REPOSITORY;
    const number = process.env.PR_NUMBER ?? '';
    expectedVersion = prBuildVersion(await pullRequest(repository, number), { repository, number, expected: expectedVersion });
  }
  request = parseRequest({ app: process.env.APP, spec: process.env.SPOT_SPEC, expectedVersion });
} catch (error) {
  console.error(`::error::${error.message}`);
  process.exit(1);
}
if (validating) {
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `version=${request.expectedVersion}\n`);
  process.exit(0);
}

rmSync(report, { force: true });
const run = spawnSync('pnpm', ['exec', 'playwright', ...playwrightArgs(request)], {
  cwd: root,
  stdio: 'inherit',
  // The @pr profile takes its Forge environment and Connect key from the number.
  env: { ...process.env, PR_NUMBER: request.prNumber },
});

// What the workflow seals for reviewers: screenshots and video, nothing else.
rmSync(`${root}/spot-media`, { recursive: true, force: true });
for (const folder of ['screenshots/spot', 'test-results/spot']) {
  if (!existsSync(`${root}/${folder}`)) continue;
  cpSync(`${root}/${folder}`, `${root}/spot-media/${folder}`, {
    recursive: true,
    filter: (path) => statSync(path).isDirectory() || /\.(png|webm)$/.test(path),
  });
}

let rows = [];
try {
  rows = checkRows(JSON.parse(readFileSync(report, 'utf8')));
} catch {
  console.error('No Playwright report was written.');
}
const text = summary(request, rows);
console.log(text);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text);
process.exit(run.status === 0 && passed(rows) ? 0 : 1);
