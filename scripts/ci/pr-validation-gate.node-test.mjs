import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import yaml from 'js-yaml';

// GitHub API budget (docs/ops/ci-api-budget.md, phase 1e): on a pull_request
// event the gate reads state, head and merge SHA from the event payload. Only a
// manual dispatch, which has no PR payload, reads the PR from the API.
const pr = yaml.load(await readFile(new URL('../../.github/workflows/pr-validation.yml', import.meta.url), 'utf8'));
const gate = pr.jobs.gate.steps.find(step => step.id === 'gate');

function runGate(env, pullJson) {
  const dir = mkdtempSync(join(tmpdir(), 'gate-'));
  try {
    const log = join(dir, 'calls'), output = join(dir, 'output');
    writeFileSync(log, ''); writeFileSync(output, '');
    writeFileSync(join(dir, 'gh'), `#!/bin/sh\necho "$*" >> '${log}'\ncat <<'JSON'\n${JSON.stringify(pullJson)}\nJSON\n`);
    chmodSync(join(dir, 'gh'), 0o755);
    const result = spawnSync('bash', ['-e', '-c', gate.run], { encoding: 'utf8',
      env: { ...process.env, PATH: `${dir}${delimiter}${process.env.PATH}`, GITHUB_OUTPUT: output, GITHUB_REPOSITORY: 'o/r', ...env } });
    return { status: result.status, stderr: result.stderr, calls: readFileSync(log, 'utf8').split('\n').filter(Boolean), output: readFileSync(output, 'utf8') };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

const head = 'a'.repeat(40), merge = 'b'.repeat(40);
test('a pull_request gate makes no GitHub API call and uses the payload', () => {
  const r = runGate({ EVENT: 'pull_request', PR: '12', PR_STATE: 'open', EVENT_CANDIDATE: merge, EVENT_HEAD: head, BRANCH: 'x', DEFAULT_BRANCH: 'main' }, {});
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.calls, []);
  assert.match(r.output, new RegExp(`candidate=${merge}`));
  assert.match(r.output, new RegExp(`head-sha=${head}`));
});
test('a closed PR in the payload fails the gate', () => {
  const r = runGate({ EVENT: 'pull_request', PR: '12', PR_STATE: 'closed', EVENT_CANDIDATE: merge, EVENT_HEAD: head, BRANCH: 'x', DEFAULT_BRANCH: 'main' }, {});
  assert.notEqual(r.status, 0);
});
test('a manual dispatch reads the PR once', () => {
  const r = runGate({ EVENT: 'workflow_dispatch', PR: '12', PR_STATE: '', EVENT_CANDIDATE: 'c'.repeat(40), EVENT_HEAD: '', BRANCH: 'main', DEFAULT_BRANCH: 'main' },
    { state: 'open', merge_commit_sha: merge, head: { sha: head } });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.calls.length, 1);
  assert.match(r.output, new RegExp(`candidate=${merge}`));
});
