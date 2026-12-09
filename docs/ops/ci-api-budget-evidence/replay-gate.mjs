import { execFileSync } from 'node:child_process';
const gh = p => JSON.parse(execFileSync('gh', ['api', p], { encoding: 'utf8', maxBuffer: 64e6 }));
const runs = [];
for (const wf of ['pr-checks.yml', 'export-modal-nightly.yml'])
  runs.push(...gh(`repos/ZenUml/conf-app/actions/workflows/${wf}/runs?event=pull_request&per_page=60`).workflow_runs);
const heads = new Map();
const rows = [];
for (const run of runs) {
  if (new Date(run.created_at) < new Date('2026-12-08T22:00:00Z')) continue;
  const jobs = gh(`repos/ZenUml/conf-app/actions/runs/${run.id}/jobs?per_page=100`).jobs.filter(j => /^Authorize (preview|export) tests$/.test(j.name) && ['success', 'failure'].includes(j.conclusion));
  for (const job of jobs) {
    if (!heads.has(run.head_sha)) heads.set(run.head_sha, gh(`repos/ZenUml/conf-app/commits/${run.head_sha}/check-runs?check_name=${encodeURIComponent('PR test decision')}&filter=all&per_page=100`).check_runs
      .filter(c => c.app?.slug === 'github-actions').map(c => { let s = {}; try { s = JSON.parse(c.output.summary); } catch {} return { t: Date.parse(c.completed_at), ok: c.conclusion === 'success' && s.executable === true && s.head_sha === run.head_sha }; }).sort((a, b) => a.t - b.t));
    const t0 = Date.parse(job.started_at);
    const timeline = heads.get(run.head_sha);
    const newestAt = t => timeline.filter(c => c.t <= t).at(-1);
    let cls = 'never';
    if (newestAt(t0)?.ok) cls = 'hit-at-start';
    else for (const w of [90, 300]) { if (timeline.some(c => c.ok && c.t > t0 && c.t <= t0 + w * 1000) && newestAt(t0 + w * 1000)?.ok) { cls = `hit-within-${w}s`; break; } }
    if (cls === 'never' && timeline.some(c => c.ok)) cls = 'approved-later';
    rows.push({ cls, job: job.name, conclusion: job.conclusion, start: job.started_at, before: newestAt(t0) ? (newestAt(t0).ok ? 'ok' : 'fail') : 'none' });
  }
}
const tally = {};
for (const r of rows) { const k = `${r.cls} | job=${r.conclusion} | newest-at-start=${r.before}`; tally[k] = (tally[k] ?? 0) + 1; }
console.log(`authorize jobs since 2026-12-08T22:00Z: ${rows.length}, heads ${heads.size}`);
for (const [k, v] of Object.entries(tally).sort((a, b) => b[1] - a[1])) console.log(v, k);
