import test from 'node:test';
import assert from 'node:assert/strict';
import { gateFromCheckRun } from '../pr-decision.mjs';

// Phase 2b of docs/ops/ci-api-budget.md: preview and export read the
// "PR test decision" check run on the PR head (1 counted call) before falling
// back to the full `check` (10-11 calls). Conditional requests answered 304 do
// not count against the rate limit (measured 2026-12-09: ten 304s, used +0).
const HEAD = 'a'.repeat(40), OTHER = 'b'.repeat(40);
const run = (id, { conclusion = 'success', executable = true, head = HEAD, slug = 'github-actions', name = 'PR test decision', status = 'completed' } = {}) => ({
  id, name, status, conclusion, app: { slug }, head_sha: head,
  output: { summary: JSON.stringify({ mode: 'selected', executable, head_sha: head }) },
});

// Each element is what one request returns; a 304 repeats the previous body.
function fakeRequest(responses) {
  const calls = [];
  let i = 0, last = null;
  const request = async (path, etag) => {
    calls.push({ path, etag });
    const next = responses[Math.min(i++, responses.length - 1)];
    if (next === 304) {
      assert.ok(etag, 'a repeat poll must send If-None-Match');
      return { status: 304, etag, body: null };
    }
    last = { status: 200, etag: `W/"${i}"`, body: { total_count: next.length, check_runs: next } };
    return last;
  };
  return { request, calls, counted: () => calls.length - calls.filter((_, k) => responses[Math.min(k, responses.length - 1)] === 304).length };
}

const clock = () => {
  let t = 0;
  return { now: () => t, sleep: async ms => { t += ms; } };
};

test('a current approved check run passes on one counted call', async () => {
  const { request, calls } = fakeRequest([[run(5)]]);
  const result = await gateFromCheckRun(request, { head: HEAD, ...clock() });
  assert.deepEqual(result, { passed: true, check_run_id: 5, counted: 1 });
  assert.equal(calls.length, 1);
  assert.match(calls[0].path, new RegExp(`^/commits/${HEAD}/check-runs\\?`));
  assert.match(calls[0].path, /check_name=PR%20test%20decision/);
});

test('the newest check run decides; an older approval never wins', async () => {
  const { request } = fakeRequest([[run(5), run(9, { conclusion: 'failure', executable: false })]]);
  const result = await gateFromCheckRun(request, { head: HEAD, waitMs: 0, ...clock() });
  assert.equal(result.passed, false);
  assert.equal(result.reason, 'check-run-not-approved');
});

test('a failing check run is awaited too: the sync of a new decision often lands later', async () => {
  // Push-time sync publishes a failure; the decision comment's sync follows (replay of
  // 60 authorize jobs on 2026-12-08/09: 40% approved at start, 88% within 300 s).
  const { request, counted } = fakeRequest([[run(9, { conclusion: 'failure', executable: false })], 304, 304, [run(9, { conclusion: 'failure', executable: false }), run(12)]]);
  const result = await gateFromCheckRun(request, { head: HEAD, ...clock() });
  assert.equal(result.passed, true);
  assert.equal(result.check_run_id, 12);
  assert.equal(counted(), 2);
});

test('runs from other apps, other heads or a non-executable summary do not pass', async () => {
  for (const runs of [
    [run(5, { slug: 'some-other-app' })],
    [run(5, { head: OTHER })],
    [run(5, { executable: false })],
    [run(5, { status: 'in_progress', conclusion: null })],
  ]) {
    const { request } = fakeRequest([runs]);
    const result = await gateFromCheckRun(request, { head: HEAD, waitMs: 0, ...clock() });
    assert.equal(result.passed, false, JSON.stringify(runs));
  }
});

test('a missing check run is awaited with free conditional polls, then passes', async () => {
  // Decision sync lags the push (seen 2026-12-09: queued up to 9 min under load).
  const { request, calls, counted } = fakeRequest([[], 304, 304, 304, [run(7)]]);
  const result = await gateFromCheckRun(request, { head: HEAD, waitMs: 90000, pollMs: 15000, ...clock() });
  assert.equal(result.passed, true);
  assert.equal(calls.length, 5);
  assert.equal(counted(), 2, 'only the two 200 responses count');
  assert.equal(result.counted, 2);
});

test('no check run within the wait falls back; counted calls stay locked at <= 4', async () => {
  const quiet = fakeRequest([[], 304]);
  const a = await gateFromCheckRun(quiet.request, { head: HEAD, ...clock() });
  assert.deepEqual([a.passed, a.reason], [false, 'check-run-missing']);
  assert.equal(quiet.counted(), 1);
  assert.ok(quiet.calls.length <= 21, `polled ${quiet.calls.length} times`);
  // Worst case: every poll changes the ETag (other check runs on the commit).
  const noisy = fakeRequest([[]]);
  const b = await gateFromCheckRun(noisy.request, { head: HEAD, ...clock() });
  assert.equal(b.passed, false);
  assert.ok(noisy.counted() <= 4, `counted ${noisy.counted()}`);
});

test('an invalid head never calls the API', async () => {
  const { request, calls } = fakeRequest([[run(5)]]);
  await assert.rejects(gateFromCheckRun(request, { head: 'main', ...clock() }), /head/);
  assert.equal(calls.length, 0);
});
