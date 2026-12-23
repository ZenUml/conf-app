import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import yaml from 'js-yaml';
import { sampleName, parseSampleName, hourlyPeaks, rateLimited, hoursWithoutSamples, alerts, parseArgs } from './api-budget-report.mjs';

test('a sample round-trips through its artifact name', () => {
  const name = sampleName({ at: '2026-12-10T04:13:56Z', used: 452, remaining: 4548, reset: 1796792484 });
  assert.equal(name, 'api-rate-sample-20261210T041356Z-u452-r4548-t1796792484');
  assert.deepEqual(parseSampleName(name), { at: '2026-12-10T04:13:56Z', used: 452, remaining: 4548, reset: 1796792484 });
  for (const other of ['e2e-report', 'api-rate-sample-x', 'api-rate-sample-20261210T041356Z-u-1-r1-t1']) assert.equal(parseSampleName(other), null, other);
});

test('hourly peak is the highest used value seen in each rate-limit window', () => {
  const s = (at, used, reset) => ({ at, used, remaining: 5000 - used, reset });
  const peaks = hourlyPeaks([
    s('2026-12-10T01:30:00Z', 100, 1796869544), s('2026-12-10T01:40:00Z', 380, 1796869544), s('2026-12-10T02:20:00Z', 728, 1796869544),
    s('2026-12-10T02:30:00Z', 12, 1796873149), s('2026-12-10T03:20:00Z', 405, 1796873149),
    // An idle bucket: used 0, and reset moves with the clock. It forms no window.
    s('2026-12-10T03:40:00Z', 0, 1796877000), s('2026-12-10T03:50:00Z', 0, 1796877600),
  ]);
  assert.deepEqual(peaks.map(p => [p.window_end, p.peak_used, p.samples]), [
    ['2026-12-10T02:25:44Z', 728, 3], ['2026-12-10T03:25:49Z', 405, 2],
  ]);
  assert.equal(peaks[0].over_2500, false);
  assert.equal(hourlyPeaks([s('2026-12-10T01:30:00Z', 2600, 1796869544)])[0].over_2500, true);
});

test('a rate-limit failure is recognised from the log text', () => {
  assert.equal(rateLimited('gh: API rate limit exceeded for installation ID 123. (HTTP 403)'), true);
  assert.equal(rateLimited('Error: You have exceeded a secondary rate limit'), true);
  assert.equal(rateLimited('AssertionError: expected 1 to be 2'), false);
});

const load = file => yaml.load(readFileSync(new URL(`../../.github/workflows/${file}`, import.meta.url), 'utf8'));
const runOf = job => job.steps.map(step => step.run ?? '').join('\n');
// The two copies of the sampler must write the same artifact name from the same bucket.
const readStep = job => job.steps.find(step => step.id === 'read');

test('the sampler workflow is isolated, cheap and off the top of the hour', () => {
  const wf = load('api-budget-sample.yml');
  const cron = wf.on.schedule[0].cron;
  const minutes = cron.split(' ')[0];
  assert.match(minutes, /^[1-9]-59\/10$/, 'every 10 minutes, never at :00');
  assert.deepEqual(wf.permissions, {}, 'no token permissions at workflow level');
  assert.match(wf.concurrency.group, /^api-budget-sample/, 'its own concurrency group');
  const job = wf.jobs.sample;
  assert.ok(job['timeout-minutes'] <= 3);
  assert.deepEqual(job.permissions, { issues: 'write' }, 'only the alert issue');
  // The only REST read is rate_limit, which GitHub does not count against the limit.
  assert.deepEqual([...runOf(job).matchAll(/gh api ([^\s]+)/g)].map(m => m[1]), ['rate_limit']);
  assert.ok(job.steps.some(step => String(step.uses).startsWith('actions/upload-artifact@')));
  assert.equal(wf.on.workflow_dispatch.inputs['alert-above'].default, '4000');
});

test('PR validation samples the same bucket in a job that cannot change the PR result', () => {
  const wf = load('pr-validation.yml');
  const job = wf.jobs['api-budget-sample'];
  assert.ok(job, 'an api-budget-sample job');
  assert.equal(job['continue-on-error'], true);
  assert.equal(job.needs, undefined, 'waits for nothing');
  assert.equal(job.if, wf.jobs.gate.if, 'runs exactly when the gate runs, not on ignored label updates');
  for (const [name, other] of Object.entries(wf.jobs)) {
    const needs = [other.needs ?? []].flat();
    assert.equal(needs.includes('api-budget-sample'), false, `${name} must not need the sampler`);
  }
  assert.deepEqual(job.permissions, { issues: 'write' });
  assert.ok(job['timeout-minutes'] <= 3);
  // Same token (github.token = GITHUB_TOKEN), same command, same artifact name.
  const pr = readStep(job), sampler = readStep(load('api-budget-sample.yml').jobs.sample);
  assert.equal(pr.run, sampler.run);
  assert.deepEqual(pr.env, sampler.env);
  assert.equal(pr.env.GH_TOKEN, '${{ github.token }}');
  // The PR copy never fails its job on an alert; the scheduled copy does.
  const prAlert = job.steps.find(step => step.id === 'alert'), sampleAlert = load('api-budget-sample.yml').jobs.sample.steps.find(step => step.id === 'alert');
  assert.equal(prAlert.env.FAIL_ON_ALERT, 'false');
  assert.equal(sampleAlert.env.FAIL_ON_ALERT, 'true');
  assert.equal(prAlert.run, sampleAlert.run);
  assert.match(prAlert.env.ALERT_ABOVE, /vars\.API_BUDGET_ALERT_ABOVE \|\| '4000'/);
  // The alert uses gh issue (GraphQL, a separate bucket), never the REST API.
  assert.doesNotMatch(prAlert.run, /gh api /);
  assert.match(prAlert.run, /gh issue (list|create)/);
});

test('hours without a sample are listed, so a gap is not read as zero use', () => {
  const s = (at, used) => ({ at, used, remaining: 5000 - used, reset: 1 });
  const samples = [s('2026-12-10T04:45:15Z', 391), s('2026-12-10T04:50:01Z', 558), s('2026-12-10T07:10:00Z', 0), s('2026-12-10T10:40:39Z', 656)];
  assert.deepEqual(hoursWithoutSamples(samples, '2026-12-10T04:00:00Z', '2026-12-10T11:30:00Z'),
    ['2026-12-10T05:00Z', '2026-12-10T06:00Z', '2026-12-10T08:00Z', '2026-12-10T09:00Z', '2026-12-10T11:00Z']);
  // A partial first hour that has a sample counts as covered; an empty range has no hours.
  assert.deepEqual(hoursWithoutSamples(samples, '2026-12-10T04:30:00Z', '2026-12-10T05:00:00Z'), []);
});

test('the alert threshold is a parameter, 4000 by default, and fires only above it', () => {
  assert.equal(parseArgs(['--since', 'x']).alertAbove, 4000);
  assert.equal(parseArgs(['--since', 'x', '--alert-above', '100']).alertAbove, 100);
  assert.throws(() => parseArgs(['--since', 'x', '--alert-above', 'lots']), /alert-above/);
  const peaks = [{ window_end: 'a', peak_used: 4000 }, { window_end: 'b', peak_used: 4001 }];
  assert.deepEqual(alerts(peaks, 4000).map(p => p.window_end), ['b']);
  assert.deepEqual(alerts(peaks, 5000), []);
});

test('the artifact listing is only roughly newest first: a sample on a later page is still found', async () => {
  const { listSamples } = await import('./api-budget-report.mjs');
  const name = 'api-rate-sample-20261210T044613Z-u391-r4609-t1796880539';
  const pages = [
    [{ name: 'e2e', created_at: '2026-12-10T04:47:47Z' }, { name: 'e2e', created_at: '2026-12-10T04:38:09Z' }],
    [{ name, created_at: '2026-12-10T04:46:14Z' }, { name: 'e2e', created_at: '2026-12-10T01:43:21Z' }],
    [{ name: 'e2e', created_at: '2026-12-08T01:00:00Z' }, { name: 'e2e', created_at: '2026-12-08T00:00:00Z' }],
    [{ name: 'api-rate-sample-20261208T000000Z-u1-r4999-t1796700000', created_at: '2026-12-08T00:00:00Z' }],
  ];
  const seen = [];
  const fake = path => { const page = Number(/[?&]page=(\d+)/.exec(path)[1]); seen.push(page); return { artifacts: pages[page - 1] ?? [] }; };
  const samples = listSamples('o/r', '2026-12-10T04:40:00Z', '2026-12-10T04:50:00Z', { gh: fake, perPage: 2 });
  assert.deepEqual(samples.map(s => s.used), [391]);
  // Stops once a whole page is more than a day older than the range.
  assert.deepEqual(seen, [1, 2, 3]);
});

// Puts a fake `gh` first on PATH. `replies` maps a page number to its replies in order,
// as [status, body]; the last one repeats. It prints what gh 2.72 prints: headers only with
// --include, and for an error status with an empty body "unexpected end of JSON input".
async function withGhReplies(replies, run) {
  const directory = mkdtempSync(join(tmpdir(), 'gh-replies-'));
  const log = join(directory, 'calls');
  const path = process.env.PATH;
  writeFileSync(log, '');
  writeFileSync(join(directory, 'gh'), `#!${process.execPath}
const fs = require('node:fs');
const page = /[?&]page=(\\d+)/.exec(process.argv.at(-1))[1];
fs.appendFileSync(${JSON.stringify(log)}, page + '\\n');
const nth = fs.readFileSync(${JSON.stringify(log)}, 'utf8').split('\\n').filter(p => p === page).length;
const list = ${JSON.stringify(replies)}[page];
const [status, body] = list[Math.min(nth, list.length) - 1];
let out = process.argv.includes('--include') ? 'HTTP/2.0 ' + status + ' X\\nContent-Type: application/json\\r\\n\\r\\n' : '';
if (status >= 400) {
  let message = 'unexpected end of JSON input';
  try { message = 'gh: ' + JSON.parse(body).message + ' (HTTP ' + status + ')'; out += body; } catch {}
  console.error(message);
  process.exitCode = 1;
} else out += body;
fs.writeSync(1, out);
`);
  chmodSync(join(directory, 'gh'), 0o755);
  process.env.PATH = `${directory}${delimiter}${path}`;
  try {
    return await run(() => readFileSync(log, 'utf8').split('\n').filter(Boolean).map(Number));
  } finally {
    process.env.PATH = path;
    rmSync(directory, { recursive: true, force: true });
  }
}

const RANGE = ['o/r', '2026-12-10T04:00:00Z', '2026-12-10T05:00:00Z'];
const artifactPage = (used, count) => JSON.stringify({ artifacts: Array.from({ length: count }, (_, i) => ({
  name: i ? 'e2e' : sampleName({ at: `2026-12-10T04:${used}:00Z`, used, remaining: 5000 - used, reset: 1796880539 }), created_at: '2026-12-10T04:47:47Z' })) });

test('page 2 answers HTTP 500 with an empty body once: the read is repeated and the list is complete', async () => {
  const { listSamples } = await import('./api-budget-report.mjs');
  await withGhReplies({ 1: [[200, artifactPage(11, 100)]], 2: [[500, ''], [200, artifactPage(22, 1)]] }, calls => {
    assert.deepEqual(listSamples(...RANGE).map(s => s.used), [11, 22]);
    assert.deepEqual(calls(), [1, 2, 2]);
  });
});

test('page 2 never answers: a bounded number of attempts and waits, then an error naming the page and the count', async () => {
  const { gh, listSamples } = await import('./api-budget-report.mjs');
  for (const [reply, reason] of [[[500, ''], /HTTP 500, empty body/], [[200, ''], /HTTP 200, empty body/], [[200, '{"artifacts":[{"na'], /HTTP 200, invalid JSON/]]) {
    await withGhReplies({ 1: [[200, artifactPage(11, 100)]], 2: [reply] }, calls => {
      const waits = [];
      assert.throws(() => listSamples(...RANGE, { gh: path => gh(path, { sleep: ms => waits.push(ms) }) }), error => {
        assert.match(error.message, /artifacts\?per_page=100&page=2 failed after 5 attempts/);
        assert.match(error.message, reason);
        return true;
      });
      assert.deepEqual(calls(), [1, 2, 2, 2, 2, 2]);
      assert.deepEqual(waits, [1000, 2000, 4000, 8000]);
    });
  }
});

test('401, 403 and 404 fail at once, also when the body is empty', async () => {
  const { gh } = await import('./api-budget-report.mjs');
  for (const status of [401, 403, 404]) for (const body of ['', '{"message":"No"}']) {
    await withGhReplies({ 1: [[status, body]] }, calls => {
      assert.throws(() => gh('repos/o/r/x?page=1', { sleep: () => assert.fail('must not wait') }), new RegExp(`failed after 1 attempt: HTTP ${status}`));
      assert.deepEqual(calls(), [1]);
    });
  }
});
