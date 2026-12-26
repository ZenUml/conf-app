import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import yaml from 'js-yaml';
const workflow = name => yaml.load(readFileSync(new URL(`../../.github/workflows/${name}.yml`, import.meta.url), 'utf8'));

test('manual controls belong to the five-node root, and the phases are its called workflows', () => {
  const root = workflow('build-test-deploy');
  assert.equal(Object.keys(root.jobs).length, 5);
  assert.deepEqual(Object.keys(root.on.workflow_dispatch.inputs), ['full-tests', 'bypass-regression-gate', 'bypass-reason']);
  assert.equal(root.on.workflow_dispatch.inputs['full-tests'].type, 'boolean');
  assert.ok(root.jobs.version.steps.some(step => step.with?.name === 'main-root-options-${{ github.run_attempt }}'));
  const phases = { 'build-preparation': 'main-build-preparation', 'staging-validation': 'main-staging-validation', 'draft-preparation': 'main-draft-preparation' };
  for (const [job, phase] of Object.entries(phases)) {
    assert.equal(root.jobs[job].uses, `./.github/workflows/${phase}.yml`);
    assert.equal(root.jobs[job].secrets, 'inherit');
    assert.deepEqual(root.jobs[job].with, { 'source-sha': '${{ needs.version.outputs.source-sha }}', version: '${{ needs.version.outputs.version }}' });
    const child = workflow(phase);
    // Called only: no dispatch trigger, so no input can bypass the root's options.
    assert.deepEqual(Object.keys(child.on), ['workflow_call']);
    assert.deepEqual(Object.keys(child.on.workflow_call.inputs), ['source-sha', 'version']);
    assert.match(child.jobs.parent.steps.find(step => step.id === 'owner').run, /--root-options/);
  }
  // A called workflow's jobs get at most the caller job's permissions.
  assert.deepEqual(root.jobs['draft-preparation'].permissions, { actions: 'read', contents: 'write', 'pull-requests': 'write', 'repository-projects': 'write' });
  for (const job of ['build-preparation', 'staging-validation']) assert.deepEqual(root.jobs[job].permissions, { actions: 'read', contents: 'read' });
});

test('main child plans consume the verified producer and complete variant inventories', () => {
  for (const variant of ['lite', 'full', 'diagramly', 'asyncapi']) {
    const child = workflow(`staging-${variant}-e2e`);
    for (const [job, suite] of [['regression', 'regression'], ['render', 'regression-render']]) {
      const inputs = child.jobs[job].with;
      assert.equal(inputs.planned, true);
      assert.equal(inputs['selection-scope'], 'main');
      assert.equal(inputs.suite, suite);
      // Called inside the staging run: artifacts come from this same run.
      assert.equal(inputs['source-run-id'], undefined);
      assert.equal(inputs.ref, '${{ inputs.source-sha }}');
    }
    assert.equal(child.jobs.render.with['shard-matrix'], '[1]');
  }
  const plan = workflow('e2e-test').jobs.plan;
  const downloads = plan.steps.filter(step => step.uses === 'actions/download-artifact@v7');
  assert.equal(downloads.length, 2);
  for (const step of downloads) {
    assert.match(step.with.name, /main-test-selection/);
    assert.equal(step['continue-on-error'], true);
    assert.match(step.with['run-id'], /inputs.source-run-id/);
  }
});

test('daily gate blocks every draft while all four E2E lanes remain independent', () => {
  const drafts = workflow('main-draft-preparation');
  assert.match(drafts.jobs.parent.steps.find(step => step.id === 'regression').run, /verified-root-options.json/);
  for (const variant of ['lite', 'full', 'diagramly', 'asyncapi']) {
    const job = drafts.jobs[`draft-release-${variant}`];
    assert.match(job.if, /gate-allowed == 'true'/);
    const release = job.steps.find(step => step.id === 'createDraft');
    assert.match(release.with.body, /Bypass reason:/);
    assert.equal(release.with.commit, '${{ inputs.source-sha }}');
  }
  const stage = workflow('main-staging-validation');
  assert.equal('reuse-check' in stage.jobs, false);
  assert.deepEqual(stage.jobs['staging-diagramly'].needs, ['parent', 'migrations']);
  assert.deepEqual(stage.jobs['staging-asyncapi'].needs, ['parent', 'migrations']);
  for (const variant of ['lite', 'full', 'diagramly', 'asyncapi']) {
    assert.deepEqual(stage.jobs[`staging-${variant}-e2e`].needs.slice().sort(), [`staging-${variant}`, `e2e-auth-${variant}`, 'parent'].sort());
  }
  assert.equal(stage.jobs.parent.steps.find(step => step.env?.SELECTION_SCOPE).env.SELECTION_SCOPE, 'main');
});

test('root outcome reports the verified failed draft gate without adding a root job', () => {
  const root = workflow('build-test-deploy');
  assert.equal(Object.keys(root.jobs).length, 5);
  const report = root.jobs.outcome.steps.find(step => step.name === 'Report verified daily draft gate');
  assert.match(report.if, /always\(\)/);
  assert.match(report.if, /needs\.draft-preparation\.result == 'failure'/);
  // The draft phase runs inside this root, so the gate comes from this run and attempt.
  assert.match(report.run, /'run', 'download', env\.GITHUB_RUN_ID/);
  assert.match(report.run, /`daily-gate-\$\{env\.GITHUB_RUN_ATTEMPT\}`/);
  assert.match(report.run, /verifyDailyGate\(.*env\.GITHUB_RUN_ID, env\.GITHUB_RUN_ATTEMPT, env\.SOURCE_SHA\)/);
  assert.match(report.run, /bypass-regression-gate → enter bypass-reason/);
  assert.equal(root.jobs.outcome.steps.at(-1).if, 'always()');
  const draft = workflow('main-draft-preparation');
  const upload = draft.jobs.parent.steps.find(step => step.with?.name === 'daily-gate-${{ github.run_attempt }}');
  assert.equal(upload.with.path, 'daily-gate.json');
  assert.equal(upload.with['if-no-files-found'], 'error');
});

test('phase parents keep full commit history but skip old file bodies', () => {
  for (const phase of ['main-staging-validation', 'main-draft-preparation']) {
    const checkout = workflow(phase).jobs.parent.steps.find(step => step.uses === 'actions/checkout@v5');
    assert.equal(checkout.with['fetch-depth'], 0);
    assert.equal(checkout.with.filter, 'blob:none');
  }
});

test('main regression runner budget: Lite, Full and Diagramly use 4 runners x 2 workers, AsyncAPI keeps its layout', () => {
  const e2e = workflow('e2e-test');
  assert.equal(e2e.on.workflow_call.inputs.workers.default, '1');
  const runSteps = e2e.jobs.test.steps.filter(step => ['Execute planned tests', 'Run tests'].includes(step.name));
  assert.equal(runSteps.length, 2);
  for (const step of runSteps) assert.equal(step.env.E2E_WORKERS, '${{ inputs.workers }}');
  for (const variant of ['lite', 'full', 'diagramly']) {
    const inputs = workflow(`staging-${variant}-e2e`).jobs.regression.with;
    assert.equal(inputs['shard-matrix'], '[1, 2, 3, 4]');
    assert.equal(inputs.workers, '2');
  }
  for (const variant of ['asyncapi']) {
    const inputs = workflow(`staging-${variant}-e2e`).jobs.regression.with;
    assert.equal('workers' in inputs, false);
  }
  for (const variant of ['lite', 'full', 'diagramly', 'asyncapi']) {
    assert.equal('workers' in workflow(`staging-${variant}-e2e`).jobs.render.with, false);
  }
  const config = readFileSync(new URL('../../tests/e2e-tests/playwright.config.ts', import.meta.url), 'utf8');
  assert.match(config, /workers: process\.env\.CI \? Math\.max\(1, Number\(process\.env\.E2E_WORKERS\) \|\| 1\) : undefined/);
});

test('test account credentials come from secrets and reach every reusable workflow that reads them', () => {
  const directory = new URL('../../.github/workflows/', import.meta.url);
  const files = readdirSync(directory).filter(file => file.endsWith('.yml'));
  // Parsed and re-serialised, so names in comments do not count.
  const parsed = Object.fromEntries(files.map(file => [file, yaml.load(readFileSync(new URL(file, directory), 'utf8'))]));
  const source = Object.fromEntries(files.map(file => [file, JSON.stringify(parsed[file])]));
  const credential = 'ATLASSIAN_OTP|ZENUML_(?:STAGE|PROD)_PASSWORD';
  for (const file of files) assert.doesNotMatch(source[file], new RegExp(`vars\\.(?:${credential})`), file);
  // `secrets.X` is empty in a called workflow unless its caller passes X.
  for (const file of files) {
    for (const [name, job] of Object.entries(parsed[file].jobs ?? {})) {
      const called = job.uses?.match(/^\.\/\.github\/workflows\/(.+)$/)?.[1];
      if (!called || job.secrets === 'inherit') continue;
      const read = new Set([...source[called].matchAll(new RegExp(`secrets\\.(${credential})`, 'g'))].map(match => match[1]));
      for (const secret of read) assert.equal(job.secrets?.[secret], `\${{ secrets.${secret} }}`, `${file} job ${name} must pass ${secret}`);
    }
  }
});
