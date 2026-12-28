import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, access } from 'node:fs/promises';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import yaml from 'js-yaml';
import { dispatchBody } from './wait-for-e2e.mjs';

const workflow = async name => yaml.load(await readFile(new URL(`../../.github/workflows/${name}.yml`, import.meta.url), 'utf8'));
const [pr, child, runner, metadata, exporting, main, nightly, checks] = await Promise.all([
  'pr-validation', 'pr-agent-e2e-validation', 'e2e-test', 'pr-test-decision', 'export-modal-nightly', 'main-staging-validation', 'staging-transaction', 'pr-checks',
].map(workflow));
const steps = job => job.steps ?? [];
const needs = job => Array.isArray(job.needs) ? job.needs : job.needs ? [job.needs] : [];
const runText = job => steps(job).map(step => step.run ?? '').join('\n');
const defaultRef = '${{ github.event.repository.default_branch }}';
const authorization = job => steps(job).find(step => /pr-decision\.mjs check\b/.test(step.run ?? ''));

// Evaluate the trusted workflow's actual condition under representative states,
// rather than asserting the spelling or formatting of a particular expression.
function allows(job, values = {}) {
  const defaults = {
    'needs.gate.outputs.run': 'true', 'needs.select.result': 'success',
    'needs.staging-lite.result': 'success', 'needs.e2e-auth-lite.result': 'success',
    'github.event_name': 'pull_request', 'github.event.action': 'opened', 'github.event.label.name': '',
    'github.event.pull_request.draft': true, 'inputs.pr-number': '',
  };
  const expression = String(job.if ?? 'true').replace(/^\s*\$\{\{\s*|\s*\}\}\s*$/g, '')
    .replace(/cancelled\(\)/g, 'false')
    .replace(/\b(?:needs|github|inputs)(?:\.[\w-]+)+/g, key => JSON.stringify({...defaults,...values}[key]));
  return Boolean(Function(`return (${expression})`)());
}

test('all PR browser E2E lanes require successful current selection, including Draft PRs', () => {
  for (const id of ['e2e-auth-lite', 'pr-e2e-validation']) {
    const job = pr.jobs[id];
    assert.ok(needs(job).includes('select'), `${id} must depend on authorization`);
    assert.equal(allows(job), true, `${id} can run while Draft with a valid decision`);
    for (const result of ['failure','cancelled','skipped']) assert.equal(allows(job, {'needs.select.result':result}), false, `${id} blocks ${result} authorization`);
  }
});

test('build and unit tests remain independent of test triage; the PR-slot deploy waits for the decision', () => {
  // The deploy exists to feed PR E2E. Without a current decision no E2E follows,
  // so deploying would only hold the single PR slot against other PRs.
  for (const id of ['staging-lite']) {
    assert.ok(needs(pr.jobs[id]).includes('select'));
    assert.equal(allows(pr.jobs[id]), true);
    for (const result of ['failure','cancelled','skipped']) assert.equal(allows(pr.jobs[id], {'needs.select.result':result}), false, `${id} blocks ${result} authorization`);
    assert.equal(allows(pr.jobs[id], {'needs.gate.outputs.run':'false'}), false);
  }
  assert.ok(!pr.jobs.build, 'unit tests live in independent PR checks');
});

test('PR selection uses trusted comment authorization with no Jev request or force-full input', () => {
  assert.ok(!('force-all' in pr.on.workflow_dispatch.inputs));
  assert.ok(!Object.values(pr.jobs).some(job => /classify\.mjs|TYPESAFE_API_KEY|HUMAN_FULL/.test(JSON.stringify(job))));
  const job = pr.jobs.select;
  assert.ok(authorization(job));
  for (const step of steps(job).filter(step => step.uses?.startsWith('actions/checkout@'))) assert.equal(step.with.ref, defaultRef);
  const artifacts = steps(job).filter(step => step.uses?.startsWith('actions/upload-artifact@'));
  assert.ok(artifacts.some(step => step.with.path === 'test-selection.json'));
  assert.ok(artifacts.some(step => /selection\.json/.test(step.with.path) && /changed-files\.txt/.test(step.with.path)));
});

test('test:run requests an ordinary PR run and cannot grant authorization', () => {
  assert.ok(pr.on.pull_request.types.includes('labeled'));
  assert.ok(!pr.on.pull_request['paths-ignore'], 'docs-only and skill-only PR requests still need smoke');
  assert.equal(allows(pr.jobs.gate, {'github.event.action':'labeled','github.event.label.name':'test:run'}),true);
  for (const name of ['test:selected','test:all-approved','test:all','test:jev-all']) assert.equal(allows(pr.jobs.gate, {'github.event.action':'labeled','github.event.label.name':name}),false);
  assert.ok(authorization(pr.jobs.select));
  assert.equal(pr.jobs.select.needs,'gate');
});

test('PR child dispatch binds candidate, PR, decision and requested scope on the trusted default branch', () => {
  const dispatcher = steps(pr.jobs['pr-e2e-validation']).find(step=>step.env?.CHILD_KIND==='pr');
  assert.equal(dispatcher.env.DISPATCH_REF,defaultRef);
  assert.equal(dispatcher.env.PR_NUMBER,'${{ needs.gate.outputs.pr-number }}');
  assert.equal(dispatcher.env.DECISION_ID,'${{ needs.select.outputs.decision-id }}');
  assert.equal(dispatcher.env.SOURCE_SHA,'${{ needs.gate.outputs.candidate }}');
  const body = dispatchBody({CHILD_KIND:'pr',DISPATCH_REF:'main',SOURCE_SHA:'a'.repeat(40),GITHUB_RUN_ID:'10',GITHUB_RUN_ATTEMPT:'2',PR_NUMBER:'42',DECISION_ID:'100',MODE:'selected',GREP:'@smoke'});
  assert.equal(body.ref,'main');
  assert.equal(body.inputs['pr-number'],'42');
  assert.equal(body.inputs['decision-id'],'100');
  assert.equal(body.inputs.mode,'selected');
  assert.equal(body.inputs.grep,'@smoke');
  assert.ok(authorization(child.jobs.parent));
  assert.match(runText(child.jobs.parent),/--verify-parent/);
});

test('each PR staging suite requires guarded artifacts and rechecks before planning and shard execution', () => {
  for (const id of ['lite','render']) {
    const call = child.jobs[id];
    assert.equal(call.with['require-pr-decision'],true);
    assert.equal(call.with.planned,true);
    assert.equal(call.with['pr-number'],'${{ inputs.pr-number }}');
    assert.equal(call.with['decision-id'],'${{ inputs.decision-id }}');
    assert.ok(needs(call).includes('parent'));
  }
  // The child's parent job runs the full check once; plan and shard jobs run the
  // light recheck (docs/ops/ci-api-budget.md, phase 2a).
  assert.ok(authorization(child.jobs.parent), 'the child parent keeps the full check');
  for (const id of ['plan','test']) {
    assert.equal(authorization(runner.jobs[id]), undefined, `${id} must not repeat the 10-call check`);
    const guard=steps(runner.jobs[id]).find(step => /pr-decision\.mjs recheck\b/.test(step.run ?? ''));
    assert.ok(guard,`${id} needs a fresh authorization check`);
    assert.match(guard.run, /--decision-id "\$DECISION_ID"/);
    assert.match(guard.run, /--candidate "\$CANDIDATE"/);
    assert.equal(guard.if,'inputs.require-pr-decision');
    assert.equal(guard.env.DECISION_ID,'${{ inputs.decision-id }}');
    const controller=steps(runner.jobs[id]).find(step=>step.with?.path==='.pr-test-controller');
    assert.equal(controller.with.ref,defaultRef);
    assert.ok(steps(runner.jobs[id]).indexOf(guard)<steps(runner.jobs[id]).findIndex(step=>/prepare-plan\.mjs|run\.mjs --plan/.test(step.run??'')));
  }
  const planning = steps(runner.jobs.plan).find(step=>/prepare-plan\.mjs/.test(step.run??''));
  assert.equal(planning.env.REQUIRE_PR_DECISION,'${{ inputs.require-pr-decision }}');
});

test('standalone preview and export require trusted PR authorization and replay on test:run', () => {
  assert.ok(exporting.on.schedule.length);
  for (const [wf, id, suite] of [[checks, 'authorize-preview', 'preview-e2e'], [exporting, 'authorize', 'export-modal']]) {
    assert.ok(wf.on.pull_request.types.includes('labeled'));
    const gate = wf.jobs[id];
    // Phase 2b (docs/ops/ci-api-budget.md): read the decision check run on the
    // PR head first; the gate falls back to the full check itself.
    const step = steps(gate).find(s => /pr-decision\.mjs gate\b/.test(s.run ?? ''));
    assert.ok(step, `${id} must use the check-run gate`);
    assert.ok(!authorization(gate), `${id} must not run the full check directly`);
    assert.equal(step.env.HEAD, '${{ github.event.pull_request.head.sha }}');
    assert.equal(step.env.CANDIDATE, '${{ github.sha }}');
    assert.match(step.run, /--head "\$HEAD"/);
    assert.ok(gate['timeout-minutes'] >= 10, 'the gate may wait 300 s for the decision sync');
    assert.equal(gate.permissions.checks, 'read', 'GITHUB_TOKEN needs checks: read to list check runs');
    assert.equal(steps(gate).find(step => step.uses?.startsWith('actions/checkout@')).with.ref, defaultRef);
    assert.ok(needs(wf.jobs[suite]).includes(id));
    assert.match(String(gate.if), /test:run/);
  }
  assert.match(String(checks.jobs.unit.if), /labeled/);
  assert.match(String(checks.jobs['asyncapi-build'].if), /labeled/);
  assert.match(runText(exporting.jobs.authorize), /DEFAULT_BRANCH/);
});

test('privileged early metadata handles every PR and runs only trusted controller code', () => {
  assert.ok(metadata.on.pull_request_target.types.includes('opened'));
  assert.ok(metadata.on.pull_request_target.types.includes('synchronize'));
  assert.ok(!metadata.on.pull_request_target['paths-ignore']);
  assert.ok(metadata.on.issue_comment.types.includes('deleted'));
  for (const job of Object.values(metadata.jobs)) {
    for (const step of steps(job).filter(step=>step.uses?.startsWith('actions/checkout@'))) assert.equal(step.with.ref,defaultRef);
    for (const step of steps(job).filter(step=>step.run)) {
      assert.match(step.run,/pr-decision\.mjs (?:sync|draft)\b/);
      assert.doesNotMatch(step.run,/pnpm|npm|git checkout|github\.event\.pull_request\.head/);
    }
  }
});

test('metadata queue preserves revocations and Draft conversion uses separate minimum permissions', () => {
  assert.equal(metadata.concurrency['cancel-in-progress'], false);
  assert.equal(metadata.concurrency.queue, 'max');
  assert.equal(metadata.permissions.contents, 'read');
  const decision = metadata.jobs.decision, draft = metadata.jobs.draft;
  assert.equal(draft.needs, 'decision');
  assert.match(draft.if, /needs\.decision\.outputs\.needs-draft == 'true'/);
  assert.deepEqual(draft.permissions, { contents: 'write', 'pull-requests': 'write' });
  for (const job of [decision, draft]) {
    const checkout = steps(job).find(step => step.uses?.startsWith('actions/checkout@'));
    assert.equal(checkout.with.ref, defaultRef);
    assert.equal(checkout.with['persist-credentials'], false);
  }
  const sync = steps(decision).find(step => /pr-decision\.mjs sync/.test(step.run ?? ''));
  assert.equal(sync.env.PUBLISH_CHECK, 'true');
  assert.equal(sync.env.DEFER_DRAFT, 'true');
  assert.match(runText(draft), /pr-decision\.mjs draft/);
});

test('legacy automatic Jev publisher and branch-ref full override no longer exist', async () => {
  for (const name of ['test-selection-labels','test-all-override']) await assert.rejects(access(new URL(`../../.github/workflows/${name}.yml`,import.meta.url)),{code:'ENOENT'});
});

test('main and nightly keep their independent coverage policies', () => {
  assert.equal(runner.on.workflow_call.inputs['require-pr-decision'].default,false);
  const classify=Object.values(main.jobs).flatMap(steps).find(step=>/classify\.mjs/.test(step.run??''));
  assert.ok(classify);
  assert.match(classify.run,/--scope main/);
  assert.equal(classify.env.SELECTION_SCOPE,'main');
  for (const caller of Object.values(nightly.jobs).filter(job=>job.uses?.endsWith('/e2e-test.yml'))) {
    assert.notEqual(caller.with['require-pr-decision'],true);
    assert.ok(!caller.with['pr-number']);
  }
});


test('ignored label updates cannot replace the authoritative Pipeline outcome check', () => {
  const expression = pr.jobs['pr-pipeline-outcome'].name.replace(/^\s*\$\{\{\s*|\s*\}\}\s*$/g, '');
  const evaluate = (action, label) => Function(`return (${expression.replace(/github\.event_name/g, JSON.stringify('pull_request')).replace(/github\.event\.action/g, JSON.stringify(action)).replace(/github\.event\.label\.name/g, JSON.stringify(label))})`)();
  assert.equal(evaluate('opened', ''), 'Pipeline outcome');
  assert.equal(evaluate('synchronize', ''), 'Pipeline outcome');
  assert.equal(evaluate('labeled', 'test:run'), 'Pipeline outcome');
  for (const label of ['test:triage', 'test:selected', 'test:all-approved', 'bug']) assert.notEqual(evaluate('labeled', label), 'Pipeline outcome');
});

test('API integration is selected by the trusted controller and rechecks before candidate execution', () => {
  const parent = child.jobs.parent, lane = child.jobs['oauth-token-integration'];
  assert.match(runText(parent), /api-plan\.mjs plan test-selection\.json/);
  assert.equal(parent.outputs['oauth-token'], '${{ steps.api-plan.outputs.oauth-token }}');
  assert.ok(needs(lane).includes('parent'));
  assert.equal(allows(lane, {'needs.parent.outputs.oauth-token':'true'}), true);
  assert.equal(allows(lane, {'needs.parent.outputs.oauth-token':'false'}), false);
  const checkout = steps(lane).filter(step => step.uses?.startsWith('actions/checkout@'));
  assert.equal(checkout[0].with.ref, defaultRef);
  assert.equal(checkout[1].with.ref, '${{ inputs.source-sha }}');
  assert.ok(steps(lane).indexOf(authorization(lane)) < steps(lane).indexOf(checkout[1]));
  assert.match(runText(lane), /api-plan\.mjs verify oauth-token candidate/);
  assert.match(runText(lane), /pnpm test:oauth-integration/);
});

test('the dispatching job records this attempt\'s provenance and selection for the child', () => {
  // A partial re-run does not execute `gate` or `select`; only the dispatcher is sure to run.
  const dispatcher = pr.jobs['pr-e2e-validation'];
  const names = steps(dispatcher).map(step => step.name ?? step.with?.name);
  const at = name => { assert.ok(names.includes(name), name); return names.indexOf(name); };
  const record = steps(dispatcher)[at('Record parent candidate provenance')];
  assert.equal(record.env.PR, '${{ needs.gate.outputs.pr-number }}');
  assert.equal(record.env.CANDIDATE, '${{ needs.gate.outputs.candidate }}');
  const dispatch = at('Dispatch and wait for E2E');
  for (const artifact of ['pr-parent-provenance-${{ github.run_attempt }}', 'test-selection-${{ github.run_id }}-${{ github.run_attempt }}']) {
    assert.ok(at(artifact) < dispatch, `${artifact} is uploaded before the dispatch`);
    const producers = Object.values(pr.jobs).flatMap(job => job.steps ?? []).filter(step => step.with?.name === artifact);
    assert.ok(producers.some(step => Object.values(dispatcher.steps).includes(step)), `${artifact} is written by the dispatcher`);
  }
  // Artifact names are unique within a run: a second writer in the same attempt fails with 409.
  const provenance = Object.values(pr.jobs).flatMap(job => job.steps ?? []).filter(step => step.with?.name === 'pr-parent-provenance-${{ github.run_attempt }}');
  assert.equal(provenance.length, 1, 'only the dispatcher writes the provenance');
  // `select` has already written the selection name in a first attempt.
  assert.equal(steps(dispatcher)[at('test-selection-${{ github.run_id }}-${{ github.run_attempt }}')].with.overwrite, true);
  const authorize = steps(dispatcher)[at('Authorize the test decision for this attempt')];
  assert.match(authorize.run, /pr-decision\.mjs check .*--decision-id/);
  const guard = steps(child.jobs.parent).find(step => /--verify-parent/.test(step.run ?? ''));
  assert.equal(guard.env.PR_NUMBER, '${{ inputs.pr-number }}');
  assert.equal(guard.env.SOURCE_SHA, '${{ inputs.source-sha }}');
});


test('manual dispatch records the PR head, and both staleness checks use that recorded head', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pr-head-gate-'));
  try {
    const head = 'a'.repeat(40), eventHead = 'b'.repeat(40), candidate = 'c'.repeat(40);
    writeFileSync(join(dir, 'gh'), `#!/bin/sh\nprintf '%s' '{"state":"open","head":{"sha":"${head}"},"merge_commit_sha":"${candidate}"}'\n`, { mode: 0o755 });
    const gate = steps(pr.jobs.gate).find(step => step.id === 'gate');
    for (const [event, expected] of [['workflow_dispatch', head], ['pull_request', eventHead]]) {
      const output = join(dir, `out-${event}`);
      execFileSync('bash', ['-e', '-c', gate.run], { env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, EVENT: event, PR: '42', PR_STATE: event === 'pull_request' ? 'open' : '', EVENT_HEAD: eventHead, EVENT_CANDIDATE: candidate, GITHUB_OUTPUT: output } });
      assert.match(readFileSync(output, 'utf8'), new RegExp(`^head-sha=${expected}$`, 'm'));
    }
    const first = steps(pr.jobs.gate).find(step => step.id === 'current');
    const second = steps(pr.jobs['pr-e2e-validation']).find(step => step.id === 'current');
    assert.equal(first.env.EXPECTED_SHA, '${{ steps.gate.outputs.head-sha }}');
    assert.equal(second.env.EXPECTED_SHA, '${{ needs.gate.outputs.head-sha }}');
    assert.equal(pr.jobs.gate.outputs['head-sha'], '${{ steps.gate.outputs.head-sha }}');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('commit, test:run and ignored label events cannot cancel each other', () => {
  for (const wf of [checks, exporting]) {
    const expression = wf.concurrency.group.match(/\$\{\{([^}]*github\.event\.action[^}]*)\}\}/)[1];
    const group = (action, label) => Function(`return (${expression.replace(/github\.event\.action/g, JSON.stringify(action)).replace(/github\.event\.label\.name/g, JSON.stringify(label))})`)();
    assert.equal(group('opened', ''), 'commit');
    assert.equal(group('labeled', 'test:run'), 'request');
    assert.equal(group('labeled', 'test:selected'), 'ignored');
    assert.equal(group('labeled', 'bug'), 'ignored');
    assert.equal(wf.concurrency['cancel-in-progress'], true);
  }
});

// GitHub API budget (docs/ops/ci-api-budget.md, phase 1b): a sync costs 13-14
// GITHUB_TOKEN calls, and every label an agent adds or removes started one, about
// 2.4 extra syncs per push. Only events that can change the decision or the check run.
test('the decision sync runs only for events that can change the decision', () => {
  const job = metadata.jobs.decision;
  const prt = (action, extra = {}) => allows(job, { 'github.event_name': 'pull_request_target', 'github.event.action': action, ...extra });
  for (const action of ['opened', 'synchronize', 'reopened', 'ready_for_review']) assert.equal(prt(action), true, action);
  // Phase B (Conf App division decision B, 2026-12-10): a `test:run` request changes neither the head nor
  // the decision comment, and the decision comment that precedes it already synced. Its
  // sync was the third per push; PR gates fall back to the full check without it.
  assert.equal(prt('labeled', { 'github.event.label.name': 'test:run' }), false, 'test:run request');
  for (const name of ['test:selected', 'feature:editing', 'interface:editor', 'dependencies']) {
    assert.equal(prt('labeled', { 'github.event.label.name': name }), false, `labeled ${name}`);
    assert.equal(prt('unlabeled', { 'github.event.label.name': name }), false, `unlabeled ${name}`);
  }
  assert.equal(prt('unlabeled', { 'github.event.label.name': 'test:run' }), false, 'test:run removal');
  assert.equal(prt('edited'), false, 'title or body edit');
  assert.equal(prt('edited', { 'github.event.changes.base': { ref: { from: 'main' } } }), true, 'base change');
  const comment = (pull) => allows(job, { 'github.event_name': 'issue_comment', 'github.event.action': 'created', 'github.event.issue.pull_request': pull });
  assert.equal(comment({ url: 'x' }), true, 'PR comment');
  assert.equal(comment(undefined), false, 'issue comment');
});
