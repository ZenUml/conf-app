import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import yaml from 'js-yaml';
import { sampleName, parseSampleName, hourlyPeaks, rateLimited } from './api-budget-report.mjs';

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

test('the sampler workflow is isolated, cheap and off the top of the hour', () => {
  const wf = yaml.load(readFileSync(new URL('../../.github/workflows/api-budget-sample.yml', import.meta.url), 'utf8'));
  const cron = wf.on.schedule[0].cron;
  const minutes = cron.split(' ')[0];
  assert.match(minutes, /^[1-9]-59\/10$/, 'every 10 minutes, never at :00');
  assert.deepEqual(wf.permissions, {}, 'no token permissions');
  assert.match(wf.concurrency.group, /^api-budget-sample/, 'its own concurrency group');
  const others = readFileSync(new URL('../../.github/workflows/pr-validation.yml', import.meta.url), 'utf8');
  assert.equal(others.includes('api-budget-sample'), false);
  const job = Object.values(wf.jobs)[0];
  assert.ok(job['timeout-minutes'] <= 3);
  const run = job.steps.map(step => step.run ?? '').join('\n');
  // The only REST read is rate_limit, which GitHub does not count against the limit.
  assert.deepEqual([...run.matchAll(/gh api ([^\s]+)/g)].map(m => m[1]), ['rate_limit']);
  assert.ok(job.steps.some(step => String(step.uses).startsWith('actions/upload-artifact@')));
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
