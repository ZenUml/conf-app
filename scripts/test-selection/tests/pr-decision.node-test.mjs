import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { MARKER, CLOUD_PROXY_FOOTER, parseComment, catalog, readContext, validateDecision, findDecision, authorize, publish, synchronize, syncAndPublish, draftIfUnresolved, recordDeletedDecision, withOwnPermissionFallback } from '../pr-decision.mjs';
import { CATEGORIES } from '../../../tests/e2e-tests/config/categories.mjs';

const HEAD = 'a'.repeat(40), BASE = 'b'.repeat(40), MERGE = 'c'.repeat(40), TREE = 'd'.repeat(40);
const category = CATEGORIES[0].id;
const pair = { feature: 'rendering', interface: 'inline-viewer' };
const comment = (decision, id = 10, overrides = {}) => ({
  id, body: `${MARKER}\n\`\`\`json\n${JSON.stringify(decision)}\n\`\`\``, user: { login: 'maintainer' },
  created_at: '2026-10-27T00:00:00Z', updated_at: '2026-10-27T00:00:00Z', html_url: `https://github.com/example/repo/pull/42#issuecomment-${id}`, ...overrides,
});

async function fixture(files = [{ filename: 'docs/guide.md', status: 'modified', sha: 'blob' }]) {
  const state = {
    pr: { number: 42, state: 'open', node_id: 'PR_example', draft: true, changed_files: files.length, head: { sha: HEAD }, base: { sha: BASE, ref: 'main' }, merge_commit_sha: MERGE },
    files, comments: [], labels: [],
    permissions: { maintainer: 'write', visitor: 'read' }, actor: 'maintainer', calls: [],
    commit: { parents: [{ sha: BASE }, { sha: HEAD }], tree: { sha: TREE } },
  };
  const api = async (path, method = 'GET', body) => {
    state.calls.push({ path, method, body });
    const route = path.split('?')[0];
    if (route === '/git/ref/heads/main') return { object: { type: 'commit', sha: state.targetSha ?? BASE } };
    if (route === '/pulls/42' && method === 'GET') return structuredClone(state.pr);
    if (route === '/pulls/42/files') return structuredClone(state.files);
    if (route === '/issues/42/comments' && method === 'GET') return structuredClone(state.comments);
    if (route === '/issues/42/comments' && method === 'POST') {
      state.comments.push(comment(null, 20, { body: body.body, user: { login: state.actor },
        ...(state.actor === 'github-actions[bot]' ? { performed_via_github_app: { slug: 'github-actions' } } : {}) }));
      return state.comments.at(-1);
    }
    if (route.startsWith('/collaborators/')) {
      if (state.collaboratorsBlocked) throw new Error('gh: Access to this GitHub API path is not permitted through this proxy. (HTTP 403)');
      return { permission: state.permissions[decodeURIComponent(route.split('/')[2])] ?? 'none' };
    }
    if (route === 'repos/example/repo' && method === 'GET') {
      const level = state.permissions[state.actor] ?? 'none';
      return { full_name: 'example/repo', permissions: { admin: level === 'admin', maintain: level === 'maintain',
        push: ['admin', 'maintain', 'write'].includes(level), triage: level !== 'none' && level !== 'read', pull: level !== 'none' } };
    }
    if (route === 'user') return { login: state.actor };
    if (route === '/issues/42/labels' && method === 'GET') return state.labels.map(name => ({ name }));
    if (route === '/labels' && method === 'GET') return [];
    if (route === '/labels' && method === 'POST') return body;
    if (route === '/issues/42/labels' && method === 'POST') { state.labels.push(...body.labels); return []; }
    if (route.startsWith('/issues/42/labels/') && method === 'DELETE') {
      state.labels = state.labels.filter(name => name !== decodeURIComponent(route.slice('/issues/42/labels/'.length))); return null;
    }
    if (route === '/check-runs' && method === 'POST') return body;
    if (route === 'graphql' && method === 'POST') { state.pr.draft = true; return {}; }
    if (route.startsWith('/git/commits/')) return structuredClone(state.commit);
    if (route === '/contents/IMPACT-MAP.md') return { encoding: 'base64', content: Buffer.from(state.candidateMap ?? readFileSync('IMPACT-MAP.md', 'utf8')).toString('base64') };
    if (route.startsWith('/compare/') && state.compare?.[route.slice('/compare/'.length)]) return structuredClone(state.compare[route.slice('/compare/'.length)]);
    throw new Error(`Unexpected API call: ${method} ${path}`);
  };
  const context = await readContext(api, 42);
  const decision = {
    schema_version: 2, ...catalog, pr_number: 42, head_sha: HEAD, base_sha: BASE, diff_fingerprint: context.diff_fingerprint,
    mode: 'selected', source: 'labeling', scenarios: [], reason: 'Documentation does not change runtime behavior.',
    evidence: [{ paths: context.paths, scenarios: [], reason: 'Reviewed the complete documentation diff.' }],
  };
  return { state, api, context, decision };
}

test('labels alone never authorize E2E', async () => {
  const f = await fixture(); f.state.labels = ['test:all-approved', 'test:selected', `test:${category}`];
  await assert.rejects(authorize(f.api, 42), /missing-collaborator-decision/);
});

test('unauthorized comments cannot approve or override a collaborator decision', async () => {
  const f = await fixture();
  f.state.comments = [comment(f.decision), comment({ ...f.decision, mode: 'triage' }, 11, { user: { login: 'visitor' } })];
  const result = await findDecision(f.api, f.context);
  assert.equal(result.valid, true); assert.equal(result.comment_id, 10);
  f.state.comments = [comment(f.decision, 12, { user: { login: 'visitor' } })];
  assert.equal((await findDecision(f.api, f.context)).valid, false);
});

for (const [name, newer, expected] of [
  ['edited', d => comment(d, 11, { updated_at: '2026-10-27T00:00:01Z' }), 'edited-or-malformed-decision'],
  ['malformed', () => comment(null, 11, { body: `${MARKER}\nnot json` }), 'edited-or-malformed-decision'],
  ['triage', d => comment({ ...d, mode: 'triage' }, 11), 'triage-requested'],
  ['stale', d => comment({ ...d, head_sha: 'e'.repeat(40) }, 11), 'missing-or-stale-decision'],
]) test(`latest trusted ${name} decision blocks older approval`, async () => {
  const f = await fixture(); f.state.comments = [newer(f.decision), comment(f.decision)];
  const result = await findDecision(f.api, f.context);
  assert.equal(result.valid, false); assert.equal(result.reason, expected); assert.equal(result.comment_id, 11);
});

test('parseComment accepts the cloud proxy footer only in its exact form', () => {
  const decision = { schema_version: 2, mode: 'triage' };
  const base = comment(decision).body;
  assert.equal(CLOUD_PROXY_FOOTER, '\n\n---\n_Generated by [Claude Code](https://claude.ai/code)_');
  for (const body of [base, `${base}\n`, `${base}${CLOUD_PROXY_FOOTER}`, `${base}${CLOUD_PROXY_FOOTER}\n`]) {
    assert.deepEqual(parseComment(comment(decision, 10, { body })), decision, JSON.stringify(body));
  }
  for (const body of [
    `${base}\nApproved by me`,
    `${base}${CLOUD_PROXY_FOOTER}\nextra`,
    `${base}${CLOUD_PROXY_FOOTER}${CLOUD_PROXY_FOOTER}`,
    `${base}\n\n---\n_Generated by [Claude Code](https://example.com)_`,
    `${base}\n---\n_Generated by [Claude Code](https://claude.ai/code)_`,
    `${base} ${CLOUD_PROXY_FOOTER}`,
    `${base}\n\`\`\`json\n{}\n\`\`\`${CLOUD_PROXY_FOOTER}`,
    `${MARKER}\n${CLOUD_PROXY_FOOTER}`,
  ]) assert.equal(parseComment(comment(decision, 10, { body })), null, JSON.stringify(body));
  // Editing still invalidates a footer-bearing decision.
  assert.equal(parseComment(comment(decision, 10, { body: `${base}${CLOUD_PROXY_FOOTER}`, updated_at: '2026-10-27T00:00:01Z' })), null);
});

test('findDecision authorizes a collaborator decision posted through the cloud proxy', async () => {
  const f = await fixture();
  f.state.comments = [comment(f.decision, 11, { body: `${comment(f.decision).body}${CLOUD_PROXY_FOOTER}` })];
  const result = await findDecision(f.api, f.context);
  assert.equal(result.valid, true); assert.equal(result.comment_id, 11);
  f.state.comments = [comment(f.decision, 12, { body: `${comment(f.decision).body}${CLOUD_PROXY_FOOTER}\nok` }), comment(f.decision)];
  assert.equal((await findDecision(f.api, f.context)).reason, 'edited-or-malformed-decision');
});

test('decision validation binds head, base, complete diff and catalog', async () => {
  const f = await fixture(); assert.equal(validateDecision(f.decision, f.context).valid, true);
  for (const [patch, reason] of [
    [{ head_sha: 'e'.repeat(40) }, 'missing-or-stale-decision'],
    [{ base_sha: 'e'.repeat(40) }, 'missing-or-stale-decision'],
    [{ diff_fingerprint: 'different' }, 'changed-diff'],
    [{ policy_version: 'old' }, 'stale-policy-or-catalog'],
  ]) assert.equal(validateDecision({ ...f.decision, ...patch }, f.context).reason, reason);
});

test('full execution is not part of the PR flow', async () => {
  const f = await fixture();
  for (const patch of [{ mode: 'all' }, { mode: 'all', source: 'triage', full_reason: 'All rendering and persistence contracts changed.' }]) {
    assert.equal(validateDecision({ ...f.decision, ...patch }, f.context).reason, 'full-not-in-pr-flow');
  }
  assert.equal(validateDecision({ ...f.decision, categories: [category] }, f.context).reason, 'invalid-decision');
  f.state.comments = [comment({ ...f.decision, mode: 'all', source: 'triage', full_reason: 'Everything.' })];
  await assert.rejects(authorize(f.api, 42), /full-not-in-pr-flow; publish a pair-based decision/);
});

test('every changed path needs evidence and evidence may only name selected categories', async () => {
  const f = await fixture();
  assert.equal(validateDecision({ ...f.decision, evidence: [] }, f.context).reason, 'missing-path-evidence');
  assert.equal(validateDecision(f.decision, { ...f.context, paths: [...f.context.paths, 'src/extra.ts'] }).reason, 'unreviewed-path');
  assert.equal(validateDecision({ ...f.decision, evidence: [{ paths: ['unrelated'], scenarios: [], reason: 'Reviewed' }] }, f.context).reason, 'invalid-path-evidence');
  assert.equal(validateDecision({ ...f.decision, evidence: [{ ...f.decision.evidence[0], scenarios: [pair] }] }, f.context).reason, 'evidence-scenario-not-selected');
});

test('incomplete file discovery rejects even an otherwise approved PR', async () => {
  const f = await fixture(); f.state.comments = [comment(f.decision)]; f.state.pr.changed_files = 2;
  await assert.rejects(authorize(f.api, 42), /Incomplete changed-file discovery/);
});

test('renames require review evidence for both original and new paths', async () => {
  const f = await fixture();
  f.state.files = [{ filename: 'docs/new.md', previous_filename: 'docs/old.md', status: 'renamed', sha: 'blob' }];
  const context = await readContext(f.api, 42);
  assert.deepEqual(context.paths, ['docs/new.md', 'docs/old.md']);
  assert.deepEqual(context.removed_paths, ['docs/old.md']);
  const decision = { ...f.decision, diff_fingerprint: context.diff_fingerprint,
    evidence: [{ paths: ['docs/new.md'], scenarios: [], reason: 'Reviewed destination.' }] };
  assert.equal(validateDecision(decision, context).reason, 'unreviewed-path');
  decision.evidence[0].paths = context.paths;
  assert.equal(validateDecision(decision, context).valid, true);
});

test('removed and renamed original paths are stamped into the authorized selection', async () => {
  const f = await fixture(); f.state.pr.changed_files = 2;
  f.state.files = [
    { filename: 'docs/deleted.md', status: 'removed', sha: 'old-blob' },
    { filename: 'docs/new.md', previous_filename: 'docs/old.md', status: 'renamed', sha: 'new-blob' },
  ];
  const context = await readContext(f.api, 42);
  assert.deepEqual(context.removed_paths, ['docs/deleted.md', 'docs/old.md']);
  f.state.comments = [comment({ ...f.decision, diff_fingerprint: context.diff_fingerprint,
    evidence: [{ paths: context.paths, scenarios: [], reason: 'Reviewed removed and moved documentation.' }] })];
  const authorized = await authorize(f.api, 42);
  assert.deepEqual(authorized.selection.removed_paths, context.removed_paths);
});

test('authorization fails closed if collaborator permission cannot be verified', async () => {
  const f = await fixture(); f.state.comments = [comment(f.decision)];
  const unavailable = (path, ...args) => {
    if (path.startsWith('/collaborators/')) throw new Error('GitHub unavailable');
    return f.api(path, ...args);
  };
  await assert.rejects(authorize(unavailable, 42), /collaborator-permission-unavailable/);
});

test('a push during authorization invalidates the result before dispatch', async () => {
  const f = await fixture(); f.state.comments = [comment(f.decision)];
  const moving = (path, ...args) => {
    if (path.startsWith('/git/commits/')) f.state.pr.head.sha = 'e'.repeat(40);
    return f.api(path, ...args);
  };
  await assert.rejects(authorize(moving, 42), /PR advanced during authorization/);
});

test('smoke-only selected decision stays selected and is bound to tested merge tree', async () => {
  const f = await fixture(); f.state.comments = [comment(f.decision)];
  const result = await authorize(f.api, 42);
  assert.equal(result.resolved.mode, 'selected'); assert.equal(result.resolved.grep, '@smoke');
  assert.equal(result.selection.head_sha, MERGE); assert.equal(result.selection.pr_head_sha, HEAD);
  assert.equal(result.selection.base_sha, BASE); assert.equal(result.selection.tested_tree, TREE);
  assert.deepEqual(result.selection.required, ['smoke']); assert.equal(result.selection.decision_id, 10);
});

test('authorization rejects wrong merge parents and arbitrary candidate commits', async () => {
  const f = await fixture(); f.state.comments = [comment(f.decision)];
  for (const parents of [[HEAD], [HEAD, BASE], [BASE, 'e'.repeat(40)], [BASE, HEAD, TREE]]) {
    f.state.commit.parents = parents.map(sha => ({ sha }));
    await assert.rejects(authorize(f.api, 42, { candidate: 'f'.repeat(40) }), /stale or unrelated candidate/);
  }
  const directHead = await authorize(f.api, 42, { candidate: HEAD });
  assert.equal(directHead.candidate, HEAD);
});

test('child dispatch must retain expected decision, execution mode and exact grep', async () => {
  const f = await fixture(); f.state.comments = [comment(f.decision)];
  for (const [options, error] of [
    [{ expectedDecision: 9 }, /decision superseded/],
    [{ expectedMode: 'all' }, /dispatch differs from decision/],
    [{ expectedGrep: '' }, /dispatch differs from decision/],
  ]) await assert.rejects(authorize(f.api, 42, options), error);
  const result = await authorize(f.api, 42, { expectedDecision: '10', expectedMode: 'selected', expectedGrep: '@smoke' });
  assert.equal(result.result.comment_id, 10);
});

test('synchronization replaces generated labels, preserves unrelated labels and returns unresolved PR to Draft', async () => {
  const f = await fixture(); f.state.pr.draft = false;
  f.state.labels = ['bug', 'test:jev-all', 'test:all', 'test:all-approved', 'test:selected', `test:${category}`];
  const result = await synchronize(f.api, f.context, { valid: false, reason: 'triage-requested' });
  assert.deepEqual(f.state.labels.sort(), ['bug', 'test:triage']); assert.equal(f.state.pr.draft, true);
  assert.equal(result.executable, false);
  const mutation = f.state.calls.find(c => c.path === 'graphql');
  assert.match(mutation.body.query, /convertPullRequestToDraft/); assert.equal(mutation.body.variables.id, 'PR_example');
});

test('a valid decision updates selected labels without automatically making a Draft Ready', async () => {
  const f = await fixture(); f.state.labels = ['test:triage', 'test:jev-all'];
  const result = await synchronize(f.api, f.context, { valid: true, decision: { ...f.decision, scenarios: [pair] }, comment_id: 10 });
  assert.equal(result.executable, true); assert.deepEqual(f.state.labels.sort(), ['feature:rendering', 'interface:inline-viewer', 'test:selected'].sort());
  assert.equal(f.state.pr.draft, true); assert.equal(f.state.calls.some(c => c.path === 'graphql'), false);
});

test('synchronization does not mutate a PR that advanced since inspection', async () => {
  const f = await fixture(); f.state.pr.head.sha = 'e'.repeat(40);
  await assert.rejects(synchronize(f.api, f.context, { valid: false }), /PR changed before synchronization/);
  assert.equal(f.state.calls.some(c => c.method !== 'GET'), false);
});

test('publishing requires repository write access and refuses unauthorized full decisions', async () => {
  const f = await fixture(); f.state.actor = 'visitor';
  await assert.rejects(publish(f.api, f.context, f.decision), /repository write permission/);
  assert.equal(f.state.comments.length, 0);
  f.state.actor = 'maintainer';
  await assert.rejects(publish(f.api, f.context, { ...f.decision, mode: 'all', source: 'triage', full_reason: 'Everything.' }), /full-not-in-pr-flow/);
  assert.equal(f.state.comments.length, 0);
});

test('publishing behind a proxy that refuses the collaborator endpoint uses the publisher\'s own repository permissions', async () => {
  const f = await fixture(); f.state.collaboratorsBlocked = true;
  const api = withOwnPermissionFallback(f.api, 'example/repo');
  const result = await publish(api, f.context, f.decision);
  assert.equal(result.executable, true); assert.equal(result.comment_id, 20);
  assert.equal((await authorize(api, 42)).result.comment_id, 20);
  assert.ok(f.state.calls.some(c => c.path === 'repos/example/repo'));
});

test('the own-permission fallback rejects a read-only publisher and never vouches for another login', async () => {
  const f = await fixture(); f.state.collaboratorsBlocked = true; f.state.actor = 'visitor';
  await assert.rejects(publish(withOwnPermissionFallback(f.api, 'example/repo'), f.context, f.decision), /repository write permission/);
  assert.equal(f.state.comments.length, 0);
  // A maintainer's decision cannot be checked through a different caller's own permissions.
  const g = await fixture(); g.state.comments = [comment(g.decision)]; g.state.collaboratorsBlocked = true; g.state.actor = 'visitor';
  await assert.rejects(authorize(withOwnPermissionFallback(g.api, 'example/repo'), 42), /collaborator-permission-unavailable/);
});

test('without the wrapper a refused collaborator endpoint still fails closed for the caller\'s own decision', async () => {
  const f = await fixture(); f.state.comments = [comment(f.decision)]; f.state.collaboratorsBlocked = true;
  await assert.rejects(authorize(f.api, 42), /collaborator-permission-unavailable/);
});

test('publishing creates an immutable collaborator decision with current catalog and syncs labels', async () => {
  const f = await fixture();
  const result = await publish(f.api, f.context, { ...f.decision, policy_version: 'caller-stale', diff_fingerprint: 'caller-stale' });
  assert.equal(result.executable, true); assert.equal(result.comment_id, 20);
  const found = await findDecision(f.api, f.context);
  assert.equal(found.valid, true); assert.equal(found.decision.policy_version, catalog.policy_version);
  assert.equal(found.decision.diff_fingerprint, f.context.diff_fingerprint);
  assert.equal(f.state.pr.draft, true);
});

test('publishing triage blocks execution and converts an existing Ready PR to Draft', async () => {
  const f = await fixture(); f.state.pr.draft = false;
  const result = await publish(f.api, f.context, { ...f.decision, mode: 'triage' });
  assert.equal(result.executable, false); assert.equal(result.mode, 'triage');
  assert.equal(f.state.pr.draft, true); assert.deepEqual(f.state.labels, ['test:triage']);
});

test('deleting a newer triage decision leaves a durable blocker instead of reviving old full approval', async () => {
  const f = await fixture();
  const full = { ...f.decision, mode: 'all', source: 'triage', full_reason: 'Shared behavior requires every suite.' };
  const deleted = comment({ ...f.decision, mode: 'triage' }, 11);
  f.state.comments = [comment(full)]; f.state.actor = 'github-actions[bot]';
  const event = { action: 'deleted', issue: { number: 42, pull_request: {} }, comment: deleted };
  assert.equal(await recordDeletedDecision(f.api, f.context, event, 'issue_comment'), true);
  const result = await findDecision(f.api, f.context);
  assert.equal(result.valid, false); assert.equal(result.reason, 'decision-deleted');
  await assert.rejects(authorize(f.api, 42), /decision-deleted/);
  await synchronize(f.api, f.context, result);
  assert.deepEqual(f.state.labels, ['test:triage']);
  assert.equal(await recordDeletedDecision(f.api, f.context, event, 'issue_comment'), false);
  assert.equal(f.state.comments.length, 2);
  f.state.comments.push(comment(f.decision, 21));
  assert.equal((await findDecision(f.api, f.context)).valid, true);
});

test('deleting a bot revocation creates another blocker rather than restoring an older approval', async () => {
  const f = await fixture(); f.state.comments = [comment(f.decision)]; f.state.actor = 'github-actions[bot]';
  const deleted = comment({ ...f.decision, mode: 'triage', revoked_comment_id: 9 }, 11,
    { user: { login: 'github-actions[bot]' }, performed_via_github_app: { slug: 'github-actions' } });
  await recordDeletedDecision(f.api, f.context, { action: 'deleted', issue: { number: 42, pull_request: {} }, comment: deleted }, 'issue_comment');
  await assert.rejects(authorize(f.api, 42), /decision-deleted/);
});

test('controller provenance is required for bot blockers and a controller can never approve execution', async () => {
  const f = await fixture(); f.state.permissions['github-actions[bot]'] = 'none';
  const fake = comment({ ...f.decision, mode: 'triage' }, 11, { user: { login: 'github-actions[bot]' } });
  f.state.comments = [comment(f.decision), fake];
  assert.equal((await findDecision(f.api, f.context)).valid, true);
  for (const mode of ['selected', 'all']) {
    f.state.comments[1] = comment({ ...f.decision, mode, source: 'triage', full_reason: 'Cannot authorize as bot.' }, 11,
      { user: { login: 'github-actions[bot]' }, performed_via_github_app: { slug: 'github-actions' } });
    assert.equal((await findDecision(f.api, f.context)).valid, false);
    await assert.rejects(authorize(f.api, 42), /invalid-controller-decision/);
  }
});

test('unrelated webhook payloads do not create revocations', async () => {
  const f = await fixture();
  const event = { action: 'deleted', issue: { number: 42, pull_request: {} }, comment: comment(f.decision) };
  for (const [payload, name] of [
    [event, 'pull_request_target'], [{ ...event, action: 'created' }, 'issue_comment'],
    [{ ...event, issue: { number: 43, pull_request: {} } }, 'issue_comment'],
    [{ ...event, issue: { number: 42 } }, 'issue_comment'],
    [{ ...event, comment: { ...event.comment, body: 'Ordinary comment' } }, 'issue_comment'],
  ]) assert.equal(await recordDeletedDecision(f.api, f.context, payload, name), false);
  assert.equal(f.state.calls.some(c => c.method !== 'GET'), false);
});

test('outsider marker deletions cannot force a currently authorized PR back to triage', async () => {
  const f = await fixture(); f.state.comments = [comment(f.decision)];
  const event = { action: 'deleted', issue: { number: 42, pull_request: {} },
    comment: comment({ ...f.decision, mode: 'triage' }, 11, { user: { login: 'visitor' } }) };
  assert.equal(await recordDeletedDecision(f.api, f.context, event, 'issue_comment'), false);
  assert.equal(f.state.calls.some(c => c.method !== 'GET'), false);
  assert.equal((await findDecision(f.api, f.context)).valid, true);
});

test('deletions without verifiable author permission cannot write a blocker', async () => {
  const f = await fixture();
  const event = { action: 'deleted', issue: { number: 42, pull_request: {} }, comment: comment(f.decision) };
  const unavailable = (path, ...args) => {
    if (path.startsWith('/collaborators/')) throw new Error('Permission unavailable');
    return f.api(path, ...args);
  };
  assert.equal(await recordDeletedDecision(unavailable, f.context, event, 'issue_comment'), false);
  assert.equal(f.state.calls.some(c => c.method !== 'GET'), false);
});

test('pair authorization rejects legacy, cross-pair, unused and stale coverage decisions', async () => {
  const f = await fixture();
  const other = { feature: 'editing', interface: 'fullscreen-editor' };
  const accepted = { ...f.decision, scenarios: [pair], evidence: [{ ...f.decision.evidence[0], scenarios: [pair] }] };
  assert.equal(validateDecision(accepted, f.context).valid, true);
  assert.equal(validateDecision({ ...accepted, scenario_coverage_fingerprint: 'old' }, f.context).reason, 'stale-policy-or-catalog');
  assert.equal(validateDecision({ ...accepted, schema_version: 1 }, f.context).reason, 'missing-or-stale-decision');
  assert.equal(validateDecision({ ...accepted, scenarios: [pair, other] }, f.context).reason, 'unused-selected-scenario');
  assert.equal(validateDecision({ ...accepted, evidence: [{ ...accepted.evidence[0], scenarios: [other] }] }, f.context).reason, 'evidence-scenario-not-selected');
  assert.equal(validateDecision({ ...accepted, scenarios: [{ feature: pair.feature, interface: other.interface }] }, f.context).valid, false);
});

test('a newer trusted v1 comment blocks an older approval', async () => {
  const f = await fixture();
  f.state.comments = [comment(f.decision), comment(f.decision, 11, { body: '<!-- pr-test-decision:v1 -->\n```json\n{}\n```' })];
  assert.equal((await findDecision(f.api, f.context)).reason, 'edited-or-malformed-decision');
});

test('a valid pair with only AsyncAPI coverage cannot authorize the Lite PR inventory', async () => {
  const f = await fixture();
  const asyncPair = {feature:'diagram-discovery', interface:'api-dashboard'};
  const decision = {...f.decision, scenarios:[asyncPair], evidence:[{...f.decision.evidence[0], scenarios:[asyncPair]}]};
  assert.equal(validateDecision(decision, f.context).reason, 'scenario-without-e2e-coverage');
});


// A candidate tree that differs from the trusted controller only by `mutate`.
// The controller (this checkout) authorizes; the candidate resolves and plans.
const NEW_SPEC = 'tests/e2e-tests/tests/render/additive-catalog.spec.ts';
const SEQUENCE = 'tests/e2e-tests/tests/render/sequence.spec.ts';
async function authorizeAdditive(filename = NEW_SPEC, { status, candidateMap } = {}) {
  const f = await fixture([{ filename, status: status ?? (filename === NEW_SPEC ? 'added' : 'modified'), sha: 'blob' }]);
  f.state.candidateMap = candidateMap;
  const decision = { ...f.decision, scenarios: [pair], evidence: [{ ...f.decision.evidence[0], scenarios: [pair], reason: 'Adds a rendering test.' }] };
  assert.equal((await publish(f.api, f.context, decision)).executable, true);
  return authorize(f.api, 42);
}
async function runCandidate(mutate, filename, options = {}) {
  const { selection, resolved } = await authorizeAdditive(filename, options);
  const temp = mkdtempSync(join(tmpdir(), 'pr-candidate-additive-'));
  try {
    const root = resolve('.');
    for (const path of ['scripts/test-selection', 'scripts/e2e-select.mjs', 'tests/e2e-tests/config', 'tests/e2e-tests/tests', 'IMPACT-MAP.md']) {
      mkdirSync(join(temp, path, '..'), {recursive:true});
      cpSync(join(root, path), join(temp, path), {recursive:true});
    }
    mutate(temp);
    const script = `
      import { resolveSelection } from './scripts/test-selection/resolve.mjs';
      import { scopedPlan } from './scripts/test-selection/scoped-plan.mjs';
      import { SCENARIO_TESTS, SCENARIO_COVERAGE, API_LANES } from './tests/e2e-tests/config/scenario-coverage.mjs';
      import { createHash } from 'node:crypto';
      let input=''; for await (const chunk of process.stdin) input+=chunk;
      const {selection, resolved}=JSON.parse(input), files=selection.source_paths, head=selection.head_sha, tree=selection.tested_tree;
      const tagged=SCENARIO_TESTS.filter(t=>t.categories.length);
      const specs=tagged.map((t,i)=>({id:'t'+i,file:t.file,line:1,title:t.title,tags:[...t.categories.map(c=>'@test:'+c),...t.variants.map(v=>'@variant:'+v),...t.scenarios.map(p=>'@scenario:'+p.feature+':'+p.interface)],tests:[{projectName:t.file.split('/')[0]}]}));
      specs.push({id:'smoke',file:'fullscreen/example.spec.ts',line:1,title:'example',tags:['@test:sequence','@variant:lite','@smoke'],tests:[{projectName:'fullscreen'}]});
      const discovery={config:{projects:[]},suites:[{title:'tests',specs}]};
      const out={candidateCoverage:createHash('sha256').update(JSON.stringify({ browser: SCENARIO_COVERAGE, api: API_LANES })).digest('hex')};
      try { out.resolved=resolveSelection({selection,files,head,tree}); } catch(e) { out.resolveError=e.message; }
      try {
        const plan=scopedPlan({discover:()=>discovery,selection,resolved,head,tree,policy:selection.policy_version,variant:'lite',scope:'all',shards:1,grep:resolved.grep,sourcePaths:files,selectionScope:'pr',requireAgentDecision:true});
        out.planFiles=[...new Set(plan.tests.map(t=>t.file))];
      } catch(e) { out.error=e.message; }
      process.stdout.write(JSON.stringify(out));
    `;
    // Round-trip the artifacts as CI writes (pretty-printed) and reads them.
    const input = JSON.stringify({ selection: JSON.parse(JSON.stringify(selection, null, 2)), resolved: JSON.parse(JSON.stringify(resolved, null, 2)) });
    return { selection, controller: resolved, ...JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', script], {cwd:temp, input, encoding:'utf8'})) };
  } finally { rmSync(temp, {recursive:true, force:true}); }
}
const addSpec = temp => writeFileSync(join(temp, NEW_SPEC), `import { test } from '@playwright/test';\n\ntest('additive catalog check', { tag: ['@test:embed-deeplink-autoconvert', '@variant:lite', '@feature:rendering', '@interface:inline-viewer', '@scenario:rendering:inline-viewer'] }, async () => {});\n`);
const editFile = (temp, path, from, to) => {
  const file = join(temp, path);
  const original = readFileSync(file, 'utf8'), changed = original.replace(from, to);
  assert.notEqual(changed, original, `${path}: ${from}`);
  writeFileSync(file, changed);
};

test('a selected decision stays valid when the candidate only adds scenario tests', async () => {
  const result = await runCandidate(addSpec);
  assert.equal(result.error, undefined);
  assert.notEqual(result.candidateCoverage, result.selection.scenario_coverage_fingerprint);
  // Dependencies come from the trusted catalog: the new spec's own category
  // (embed-deeplink-autoconvert -> embed-render) does not change the grep.
  assert.equal(result.resolved.grep, result.controller.grep);
  assert.equal(result.resolved.agent_categories.includes('@test:embed-render'), false);
  assert.ok(result.planFiles.includes('render/additive-catalog.spec.ts'), 'new spec runs through the direct-spec floor');
  assert.ok(result.planFiles.includes('render/sequence.spec.ts'), 'trusted paired tests still run');
});

test('a selected decision stays valid when the candidate adds a test to an existing spec', async () => {
  const result = await runCandidate(temp => editFile(temp, SEQUENCE, "test.describe('Sequence Diagram Tests'",
    "test('additive sibling', { tag: ['@test:sequence-render', '@variant:lite', '@feature:rendering', '@interface:inline-viewer', '@scenario:rendering:inline-viewer'] }, async () => {});\n\ntest.describe('Sequence Diagram Tests'"), SEQUENCE);
  assert.equal(result.error, undefined);
  assert.equal(result.resolved.grep, result.controller.grep);
});

test('an unchanged candidate catalog resolves exactly as before', async () => {
  const result = await runCandidate(() => {}, SEQUENCE);
  assert.equal(result.error, undefined);
  assert.equal(result.candidateCoverage, result.selection.scenario_coverage_fingerprint);
  assert.equal(result.resolved.grep, result.controller.grep);
});

test('a selected decision stays valid when the candidate removes, renames or retags a trusted test', async () => {
  // Coverage comes from the trusted catalog; the changed spec runs through the direct-spec floor.
  const cases = {
    rename: temp => editFile(temp, SEQUENCE, "'Sequence Diagram Tests'", "'Sequence Diagram Tests (renamed)'"),
    'scenario retag': temp => editFile(temp, SEQUENCE, "'@scenario:rendering:inline-viewer'", "'@scenario:rendering:inline-viewer', '@scenario:feedback-report:inline-viewer'"),
    'variant retag': temp => editFile(temp, SEQUENCE, "'@variant:diagramly', ", ''),
  };
  for (const [name, mutate] of Object.entries(cases)) {
    const result = await runCandidate(mutate, SEQUENCE);
    assert.equal(result.error, undefined, name);
    assert.notEqual(result.candidateCoverage, result.selection.scenario_coverage_fingerprint, name);
    assert.ok(result.planFiles.includes('render/sequence.spec.ts'), name);
    assert.equal(result.resolved.grep, result.controller.grep, name);
  }
  const removal = await runCandidate(temp => rmSync(join(temp, SEQUENCE)), SEQUENCE, { status: 'removed' });
  assert.equal(removal.error, undefined);
  assert.equal(removal.planFiles.includes('render/sequence.spec.ts'), false);
});

test('a candidate that changes selector configuration plans from the controller resolution', async () => {
  // Selector code and config are validated by their unit tests and the replay check, not by a full run.
  for (const [path, from, to] of [
    ['tests/e2e-tests/config/api-lanes.mjs', "    { feature: 'agent-authorization', interface: 'external-agent' },\n", ''],
    ['tests/e2e-tests/config/categories.mjs', 'Verifies pasting a /d/ deeplink', 'Checks pasting a /d/ deeplink'],
  ]) {
    const result = await runCandidate(temp => editFile(temp, path, from, to), path);
    assert.equal(result.error, undefined, path);
    assert.ok(result.planFiles.includes('fullscreen/example.spec.ts'), `${path}: smoke floor`);
  }
});

// Any line number: IMPACT-MAP anchors move whenever forgeIndex.ts changes.
const F59_EVIDENCE = /(\*\*代码证据\*\*：\[src\/forgeIndex\.ts:\d+\])/;
test('a selected decision stays valid when the candidate map changes only prose and evidence', async () => {
  const result = await runCandidate(temp => {
    editFile(temp, 'IMPACT-MAP.md', F59_EVIDENCE, '$1(placement note)');
    editFile(temp, 'IMPACT-MAP.md', '\n## 阅读方式\n', '\nA reworded paragraph.\n\n## 阅读方式\n');
  }, SEQUENCE);
  assert.equal(result.error, undefined);
  assert.equal(result.selection.product_impact_structure_fingerprint.length, 64);
  assert.equal(result.resolved.grep, result.controller.grep);
});

test('a selected decision is rejected when the candidate map changes a pair mark', async () => {
  const result = await runCandidate(temp => editFile(temp, 'IMPACT-MAP.md', '`admin-demo` G', '`admin-demo` ●'), SEQUENCE);
  assert.match(result.error ?? '', /invalid-agent-decision/);
});

const MAP = readFileSync('IMPACT-MAP.md', 'utf8');
// Sets (or with mark null removes) one pair in every matrix view and in its contract.
function setPair(map, number, iface, mark) {
  let headers = null, cells = 0;
  const lines = map.split('\n').map(line => {
    if (line.startsWith('| Feature |')) { headers = line.split('|').slice(2, -1).map(c => c.trim().split(' • ')[1]); return line; }
    if (!headers || !line.startsWith(`| [F${String(number).padStart(2, '0')} `)) return line;
    const parts = line.split('|'), i = headers.indexOf(iface);
    if (i < 0) return line;
    parts[i + 2] = ` ${mark ?? '·'} `; cells++;
    return parts.join('|');
  });
  assert.equal(cells, 1, `${iface} column`);
  const out = lines.join('\n').replace(new RegExp(`(### F${number} · [^\\n]*\\n[\\s\\S]*?\\*\\*交互面\\*\\*：)([^\\n]+)`), (_, head, relations) => {
    const kept = relations.replace(/。$/, '').split('；').filter(item => !item.startsWith(`\`${iface}\` `));
    return head + [...kept, ...(mark ? [`\`${iface}\` ${mark}`] : [])].join('；') + '。';
  });
  assert.notEqual(out, map);
  return out;
}
const runMap = map => runCandidate(temp => writeFileSync(join(temp, 'IMPACT-MAP.md'), map), 'IMPACT-MAP.md', { candidateMap: map });

test('a candidate map that adds, removes or re-marks a pair keeps the decision and selects that pair', async () => {
  for (const [iface, mark] of [['page-editor', '●'], ['forge-remote-api', null], ['admin-demo', '●']]) {
    const result = await runMap(setPair(MAP, 59, iface, mark));
    const changed = { feature: 'feedback-report', interface: iface };
    assert.equal(result.error, undefined, iface);
    assert.deepEqual(result.selection.product_impact_changed_pairs, [changed], iface);
    assert.ok(result.controller.agent_scenario_tags.includes(`@scenario:feedback-report:${iface}`), iface);
    assert.ok(result.controller.agent_scenario_tags.includes(`@scenario:${pair.feature}:${pair.interface}`), iface);
    assert.equal(result.resolved.grep, result.controller.grep, iface);
  }
});

test('a candidate map with only prose changes selects no extra pair', async () => {
  const result = await runMap(MAP.replace('\n## 阅读方式\n', '\nA reworded paragraph.\n\n## 阅读方式\n'));
  assert.equal(result.error, undefined);
  assert.deepEqual(result.selection.product_impact_changed_pairs, []);
  assert.deepEqual(result.controller.agent_scenario_tags, [`@scenario:${pair.feature}:${pair.interface}`]);
});

test('a candidate whose map differs from the one the controller diffed is blocked', async () => {
  const map = setPair(MAP, 59, 'page-editor', '●');
  const result = await runCandidate(temp => writeFileSync(join(temp, 'IMPACT-MAP.md'), setPair(map, 59, 'admin-demo', '●')), 'IMPACT-MAP.md', { candidateMap: map });
  assert.match(result.error ?? '', /invalid-agent-decision/);
});

test('an unchanged map adds no map fields to the selection', async () => {
  const { selection } = await authorizeAdditive(SEQUENCE);
  for (const key of ['product_impact_changed_pairs', 'trusted_product_impact_structure', 'candidate_product_impact_fingerprint']) assert.equal(key in selection, false, key);
});

test('an embedded trusted catalog must hash to the approved fingerprint', async () => {
  const { selection } = await authorizeAdditive();
  const { trustedScenarioCoverage } = await import('../resolve.mjs');
  assert.ok(trustedScenarioCoverage(selection));
  const forged = structuredClone(selection);
  forged.scenario_coverage_fingerprint = 'f'.repeat(64);
  assert.equal(trustedScenarioCoverage(forged), null);
  forged.trusted_scenario_coverage.browser[0].tests = [];
  assert.equal(trustedScenarioCoverage(forged), null);
  delete forged.trusted_scenario_coverage;
  assert.equal(trustedScenarioCoverage(forged), null);
});


test('removing a triage comment marker leaves a durable blocker before old approval can revive', async () => {
  const f = await fixture();
  const old = comment(f.decision);
  const triage = comment({ ...f.decision, mode: 'triage' }, 11);
  const edited = { ...triage, body: 'Ordinary text', updated_at: '2026-10-27T00:00:01Z' };
  f.state.comments = [old, edited]; f.state.actor = 'github-actions[bot]';
  const event = { action: 'edited', issue: { number: 42, pull_request: {} }, comment: edited, changes: { body: { from: triage.body } } };
  assert.equal(await recordDeletedDecision(f.api, f.context, event, 'issue_comment'), true);
  await assert.rejects(authorize(f.api, 42), /decision-deleted/);
  assert.equal(await recordDeletedDecision(f.api, f.context, event, 'issue_comment'), false);
  f.state.comments.push(comment(f.decision, 21));
  assert.equal((await findDecision(f.api, f.context)).valid, true);
});

test('editing an ordinary comment cannot manufacture a revocation', async () => {
  const f = await fixture();
  const event = { action: 'edited', issue: { number: 42, pull_request: {} }, comment: comment(f.decision), changes: { body: { from: 'Ordinary text' } } };
  assert.equal(await recordDeletedDecision(f.api, f.context, event, 'issue_comment'), false);
  assert.equal(f.state.calls.some(c => c.method !== 'GET'), false);
});


test('deferred synchronization publishes a blocking check before any Draft mutation', async () => {
  const f = await fixture(); f.state.pr.draft = false;
  const result = await syncAndPublish(f.api, f.context, { valid: false, reason: 'missing-collaborator-decision' }, { deferDraft: true, publishCheck: true });
  assert.equal(result.executable, false);
  assert.equal(f.state.pr.draft, false);
  assert.equal(f.state.calls.some(call => call.path === 'graphql'), false);
  assert.equal(f.state.calls.find(call => call.path === '/check-runs').body.conclusion, 'failure');
  const failing = async (path, ...rest) => { if (path === 'graphql') throw new Error('Draft permission denied'); return f.api(path, ...rest); };
  await assert.rejects(draftIfUnresolved(failing, 42), /Draft permission denied/);
  assert.equal(f.state.calls.filter(call => call.path === '/check-runs').length, 1);
  assert.equal(f.state.calls.find(call => call.path === '/check-runs').body.conclusion, 'failure');
});

test('Draft job rechecks current decision and only converts unresolved Ready PRs', async () => {
  const f = await fixture();
  assert.equal((await draftIfUnresolved(f.api, 42)).reason, 'already-draft');
  f.state.pr.draft = false;
  f.state.comments = [comment(f.decision)];
  assert.equal((await draftIfUnresolved(f.api, 42)).reason, 'decision-approved');
  assert.equal(f.state.pr.draft, false);
  f.state.comments = [];
  assert.equal((await draftIfUnresolved(f.api, 42)).converted, true);
  assert.equal(f.state.pr.draft, true);
});

test('Draft job skips when an approval appears during its recheck', async () => {
  const f = await fixture(); f.state.pr.draft = false;
  let reads = 0;
  const api = async (path, ...rest) => {
    if (path.startsWith('/issues/42/comments') && ++reads === 2) f.state.comments = [comment(f.decision)];
    return f.api(path, ...rest);
  };
  assert.equal((await draftIfUnresolved(api, 42)).reason, 'decision-approved');
  assert.equal(f.state.pr.draft, false);
});

test('a failed check publication prevents deferred synchronization from succeeding', async () => {
  const f = await fixture(); f.state.pr.draft = false;
  const api = async (path, ...rest) => {
    if (path === '/check-runs') throw new Error('check publication failed');
    return f.api(path, ...rest);
  };
  await assert.rejects(syncAndPublish(api, f.context, { valid: false, reason: 'missing-collaborator-decision' }, { deferDraft: true, publishCheck: true }), /check publication failed/);
  assert.equal(f.state.pr.draft, false);
  assert.equal(f.state.calls.some(call => call.path === 'graphql'), false);
});

test('actual target tip invalidates an old approval and rejects an old merge even with a fresh decision', async () => {
  const f = await fixture();
  const target = 'e'.repeat(40);
  f.state.targetSha = target; // GitHub's PR base.sha remains the old BASE snapshot.
  f.state.comments = [comment(f.decision)];
  const context = await readContext(f.api, 42);
  assert.equal(context.pr.base.sha, target);
  await assert.rejects(authorize(f.api, 42), /missing-or-stale-decision/);
  const fresh = { ...f.decision, base_sha: target, diff_fingerprint: context.diff_fingerprint };
  f.state.comments = [comment(fresh, 11)];
  await assert.rejects(authorize(f.api, 42), /stale or unrelated candidate/);
  f.state.commit.parents = [{ sha: target }, { sha: HEAD }];
  const authorized = await authorize(f.api, 42);
  assert.equal(authorized.selection.base_sha, target);
  assert.equal(authorized.candidate, MERGE);
});

// The final check binds the PR head. A target that moved during the job only
// fails it when the new commits touch a PR file (docs/ops/pr-decision-staleness.md, option E).
function targetMovesDuringAuthorization(f) {
  return async (path, ...rest) => {
    const response = await f.api(path, ...rest);
    if (path.startsWith('/git/commits/')) f.state.targetSha = 'e'.repeat(40);
    return response;
  };
}

test('a target commit during authorization that touches no PR file keeps the authorization', async () => {
  const f = await fixture(); f.state.comments = [comment(f.decision)];
  f.state.compare = { [`${BASE}...${'e'.repeat(40)}`]: { status: 'ahead', merge_base_commit: { sha: BASE }, files: [{ filename: 'src/unrelated.ts' }] } };
  const authorized = await authorize(targetMovesDuringAuthorization(f), 42);
  assert.equal(authorized.candidate, MERGE);
  assert.equal(authorized.selection.base_sha, BASE, 'records the base that was tested');
});

test('a target commit during authorization that touches a PR file still fails closed', async () => {
  for (const compare of [
    { [`${BASE}...${'e'.repeat(40)}`]: { status: 'ahead', merge_base_commit: { sha: BASE }, files: [{ filename: 'docs/guide.md' }] } },
    {}, // compare unavailable: unclear means stale
  ]) {
    const f = await fixture(); f.state.comments = [comment(f.decision)]; f.state.compare = compare;
    await assert.rejects(authorize(targetMovesDuringAuthorization(f), 42), /PR advanced during authorization/);
  }
});

test('target branch lookup failures and non-commit refs fail closed', async () => {
  const f = await fixture(); f.state.comments = [comment(f.decision)];
  const fail = async (path, ...rest) => {
    if (path.startsWith('/git/ref/heads/')) throw new Error('target ref unavailable');
    return f.api(path, ...rest);
  };
  await assert.rejects(readContext(fail, 42), /target ref unavailable/);
  await assert.rejects(authorize(fail, 42), /target ref unavailable/);
  const nonCommit = async (path, ...rest) => path.startsWith('/git/ref/heads/') ? { object: { type: 'tag', sha: BASE } } : f.api(path, ...rest);
  await assert.rejects(readContext(nonCommit, 42), /target branch tip is invalid/);
});

test('target ref names with slash are encoded for lookup', async () => {
  const f = await fixture(); f.state.pr.base.ref = 'release/stable';
  const api = async (path, ...rest) => path === '/git/ref/heads/release%2Fstable' ? { object: { type: 'commit', sha: BASE } } : f.api(path, ...rest);
  assert.equal((await readContext(api, 42)).pr.base.sha, BASE);
});

test('synchronization and publication reject a target that moved after inspection', async () => {
  const f = await fixture();
  f.state.targetSha = 'e'.repeat(40);
  await assert.rejects(synchronize(f.api, f.context, { valid: false, reason: 'triage-requested' }), /PR changed before synchronization/);
  await assert.rejects(publish(f.api, f.context, f.decision), /PR changed before publication/);
  assert.equal(f.state.comments.length, 0);
});

// --- A decision survives target-branch commits that do not touch the PR's files ---
const TIP = 'e'.repeat(40), MID = '9'.repeat(40);
const ahead = (from, files = [{ filename: 'src/unrelated.ts' }]) => ({ status: 'ahead', ahead_by: 2, merge_base_commit: { sha: from }, files });
async function movedBase(compare) {
  const f = await fixture();
  f.state.targetSha = TIP; f.state.compare = compare; f.state.comments = [comment(f.decision)];
  return f;
}

test('a selected decision carries over target commits that touch none of the PR files', async () => {
  const f = await movedBase({ [`${BASE}...${TIP}`]: ahead(BASE) });
  const found = await findDecision(f.api, await readContext(f.api, 42));
  assert.equal(found.valid, true);
  // The merge GitHub built on the decision's base is still an accepted candidate.
  const authorized = await authorize(f.api, 42);
  assert.equal(authorized.candidate, MERGE);
  assert.equal(authorized.selection.base_sha, BASE, 'records the base that was tested, not the moving tip');
});

test('a merge candidate built on any carried-over target commit is accepted', async () => {
  const f = await movedBase({ [`${BASE}...${TIP}`]: ahead(BASE), [`${MID}...${TIP}`]: ahead(MID) });
  f.state.commit.parents = [{ sha: MID }, { sha: HEAD }];
  assert.equal((await authorize(f.api, 42)).selection.base_sha, MID);
  // A decision published at the tip also accepts the older merge.
  f.state.comments = [comment({ ...f.decision, base_sha: TIP }, 11)];
  assert.equal((await authorize(f.api, 42)).selection.base_sha, MID);
});

test('target commits that touch a PR file, by name or by rename source, make the decision stale', async () => {
  for (const files of [[{ filename: 'docs/guide.md' }], [{ filename: 'docs/moved.md', previous_filename: 'docs/guide.md' }]]) {
    const f = await movedBase({ [`${BASE}...${TIP}`]: ahead(BASE, files) });
    await assert.rejects(authorize(f.api, 42), /missing-or-stale-decision/);
  }
});

test('base carry-over fails closed', async () => {
  const many = Array.from({ length: 300 }, (_, i) => ({ filename: `src/f${i}.ts` }));
  for (const [name, response] of [
    ['diverged history', { ...ahead(BASE), status: 'diverged' }],
    ['decision base ahead of the target', { ...ahead(BASE), status: 'behind' }],
    ['different merge base', ahead(MID)],
    ['truncated file list', ahead(BASE, many)],
    ['missing file list', { ...ahead(BASE), files: undefined }],
    ['invalid file entry', ahead(BASE, [{}])],
  ]) {
    const f = await movedBase({ [`${BASE}...${TIP}`]: response });
    await assert.rejects(authorize(f.api, 42), /missing-or-stale-decision/, name);
  }
  const unavailable = await movedBase({});
  await assert.rejects(authorize(unavailable.api, 42), /missing-or-stale-decision/);
});

test('a full approval never carries over a moved base', async () => {
  const f = await movedBase({ [`${BASE}...${TIP}`]: ahead(BASE) });
  f.state.comments = [comment({ ...f.decision, mode: 'all', source: 'triage', full_reason: 'Shared runtime change.' })];
  await assert.rejects(authorize(f.api, 42), /missing-or-stale-decision/);
});

test('carry-over never changes the head, diff or candidate-head binding', async () => {
  const f = await movedBase({ [`${BASE}...${TIP}`]: ahead(BASE) });
  f.state.commit.parents = [{ sha: BASE }, { sha: MID }];
  await assert.rejects(authorize(f.api, 42), /stale or unrelated candidate/);
  f.state.commit.parents = [{ sha: BASE }, { sha: HEAD }];
  f.state.comments = [comment({ ...f.decision, head_sha: MID })];
  await assert.rejects(authorize(f.api, 42), /missing-or-stale-decision/);
  f.state.comments = [comment({ ...f.decision, diff_fingerprint: 'other' })];
  await assert.rejects(authorize(f.api, 42), /changed-diff/);
});

// Phase 2c of docs/ops/ci-api-budget.md: the target-branch tip and the identity
// re-reads come from `git ls-remote` (measured 2026-12-09, probe run 48235459644:
// 200 ls-remote calls left rate_limit.used within background noise). REST stays
// for the first PR read (state, changed_files, draft, base.ref).
const withLsRemote = (f, override = {}) => {
  const api = (...a) => f.api(...a);
  api.lsRemote = async refs => {
    f.state.git = [...(f.state.git ?? []), refs];
    const known = { 'refs/pull/42/head': f.state.pr.head.sha, 'refs/heads/main': f.state.targetSha ?? BASE, ...override };
    return new Map(refs.filter(ref => known[ref]).map(ref => [ref, known[ref]]));
  };
  return api;
};
const routes = f => f.state.calls.map(call => `${call.method} ${call.path.split('?')[0]}`);

test('check makes 5 REST calls with git ls-remote, 10 without', async () => {
  const f = await fixture(); f.state.comments = [comment(f.decision)];
  f.state.calls = [];
  await authorize(f.api, 42, { candidate: MERGE });
  assert.equal(f.state.calls.length, 10);
  f.state.calls = [];
  await authorize(withLsRemote(f), 42, { candidate: MERGE });
  assert.deepEqual(routes(f), ['GET /pulls/42', 'GET /pulls/42/files', 'GET /issues/42/comments', 'GET /collaborators/maintainer/permission', `GET /git/commits/${MERGE}`]);
  assert.deepEqual(f.state.git, [['refs/heads/main'], ['refs/pull/42/head', 'refs/heads/main'], ['refs/pull/42/head', 'refs/heads/main']]);
});

test('sync saves 4 REST calls with git ls-remote and reads no git refs over REST', async () => {
  const run = async api => {
    const f = await fixture(); f.state.comments = [comment(f.decision)]; f.state.calls = [];
    const a = api(f);
    const context = await readContext(a, 42);
    await syncAndPublish(a, context, await findDecision(a, context), { deferDraft: true, publishCheck: true });
    return f;
  };
  const before = await run(f => f.api), after = await run(f => withLsRemote(f));
  assert.equal(before.state.calls.length - after.state.calls.length, 4);
  // 10 here includes one label creation: the fixture repository has no labels yet.
  assert.ok(after.state.calls.length <= 10, `sync used ${after.state.calls.length}`);
  assert.equal(after.state.calls.some(call => call.path.startsWith('/git/ref/')), false);
});

test('identity from git ls-remote still blocks a moved head, a moved target and a missing ref', async () => {
  const f = await fixture(); f.state.comments = [comment(f.decision)];
  await assert.rejects(authorize(withLsRemote(f, { 'refs/pull/42/head': 'e'.repeat(40) }), 42, { candidate: MERGE }), /PR changed during discovery/);
  let reads = 0;
  const moving = withLsRemote(f);
  const lsRemote = moving.lsRemote;
  moving.lsRemote = async refs => { const m = await lsRemote(refs); if (++reads === 3) m.set('refs/heads/main', 'e'.repeat(40)); return m; };
  await assert.rejects(authorize(moving, 42, { candidate: MERGE }), /PR advanced during authorization/);
  const missing = withLsRemote(f); missing.lsRemote = async () => new Map();
  await assert.rejects(readContext(missing, 42), /target branch tip is invalid/);
});

test('identity from git ls-remote: a target moved by commits that touch no PR file keeps the authorization', async () => {
  const f = await fixture(); f.state.comments = [comment(f.decision)];
  f.state.compare = { [`${BASE}...${'e'.repeat(40)}`]: { status: 'ahead', merge_base_commit: { sha: BASE }, files: [{ filename: 'src/unrelated.ts' }] } };
  let reads = 0;
  const moving = withLsRemote(f);
  const lsRemote = moving.lsRemote;
  moving.lsRemote = async refs => { const m = await lsRemote(refs); if (++reads === 3) m.set('refs/heads/main', 'e'.repeat(40)); return m; };
  const authorized = await authorize(moving, 42, { candidate: MERGE });
  assert.equal(authorized.selection.base_sha, BASE);
});

test('githubApi().lsRemote authenticates with GH_TOKEN through env, never argv', async () => {
  // The probe measured authenticated ls-remote (run 48235459644); pr-test-decision.yml
  // checks out with persist-credentials: false, so the token must come from the env.
  const { githubApi } = await import('../pr-decision.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'fake-git-'));
  writeFileSync(join(dir, 'git'), `#!/bin/sh\nprintf '%s\\n' "$*" > "${dir}/argv"\nprintf '%s' "$GIT_CONFIG_KEY_1=$GIT_CONFIG_VALUE_1" > "${dir}/config"\nprintf '${'a'.repeat(40)}\\trefs/heads/main\\n'\n`, { mode: 0o755 });
  const saved = { PATH: process.env.PATH, GH_TOKEN: process.env.GH_TOKEN, GITHUB_SERVER_URL: process.env.GITHUB_SERVER_URL };
  try {
    process.env.PATH = `${dir}:${saved.PATH}`; process.env.GH_TOKEN = 'secret-token'; delete process.env.GITHUB_SERVER_URL;
    const refs = await githubApi('example/repo').lsRemote(['refs/heads/main']);
    assert.equal(refs.get('refs/heads/main'), 'a'.repeat(40));
    assert.equal(readFileSync(join(dir, 'argv'), 'utf8').trim(), 'ls-remote https://github.com/example/repo.git refs/heads/main');
    assert.equal(readFileSync(join(dir, 'config'), 'utf8'), `http.https://github.com/.extraheader=AUTHORIZATION: basic ${Buffer.from('x-access-token:secret-token').toString('base64')}`);
    delete process.env.GH_TOKEN;
    await githubApi('example/repo').lsRemote(['refs/heads/main']);
    assert.equal(readFileSync(join(dir, 'config'), 'utf8'), '=', 'no token, no credential');
  } finally {
    for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
    rmSync(dir, { recursive: true, force: true });
  }
});

// Regression, 2026-12-09 (runs 48275966879, 48277051708): actions/checkout leaves its own
// http.<server>/.extraheader in the repository config. Adding a second one made GitHub
// answer 400 "Duplicate header: Authorization" and broke every PR E2E. Real git, real HTTP.
test('githubApi().lsRemote sends one Authorization header inside a checkout, with one in global config too', async () => {
  const { spawn } = await import('node:child_process');
  const { once } = await import('node:events');
  const { githubApi } = await import('../pr-decision.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'ls-remote-auth-'));
  const log = join(dir, 'requests.jsonl');
  const server = spawn(process.execPath, ['-e', `
    const http = require('node:http'), fs = require('node:fs');
    const s = http.createServer((req, res) => {
      const auth = [];
      for (let i = 0; i < req.rawHeaders.length; i += 2) if (/^authorization$/i.test(req.rawHeaders[i])) auth.push(req.rawHeaders[i + 1]);
      fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(auth) + '\\n');
      res.statusCode = auth.length > 1 ? 400 : 404; res.end();
    });
    s.listen(0, '127.0.0.1', () => console.log(s.address().port));`], { stdio: ['ignore', 'pipe', 'inherit'] });
  const [chunk] = await once(server.stdout, 'data');
  const server_url = `http://127.0.0.1:${String(chunk).trim()}`;
  const repo = join(dir, 'checkout');
  mkdirSync(repo);
  execFileSync('git', ['init', '-q', repo]);
  execFileSync('git', ['-C', repo, 'config', '--local', `http.${server_url}/.extraheader`, 'AUTHORIZATION: basic from-checkout']);
  const globalConfig = join(dir, 'gitconfig');
  writeFileSync(globalConfig, `[http "${server_url}/"]\n\textraheader = AUTHORIZATION: basic from-global\n`);
  const saved = { cwd: process.cwd(), GH_TOKEN: process.env.GH_TOKEN, GITHUB_SERVER_URL: process.env.GITHUB_SERVER_URL, GIT_CONFIG_GLOBAL: process.env.GIT_CONFIG_GLOBAL };
  try {
    process.chdir(repo); process.env.GH_TOKEN = 'secret-token'; process.env.GITHUB_SERVER_URL = server_url; process.env.GIT_CONFIG_GLOBAL = globalConfig;
    await assert.rejects(githubApi('example/repo').lsRemote(['refs/heads/main']));
    const requests = readFileSync(log, 'utf8').trim().split('\n').map(line => JSON.parse(line));
    assert.ok(requests.length >= 1);
    const ours = `basic ${Buffer.from('x-access-token:secret-token').toString('base64')}`;
    for (const auth of requests) assert.deepEqual(auth, [ours]);
  } finally {
    process.chdir(saved.cwd);
    for (const k of ['GH_TOKEN', 'GITHUB_SERVER_URL', 'GIT_CONFIG_GLOBAL']) if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k];
    server.kill();
    rmSync(dir, { recursive: true, force: true });
  }
});

// --- Per-pair catalog carry (docs/ops/pr-decision-staleness.md, option C) ---
const { currentCatalogPreimage } = await import('../catalog-carry.mjs');
const { createHash: hashOf } = await import('node:crypto');
const P = { feature: 'rendering', interface: 'inline-viewer' };
async function catalogMoved({ touch, scenarios = [], loader, files, editMap = text => text }) {
  const f = await fixture(files);
  f.state.targetSha = TIP;
  f.state.compare = { [`${BASE}...${TIP}`]: ahead(BASE) };
  const old = structuredClone(currentCatalogPreimage());
  for (const entry of old.coverage.browser) entry.tests = entry.tests.map(t => t.scenarios.some(s => `${s.feature}:${s.interface}` === touch) ? { ...t, title: `${t.title} (older)` } : t);
  old.impact_map = editMap(old.impact_map);
  const decision = { ...f.decision, scenarios, evidence: [{ ...f.decision.evidence[0], scenarios }],
    scenario_coverage_fingerprint: hashOf('sha256').update(JSON.stringify(old.coverage)).digest('hex'),
    product_impact_fingerprint: hashOf('sha256').update(old.impact_map).digest('hex') };
  f.state.comments = [comment(decision)];
  const api = (...a) => f.api(...a);
  if (loader !== null) api.catalogAt = loader ?? (async sha => { assert.equal(sha, BASE); f.state.loaded = (f.state.loaded ?? 0) + 1; return old; });
  return { f, api };
}

test('a catalog change on main that touches none of the selected pairs keeps the decision', async () => {
  const { f, api } = await catalogMoved({ touch: 'connect-mcp:connect-mcp-dialog', scenarios: [P] });
  const found = await findDecision(api, await readContext(api, 42));
  assert.equal(found.valid, true);
  assert.equal(found.catalog_carried, true);
  assert.equal((await authorize(api, 42)).candidate, MERGE);
  assert.ok(f.state.loaded >= 1);
});

test('a catalog change on main that touches a selected pair is still stale', async () => {
  const { api } = await catalogMoved({ touch: 'rendering:inline-viewer', scenarios: [P] });
  assert.equal((await findDecision(api, await readContext(api, 42))).reason, 'stale-policy-or-catalog');
  await assert.rejects(authorize(api, 42), /stale-policy-or-catalog/);
});

test('catalog carry fails closed: no loader, a loader error, or a base that did not move', async () => {
  const touch = 'connect-mcp:connect-mcp-dialog';
  for (const loader of [null, async () => { throw new Error('fetch failed'); }, async () => ({})]) {
    const { api } = await catalogMoved({ touch, scenarios: [P], loader });
    assert.equal((await findDecision(api, await readContext(api, 42))).reason, 'stale-policy-or-catalog');
  }
  const { f, api } = await catalogMoved({ touch, scenarios: [P] });
  f.state.targetSha = undefined; // same base as the decision: a catalog difference there is never carried
  assert.equal((await findDecision(api, await readContext(api, 42))).reason, 'stale-policy-or-catalog');
  assert.equal(f.state.loaded, undefined);
});

test('a map change on main that newly names a PR file is stale, under any feature', async () => {
  const anchor = '[src/forgeIndex.ts:912](src/forgeIndex.ts#L912)；';
  const files = [{ filename: 'src/forgeIndex.ts', status: 'modified', sha: 'blob' }];
  const editMap = text => text.replace(anchor, '');
  const named = await catalogMoved({ touch: 'connect-mcp:connect-mcp-dialog', scenarios: [P], files, editMap });
  assert.equal((await findDecision(named.api, await readContext(named.api, 42))).reason, 'stale-policy-or-catalog');
  // The same map change carries for a PR whose files the map does not newly name.
  const other = await catalogMoved({ touch: 'connect-mcp:connect-mcp-dialog', scenarios: [P], editMap });
  assert.equal((await findDecision(other.api, await readContext(other.api, 42))).catalog_carried, true);
});

test('a carried catalog never hides a later failure: the decision stays stale-policy-or-catalog', async () => {
  const { f, api } = await catalogMoved({ touch: 'connect-mcp:connect-mcp-dialog', scenarios: [P] });
  f.state.comments = [comment({ ...JSON.parse(f.state.comments[0].body.split('```json\n')[1].split('\n```')[0]), diff_fingerprint: 'another diff' })];
  const found = await findDecision(api, await readContext(api, 42));
  assert.equal(found.reason, 'stale-policy-or-catalog');
  assert.equal('catalog_carried' in found, false);
});
