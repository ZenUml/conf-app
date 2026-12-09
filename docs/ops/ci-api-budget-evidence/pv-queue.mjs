import { execFileSync } from 'node:child_process';
const gh = p => JSON.parse(execFileSync('gh', ['api', p], { encoding: 'utf8', maxBuffer: 64e6 }));
const runs = [];
for (let page = 1; page <= 10; page++) {
  const b = gh(`repos/ZenUml/conf-app/actions/workflows/pr-validation.yml/runs?created=2026-12-09T00:00:00Z..2026-12-09T00:59:59Z&per_page=100&page=${page}`).workflow_runs;
  runs.push(...b); if (b.length < 100) break;
}
const tally = {};
let neverStarted = 0, ignoredLabel = 0;
for (const r of runs) {
  const k = `${r.event}/${r.conclusion}`; tally[k] = (tally[k] ?? 0) + 1;
  if (r.conclusion === 'cancelled') {
    const jobs = gh(`repos/ZenUml/conf-app/actions/runs/${r.id}/jobs?per_page=100`).jobs;
    if (!jobs.some(j => j.started_at && j.conclusion !== 'skipped' && j.steps?.length)) neverStarted++;
  }
}
console.log('PR validation runs created in hour 00:', runs.length, JSON.stringify(tally));
console.log('cancelled before any job ran:', neverStarted);
