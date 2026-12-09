import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { appendFileSync, existsSync, writeFileSync, readFileSync, mkdtempSync, rmSync } from 'node:fs';

// Node's default maxBuffer is 1 MiB, but one page of 100 workflow runs is already about
// 1.3 MB. GitHub caps a page at 100 items, so 64 MiB leaves a wide margin.
const GH_MAX_BUFFER = 64 * 1024 * 1024;

export function createApi(repo) {
  return (path, args = [], input) => {
    const output = execFileSync('gh', ['api', `${repo}/${path}`, ...args], {
      encoding: 'utf8', input, timeout: 30000, maxBuffer: GH_MAX_BUFFER,
    });
    return output.trim() ? JSON.parse(output) : null;
  };
}

export function dispatchBody(env) {
  const inputs = {
    'parent-run-id': env.GITHUB_RUN_ID,
    'parent-attempt': env.GITHUB_RUN_ATTEMPT,
    'source-sha': env.SOURCE_SHA,
  };
  // Only the root's phase runs and the PR E2E child are dispatched. Staging E2E
  // lanes are called workflows inside the staging run (#1294).
  if (env.CHILD_KIND === 'phase') {
    inputs.version = env.VERSION;
    if (env.ARTIFACT_RUN_ID) inputs['artifact-run-id'] = env.ARTIFACT_RUN_ID;
    if (env.STAGING_RUN_ID) inputs['staging-run-id'] = env.STAGING_RUN_ID;
  } else if (env.CHILD_KIND === 'pr') {
    inputs.grep = env.GREP || '';
    inputs.mode = env.MODE;
    if (env.PR_NUMBER) inputs['pr-number'] = env.PR_NUMBER;
    if (env.DECISION_ID) inputs['decision-id'] = env.DECISION_ID;
    // Dedicated-slot overrides; unset keeps the shared staging defaults of the child.
    if (env.CHILD_APP) inputs.app = env.CHILD_APP;
    if (env.CHILD_AUTH_ARTIFACT) inputs['auth-artifact'] = env.CHILD_AUTH_ARTIFACT;
    if (env.CHILD_BACKEND_URL) inputs['backend-url'] = env.CHILD_BACKEND_URL;
  } else {
    throw new Error(`Unknown child kind: ${env.CHILD_KIND || 'unset'}`);
  }
  return { ref: env.DISPATCH_REF || env.GITHUB_REF_NAME, inputs };
}

export function findChild(runs, title) {
  // The title includes the tested SHA. The dispatch branch can advance while
  // queued; checkout in the child uses source-sha, not its workflow head SHA.
  return runs.find(run => run.display_title === title);
}

export function verifyChildRun(actor, attempt) {
  if (actor !== 'github-actions[bot]' || String(attempt) !== '1') {
    throw new Error('Child workflows must be dispatched once by their parent; rerun the root workflow');
  }
}

export function verifyParent(parent, attempt, jobs, expectedJobs, provenance = {}) {
  const dispatcherRunning = jobs.some(job => expectedJobs.includes(job.name) && job.status === 'in_progress');
  if (!['in_progress', 'pending', 'queued'].includes(parent.status) || !dispatcherRunning || String(parent.run_attempt) !== attempt ||
      !['.github/workflows/build-test-deploy.yml', '.github/workflows/pr-validation.yml'].includes(parent.path)) {
    throw new Error('Child E2E requires an active staging parent for this attempt');
  }
  if (parent.path === '.github/workflows/build-test-deploy.yml' && provenance.sourceSha && parent.head_sha !== provenance.sourceSha) {
    throw new Error('Phase source does not match its root');
  }
}

export function verifyPrProvenance(record, parent, runId, attempt, pr, source) {
  if (parent.path !== '.github/workflows/pr-validation.yml' || String(parent.id) !== String(runId)
      || !/^[1-9][0-9]*$/.test(String(pr)) || !/^[a-f0-9]{40}$/.test(source ?? '')
      || record?.run !== String(runId) || record?.attempt !== String(attempt)
      || record?.pr !== String(pr) || record?.candidate !== source) {
    throw new Error('PR child candidate does not match the staging parent provenance');
  }
}

const STALE_PARENT_ERROR = 'Child E2E requires an active staging parent for this attempt';

// GitHub's run/jobs API can return stale state for a few seconds after a dispatcher job
// starts (run status "queued" while jobs are in_progress). Retry only the "inactive parent"
// error; provenance, source and actor errors are real and fail immediately.
export async function verifyParentWithRetry(fetchState, attempts, pause, log = () => {}) {
  for (let n = 1; ; n++) {
    const { parent, attempt, jobs, expectedJobs, provenance } = fetchState();
    try {
      verifyParent(parent, attempt, jobs, expectedJobs, provenance);
      return;
    } catch (error) {
      if (error.message !== STALE_PARENT_ERROR || n >= attempts) throw error;
      const seen = jobs.filter(job => expectedJobs.includes(job.name)).map(job => `${job.name}=${job.status}`).join(', ') || 'none';
      log(`Parent not yet active (attempt ${n}/${attempts}): run status=${parent.status}, run_attempt=${parent.run_attempt}, dispatcher jobs: ${seen}; retrying`);
      await pause();
    }
  }
}

export function rootOptions(env) {
  const manual = env.GITHUB_EVENT_NAME === 'workflow_dispatch';
  const options = { root_run_id: env.GITHUB_RUN_ID, root_attempt: env.GITHUB_RUN_ATTEMPT,
    source_sha: env.GITHUB_SHA, root_event: env.GITHUB_EVENT_NAME,
    full_tests: manual && env.FULL_TESTS === 'true',
    bypass_regression_gate: manual && env.BYPASS_REGRESSION_GATE === 'true',
    bypass_reason: manual ? (env.BYPASS_REASON || '').trim() : '' };
  if (options.bypass_regression_gate && !options.bypass_reason) throw new Error('Daily regression bypass requires a reason');
  return options;
}

export function verifyRootOptions(options, root, id, attempt, sha) {
  if (root.path !== '.github/workflows/build-test-deploy.yml' || String(root.id) !== String(id) ||
      String(root.run_attempt) !== String(attempt) || root.head_sha !== sha ||
      String(options.root_run_id) !== String(id) || String(options.root_attempt) !== String(attempt) ||
      options.source_sha !== sha || options.root_event !== root.event ||
      typeof options.full_tests !== 'boolean' || typeof options.bypass_regression_gate !== 'boolean' ||
      typeof options.bypass_reason !== 'string' ||
      (root.event !== 'workflow_dispatch' && (options.full_tests || options.bypass_regression_gate || options.bypass_reason)) ||
      (options.bypass_regression_gate && !options.bypass_reason.trim())) {
    throw new Error('Root options do not match the verified root source and attempt');
  }
  return options;
}

export function verifyDailyGate(gate, producer, rootId, attempt, source, producerId) {
  const title = `Draft preparation · parent ${rootId} · attempt ${attempt} · source ${source}`;
  if (String(producer.id) !== String(producerId) || producer.path !== '.github/workflows/main-draft-preparation.yml' ||
      producer.display_title !== title || producer.status !== 'completed' || producer.run_attempt !== 1 ||
      producer.event !== 'workflow_dispatch' || producer.actor?.login !== 'github-actions[bot]' ||
      String(gate.producer_run_id) !== String(producerId) || String(gate.root_run_id) !== String(rootId) ||
      String(gate.root_attempt) !== String(attempt) || gate.source_sha !== source ||
      !['true', 'false'].includes(gate.allowed) || typeof gate['gate-reason'] !== 'string') {
    throw new Error('Daily gate artifact does not match this root source and draft producer');
  }
  return gate;
}

// A lost response is ambiguous: the child may exist and must still be found.
// Only GitHub's explicit missing-ref rejection proves this dispatch created none.
// The dispatch response carries the child's `workflow_run_id`; it is recorded in the
// marker so the wait and the cleanup read that one run instead of listing 100 runs.
export function dispatchWithRecord(api, workflow, body, marker) {
  rmSync(`${marker}.rejected`, { force: true });
  // Persist before invoking gh: an interrupted request may still create a child.
  writeFileSync(`${marker}.attempted`, 'attempted');
  let response;
  try {
    response = api(`actions/workflows/${workflow}/dispatches`, ['--method', 'POST', '--input', '-'], JSON.stringify(body));
  } catch (error) {
    if (error.status === 1 && !error.signal && /^gh: No ref found for: [^\r\n]+ \(HTTP 422\)\s*$/.test(String(error.stderr || ''))) {
      writeFileSync(`${marker}.rejected`, 'missing ref');
    }
    throw error;
  }
  const id = Number.isSafeInteger(response?.workflow_run_id) && response.workflow_run_id > 0 ? response.workflow_run_id : null;
  writeFileSync(marker, id ? String(id) : 'dispatched');
  return id;
}

export function recordedRunId(marker) {
  if (!existsSync(marker)) return null;
  const text = readFileSync(marker, 'utf8').trim();
  return /^[1-9][0-9]*$/.test(text) ? Number(text) : null;
}

export async function cleanupWithRecord(api, title, workflow, pause, marker) {
  if (!existsSync(`${marker}.attempted`) || existsSync(`${marker}.rejected`)) return;
  const id = recordedRunId(marker);
  if (id) {
    const child = api(`actions/runs/${id}`);
    if (child.status === 'completed') return;
    await stopChild(api, child, pause, Date.now() + 8 * 60000);
    return;
  }
  await closeChild(api, title, workflow, pause, undefined, existsSync(marker));
}

// GitHub can list a dispatched run, or start its first job, several minutes late (seen
// 2026-11-16: 3-4 minutes, three times in a row). Search long enough to cover that.
export const DEFAULT_CHILD_DISCOVERY_SECONDS = 600;

export function discoveryWindowMs(env = process.env) {
  const raw = env.CHILD_DISCOVERY_SECONDS;
  if (raw === undefined || raw === '') return DEFAULT_CHILD_DISCOVERY_SECONDS * 1000;
  const seconds = Number(raw);
  if (!Number.isFinite(seconds) || seconds < 1 || seconds > 3600) throw new Error('Invalid child discovery window');
  return seconds * 1000;
}

// Polls the run listing until the titled child appears or the deadline passes. Always
// looks once. `onError` is set by callers that tolerate listing failures (cleanup).
export async function discoverChild(api, workflow, title, pause, deadline, { now = Date.now, log = console.log, onError } = {}) {
  const startedAt = now();
  let lastLogged = startedAt;
  let child;
  do {
    try {
      child = findChild(api(`actions/workflows/${workflow}/runs?event=workflow_dispatch&per_page=100`).workflow_runs, title);
    } catch (error) {
      if (!onError) throw error;
      onError(error);
    }
    if (child) break;
    await pause();
    const elapsed = now() - startedAt;
    if (now() < deadline && now() - lastLogged >= 60000) {
      lastLogged = now();
      log(`Still searching for child run after ${Math.round(elapsed / 60000)} min: ${title}`);
    }
  } while (now() < deadline);
  return child;
}

export async function closeChild(api, title, workflow, pause, deadline, expected = false, options = {}) {
  const now = options.now || Date.now;
  const windowMs = options.discoveryMs ?? discoveryWindowMs();
  if (deadline === undefined) deadline = now() + windowMs + 8 * 60000;
  // Look up again even if the dispatch step was interrupted before it saw the ID.
  const discoveryDeadline = Math.min(deadline, now() + windowMs);
  let child = await discoverChild(api, workflow, title, pause, discoveryDeadline, {
    now, log: options.log, onError: error => console.error(`Retrying child discovery: ${error.message}`),
  });
  if (!child) {
    if (expected) throw new Error(`Dispatched child not found during cleanup: ${title}`);
    return;
  }
  if (child.status === 'completed') return;
  await stopChild(api, child, pause, deadline, now);
}

async function stopChild(api, child, pause, deadline, now = Date.now) {
  let cancellationRequested = false;
  while (now() < deadline) {
    if (!cancellationRequested) {
      try {
        api(`actions/runs/${child.id}/cancel`, ['--method', 'POST']);
        cancellationRequested = true;
      } catch (error) { console.error(`Retrying child cancellation: ${error.message}`); }
    }
    await pause();
    try { child = api(`actions/runs/${child.id}`); }
    catch (error) { console.error(`Retrying child status: ${error.message}`); continue; }
    if (child.status === 'completed') return;
  }
  throw new Error(`Child E2E has not stopped: ${child.html_url}`);
}

// How often a running child's status is read. E2E children take 4-25 minutes, so
// a 30 s period delays the result by at most 30 s and costs a sixth of a 5 s period.
export const STATUS_POLL_MS = 30000;

// Dispatches the child, finds it (from the dispatch response, or by listing runs when
// the response has no run id) and waits for it to complete. `onChild` sees the child
// as soon as it is known, so the caller can cancel it on failure.
export async function dispatchAndWait({ api, workflow, title, body, marker, pause, now = Date.now, waitMs, discoveryMs,
  pollMs = STATUS_POLL_MS, discoveryPollMs = 5000, isInterrupted = () => false, onChild = () => {}, log = console.log }) {
  const id = dispatchWithRecord(api, workflow, body, marker);
  let child;
  if (id) {
    child = api(`actions/runs/${id}`);
    if (child?.display_title !== title) throw new Error(`Run ${id} is not the dispatched child: ${child?.display_title}`);
  } else {
    child = await discoverChild(api, workflow, title, () => pause(discoveryPollMs), now() + discoveryMs, { now, log });
    if (!child) throw new Error(`No matching child run created: ${title}`);
  }
  onChild(child);
  const deadline = now() + waitMs;
  while (child.status !== 'completed' && !isInterrupted() && now() < deadline) {
    await pause(pollMs);
    child = api(`actions/runs/${child.id}`);
    onChild(child);
  }
  return child;
}

async function main() {
  const env = process.env;
  if (process.argv.includes('--record-root-options')) {
    const options = rootOptions(env);
    writeFileSync('main-root-options.json', JSON.stringify(options, null, 2));
    appendFileSync(env.GITHUB_STEP_SUMMARY, `Manual controls: Actions → Build, Test and Draft Release → Run workflow → main. Select full-tests for complete suites. To bypass the daily draft gate once, select bypass-regression-gate and enter bypass-reason. Staging tests always run.\n\nFull tests: ${options.full_tests}. Daily gate bypass: ${options.bypass_regression_gate}. Reason: ${options.bypass_reason || 'none'}.\n`);
    return;
  }
  const repo = `repos/${env.GITHUB_REPOSITORY}`;
  const workflow = env.CHILD_WORKFLOW;
  const title = `${env.CHILD_TITLE} · parent ${env.GITHUB_RUN_ID} · attempt ${env.GITHUB_RUN_ATTEMPT} · source ${env.SOURCE_SHA}`;
  const api = createApi(repo);
  const pause = () => new Promise(resolve => setTimeout(resolve, 5000));
  const dispatchMarker = `${env.RUNNER_TEMP || '/tmp'}/e2e-dispatched-${workflow}-${env.GITHUB_RUN_ID}-${env.GITHUB_RUN_ATTEMPT}`;
  if (process.argv.includes('--verify-parent')) {
    verifyChildRun(env.GITHUB_ACTOR, env.GITHUB_RUN_ATTEMPT);
    const fetchState = () => ({
      parent: api(`actions/runs/${env.PARENT_RUN_ID}`),
      attempt: env.PARENT_ATTEMPT,
      jobs: api(`actions/runs/${env.PARENT_RUN_ID}/attempts/${env.PARENT_ATTEMPT}/jobs?per_page=100`).jobs,
      expectedJobs: JSON.parse(env.EXPECTED_PARENT_JOBS),
      provenance: { sourceSha: env.SOURCE_SHA },
    });
    let verified;
    await verifyParentWithRetry(() => (verified = fetchState()), 6, pause, line => console.error(line));
    const { parent } = verified;
    if (parent.path === '.github/workflows/pr-validation.yml' && env.PR_NUMBER) {
      const directory = mkdtempSync(join(tmpdir(), 'pr-parent-provenance-'));
      execFileSync('gh', ['run', 'download', env.PARENT_RUN_ID, '--repo', env.GITHUB_REPOSITORY,
        '--name', `pr-parent-provenance-${env.PARENT_ATTEMPT}`, '--dir', directory]);
      verifyPrProvenance(JSON.parse(readFileSync(join(directory, 'pr-parent-provenance.json'), 'utf8')),
        parent, env.PARENT_RUN_ID, env.PARENT_ATTEMPT, env.PR_NUMBER, env.SOURCE_SHA);
    }
    if (parent.path === '.github/workflows/build-test-deploy.yml') {
      const directory = mkdtempSync(join(tmpdir(), 'main-root-options-'));
      execFileSync('gh', ['run', 'download', env.PARENT_RUN_ID, '--repo', env.GITHUB_REPOSITORY,
        '--name', `main-root-options-${env.PARENT_ATTEMPT}`, '--dir', directory]);
      const options = verifyRootOptions(JSON.parse(readFileSync(join(directory, 'main-root-options.json'), 'utf8')),
        parent, env.PARENT_RUN_ID, env.PARENT_ATTEMPT, env.SOURCE_SHA);
      writeFileSync('verified-root-options.json', JSON.stringify(options));
      if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT,
        `full-tests=${options.full_tests}\nbypass-regression-gate=${options.bypass_regression_gate}\nroot-event=${options.root_event}\n`);
    }
    return;
  }
  if (process.argv.includes('--cleanup')) {
    await cleanupWithRecord(api, title, workflow, pause, dispatchMarker);
    return;
  }
  let child;
  let interrupted = false;
  const cancelChild = () => {
    if (child && child.status !== 'completed') {
      api(`actions/runs/${child.id}/cancel`, ['--method', 'POST']);
    }
  };
  const onSignal = () => { interrupted = true; };
  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);
  try {
    const waitMinutes = Number(env.WAIT_MINUTES || 30);
    if (!Number.isFinite(waitMinutes) || waitMinutes < 1 || waitMinutes > 300) throw new Error('Invalid child wait limit');
    let announced = false;
    child = await dispatchAndWait({
      api, workflow, title, body: dispatchBody(env), marker: dispatchMarker,
      pause: ms => new Promise(resolve => setTimeout(resolve, ms)),
      waitMs: waitMinutes * 60000, discoveryMs: discoveryWindowMs(env), isInterrupted: () => interrupted,
      onChild: found => {
        child = found;
        if (announced) return;
        announced = true;
        if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `run-id=${found.id}\n`);
        console.log(`Child workflow run: ${found.html_url}`);
        appendFileSync(env.GITHUB_STEP_SUMMARY, `### [${env.CHILD_TITLE} details](${found.html_url})\n\n`);
      },
    });
    const url = child.html_url;
    appendFileSync(env.GITHUB_STEP_SUMMARY, `Result: **${child.conclusion || child.status}**\n`);
    if (child.status !== 'completed') {
      throw new Error(interrupted ? 'Parent cancelled' : `Child workflow exceeded the ${waitMinutes}-minute wait limit`);
    }
    if (child.run_attempt !== undefined && child.run_attempt !== 1) throw new Error('Child workflow was rerun outside its parent');
    if (child.conclusion !== 'success') throw new Error(`Child E2E ${child.conclusion}: ${url}`);
  } catch (error) {
    try { cancelChild(); } catch (cancelError) { console.error(`Child cancellation failed: ${cancelError.message}`); }
    console.error(error.message);
    process.exitCode = 1;
  } finally {
    process.off('SIGINT', onSignal);
    process.off('SIGTERM', onSignal);
  }
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) await main();
