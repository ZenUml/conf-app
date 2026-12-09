#!/usr/bin/env node
// Cancels the PR validation runs of one PR that wait for the PR slot in vain.
//
// PR validation holds the single `conf-app-pr-slot` group. GitHub keeps at most
// 100 pending runs in a group, and past that each new run fails at once
// (2026-12-08 23:34Z, 106 runs). Most of the queue was runs nobody needed:
//   - a run of a head the PR has since moved past (pr-head-current.mjs would skip it);
//   - a second or third run of the same head (push, `test:run`, Ready for Review);
//   - any run of a PR that is now closed (the gate would fail it).
// Only runs that have not started are cancelled. A started run is never touched:
// a half-finished deploy to the shared slot is worse than a stale one, and
// pr-head-current.mjs / pr-run-covered.mjs already decide for started runs.
// Of the waiting runs of the current head the earliest stays: it reads the test
// decision when it starts, so it validates what a later duplicate would.
// Manual dispatches and re-run attempts are explicit requests and stay.
//
// It also counts the runs waiting in the slot and warns above WARN_AT, so a
// queue near the limit shows up before runs start to fail. It never cancels
// other PRs' runs for that.
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const WARN_AT = 70;
const WAITING = new Set(['pending', 'queued', 'waiting', 'requested']);
const sha = value => /^[a-f0-9]{40}$/.test(String(value));

// GitHub lists only open PRs in a run's `pull_requests`, so a closed PR's runs
// are found by its head branch instead (run 48197400945 after PR #1537 closed).
const ofPull = (run, number, headRef, open) => run.pull_requests?.length
  ? run.pull_requests.some(pull => pull.number === number)
  : !open && Boolean(headRef) && run.head_branch === headRef;

export function planCancellations({ pr, headSha, headRef, open, runs }) {
  const number = Number(pr);
  if (!Number.isInteger(number) || number < 1 || !sha(headSha)) return [];
  const waiting = runs
    .filter(run => run.event === 'pull_request' && Number(run.run_attempt) === 1 && WAITING.has(run.status)
      && ofPull(run, number, headRef, open))
    .sort((a, b) => a.id - b.id);
  if (!open) return waiting.map(run => ({ id: run.id, reason: 'pr-closed' }));
  const current = waiting.filter(run => run.head_sha === headSha);
  return waiting
    .filter(run => run.head_sha !== headSha || run !== current[0])
    .map(run => ({ id: run.id, reason: run.head_sha === headSha ? 'duplicate' : 'stale-head' }));
}

export async function dedupe({ pr, fetchPull, listWaitingRuns, getRun, cancelRun, countWaiting, log = console.log, summary = () => {} }) {
  const pull = await fetchPull(pr);
  const runs = await listWaitingRuns(pull.head.ref);
  const plan = planCancellations({ pr, headSha: pull.head.sha, headRef: pull.head.ref, open: pull.state === 'open', runs });
  const planned = new Set(plan.map(item => item.id));
  const keeper = runs
    .filter(run => run.head_sha === pull.head.sha && run.event === 'pull_request' && Number(run.run_attempt) === 1
      && WAITING.has(run.status) && !planned.has(run.id))
    .sort((a, b) => a.id - b.id)[0];
  let keeperWaits = null;
  const cancelled = [];
  for (const item of plan) {
    try {
      // A duplicate goes only while the run kept for its head still waits. An
      // ignored label's run is pending for a second in its own group and then
      // ends; it must not cost the real run its place.
      if (item.reason === 'duplicate') {
        keeperWaits ??= WAITING.has((await getRun(keeper.id)).status);
        if (!keeperWaits) { log(`Run ${keeper.id} no longer waits; duplicate ${item.id} left alone.`); continue; }
      }
      // It may have taken the slot since the listing; a started run keeps running.
      const now = await getRun(item.id);
      if (!WAITING.has(now.status)) { log(`Run ${item.id} is ${now.status} now; left alone.`); continue; }
      await cancelRun(item.id);
      cancelled.push(item);
      log(`Cancelled run ${item.id} (${item.reason}).`);
    } catch (error) {
      // A rate-limit refusal ends the run: every further call would be refused
      // too and would only spend the repository's shared GITHUB_TOKEN budget.
      if (error.status === 403 || error.status === 429) throw error;
      log(`Could not cancel run ${item.id}: ${error.message}`);
    }
  }
  const waiting = await countWaiting();
  const lines = [`## PR validation queue\n\nPR #${pr} at ${pull.head.sha.slice(0, 7)} (${pull.state}).\n`];
  lines.push(cancelled.length
    ? `Cancelled ${cancelled.length} waiting run(s):\n\n${cancelled.map(c => `- [${c.id}](${process.env.GITHUB_SERVER_URL ?? 'https://github.com'}/${process.env.GITHUB_REPOSITORY ?? ''}/actions/runs/${c.id}) ${c.reason}`).join('\n')}\n`
    : 'Nothing to cancel.\n');
  lines.push(`\n${waiting} PR validation runs are waiting in the queue.\n`);
  if (waiting > WARN_AT) {
    lines.push(`\n**Warning:** ${waiting} PR validation runs are waiting; GitHub fails every new run past 100. Cancel duplicates by hand or hold \`test:run\` labels.\n`);
    log(`::warning::${waiting} PR validation runs are waiting for conf-app-pr-slot (GitHub limit 100).`);
  }
  summary(lines.join(''));
  return { cancelled, waiting };
}

async function github(path, method = 'GET') {
  const api = process.env.GITHUB_API_URL || 'https://api.github.com';
  const response = await fetch(`${api}/repos/${process.env.GITHUB_REPOSITORY}${path}`, {
    method,
    headers: { authorization: `Bearer ${process.env.GH_TOKEN}`, accept: 'application/vnd.github+json' },
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) {
    const message = `GitHub API returned ${response.status} for ${method} ${path} (rate limit remaining ${response.headers.get('x-ratelimit-remaining') ?? '?'}): ${(await response.text()).slice(0, 200)}`;
    throw Object.assign(new Error(message), { status: response.status });
  }
  return response.status === 202 || response.status === 204 ? null : response.json();
}

// GITHUB_TOKEN allows 1,000 calls an hour for the whole repository, and CI
// already reaches that limit at peak. So: one call each for the PR, its waiting
// runs and the queue size, plus two per cancel; no retries. Runs waiting in a
// concurrency group are `pending`; `queued` (not yet in a group, about one at a
// time) is not read, and the next event picks such a run up.
export function liveDependencies(request) {
  return {
    fetchPull: number => request(`/pulls/${number}`),
    listWaitingRuns: async ref => {
      const rows = [];
      for (let page = 1; page <= 10; page++) {
        const body = await request(`/actions/workflows/pr-validation.yml/runs?branch=${encodeURIComponent(ref)}&event=pull_request&status=pending&per_page=100&page=${page}`);
        rows.push(...body.workflow_runs);
        if (body.workflow_runs.length < 100) return rows;
      }
      throw new Error('Too many pages');
    },
    getRun: id => request(`/actions/runs/${id}`),
    cancelRun: id => request(`/actions/runs/${id}/cancel`, 'POST'),
    countWaiting: async () => (await request('/actions/workflows/pr-validation.yml/runs?status=pending&per_page=1')).total_count,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const pr = process.env.PR_NUMBER;
  if (!/^[1-9][0-9]*$/.test(String(pr))) throw new Error(`PR_NUMBER must be a PR number, got "${pr}"`);
  const summary = text => { if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text); };
  // Trimming the queue is housekeeping: a failed call (often the shared
  // GITHUB_TOKEN rate limit) stops it with a warning, never a red check, and
  // is not retried. The next PR event tries again.
  await dedupe({ pr, ...liveDependencies(github), summary }).catch(error => {
    console.log(`::warning::PR validation dedupe stopped: ${error.message}`);
    summary(`## PR validation queue\n\nStopped without retrying: ${error.message}\n`);
  });
}
