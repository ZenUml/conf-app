import { execFileSync } from 'node:child_process';

const phaseWorkflows = {
  'Build preparation': 'main-build-preparation.yml',
  'Staging validation': 'main-staging-validation.yml',
};
const draftPhase = { name: 'Draft preparation', workflow: 'main-draft-preparation.yml' };
const draftGate = 'Draft gate outcome';
const unverified = 'Unverified phase failure';
const variants = 'Lite|Full|Diagramly|AsyncAPI';

const isFailed = job => ['failure', 'timed_out'].includes(job.conclusion);
const eligibilityJob = 'Resolve variant draft eligibility';
const producerCheckStep = 'Verify immutable artifact producers';

// GitHub reports a job that ran over its limit as `cancelled`, the same as a job a
// person or the concurrency queue cancelled. Only the annotation tells them apart.
const ranOutOfTime = (job, api) => api(`check-runs/${job.id}/annotations?per_page=100`)
  .some(annotation => annotation.message.startsWith('The job has exceeded the maximum execution time of '));

// The one completed, first-attempt child run a root dispatched for `name`, with its
// jobs; null when that run is missing, ambiguous, still running or was rerun on its own.
function phaseRun(name, workflow, root, api) {
  const title = `${name} · parent ${root.id} · attempt ${root.run_attempt} · source ${root.head_sha}`;
  const matches = api(`actions/workflows/${workflow}/runs?event=workflow_dispatch&per_page=100`).workflow_runs
    .filter(run => run.display_title === title);
  if (matches.length !== 1 || matches[0].status !== 'completed' || matches[0].run_attempt !== 1) return null;
  return { conclusion: matches[0].conclusion, jobs: api(`actions/runs/${matches[0].id}/attempts/1/jobs?per_page=100`).jobs };
}

// `timedOut` is true when the run is `cancelled` for no other reason than jobs over
// their time limit. A job cancelled for any other reason keeps the phase unverified.
function expandPhase(name, root, api) {
  const run = phaseRun(name, phaseWorkflows[name], root, api);
  if (!run) return { names: [unverified], timedOut: false };
  const names = run.jobs.filter(isFailed).map(job => job.name);
  const cancelled = run.jobs.filter(job => job.conclusion === 'cancelled');
  const overTime = cancelled.filter(job => ranOutOfTime(job, api));
  names.push(...overTime.map(job => job.name));
  if (overTime.length !== cancelled.length || !names.length) names.push(unverified);
  return { names, timedOut: run.conclusion === 'cancelled' && overTime.length > 0 && overTime.length === cancelled.length };
}

// Variants whose E2E validation failed, read from the expanded failure names: a job
// of the variant's called `Validate: <Variant>` lane (`Validate: Full / regression /
// shard 2/4`), or the `E2E auth: <Variant>` bootstrap that stops it from starting.
// Lower case, to compare with a draft job's variant.
export function failedValidationVariants(names) {
  return new Set(names.flatMap(name => {
    const match = name.match(new RegExp(`^(?:Validate: (${variants})(?: / .+)?|E2E auth: (${variants}) / auth bootstrap)$`));
    return match ? [(match[1] || match[2]).toLowerCase()] : [];
  }));
}

// Draft preparation fails whenever its child's "Draft gate outcome" does, and that job
// fails on ANY draft job that is not green, skipped ones included. A variant whose
// staging validation failed has its draft skipped by design, so for that variant the
// skip and the gate failure only repeat the E2E failure that is already on the list.
// What recovery must still refuse is everything else the draft child can show: a draft
// that really failed, root ownership or draft eligibility that failed, a cancelled job,
// and a draft skipped although its variant validated (a closed daily regression gate, a
// failed build or migration). Those come back as their own names, none of them E2E.
//
// One more repeat: the draft child accepts only a `success` or `failure` staging run, so
// after a timeout (`stagingTimedOut`) it refuses at its producer check and skips every
// draft. The gate itself stays as it is; the re-run has to satisfy it again.
export function expandDraftFailures(jobs, failedVariants, log = () => {}, stagingTimedOut = false) {
  if (!jobs) return [unverified];
  const blockers = new Set();
  const skippedForE2e = [];
  const refusedForTimeout = stagingTimedOut && jobs.some(job => job.name === eligibilityJob && isFailed(job) &&
    job.steps?.some(step => step.name === producerCheckStep && step.conclusion === 'failure'));
  for (const job of jobs) {
    if (job.conclusion === 'success' || (job.name === draftGate && isFailed(job))) continue;
    const draft = job.name.match(new RegExp(`^Draft: (${variants})$`));
    if (refusedForTimeout && job.name === eligibilityJob) continue;
    if (refusedForTimeout && draft && job.conclusion === 'skipped') continue;
    if (isFailed(job)) blockers.add(job.name);
    else if (job.conclusion === 'skipped' && draft && failedVariants.has(draft[1].toLowerCase())) skippedForE2e.push(job.name);
    else if (job.conclusion === 'skipped' && draft) blockers.add(`${job.name} (skipped although its validation did not fail)`);
    else blockers.add(unverified);
  }
  const gateFailed = jobs.some(job => job.name === draftGate && isFailed(job));
  if (blockers.size) return [...blockers];
  if (gateFailed && refusedForTimeout) {
    log(`${draftPhase.name}: refused because the staging run ran out of time, so no draft was considered; not a separate failure`);
    return [];
  }
  if (!gateFailed || !skippedForE2e.length) return [unverified];
  log(`${draftPhase.name}: ${skippedForE2e.join(', ')} skipped because the E2E validation of ${[...failedVariants].join(', ')} failed; "${draftGate}" only repeats that, so it is not a separate failure`);
  return [];
}

export function expandPhaseFailures(failures, root, api, log = () => {}) {
  const expanded = new Map();
  let stagingTimedOut = false;
  for (const name of failures) {
    if (name === draftPhase.name || expanded.has(name)) continue;
    if (!phaseWorkflows[name]) {
      expanded.set(name, [name]);
      continue;
    }
    const phase = expandPhase(name, root, api);
    if (name === 'Staging validation') stagingTimedOut = phase.timedOut;
    expanded.set(name, phase.names);
  }
  // The draft verdict depends on which validations failed, so it is read last.
  if (failures.includes(draftPhase.name)) {
    const jobs = phaseRun(draftPhase.name, draftPhase.workflow, root, api)?.jobs;
    expanded.set(draftPhase.name, expandDraftFailures(jobs, failedValidationVariants([...expanded.values()].flat()), log, stagingTimedOut));
  }
  return failures.flatMap(name => expanded.get(name));
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  // A 100-run listing exceeds Node's default 1 MiB maxBuffer; see wait-for-e2e.mjs.
  const api = path => JSON.parse(execFileSync('gh', ['api', `repos/${process.env.GITHUB_REPOSITORY}/${path}`], { encoding: 'utf8', timeout: 30000, maxBuffer: 64 * 1024 * 1024 }));
  const root = api(`actions/runs/${process.env.RUN_ID}`);
  // stdout is the machine-readable list; the explanation goes to the step log.
  console.log(JSON.stringify(expandPhaseFailures(JSON.parse(process.env.FAILED), root, api, message => console.error(message))));
}
