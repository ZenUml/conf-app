#!/usr/bin/env node
// GITHUB_TOKEN budget report (docs/ops/ci-api-budget.md, observation A).
//
// The scheduled workflow api-budget-sample.yml reads GET /rate_limit every 10
// minutes (GitHub does not count that call) and stores the reading in the NAME
// of a tiny artifact, so one artifact listing call returns 100 samples.
//
// Read-only CLI, run with your own `gh` login:
//   node scripts/ci/api-budget-report.mjs --since 2026-12-10T00:00:00Z [--until <ISO>] [--repo ZenUml/conf-app] [--workflow "PR validation"]
// Prints the peak `used` per rate-limit window (one hour from the first call after a
// reset) and every failed run of the workflow whose job log says the API rate limit
// was exceeded. Sampling every 10 minutes can miss up to 10 minutes of a window's
// end, so a peak is a lower bound.
import process from 'node:process';
import { execFileSync } from 'node:child_process';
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

export const rateLimited = text => /API rate limit exceeded|secondary rate limit/i.test(text);

function gh(path, { raw = false } = {}) {
  const out = execFileSync('gh', ['api', path], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  return raw ? out : JSON.parse(out);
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
  const a = Object.fromEntries(process.argv.slice(2).reduce((pairs, v, i, all) => v.startsWith('--') ? [...pairs, [v.slice(2), all[i + 1]]] : pairs, []));
  if (!a.since) throw new Error('usage: api-budget-report.mjs --since <ISO> [--until <ISO>] [--repo owner/name] [--workflow name]');
  const repo = a.repo || 'ZenUml/conf-app';
  const until = a.until || new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  const peaks = hourlyPeaks(listSamples(repo, a.since, until));
  console.log(`Rate-limit windows ${a.since} .. ${until} (peak = highest sampled used; lower bound)`);
  console.log('window_start\twindow_end\tpeak_used\tsamples\tover_2500');
  for (const p of peaks) console.log(`${p.window_start}\t${p.window_end}\t${p.peak_used}\t${p.samples}\t${p.over_2500 ? 'YES' : ''}`);
  if (!peaks.length) console.log('(no samples)');
  const workflow = a.workflow || 'PR validation';
  const failed = rateLimitedRuns(repo, workflow, a.since, until);
  console.log(`\nFailed "${workflow}" runs with an API rate-limit error: ${failed.length}`);
  for (const f of failed) console.log(`${f.created}\t${f.url}\t${f.job}\t${f.line}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) main().catch(error => { console.error(error.message); process.exitCode = 1; });
