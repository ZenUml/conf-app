// Lists the Select E2E jobs (PR validation, since 2026-12-08) that failed with
// stale-policy-or-catalog, with main's SHA from the job's checkout and the
// decision comment that was newest when the job started. Output: JSONL.
import { execFileSync } from 'node:child_process';
const gh = (p, raw) => { for (let i = 0; ; i++) { try { const o = execFileSync('gh', ['api', p], { encoding: 'utf8', maxBuffer: 64e6, stdio: ['ignore', 'pipe', 'pipe'] }); return raw ? o : JSON.parse(o); } catch (e) { if (i >= 4 || /HTTP 404/.test(String(e.stderr))) throw e; execFileSync('sleep', ['3']); } } };
const since = '2026-12-08T00:00:00Z', until = '2026-12-09T23:00:00Z';
const runs = [];
for (let page = 1; page <= 10; page++) {
  const b = gh(`repos/ZenUml/conf-app/actions/workflows/pr-validation.yml/runs?created=${since}..${until}&status=failure&per_page=100&page=${page}`).workflow_runs;
  runs.push(...b); if (b.length < 100) break;
}
const MARKER = '<!-- pr-test-decision:v2 -->';
const commentsCache = new Map();
for (const r of runs) {
  const job = gh(`repos/ZenUml/conf-app/actions/runs/${r.id}/jobs?per_page=100`).jobs.find(j => j.name === 'Select E2E for this PR');
  if (job?.conclusion !== 'failure') continue;
  let log = ''; try { log = gh(`repos/ZenUml/conf-app/actions/jobs/${job.id}/logs`, true); } catch {}
  if (!/E2E blocked: stale-policy-or-catalog/.test(log)) continue;
  const main = /git log -1 --format=%H\r?\n\S+ ([0-9a-f]{40})/.exec(log)?.[1] ?? /HEAD is now at ([0-9a-f]{7,})/.exec(log)?.[1];
  const prMatch = /--pr "\$PR"[\s\S]*?PR: (\d+)/.exec(log) ?? /PR: (\d+)/.exec(log);
  const pr = r.pull_requests?.[0]?.number ?? (prMatch ? Number(prMatch[1]) : null);
  let decision = null, decisionId = null;
  if (pr) {
    if (!commentsCache.has(pr)) commentsCache.set(pr, JSON.parse(execFileSync('gh', ['api', '--paginate', '--slurp', `repos/ZenUml/conf-app/issues/${pr}/comments?per_page=100`], { encoding: 'utf8', maxBuffer: 64e6 })).flat());
    const before = commentsCache.get(pr).filter(c => c.body?.startsWith(MARKER) && c.created_at <= job.started_at && c.user?.login !== 'github-actions[bot]').sort((a, b) => b.id - a.id)[0];
    if (before) { decisionId = before.id; try { decision = JSON.parse(/```json\n([\s\S]*?)\n```/.exec(before.body)[1]); } catch {} }
  }
  console.log(JSON.stringify({ run: r.id, job: job.id, started: job.started_at, pr, main, decision_id: decisionId, decision }));
}
