#!/usr/bin/env node
// Entry point of .github/workflows/spot-check-cloud.yml.
// Reads APP, SPOT_SPEC and EXPECTED_APP_VERSION from the environment, so that no
// workflow input reaches a shell. `--validate` stops before anything runs.
import { spawnSync } from 'node:child_process';
import { appendFileSync, cpSync, existsSync, readFileSync, rmSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { checkRows, parseRequest, passed, playwrightArgs, summary } from './request.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const report = `${root}/test-results/spot-results.json`;

let request;
try {
  request = parseRequest({
    app: process.env.APP,
    spec: process.env.SPOT_SPEC,
    expectedVersion: process.env.EXPECTED_APP_VERSION,
  });
} catch (error) {
  console.error(`::error::${error.message}`);
  process.exit(1);
}
if (process.argv.includes('--validate')) process.exit(0);

rmSync(report, { force: true });
const run = spawnSync('pnpm', ['exec', 'playwright', ...playwrightArgs(request)], { cwd: root, stdio: 'inherit' });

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
