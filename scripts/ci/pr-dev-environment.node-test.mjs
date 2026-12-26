import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import yaml from 'js-yaml';

// pr-dev-environment.yml: which jobs run for which PR event. The scope decision
// itself is tested in pr-basic-scope.node-test.mjs.
const { jobs } = yaml.load(await readFile(new URL('../../.github/workflows/pr-dev-environment.yml', import.meta.url), 'utf8'));

function runs(job, { action = 'synchronize', head = 'o/r', scope = 'success', output = '', cancelled = false, author = 'person', actor = 'person' }) {
  const github = { actor, event: { action, pull_request: { user: { login: author }, head: { repo: { full_name: head } } } }, repository: 'o/r' };
  const needs = { scope: { result: scope, outputs: { 'dev-environment': output } } };
  const expression = jobs[job].if.replace(/^\$\{\{|\}\}$/g, '').replace('needs.scope.outputs.dev-environment', "needs.scope.outputs['dev-environment']");
  return Function('github', 'needs', 'cancelled', `return Boolean(${expression})`)(github, needs, () => cancelled);
}

test('the environment is built unless the scope job says it is not needed', () => {
  assert.equal(jobs.deploy.needs, 'scope');
  assert.equal(runs('deploy', { output: 'true' }), true);
  assert.equal(runs('deploy', { output: 'false' }), false);
  assert.equal(runs('deploy', { scope: 'failure' }), true, 'a failed scope job builds the environment');
  assert.equal(runs('deploy', { output: 'true', cancelled: true }), false);
});

test('fork and closed PRs never deploy, and closing always cleans up', () => {
  for (const job of ['scope', 'deploy']) {
    assert.equal(runs(job, { action: 'closed', output: 'true' }), false, job);
    assert.equal(runs(job, { head: 'fork/r', output: 'true' }), false, job);
  }
  assert.equal(runs('scope', {}), true);
  assert.equal(jobs.cleanup.needs, undefined, 'cleanup must not depend on the scope');
  assert.equal(runs('cleanup', { action: 'closed' }), true);
});

// Dependabot runs get no Actions secrets, so every Forge call says `Not logged in`
// (runs 51255784273, 50907144714, 50813028488).
const dependabot = 'dependabot[bot]';

// GitHub gives secrets by who triggered the run, not by who opened the PR.
test('a run Dependabot triggered builds no environment', () => {
  assert.equal(runs('deploy', { output: 'true', author: dependabot, actor: dependabot }), false);
  assert.equal(runs('deploy', { output: 'true', author: dependabot }), true, 'a person who pushes to it has secrets');
  assert.equal(runs('scope', { author: dependabot, actor: dependabot }), true, 'scope says why');
});

test('a Dependabot PR says why it has no environment', () => {
  const step = jobs.scope.steps.find(step => step.name === 'Explain: no environment for Dependabot PRs');
  assert.equal(step.if, "github.actor == 'dependabot[bot]'");
  assert.match(step.run, /::notice title=No PR dev environment::/);
  assert.match(step.run, /GITHUB_STEP_SUMMARY/);
});

test('cleanup skips only the runs that have no secrets', () => {
  assert.equal(runs('cleanup', { action: 'closed', author: dependabot, actor: dependabot }), false);
  assert.equal(runs('cleanup', { action: 'closed', author: dependabot }), true, 'a person closing it has secrets');
});

test('the scope job reuses the PR checks classifier on the merge commit, without credentials', () => {
  const { steps, outputs } = jobs.scope;
  assert.equal(steps.find(step => step.uses?.startsWith('actions/checkout@')).with['fetch-depth'], 2);
  assert.equal(steps.find(step => step.id === 'scope').run, 'node scripts/ci/pr-basic-scope.mjs');
  assert.equal(outputs['dev-environment'], '${{ steps.scope.outputs.dev-environment }}');
});

// A path filter on the workflow would also stop the close event, so an
// environment built earlier would never be removed at close.
test('the workflow has no path filter', async () => {
  const text = await readFile(new URL('../../.github/workflows/pr-dev-environment.yml', import.meta.url), 'utf8');
  assert.doesNotMatch(text, /^\s+paths(-ignore)?:/m);
});
