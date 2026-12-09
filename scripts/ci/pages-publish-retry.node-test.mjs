import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import yaml from 'js-yaml';

const script = new URL('./pages-publish-retry.sh', import.meta.url).pathname;

// A fake publisher: attempt N prints outputs[N-1] and exits with codes[N-1].
// It counts attempts in a file, so the test sees how many times the wrapper ran it.
async function run(outputs, codes) {
  const dir = await mkdtemp(join(tmpdir(), 'pages-retry-'));
  try {
    const counter = join(dir, 'attempts');
    const fake = join(dir, 'fake-wrangler.sh');
    await writeFile(counter, '0');
    await writeFile(fake, [
      '#!/usr/bin/env bash',
      `n=$(( $(cat "${counter}") + 1 )); echo "$n" > "${counter}"`,
      ...outputs.map((out, i) => `[ "$n" = ${i + 1} ] && { echo ${JSON.stringify(out)} >&2; exit ${codes[i]}; }`),
      'exit 99',
    ].join('\n'));
    const result = spawnSync('bash', [script, 'bash', fake, 'pages', 'deploy', 'dist'], {
      encoding: 'utf8', env: { ...process.env, PAGES_PUBLISH_RETRY_DELAY_SECONDS: '0' },
    });
    return { status: result.status, output: result.stdout + result.stderr, attempts: Number(await readFile(counter, 'utf8')) };
  } finally { await rm(dir, { recursive: true, force: true }); }
}

// Run 48298589759 (Deploy: AsyncAPI / deploy) failed with this line; a re-run of the same commit passed.
const unknown = '✘ [ERROR] Failed to publish your Function. Got error: Unknown internal error occurred.';

test('an Unknown internal error on the first publish is retried once and the second success passes', async () => {
  const result = await run([unknown, 'Deployment complete!'], [1, 0]);
  assert.equal(result.status, 0);
  assert.equal(result.attempts, 2);
  assert.match(result.output, /Deployment complete!/);
  assert.match(result.output, /::warning::Cloudflare Pages publish failed with a temporary error .*retrying in 0s \(attempt 2 of 2\)/);
});

test('temporary errors on every attempt fail after the limit of two attempts', async () => {
  const result = await run([unknown, unknown, 'Deployment complete!'], [1, 1, 0]);
  assert.equal(result.status, 1);
  assert.equal(result.attempts, 2);
});

test('network and 5xx errors are temporary', async () => {
  for (const line of ['TypeError: fetch failed', 'Error: read ECONNRESET', 'connect ETIMEDOUT 104.16.0.1:443',
    'A request to the Cloudflare API failed. 503 Service Unavailable', '502 Bad Gateway']) {
    const result = await run([line, 'Deployment complete!'], [1, 0]);
    assert.equal(result.attempts, 2, line);
    assert.equal(result.status, 0, line);
  }
});

test('authentication and configuration errors are not retried', async () => {
  for (const line of [
    'A request to the Cloudflare API (/accounts/x/pages/projects/y) failed. Authentication error [code: 10000]',
    'A request to the Cloudflare API failed. 403 Forbidden',
    'A request to the Cloudflare API (/accounts/x/pages/projects/missing) failed. Project not found. [code: 8000007]',
    '✘ [ERROR] The directory specified by the "pages_build_output_dir" field does not exist',
    // Auth wins even when a temporary marker is also present.
    'Unknown internal error occurred. Authentication error [code: 10000]',
  ]) {
    const result = await run([line, 'Deployment complete!'], [1, 0]);
    assert.equal(result.attempts, 1, line);
    assert.equal(result.status, 1, line);
  }
});

test('a first-attempt success runs once and keeps the exit code of the publisher', async () => {
  assert.deepEqual((({ status, attempts }) => ({ status, attempts }))(await run(['Deployment complete!'], [0])), { status: 0, attempts: 1 });
  const odd = await run(['Something else went wrong'], [7]);
  assert.equal(odd.status, 7);
  assert.equal(odd.attempts, 1);
});

test('the staging deploy publishes Pages through the retry wrapper and keeps the Forge retry as it was', async () => {
  const workflow = yaml.load(await readFile(new URL('../../.github/workflows/staging-deploy.yml', import.meta.url), 'utf8'));
  const step = workflow.jobs.deploy.steps.find(item => item.name === 'Deploy to Forge Staging (Pages publish in parallel)');
  assert.match(step.run, /\( set \+e; bash scripts\/ci\/pages-publish-retry\.sh pnpm exec wrangler pages deploy dist /);
  assert.equal((step.run.match(/exec wrangler pages deploy/g) || []).length, 1);
  // Forge: one retry after 20 seconds, unchanged.
  assert.match(step.run, /if ! deploy_forge; then\s+echo "::warning::forge deploy failed once — retrying in 20s"\s+sleep 20\s+deploy_forge \|\| FORGE_EXIT=\$\?\s+fi/);
  assert.match(step.run, /\[ "\$\(cat pages-publish\.exit\)" = "0" \] \|\| \{ echo "::error::Cloudflare Pages publish failed \(see log above\)"; exit 1; \}/);
});
