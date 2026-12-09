import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dedupe, liveDependencies, planCancellations } from './pr-run-dedupe.mjs';

const HEAD = 'a'.repeat(40);
const OLD = 'b'.repeat(40);
const run = (id, over = {}) => ({ id, event: 'pull_request', status: 'pending', run_attempt: 1, head_sha: HEAD, head_branch: 'feature', pull_requests: [{ number: 7 }], ...over });
const plan = (runs, over = {}) => planCancellations({ pr: 7, headSha: HEAD, headRef: 'feature', open: true, runs, ...over });

test('a queued run of a head the PR has moved past is cancelled', () => {
  assert.deepEqual(plan([run(1, { head_sha: OLD }), run(2)]), [{ id: 1, reason: 'stale-head' }]);
});

test('the current head keeps its earliest queued run; later queued duplicates are cancelled', () => {
  assert.deepEqual(plan([run(5), run(3, { status: 'queued' }), run(9)]), [{ id: 5, reason: 'duplicate' }, { id: 9, reason: 'duplicate' }]);
});

test('a run that already started is never touched, so it neither counts as the kept run nor is cancelled', () => {
  // A started deploy is never cancelled; whether it covers the later run is pr-run-covered's call.
  assert.deepEqual(plan([run(1, { status: 'in_progress' }), run(2, { status: 'completed' }), run(3, { status: 'in_progress', head_sha: OLD }), run(4)]), []);
});

test('manual dispatches, re-run attempts and other PRs are left alone', () => {
  assert.deepEqual(plan([
    run(1, { event: 'workflow_dispatch', head_sha: OLD }),
    run(2, { run_attempt: 2, head_sha: OLD }),
    run(3, { pull_requests: [{ number: 8 }], head_sha: OLD }),
    run(4, { pull_requests: [], head_sha: OLD }),
    run(5),
  ]), []);
});

test('a closed PR has every queued run cancelled, because the gate would fail them', () => {
  assert.deepEqual(plan([run(1), run(2, { head_sha: OLD }), run(3, { status: 'in_progress' })], { open: false }),
    [{ id: 1, reason: 'pr-closed' }, { id: 2, reason: 'pr-closed' }]);
});

test('runs of a closed PR lose their pull_requests link, so the PR branch identifies them', () => {
  // Seen on run 48197400945 (PR #1537 closed): pull_requests became [] while the run still waited.
  const orphan = over => run(1, { pull_requests: [], ...over });
  assert.deepEqual(plan([orphan(), run(2, { pull_requests: [{ number: 8 }] }), orphan({ id: 3, head_branch: 'other' })], { open: false }),
    [{ id: 1, reason: 'pr-closed' }]);
  // An open PR's runs carry the link; an unlinked run on its branch is not assumed to be its own.
  assert.deepEqual(plan([orphan({ head_sha: OLD }), run(2)]), []);
});

test('without a valid PR number or head nothing is cancelled', () => {
  assert.deepEqual(plan([run(1, { head_sha: OLD })], { headSha: 'nope' }), []);
  assert.deepEqual(plan([run(1, { head_sha: OLD })], { pr: 0 }), []);
});

const world = (over = {}) => {
  const calls = { cancelled: [], summary: [], log: [] };
  const statuses = new Map();
  return {
    calls,
    args: {
      pr: '7',
      fetchPull: async () => ({ state: 'open', head: { sha: HEAD, ref: 'feature' } }),
      listWaitingRuns: async () => [run(1, { head_sha: OLD }), run(2), run(3)],
      getRun: async id => ({ id, status: statuses.get(id) ?? 'pending' }),
      cancelRun: async id => { calls.cancelled.push(id); },
      countWaiting: async () => 12,
      log: message => calls.log.push(message),
      summary: text => calls.summary.push(text),
      ...over,
    },
    statuses,
  };
};

test('dedupe cancels the planned runs and reports them', async () => {
  const { calls, args } = world();
  const result = await dedupe(args);
  assert.deepEqual(calls.cancelled, [1, 3]);
  assert.deepEqual(result.cancelled.map(c => c.id), [1, 3]);
  assert.match(calls.summary.join(''), /stale-head/);
  assert.doesNotMatch(calls.summary.join(''), /70/);
});

test('a run that started between the listing and the cancel is left running', async () => {
  const w = world();
  w.statuses.set(1, 'in_progress');
  await dedupe(w.args);
  assert.deepEqual(w.calls.cancelled, [3]);
});

test('a cancel that GitHub refuses (the run already finished) does not stop the others', async () => {
  const { calls, args } = world({
    cancelRun: async id => { if (id === 1) throw new Error('GitHub API returned 409'); calls.cancelled.push(id); },
  });
  const result = await dedupe(args);
  assert.deepEqual(calls.cancelled, [3]);
  assert.deepEqual(result.cancelled.map(c => c.id), [3]);
  assert.match(calls.log.join(), /409/);
});

test('more than 70 pending runs in the slot is reported, and nothing else is cancelled for it', async () => {
  const { calls, args } = world({ countWaiting: async () => 71 });
  const result = await dedupe(args);
  assert.equal(result.waiting, 71);
  assert.deepEqual(calls.cancelled, [1, 3]);
  assert.match(calls.summary.join(''), /71 PR validation runs are waiting/);
  assert.match(calls.log.join(), /::warning::/);
});

test('exactly 70 pending runs is not reported', async () => {
  const { calls, args } = world({ countWaiting: async () => 70 });
  await dedupe(args);
  assert.doesNotMatch(calls.log.join(), /::warning::/);
});

test('a duplicate is cancelled only while the run kept for its head is still waiting', async () => {
  // An ignored label's run sits a second as pending in its own group, then ends;
  // it must not be the reason the real `test:run` run gets cancelled.
  const w = world({ listWaitingRuns: async () => [run(2), run(3)] });
  w.statuses.set(2, 'completed');
  const result = await dedupe(w.args);
  assert.deepEqual(w.calls.cancelled, []);
  assert.deepEqual(result.cancelled, []);
});

// GITHUB_TOKEN allows 1,000 calls an hour for the whole repository, and CI
// already runs into that limit; dedupe must stay cheap and must not retry.
function fakeGitHub(responses) {
  const calls = [];
  const request = async (path, method = 'GET') => {
    calls.push(`${method} ${path}`);
    for (const [match, response] of responses) if (`${method} ${path}`.includes(match)) {
      if (response instanceof Error) throw response;
      return typeof response === 'function' ? response() : response;
    }
    throw new Error(`unexpected ${method} ${path}`);
  };
  return { calls, request };
}

// One unfiltered listing of pending runs gives both this PR's runs and the queue
// size: GitHub keeps at most 100 pending runs in the slot's group.
const pending = (runs, total = runs.length) => ({ total_count: total, workflow_runs: runs });

test('a run with nothing to cancel makes two GitHub calls', async () => {
  const gh = fakeGitHub([
    ['GET /pulls/7', { state: 'open', head: { sha: HEAD, ref: 'feature' } }],
    ['status=pending&per_page=100', pending([run(2), run(9, { head_branch: 'other', pull_requests: [{ number: 8 }] })], 12)],
  ]);
  const result = await dedupe({ pr: '7', ...liveDependencies(gh.request), log: () => {} });
  assert.equal(gh.calls.length, 2, gh.calls.join('\n'));
  assert.equal(result.waiting, 12);
});

test('each cancel costs a status read and the cancel itself', async () => {
  const gh = fakeGitHub([
    ['GET /pulls/7', { state: 'open', head: { sha: HEAD, ref: 'feature' } }],
    ['status=pending&per_page=100', pending([run(1, { head_sha: OLD }), run(2)], 12)],
    ['GET /actions/runs/1', { id: 1, status: 'pending' }],
    ['POST /actions/runs/1/cancel', null],
  ]);
  const result = await dedupe({ pr: '7', ...liveDependencies(gh.request), log: () => {} });
  assert.deepEqual(result.cancelled.map(c => c.id), [1]);
  assert.equal(gh.calls.length, 4, gh.calls.join('\n'));
  // The queue size is the listing's, less the runs this cleanup cancelled.
  assert.equal(result.waiting, 11);
});

test('a rate-limit refusal stops dedupe at once: no further calls, no retry', async () => {
  const limited = Object.assign(new Error('GitHub API returned 403 for POST /actions/runs/1/cancel (rate limit remaining 0)'), { status: 403 });
  const gh = fakeGitHub([
    ['GET /pulls/7', { state: 'open', head: { sha: HEAD, ref: 'feature' } }],
    ['status=pending&per_page=100', pending([run(1, { head_sha: OLD }), run(3, { head_sha: OLD }), run(2)])],
    ['GET /actions/runs/', { status: 'pending' }],
    ['/cancel', limited],
  ]);
  await assert.rejects(dedupe({ pr: '7', ...liveDependencies(gh.request), log: () => {} }), /403/);
  assert.deepEqual(gh.calls, ['GET /pulls/7', gh.calls[1], 'GET /actions/runs/1', 'POST /actions/runs/1/cancel']);
});
