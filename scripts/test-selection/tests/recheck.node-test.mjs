import { test } from 'node:test';
import assert from 'node:assert/strict';
import { recheckLight, MARKER } from '../pr-decision.mjs';

// GitHub API budget (docs/ops/ci-api-budget.md, phase 2a): each E2E plan and shard
// job re-checked the decision with the full 10-call `check`. The parent job keeps
// that full check; plan and shard jobs ask only "is it still current?":
// the decision comment unchanged, no newer trusted decision, the PR head unchanged.
const head = 'a'.repeat(40), base = 'b'.repeat(40), candidate = 'c'.repeat(40);
const decision = { id: 500, body: `${MARKER}\n\`\`\`json\n{}\n\`\`\``, created_at: '2026-12-09T05:00:00Z', updated_at: '2026-12-09T05:00:00Z', user: { login: 'dev' }, author_association: 'COLLABORATOR' };
function fakes({ comment = decision, later = [], prHead = head, parents = [base, head] } = {}) {
  const calls = [];
  const api = async path => {
    calls.push(path);
    if (path === `/issues/comments/${decision.id}`) { if (!comment) throw new Error('HTTP 404'); return comment; }
    if (path.startsWith('/issues/7/comments?since=')) return [comment, ...later].filter(Boolean);
    throw new Error(`unexpected ${path}`);
  };
  const git = args => {
    if (args[0] === 'cat-file') return `tree ${'d'.repeat(40)}\n${parents.map(p => `parent ${p}`).join('\n')}\nauthor x\n\nmsg\n`;
    if (args[0] === 'ls-remote') return `${prHead}\trefs/pull/7/head\n`;
    throw new Error(`unexpected git ${args}`);
  };
  return { api, git, calls };
}
const run = (f, extra = {}) => recheckLight(f.api, 7, { candidate, decisionId: String(decision.id), git: f.git, ...extra });

test('a current decision passes with at most 2 GitHub API calls', async () => {
  const f = fakes();
  assert.deepEqual(await run(f), { current: true, head, decision_id: '500' });
  assert.ok(f.calls.length <= 2, `${f.calls}`);
});
test('a newer decision from a collaborator or the controller supersedes it', async () => {
  for (const association of ['OWNER', 'MEMBER', 'COLLABORATOR']) {
    const f = fakes({ later: [{ id: 600, body: `${MARKER}\n...`, created_at: '2026-12-09T05:10:00Z', updated_at: '2026-12-09T05:10:00Z', author_association: association, user: { login: 'x' } }] });
    await assert.rejects(run(f), /superseded/);
  }
  const bot = fakes({ later: [{ id: 601, body: '<!-- pr-test-decision:v2 -->\nrevoked', created_at: '2026-12-09T05:10:00Z', updated_at: '2026-12-09T05:10:00Z', author_association: 'NONE', user: { login: 'github-actions[bot]' }, performed_via_github_app: { slug: 'github-actions' } }] });
  await assert.rejects(run(bot), /superseded/);
});
test('a decision-looking comment from someone without write access is ignored, as in the full check', async () => {
  const f = fakes({ later: [{ id: 700, body: `${MARKER}\n...`, created_at: '2026-12-09T05:10:00Z', updated_at: '2026-12-09T05:10:00Z', author_association: 'NONE', user: { login: 'stranger' } }] });
  assert.equal((await run(f)).current, true);
});
test('an edited or deleted decision, a moved head, or a candidate of another head blocks', async () => {
  await assert.rejects(run(fakes({ comment: { ...decision, updated_at: '2026-12-09T05:01:00Z' } })), /edited/);
  await assert.rejects(run(fakes({ comment: null })), /unavailable/);
  await assert.rejects(run(fakes({ prHead: 'e'.repeat(40) })), /head moved/);
  await assert.rejects(run(fakes({ parents: [base, 'f'.repeat(40)] })), /head moved/);
  await assert.rejects(recheckLight(fakes().api, 7, { candidate: 'nope', decisionId: '500', git: fakes().git }), /invalid/);
});
test('a candidate that is the PR head itself (no merge commit) is accepted', async () => {
  const f = fakes({ parents: [base] });
  assert.equal((await recheckLight(f.api, 7, { candidate: head, decisionId: '500', git: f.git })).current, true);
});
