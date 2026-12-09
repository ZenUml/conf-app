// Cache keys of the shared CI setup blocks must stay byte-identical wherever
// they appear: every workflow shares one cache entry, and a key that differs in
// one copy is a silent cache miss on that path (#906).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import yaml from 'js-yaml';

const load = path => yaml.load(readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8'));
const workflows = readdirSync(new URL('../../.github/workflows/', import.meta.url))
  .filter(name => name.endsWith('.yml'))
  .map(name => ({ name, workflow: load(`.github/workflows/${name}`) }));
const allSteps = workflows.flatMap(({ name, workflow }) =>
  Object.entries(workflow.jobs ?? {}).flatMap(([job, body]) => (body.steps ?? []).map(step => ({ name, job, step }))));

const studio = load('.github/actions/asyncapi-studio-cache/action.yml');
const studioCache = studio.runs.steps.find(step => step.id === 'cache');
const toolchain = load('.github/actions/e2e-toolchain/action.yml');
const pwCache = toolchain.runs.steps.find(step => step.id === 'pw-cache');

test('Studio action keeps the shared studio-<sha>-<script hash> key', () => {
  assert.equal(studioCache.with.key, "studio-${{ steps.resolve.outputs.sha }}-${{ hashFiles('scripts/build-studio.sh') }}");
  assert.equal(studioCache.with['restore-keys'], 'studio-${{ steps.resolve.outputs.sha }}-\nstudio-\n');
});

test('every hand-written Studio cache step uses the same path, key and restore keys as the action', () => {
  const sameAsAction = value => value?.replaceAll('steps.studio-sha.outputs.sha', 'steps.resolve.outputs.sha');
  const copies = allSteps.filter(({ step }) => step.name === 'Cache asyncapi Studio build');
  for (const { name, step } of copies) {
    assert.equal(step.with.path, studioCache.with.path, `${name} path`);
    assert.equal(sameAsAction(step.with.key), studioCache.with.key, `${name} key`);
    assert.equal(sameAsAction(step.with['restore-keys']), studioCache.with['restore-keys'], `${name} restore-keys`);
  }
});

test('Studio action callers keep the studio-sha step id', () => {
  const callers = allSteps.filter(({ step }) => step.uses === './.github/actions/asyncapi-studio-cache');
  assert.deepEqual(callers.map(({ name }) => name).sort(), ['pr-checks.yml', 'release.yml']);
  for (const { name, step } of callers) assert.equal(step.id, 'studio-sha', name);
});

test('every hand-written tests/e2e-tests Playwright cache uses the action key', () => {
  const copies = allSteps.filter(({ step }) => step.name === 'Cache Playwright browsers' && step.with.key.includes('tests/e2e-tests'));
  assert.ok(copies.length > 0, 'e2e-test.yml keeps a copy: it checks out inputs.ref, which may predate the action');
  for (const { name, step } of copies) {
    assert.equal(step.with.key, pwCache.with.key, `${name} key`);
    assert.equal(step.with.path, pwCache.with.path, `${name} path`);
  }
});

test('E2E toolchain action callers', () => {
  const callers = allSteps.filter(({ step }) => step.uses === './.github/actions/e2e-toolchain');
  assert.deepEqual([...new Set(callers.map(({ name }) => name))].sort(), ['e2e-auth.yml', 'pr-checks.yml']);
});

// A local action is read from the job's checkout. These workflows run the YAML of
// the branch tip but check out an input revision (source-sha / ref), which can
// predate an action, for example a rerun of a root run pinned before it landed.
// They keep inline steps (Codex review on #1520).
test('mixed-revision workflows use no local composite action', () => {
  for (const name of ['main-build-preparation.yml', 'e2e-test.yml']) {
    const local = allSteps.filter(s => s.name === name && s.step.uses?.startsWith('./.github/actions/'));
    assert.deepEqual(local.map(({ job, step }) => `${job}: ${step.uses}`), [], name);
  }
});
