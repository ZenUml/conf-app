import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import yaml from 'js-yaml';
import { ensureEnvironment } from './pr-dev-env-create.mjs';

const table = names => ['│ Environment ID │ Type │ Name │ Last deployed at │',
  ...names.map(name => `│ id-${name} │ DEVELOPMENT │ ${name} │ 2026-12-26T00:00:00Z │`)].join('\n');

function fakeForge({ names = [], createError } = {}) {
  const calls = [];
  const forge = async args => {
    calls.push(args.join(' '));
    if (args[1] === 'list') return table(names);
    if (createError) throw new Error(createError);
    return 'Created';
  };
  return { forge, calls };
}
const limit = 'forge environments create failed (1):\nError: Your app exceeds the maximum number of allowed environments, which is 25.';
const quiet = () => {};

test('an existing environment is reused, even when the app is full', async () => {
  const { forge, calls } = fakeForge({ names: ['pr', 'pr-7'], createError: limit });
  assert.deepEqual(await ensureEnvironment({ environment: 'pr-7', forge, log: quiet }), { ready: true });
  assert.equal(calls.length, 1);
});

test('a missing environment is created', async () => {
  const { forge, calls } = fakeForge({ names: ['pr'] });
  assert.deepEqual(await ensureEnvironment({ environment: 'pr-7', forge, log: quiet }), { ready: true });
  assert.equal(calls[1], 'environments create -e pr-7 --non-interactive');
});

test('the 25-environment limit is a result, not a failure', async () => {
  const lines = [];
  const { forge } = fakeForge({ names: ['pr', 'pr-1', 'pr-2', 'staging'], createError: limit });
  const result = await ensureEnvironment({ environment: 'pr-7', forge, log: line => lines.push(line) });
  assert.deepEqual(result, { ready: false, total: 4, prEnvironments: ['pr-1', 'pr-2'] });
  assert.match(lines.join('\n'), /^::warning title=No PR dev environment::pr-7 was not created/m);
});

test('any other create error still fails', async () => {
  const { forge } = fakeForge({ createError: 'Error: Not logged in.' });
  await assert.rejects(ensureEnvironment({ environment: 'pr-7', forge, log: quiet }), /Not logged in/);
});

test('the workflow deploys and installs only when the environment is ready', async () => {
  const workflow = yaml.load(await readFile(new URL('../../.github/workflows/pr-dev-environment.yml', import.meta.url), 'utf8'));
  const steps = workflow.jobs.deploy.steps;
  const create = steps.findIndex(step => step.id === 'environment');
  assert.match(steps[create].run, /node scripts\/ci\/pr-dev-env-create\.mjs/);
  const after = steps.slice(create + 1).filter(step => step.name !== 'Write deployment summary');
  assert.equal(after.length, 2);
  for (const step of after) assert.match(step.if, /steps\.environment\.outputs\.ready == 'true'/, step.name);
});
