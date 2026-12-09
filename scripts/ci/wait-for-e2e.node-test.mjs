import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApi, dispatchBody, findChild, closeChild, discoverChild, discoveryWindowMs, verifyParent, verifyParentWithRetry, verifyChildRun } from './wait-for-e2e.mjs';
import { largeRunListing, withFakeGh } from './fake-gh.mjs';

test('dispatch serializes regex without changing its escapes', () => {
  const env = { CHILD_KIND: 'pr', MODE: 'selected', GITHUB_REF_NAME: 'main', GITHUB_RUN_ID: '12', GITHUB_RUN_ATTEMPT: '2', SOURCE_SHA: 'abc', GREP: '(?:^|\\s)@smoke' };
  const body = JSON.parse(JSON.stringify(dispatchBody(env)));
  assert.equal(body.inputs.grep, env.GREP);
  assert.equal(body.inputs['source-sha'], 'abc');
  assert.equal(body.inputs['parent-attempt'], '2');
});

test('waits for exact attempt and SHA instead of a stale run', () => {
  const title = 'lite · parent 12 · attempt 2 · source abc';
  const runs = [{ id: 1, display_title: 'lite · parent 12 · attempt 1 · source abc' }, { id: 2, display_title: 'lite · parent 12 · attempt 2 · source other' }, { id: 3, display_title: title, head_sha: 'advanced-main' }];
  assert.equal(findChild(runs, title).id, 3);
  assert.equal(findChild(runs, title + 'missing'), undefined);
});

test('PR dispatch uses branch ref and only the PR child inputs', () => {
  const body = dispatchBody({ CHILD_KIND: 'pr', DISPATCH_REF: 'feature', GITHUB_RUN_ID: '12', GITHUB_RUN_ATTEMPT: '2', SOURCE_SHA: 'merge-sha', MODE: 'selected' });
  assert.equal(body.ref, 'feature');
  assert.equal(body.inputs.mode, 'selected');
  assert.equal(body.inputs['source-sha'], 'merge-sha');
  assert.equal('suite' in body.inputs, false);
});

test('PR dispatch forwards dedicated-slot overrides only when set', () => {
  const base = { CHILD_KIND: 'pr', DISPATCH_REF: 'main', GITHUB_RUN_ID: '12', GITHUB_RUN_ATTEMPT: '1', SOURCE_SHA: 'abc', MODE: 'selected', PR_NUMBER: '7', DECISION_ID: 'd1' };
  const unset = dispatchBody(base);
  for (const key of ['app', 'auth-artifact', 'backend-url']) assert.equal(key in unset.inputs, false);
  assert.deepEqual(dispatchBody({ ...base, CHILD_APP: '', CHILD_AUTH_ARTIFACT: '', CHILD_BACKEND_URL: '' }), unset, 'empty overrides leave the body byte-identical');
  const slot = dispatchBody({ ...base, CHILD_APP: 'zenuml-lite@dev', CHILD_AUTH_ARTIFACT: 'auth-state-pre-lite-dev', CHILD_BACKEND_URL: 'https://conf-stg-lite-pr.zenuml.com' });
  assert.equal(slot.inputs.app, 'zenuml-lite@dev');
  assert.equal(slot.inputs['auth-artifact'], 'auth-state-pre-lite-dev');
  assert.equal(slot.inputs['backend-url'], 'https://conf-stg-lite-pr.zenuml.com');
  const other = dispatchBody({ CHILD_KIND: 'phase', VERSION: 'v1', CHILD_APP: 'x', CHILD_BACKEND_URL: 'y' });
  assert.equal('app' in other.inputs, false, 'only the PR child receives slot inputs');
});

test('phase dispatch carries version and exact producing run IDs without E2E inputs', () => {
  const body = dispatchBody({ CHILD_KIND: 'phase', VERSION: 'v1', ARTIFACT_RUN_ID: '42', STAGING_RUN_ID: '43' });
  assert.equal(body.inputs.version, 'v1');
  assert.equal(body.inputs['artifact-run-id'], '42');
  assert.equal(body.inputs['staging-run-id'], '43');
  assert.equal('grep' in body.inputs, false);
  assert.equal('suite' in body.inputs, false);
});

test('only phase and PR children are dispatched', () => {
  // Staging E2E lanes are called workflows inside the staging run (#1294).
  for (const kind of [undefined, '', 'staging']) {
    assert.throws(() => dispatchBody({ CHILD_KIND: kind, GITHUB_RUN_ID: '12', GITHUB_RUN_ATTEMPT: '2', SOURCE_SHA: 'abc' }), /Unknown child kind/);
  }
});

test('the staging run is never a dispatching parent', () => {
  const parent = { status: 'in_progress', run_attempt: 1, path: '.github/workflows/main-staging-validation.yml', display_title: 'Staging validation · parent 12 · attempt 2 · source abc' };
  const jobs = [{ name: 'Validate: Lite', status: 'in_progress' }];
  const provenance = { sourceSha: 'abc', rootId: '12', rootAttempt: '2', root: { status: 'in_progress', run_attempt: 2, path: '.github/workflows/build-test-deploy.yml', head_sha: 'abc' }, rootJobs: [{ name: 'Staging validation', status: 'in_progress' }] };
  assert.throws(() => verifyParent(parent, '1', jobs, ['Validate: Lite'], provenance), /active staging parent/);
});

test('a phase child of the root checks the root source', () => {
  const parent = { status: 'in_progress', run_attempt: 2, path: '.github/workflows/build-test-deploy.yml', head_sha: 'abc' };
  const jobs = [{ name: 'Staging validation', status: 'in_progress' }];
  verifyParent(parent, '2', jobs, ['Staging validation'], { sourceSha: 'abc' });
  assert.throws(() => verifyParent(parent, '2', jobs, ['Staging validation'], { sourceSha: 'other' }), /Phase source/);
});

test('children reject manual dispatch and reruns before verifying their parent', () => {
  verifyChildRun('github-actions[bot]', '1');
  assert.throws(() => verifyChildRun('maintainer', '1'), /dispatched once by their parent/);
  assert.throws(() => verifyChildRun('github-actions[bot]', '2'), /rerun the root/);
});

test('cleanup waits for child termination after requesting cancellation', async () => {
  const calls = [];
  let polls = 0;
  const api = (path) => {
    calls.push(path);
    if (path.includes('/runs?')) return { workflow_runs: [{ id: 5, display_title: 'target', status: 'in_progress' }, { id: 6, display_title: 'other', status: 'in_progress' }] };
    if (path.endsWith('/cancel')) return null;
    return { id: 5, status: ++polls === 2 ? 'completed' : 'in_progress' };
  };
  await closeChild(api, 'target', 'lite.yml', async () => {});
  assert.equal(polls, 2);
  assert.ok(calls.includes('actions/runs/5/cancel'));
  assert.ok(!calls.includes('actions/runs/6/cancel'));
});

test('cleanup fails if child is still active at the deadline', async () => {
  const api = path => path.includes('/runs?') ? { workflow_runs: [{ id: 5, display_title: 'target', status: 'in_progress' }] } : null;
  await assert.rejects(closeChild(api, 'target', 'lite.yml', async () => {}, 0), /has not stopped/);
});

test('cleanup discovers a dispatched child after delayed run visibility', async () => {
  let discoveries = 0;
  let cancelled = false;
  const api = path => {
    if (path.includes('/runs?')) return { workflow_runs: ++discoveries === 1 ? [] : [{ id: 5, display_title: 'target', status: 'in_progress' }] };
    if (path.endsWith('/cancel')) { cancelled = true; return null; }
    return { id: 5, status: 'completed' };
  };
  await closeChild(api, 'target', 'lite.yml', async () => {}, undefined, true);
  assert.equal(discoveries, 2);
  assert.equal(cancelled, true);
});

test('successful dispatch cannot silently disappear from cleanup', async () => {
  await assert.rejects(closeChild(() => ({ workflow_runs: [] }), 'target', 'lite.yml', async () => {}, 0, true), /Dispatched child not found/);
});

test('child accepts only an active staging parent in the matching attempt', () => {
  const parent = { status: 'in_progress', run_attempt: 2, path: '.github/workflows/pr-validation.yml' };
  const jobs = [{ name: 'E2E validation', status: 'in_progress' }];
  verifyParent(parent, '2', jobs, ['E2E validation']);
  verifyParent({ ...parent, status: 'pending' }, '2', jobs, ['E2E validation']);
  verifyParent({ ...parent, status: 'queued' }, '2', jobs, ['E2E validation']);
  assert.throws(() => verifyParent(parent, '2', [], ['E2E validation']), /active staging parent/);
  assert.throws(() => verifyParent(parent, '2', jobs, ['Validate: Full']), /active staging parent/);
  for (const invalid of [{ ...parent, status: 'completed' }, { ...parent, run_attempt: 1 }, { ...parent, path: '.github/workflows/release.yml' }]) {
    assert.throws(() => verifyParent(invalid, '2', jobs, ['E2E validation']), /active staging parent/);
  }
});

test('root option artifact binds manual controls to source, run and attempt', async () => {
  const { rootOptions, verifyRootOptions } = await import('./wait-for-e2e.mjs');
  const env = { GITHUB_RUN_ID: '12', GITHUB_RUN_ATTEMPT: '2', GITHUB_SHA: 'abc', GITHUB_EVENT_NAME: 'workflow_dispatch', FULL_TESTS: 'true', BYPASS_REGRESSION_GATE: 'true', BYPASS_REASON: ' urgent fix\nwith context ' };
  const options = rootOptions(env);
  const root = { id: 12, run_attempt: 2, head_sha: 'abc', event: 'workflow_dispatch', path: '.github/workflows/build-test-deploy.yml' };
  assert.equal(options.full_tests, true);
  assert.equal(options.bypass_reason, 'urgent fix\nwith context');
  verifyRootOptions(options, root, '12', '2', 'abc');
  for (const mutation of [{ source_sha: 'other' }, { root_attempt: '1' }, { root_run_id: '13' }, { root_event: 'push' }, { bypass_reason: ' ' }, { full_tests: 'true' }]) {
    assert.throws(() => verifyRootOptions({ ...options, ...mutation }, root, '12', '2', 'abc'), /verified root/);
  }
  assert.throws(() => rootOptions({ ...env, BYPASS_REASON: ' ' }), /requires a reason/);
  const push = rootOptions({ ...env, GITHUB_EVENT_NAME: 'push' });
  assert.equal(push.full_tests, false);
  assert.equal(push.bypass_regression_gate, false);
  assert.equal(push.bypass_reason, '');
  assert.throws(() => verifyRootOptions(options, { ...root, event: 'push' }, '12', '2', 'abc'), /verified root/);
});

test('root accepts a blocked daily gate only from its immutable draft producer', async () => {
  const { verifyDailyGate } = await import('./wait-for-e2e.mjs');
  const producer = { id: 43, path: '.github/workflows/main-draft-preparation.yml', display_title: 'Draft preparation · parent 12 · attempt 2 · source abc', status: 'completed', conclusion: 'failure', run_attempt: 1, event: 'workflow_dispatch', actor: { login: 'github-actions[bot]' } };
  const gate = { producer_run_id: '43', root_run_id: '12', root_attempt: '2', source_sha: 'abc', allowed: 'false', 'gate-reason': 'Latest daily regression failed' };
  assert.equal(verifyDailyGate(gate, producer, '12', '2', 'abc', '43')['gate-reason'], 'Latest daily regression failed');
  for (const patch of [{ producer_run_id: '44' }, { root_run_id: '13' }, { root_attempt: '1' }, { source_sha: 'other' }, { allowed: true }]) {
    assert.throws(() => verifyDailyGate({ ...gate, ...patch }, producer, '12', '2', 'abc', '43'), /does not match/);
  }
  for (const patch of [{ run_attempt: 2 }, { status: 'in_progress' }, { actor: { login: 'maintainer' } }, { display_title: producer.display_title.replace('attempt 2', 'attempt 1') }]) {
    assert.throws(() => verifyDailyGate(gate, { ...producer, ...patch }, '12', '2', 'abc', '43'), /does not match/);
  }
});

test('child discovery reads a run listing larger than the default 1 MiB buffer', async () => {
  const title = 'PR E2E · parent 12 · attempt 2 · source abc';
  await withFakeGh({ '/runs?': largeRunListing({ id: 777, display_title: title }) }, () => {
    const api = createApi('repos/example/repo');
    const { workflow_runs } = api('actions/workflows/pr-e2e-validation.yml/runs?event=workflow_dispatch&per_page=100');
    assert.equal(findChild(workflow_runs, title).id, 777);
  });
});

test('cleanup finds the dispatched child in a run listing larger than 1 MiB', async () => {
  const title = 'Staging validation · parent 12 · attempt 2 · source abc';
  await withFakeGh({ '/runs?': largeRunListing({ id: 778, display_title: title }) }, async () => {
    const pause = () => new Promise(resolve => setTimeout(resolve, 200));
    await closeChild(createApi('repos/example/repo'), title, 'main-staging-validation.yml', pause, Date.now() + 2000, true);
  });
});

const retryState = (status, jobStatus, extra = {}) => ({
  parent: { status, run_attempt: 2, path: '.github/workflows/pr-validation.yml', ...extra },
  attempt: '2', jobs: [{ name: 'E2E validation', status: jobStatus }], expectedJobs: ['E2E validation'], provenance: {},
});

test('parent verification retries stale GitHub state and succeeds once it is fresh', async () => {
  const states = [retryState('queued', 'queued'), retryState('queued', 'in_progress')];
  let fetches = 0, pauses = 0;
  const logs = [];
  await verifyParentWithRetry(() => states[fetches++], 6, async () => { pauses++; }, line => logs.push(line));
  assert.equal(fetches, 2);
  assert.equal(pauses, 1);
  assert.equal(logs.length, 1);
  assert.match(logs[0], /queued/);
});

test('parent verification throws the original error after the last attempt', async () => {
  let fetches = 0;
  await assert.rejects(
    verifyParentWithRetry(() => { fetches++; return retryState('completed', 'completed'); }, 3, async () => {}),
    /requires an active staging parent/);
  assert.equal(fetches, 3);
});

test('parent verification does not retry real provenance errors', async () => {
  let fetches = 0, pauses = 0;
  const state = () => {
    fetches++;
    return { ...retryState('in_progress', 'in_progress', { path: '.github/workflows/build-test-deploy.yml', head_sha: 'abc' }), provenance: { sourceSha: 'other' } };
  };
  await assert.rejects(verifyParentWithRetry(state, 6, async () => { pauses++; }), /source does not match/);
  assert.equal(fetches, 1);
  assert.equal(pauses, 0);
});


test('a definitively rejected dispatch skips cleanup discovery', async () => {
  const { dispatchWithRecord, cleanupWithRecord } = await import('./wait-for-e2e.mjs');
  const { mkdtempSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'dispatch-record-'));
  const marker = join(dir, 'dispatch');
  try {
    const reject = () => { const error = new Error('dispatch failed'); error.status = 1; error.stderr = 'gh: No ref found for: deleted (HTTP 422)\n'; throw error; };
    assert.throws(() => dispatchWithRecord(reject, 'child.yml', {}, marker), /dispatch failed/);
    let lookups = 0;
    await cleanupWithRecord(() => { lookups++; }, 'title', 'child.yml', async () => {}, marker);
    assert.equal(lookups, 0);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('ambiguous dispatch errors still discover and cancel a possible child', async () => {
  const { dispatchWithRecord, cleanupWithRecord } = await import('./wait-for-e2e.mjs');
  const { mkdtempSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'dispatch-record-'));
  const marker = join(dir, 'dispatch');
  try {
    assert.throws(() => dispatchWithRecord(() => { throw new Error('connection reset'); }, 'child.yml', {}, marker), /connection reset/);
    let cancelled = false;
    const api = path => {
      if (path.includes('/runs?')) return { workflow_runs: [{ id: 5, display_title: 'title', status: 'in_progress' }] };
      if (path.endsWith('/cancel')) { cancelled = true; return null; }
      return { status: 'completed' };
    };
    await cleanupWithRecord(api, 'title', 'child.yml', async () => {}, marker);
    assert.equal(cancelled, true);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});


test('CLI records the actual gh missing-ref response across workflow steps', async () => {
  const { mkdtempSync, rmSync, writeFileSync, chmodSync, readFileSync } = await import('node:fs');
  const { spawnSync } = await import('node:child_process');
  const { tmpdir } = await import('node:os');
  const { join, delimiter } = await import('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'dispatch-cli-'));
  try {
    const gh = join(dir, 'gh');
    const calls = join(dir, 'calls');
    writeFileSync(gh, `#!/bin/sh\necho call >> "$FAKE_GH_CALLS"\necho 'gh: No ref found for: deleted (HTTP 422)' >&2\nexit 1\n`);
    chmodSync(gh, 0o755);
    const env = { ...process.env, PATH: `${dir}${delimiter}${process.env.PATH}`, FAKE_GH_CALLS: calls,
      RUNNER_TEMP: dir, GITHUB_REPOSITORY: 'example/repo', GITHUB_RUN_ID: '12', GITHUB_RUN_ATTEMPT: '1',
      CHILD_KIND: 'phase', CHILD_WORKFLOW: 'child.yml', CHILD_TITLE: 'Child', SOURCE_SHA: 'abc', DISPATCH_REF: 'deleted' };
    const script = new URL('./wait-for-e2e.mjs', import.meta.url).pathname;
    const dispatch = spawnSync(process.execPath, [script], { env, encoding: 'utf8', timeout: 3000 });
    assert.equal(dispatch.status, 1);
    const cleanup = spawnSync(process.execPath, [script, '--cleanup'], { env, encoding: 'utf8', timeout: 3000 });
    assert.equal(cleanup.status, 0, cleanup.stderr);
    assert.equal(readFileSync(calls, 'utf8'), 'call\n');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('cleanup skips discovery when dispatch was never attempted', async () => {
  const { cleanupWithRecord } = await import('./wait-for-e2e.mjs');
  const { mkdtempSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'dispatch-not-attempted-'));
  let lookups = 0;
  try {
    await cleanupWithRecord(() => { lookups++; return { workflow_runs: [] }; }, 'title', 'child.yml',
      async () => { throw new Error('unexpected discovery wait'); }, join(dir, 'dispatch'));
    assert.equal(lookups, 0);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('legacy PR dispatch does not gain new required inputs', () => {
  const { inputs } = dispatchBody({ CHILD_KIND: 'pr', SOURCE_SHA: 'abc', MODE: 'all', GITHUB_RUN_ID: '1', GITHUB_RUN_ATTEMPT: '1' });
  assert.equal('pr-number' in inputs, false);
  assert.equal('decision-id' in inputs, false);
});

// Fake clock: pause() advances time instead of sleeping.
function fakeClock() {
  let t = 1_000_000;
  return { now: () => t, pause: async () => { t += 5000; }, at: () => t };
}

test('creation discovery finds a child that becomes visible only after 3.5 minutes', async () => {
  const clock = fakeClock();
  const start = clock.now();
  const api = () => ({ workflow_runs: clock.now() - start >= 210000 ? [{ id: 9, display_title: 'target', status: 'queued' }] : [] });
  const logs = [];
  const child = await discoverChild(api, 'dia.yml', 'target', clock.pause, start + discoveryWindowMs({}),
    { now: clock.now, log: line => logs.push(line) });
  assert.equal(child.id, 9);
  assert.equal(logs.length, 3, 'one progress line per minute, not per poll');
});

test('creation discovery gives up only after the configured window', async () => {
  const clock = fakeClock();
  const start = clock.now();
  const child = await discoverChild(() => ({ workflow_runs: [] }), 'dia.yml', 'target', clock.pause,
    start + discoveryWindowMs({ CHILD_DISCOVERY_SECONDS: '300' }), { now: clock.now, log: () => {} });
  assert.equal(child, undefined);
  assert.ok(clock.now() - start >= 300000 && clock.now() - start < 310000);
});

test('discovery window defaults to 10 minutes and rejects bad values', () => {
  assert.equal(discoveryWindowMs({}), 600000);
  assert.equal(discoveryWindowMs({ CHILD_DISCOVERY_SECONDS: '90' }), 90000);
  assert.throws(() => discoveryWindowMs({ CHILD_DISCOVERY_SECONDS: 'abc' }), /Invalid child discovery window/);
  assert.throws(() => discoveryWindowMs({ CHILD_DISCOVERY_SECONDS: '0' }), /Invalid child discovery window/);
});

test('cleanup discovery honours the same window and still cancels a late-visible child', async () => {
  const clock = fakeClock();
  const start = clock.now();
  let cancelled = false;
  const api = path => {
    if (path.includes('/runs?')) return { workflow_runs: clock.now() - start >= 240000 ? [{ id: 9, display_title: 'target', status: 'queued' }] : [] };
    if (path.endsWith('/cancel')) { cancelled = true; return null; }
    return { id: 9, status: 'completed' };
  };
  await closeChild(api, 'target', 'dia.yml', clock.pause, undefined, true, { now: clock.now, log: () => {} });
  assert.equal(cancelled, true);
});

test('cleanup stops looking after the window when the child never appears', async () => {
  const clock = fakeClock();
  const start = clock.now();
  await assert.rejects(closeChild(() => ({ workflow_runs: [] }), 'target', 'dia.yml', clock.pause, undefined, true,
    { now: clock.now, discoveryMs: 120000, log: () => {} }), /Dispatched child not found/);
  assert.ok(clock.now() - start >= 120000 && clock.now() - start < 130000);
});

// GitHub API budget (docs/ops/ci-api-budget.md, phase 1a): the dispatch response
// carries the child's run id, and the wait loop polls every 30 s. A 7-minute child
// used to cost about 85 calls (a 100-run listing plus a poll every 5 s).
function fakeChildApi({ dispatchResponse, title, finishAfterMs, clock }) {
  const calls = [];
  const run = () => ({ id: 77, display_title: title, html_url: 'https://example.test/runs/77', run_attempt: 1,
    status: clock.now >= finishAfterMs ? 'completed' : 'in_progress', conclusion: clock.now >= finishAfterMs ? 'success' : null });
  const api = (path, args = []) => {
    calls.push(`${args.includes('POST') ? 'POST' : 'GET'} ${path}`);
    if (path.endsWith('/dispatches')) return dispatchResponse;
    if (path === 'actions/runs/77') return run();
    if (path.startsWith('actions/workflows/') && path.includes('/runs?')) return { workflow_runs: [run()] };
    throw new Error(`unexpected ${path}`);
  };
  return { api, calls };
}

test('a 7-minute child costs at most 17 calls when dispatch returns its run id', async () => {
  const { dispatchAndWait } = await import('./wait-for-e2e.mjs');
  const { mkdtempSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'budget-'));
  try {
    const clock = { now: 0 };
    const title = 'PR E2E · parent 1 · attempt 1 · source ' + 'a'.repeat(40);
    const { api, calls } = fakeChildApi({ dispatchResponse: { workflow_run_id: 77 }, title, finishAfterMs: 7 * 60000, clock });
    const child = await dispatchAndWait({ api, workflow: 'child.yml', title, body: { ref: 'main', inputs: {} }, marker: join(dir, 'm'),
      pause: async ms => { clock.now += ms; }, now: () => clock.now, waitMs: 30 * 60000, discoveryMs: 600000 });
    assert.equal(child.status, 'completed');
    assert.ok(!calls.some(call => call.includes('/runs?')), `no run listing: ${calls}`);
    assert.ok(calls.length <= 17, `calls: ${calls.length}`);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a dispatch response without a run id falls back to discovery, then polls every 30 s', async () => {
  const { dispatchAndWait } = await import('./wait-for-e2e.mjs');
  const { mkdtempSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'budget-'));
  try {
    const clock = { now: 0 };
    const title = 'PR E2E · parent 2 · attempt 1 · source ' + 'b'.repeat(40);
    const { api, calls } = fakeChildApi({ dispatchResponse: null, title, finishAfterMs: 7 * 60000, clock });
    const child = await dispatchAndWait({ api, workflow: 'child.yml', title, body: { ref: 'main', inputs: {} }, marker: join(dir, 'm'),
      pause: async ms => { clock.now += ms; }, now: () => clock.now, waitMs: 30 * 60000, discoveryMs: 600000 });
    assert.equal(child.conclusion, 'success');
    assert.equal(calls.filter(call => call.includes('/runs?')).length, 1);
    assert.ok(calls.length <= 18, `calls: ${calls.length}`);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a run id whose title is not this parent\'s child is refused', async () => {
  const { dispatchAndWait } = await import('./wait-for-e2e.mjs');
  const { mkdtempSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'budget-'));
  try {
    const clock = { now: 0 };
    const { api } = fakeChildApi({ dispatchResponse: { workflow_run_id: 77 }, title: 'someone else', finishAfterMs: 0, clock });
    await assert.rejects(dispatchAndWait({ api, workflow: 'child.yml', title: 'mine', body: { ref: 'main', inputs: {} }, marker: join(dir, 'm'),
      pause: async ms => { clock.now += ms; }, now: () => clock.now, waitMs: 60000, discoveryMs: 60000 }), /not the dispatched child/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('cleanup reads the recorded run id instead of listing runs', async () => {
  const { dispatchWithRecord, cleanupWithRecord } = await import('./wait-for-e2e.mjs');
  const { mkdtempSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'budget-'));
  try {
    const clock = { now: 0 };
    const { api, calls } = fakeChildApi({ dispatchResponse: { workflow_run_id: 77 }, title: 't', finishAfterMs: 0, clock });
    const marker = join(dir, 'm');
    dispatchWithRecord(api, 'child.yml', { ref: 'main', inputs: {} }, marker);
    await cleanupWithRecord(api, 't', 'child.yml', async () => {}, marker);
    assert.deepEqual(calls, ['POST actions/workflows/child.yml/dispatches', 'GET actions/runs/77']);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
