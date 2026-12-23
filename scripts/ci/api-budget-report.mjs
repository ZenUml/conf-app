#!/usr/bin/env node
// GITHUB_TOKEN budget report (docs/ops/ci-api-budget.md, observation A).
//
// The scheduled workflow api-budget-sample.yml reads GET /rate_limit every 10
// minutes (GitHub does not count that call) and stores the reading in the NAME
// of a tiny artifact, so one artifact listing call returns 100 samples.
//
// Read-only CLI, run with your own `gh` login:
//   node scripts/ci/api-budget-report.mjs --since 2026-12-10T00:00:00Z [--until <ISO>] [--repo ZenUml/conf-app]
//     [--workflow "PR validation"] [--alert-above 4000]
// Prints the peak `used` per rate-limit window (one hour from the first call after a
// reset), the clock hours with no sample at all (a gap, not zero use), and every
// failed run of the workflow whose job log says the API rate limit was exceeded.
// Samples come from api-budget-sample.yml and from every PR validation run, so a
// peak is a lower bound. Exit code 2 when a window's peak is above --alert-above.
import process from 'node:process';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const PREFIX = 'api-rate-sample-';
const NAME = /^api-rate-sample-(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z-u(\d+)-r(\d+)-t(\d+)$/;

export function sampleName({ at, used, remaining, reset }) {
  return `${PREFIX}${at.replace(/[-:]/g, '')}-u${used}-r${remaining}-t${reset}`;
}

export function parseSampleName(name) {
  const m = NAME.exec(name);
  if (!m) return null;
  return { at: `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}Z`, used: Number(m[7]), remaining: Number(m[8]), reset: Number(m[9]) };
}

// One window per `reset` value. An idle bucket reports used 0 with a reset that
// moves with the clock; those readings form no window.
export function hourlyPeaks(samples) {
  const windows = new Map();
  for (const sample of samples) {
    const w = windows.get(sample.reset) ?? { reset: sample.reset, peak_used: 0, samples: 0, last_sample: null };
    w.peak_used = Math.max(w.peak_used, sample.used);
    w.samples++;
    if (!w.last_sample || sample.at > w.last_sample) w.last_sample = sample.at;
    windows.set(sample.reset, w);
  }
  return [...windows.values()].filter(w => w.peak_used > 0).sort((a, b) => a.reset - b.reset).map(w => ({
    window_start: new Date((w.reset - 3600) * 1000).toISOString().replace('.000Z', 'Z'),
    window_end: new Date(w.reset * 1000).toISOString().replace('.000Z', 'Z'),
    peak_used: w.peak_used, samples: w.samples, last_sample: w.last_sample, over_2500: w.peak_used > 2500,
  }));
}

// Clock hours (UTC) in [since, until) with no sample. A sample with used 0 covers its hour.
export function hoursWithoutSamples(samples, since, until) {
  const hourOf = ms => new Date(ms).toISOString().slice(0, 13) + ':00Z';
  const covered = new Set(samples.map(sample => hourOf(Date.parse(sample.at))));
  const missing = [];
  for (let t = Math.floor(Date.parse(since) / 3600000) * 3600000; t < Date.parse(until); t += 3600000) {
    if (!covered.has(hourOf(t))) missing.push(hourOf(t));
  }
  return missing;
}

export const alerts = (peaks, alertAbove) => peaks.filter(peak => peak.peak_used > alertAbove);

export function parseArgs(argv) {
  const a = Object.fromEntries(argv.reduce((pairs, v, i, all) => v.startsWith('--') ? [...pairs, [v.slice(2), all[i + 1]]] : pairs, []));
  const alertAbove = a['alert-above'] === undefined ? 4000 : Number(a['alert-above']);
  if (!Number.isInteger(alertAbove) || alertAbove < 0) throw new Error(`--alert-above must be a whole number, got ${a['alert-above']}`);
  return { ...a, alertAbove };
}

export const rateLimited = text => /API rate limit exceeded|secondary rate limit/i.test(text);

// GitHub answers a listing page with HTTP 500 and an empty body now and then (13 of 60
// reads on 2026-12-23, sometimes twice in a row). `gh` then prints only "unexpected end of
// JSON input", so --include is used to see the status. A 5xx or an unreadable 2xx body is
// read again after each wait below; every other failure (401, 403, 404, ...) is final.
const RETRY_WAITS_MS = [1000, 2000, 4000, 8000];
const pause = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

export function gh(path, { raw = false, sleep = pause } = {}) {
  for (let attempt = 1; ; attempt++) {
    const { error, status: exit, stdout, stderr } = spawnSync('gh', ['api', '--include', path], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
    if (error) throw error;
    const status = Number(/^HTTP\/\S+ (\d+)/.exec(stdout)?.[1]);
    const body = stdout.slice(stdout.indexOf('\r\n\r\n') + 4);
    let reason = stderr.trim();
    if (exit === 0) {
      if (raw) return body;
      try { return JSON.parse(body); } catch { reason = 'invalid JSON'; }
    }
    if (status && !body.trim()) reason = 'empty body';
    const failure = status ? `HTTP ${status}, ${reason}` : reason;
    const wait = exit === 0 || status >= 500 ? RETRY_WAITS_MS[attempt - 1] : undefined;
    if (wait === undefined) throw new Error(`gh api ${path} failed after ${attempt} attempt${attempt > 1 ? 's' : ''}: ${failure}`);
    console.error(`gh api ${path}: ${failure}; attempt ${attempt} failed, next in ${wait / 1000} s`);
    sleep(wait);
  }
}

// The listing is only roughly newest first (a sample uploaded at 04:46 was listed
// after one from 04:38), so stop only when a whole page is a day older than `since`.
export function listSamples(repo, since, until, { gh: read = gh, perPage = 100 } = {}) {
  const samples = [];
  const stop = new Date(Date.parse(since) - 86400000).toISOString();
  for (let page = 1; page <= 1000; page++) {
    const { artifacts } = read(`repos/${repo}/actions/artifacts?per_page=${perPage}&page=${page}`);
    for (const artifact of artifacts) {
      const sample = parseSampleName(artifact.name);
      if (sample && sample.at >= since && sample.at < until) samples.push(sample);
    }
    if (artifacts.length < perPage || artifacts.every(artifact => artifact.created_at < stop)) break;
  }
  return samples.sort((a, b) => a.at.localeCompare(b.at));
}

export function rateLimitedRuns(repo, workflow, since, until) {
  const found = [];
  for (let page = 1; page <= 100; page++) {
    const { workflow_runs: runs } = gh(`repos/${repo}/actions/runs?status=failure&created=${since}..${until}&per_page=100&page=${page}`);
    for (const run of runs.filter(r => r.name === workflow)) {
      for (const job of gh(`repos/${repo}/actions/runs/${run.id}/jobs?per_page=100`).jobs.filter(j => j.conclusion === 'failure')) {
        let log = '';
        try { log = gh(`repos/${repo}/actions/jobs/${job.id}/logs`, { raw: true }); } catch { log = ''; }
        const line = log.split('\n').find(rateLimited);
        if (line) found.push({ run: run.id, url: run.html_url, created: run.created_at, job: job.name, line: line.replace(/^\S+Z\s/, '').trim().slice(0, 200) });
      }
    }
    if (runs.length < 100) break;
  }
  return found;
}

async function main() {
  const a = parseArgs(process.argv.slice(2));
  if (!a.since) throw new Error('usage: api-budget-report.mjs --since <ISO> [--until <ISO>] [--repo owner/name] [--workflow name] [--alert-above 4000]');
  const repo = a.repo || 'ZenUml/conf-app';
  const until = a.until || new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  const samples = listSamples(repo, a.since, until);
  const peaks = hourlyPeaks(samples);
  const fired = alerts(peaks, a.alertAbove);
  console.log(`Rate-limit windows ${a.since} .. ${until} (peak = highest sampled used; lower bound)`);
  console.log(`window_start\twindow_end\tpeak_used\tsamples\tover_2500\tover_${a.alertAbove}`);
  for (const p of peaks) console.log(`${p.window_start}\t${p.window_end}\t${p.peak_used}\t${p.samples}\t${p.over_2500 ? 'YES' : ''}\t${fired.includes(p) ? 'YES' : ''}`);
  if (!peaks.length) console.log('(no samples)');
  const missing = hoursWithoutSamples(samples, a.since, until);
  console.log(`\nHours without samples (UTC hour start; a gap, not zero use): ${missing.length ? missing.join(' ') : 'none'}`);
  const workflow = a.workflow || 'PR validation';
  const failed = rateLimitedRuns(repo, workflow, a.since, until);
  console.log(`\nFailed "${workflow}" runs with an API rate-limit error: ${failed.length}`);
  for (const f of failed) console.log(`${f.created}\t${f.url}\t${f.job}\t${f.line}`);
  if (fired.length) {
    console.log(`\nALERT: ${fired.length} window(s) above ${a.alertAbove}: ${fired.map(p => `${p.window_end} peak ${p.peak_used}`).join(', ')}`);
    process.exitCode = 2;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) main().catch(error => { console.error(error.message); process.exitCode = 1; });
