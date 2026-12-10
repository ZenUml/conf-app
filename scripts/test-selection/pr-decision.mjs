#!/usr/bin/env node
import process from 'node:process';
// PR test decisions are written by repository collaborators, not inferred from labels.
import { execFileSync } from 'node:child_process';
import { existsSync, realpathSync, readFileSync, writeFileSync, appendFileSync, mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { CATEGORIES, CATEGORY_VERSION } from '../../tests/e2e-tests/config/categories.mjs';
import { EXECUTION_SELECTOR_CATALOG_VERSION } from '../../tests/e2e-tests/config/impact-map.mjs';
import { POLICY_VERSION, EXECUTION_SELECTOR_CATALOG_FINGERPRINT } from './classify.mjs';
import { selectAgentFloor } from '../e2e-select.mjs';
import { resolveSelection } from './resolve.mjs';
import { catalogCarries, currentCatalogPreimage } from './catalog-carry.mjs';
import { SCENARIO_COVERAGE, SCENARIO_COVERAGE_FINGERPRINT, API_LANES, hasPrCoverage } from '../../tests/e2e-tests/config/scenario-coverage.mjs';
import { FEATURES, INTERFACES, SCENARIOS, scenarioKey, validScenarios, parseProductImpact, changedProductImpactPairs, PRODUCT_IMPACT_FINGERPRINT, PRODUCT_IMPACT_STRUCTURE, PRODUCT_IMPACT_STRUCTURE_FINGERPRINT } from '../../tests/e2e-tests/config/product-impact.mjs';

export const MARKER = '<!-- pr-test-decision:v2 -->';
const MARKER_PREFIX = '<!-- pr-test-decision:';
const sha = value => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value);
const text = value => typeof value === 'string' && value.trim().length > 0 && value.length <= 20000;
const categoryIds = new Set(CATEGORIES.map(c => c.id));
const identity = pr => ({ pr_number: pr.number, head_sha: pr.head.sha, base_sha: pr.base.sha });
const sameIdentity = (a, b) => a.pr_number === b.pr_number && a.head_sha === b.head_sha && a.base_sha === b.base_sha;
export const catalog = {
  category_version: CATEGORY_VERSION,
  category_catalog_fingerprint: createHash('sha256').update(JSON.stringify(CATEGORIES)).digest('hex'),
  product_impact_fingerprint: PRODUCT_IMPACT_FINGERPRINT,
  scenario_coverage_fingerprint: SCENARIO_COVERAGE_FINGERPRINT,
  policy_version: POLICY_VERSION,
  selector_catalog_version: EXECUTION_SELECTOR_CATALOG_VERSION,
  selector_catalog_fingerprint: EXECUTION_SELECTOR_CATALOG_FINGERPRINT,
};

export function githubApi(repo) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error('Invalid repository');
  const call = async (path, method = 'GET', body) => {
    const args = ['api', path.startsWith('/') ? `repos/${repo}${path}` : path, '--method', method];
    if (body !== undefined) args.push('--input', '-');
    const output = execFileSync('gh', args, { encoding: 'utf8', input: body === undefined ? undefined : JSON.stringify(body), timeout: 30000, maxBuffer: 32 * 1024 * 1024 });
    return output.trim() ? JSON.parse(output) : null;
  };
  // Git transport does not count against the REST rate limit (docs/ops/ci-api-budget.md,
  // phase 2c, probe run 48235459644, which measured authenticated calls). The token goes
  // in an extra header through GIT_CONFIG_* env, as actions/checkout does, never in argv.
  // actions/checkout leaves its own extraheader in the repository config; two headers make
  // GitHub answer 400 "Duplicate header: Authorization" (runs 48275966879, 48277051708).
  // So git runs outside any repository, and an empty value first resets any header from
  // global or system config; ours is then the only one.
  call.lsRemote = async refs => {
    const server = process.env.GITHUB_SERVER_URL || 'https://github.com';
    const token = process.env.GH_TOKEN;
    const key = `http.${server}/.extraheader`;
    const auth = token ? { GIT_CONFIG_COUNT: '2', GIT_CONFIG_KEY_0: key, GIT_CONFIG_VALUE_0: '', GIT_CONFIG_KEY_1: key,
      GIT_CONFIG_VALUE_1: `AUTHORIZATION: basic ${Buffer.from(`x-access-token:${token}`).toString('base64')}` } : {};
    const output = execFileSync('git', ['ls-remote', `${server}/${repo}.git`, ...refs], { cwd: tmpdir(), encoding: 'utf8', timeout: 30000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', ...auth } });
    return new Map(output.split('\n').filter(Boolean).map(line => line.split('\t').reverse()));
  };
  // The catalog preimage at an older main commit, for per-pair catalog carry
  // (catalog-carry.mjs). One depth-1 git fetch into a temporary repository
  // (about 11 s, 59 MB on 2026-12-10), the same token header as lsRemote, and
  // the old catalog modules run in their own process. Any failure throws, and
  // the caller treats the decision as stale.
  // Cached per commit: one run can look up the same decision several times.
  const catalogs = new Map();
  call.catalogAt = commit => {
    if (!catalogs.has(commit)) catalogs.set(commit, loadCatalog(commit));
    return catalogs.get(commit);
  };
  const loadCatalog = async commit => {
    if (!sha(commit)) throw new Error('Invalid commit');
    const server = process.env.GITHUB_SERVER_URL || 'https://github.com';
    const token = process.env.GH_TOKEN;
    const key = `http.${server}/.extraheader`;
    const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', ...(token ? { GIT_CONFIG_COUNT: '2', GIT_CONFIG_KEY_0: key, GIT_CONFIG_VALUE_0: '', GIT_CONFIG_KEY_1: key,
      GIT_CONFIG_VALUE_1: `AUTHORIZATION: basic ${Buffer.from(`x-access-token:${token}`).toString('base64')}` } : {}) };
    const dir = mkdtempSync(join(tmpdir(), 'catalog-'));
    try {
      const git = (...args) => execFileSync('git', args, { cwd: dir, env, timeout: 120000, maxBuffer: 256 * 1024 * 1024 });
      git('init', '-q', '--bare', 'repo.git');
      execFileSync('git', ['fetch', '-q', '--depth=1', '--no-tags', `${server}/${repo}.git`, commit], { cwd: join(dir, 'repo.git'), env, timeout: 120000 });
      const tar = execFileSync('git', ['archive', commit, 'tests/e2e-tests/config', 'tests/e2e-tests/tests', 'IMPACT-MAP.md'], { cwd: join(dir, 'repo.git'), env, timeout: 60000, maxBuffer: 256 * 1024 * 1024 });
      mkdirSync(join(dir, 'tree'));
      execFileSync('tar', ['-x', '-C', join(dir, 'tree')], { input: tar, timeout: 60000 });
      const script = fileURLToPath(new URL('./catalog-carry.mjs', import.meta.url));
      return JSON.parse(execFileSync(process.execPath, [script, 'preimage', join(dir, 'tree')], { cwd: dir, encoding: 'utf8', timeout: 60000, maxBuffer: 64 * 1024 * 1024 }));
    } finally { rmSync(dir, { recursive: true, force: true }); }
  };
  return call;
}

const PERMISSION_ROUTE = /^\/collaborators\/([^/?]+)\/permission$/;

/**
 * Wraps a githubApi for the local publishing commands (`publish`,
 * request-pr-e2e.mjs) only; CI's check/sync/draft use the plain api and keep
 * failing closed. Some API proxies, such as the Claude Code cloud container's,
 * refuse the collaborator-permission path. When that lookup fails and the login
 * is the authenticated user, GitHub's own `permissions` for that user on the
 * repository answer it instead. Any other login's failure is rethrown, so the
 * caller can never vouch for someone else's decision.
 */
export function withOwnPermissionFallback(api, repo) {
  let self;
  const wrapped = async (path, ...rest) => {
    const match = PERMISSION_ROUTE.exec(path);
    if (!match) return api(path, ...rest);
    try {
      return await api(path, ...rest);
    } catch (error) {
      try { self ??= (await api('user'))?.login; } catch { throw error; }
      if (!self || self !== decodeURIComponent(match[1])) throw error;
      const p = (await api(`repos/${repo}`))?.permissions;
      if (!p) throw error;
      const permission = p.admin ? 'admin' : p.maintain ? 'maintain' : p.push ? 'write' : p.triage ? 'triage' : p.pull ? 'read' : 'none';
      return { permission };
    }
  };
  // Local commands judge a catalog carry the same way CI does.
  if (api.catalogAt) wrapped.catalogAt = api.catalogAt;
  return wrapped;
}

async function paginate(api, path) {
  const rows = [];
  for (let page = 1; page <= 100; page++) {
    const batch = await api(`${path}${path.includes('?') ? '&' : '?'}per_page=100&page=${page}`);
    if (!Array.isArray(batch)) throw new Error('Invalid GitHub page');
    rows.push(...batch);
    if (batch.length < 100) return rows;
  }
  throw new Error('Incomplete GitHub pagination');
}

// The PR API's base.sha can lag the target branch. Decisions bind to the
// current target ref, and inability to resolve it must never authorize E2E.
const validRef = ref => typeof ref === 'string' && ref && ref.length <= 1024 && !/[\r\n\0]/.test(ref);

async function targetTip(api, ref) {
  if (api.lsRemote) {
    const tip = (await api.lsRemote([`refs/heads/${ref}`])).get(`refs/heads/${ref}`);
    if (!sha(tip)) throw new Error('PR target branch tip is invalid');
    return tip;
  }
  const target = await api(`/git/ref/heads/${encodeURIComponent(ref)}`);
  if (target?.object?.type !== 'commit' || !sha(target.object.sha)) throw new Error('PR target branch tip is invalid');
  return target.object.sha;
}

export async function readPull(api, number) {
  const pr = await api(`/pulls/${number}`);
  const ref = pr.base?.ref;
  if (!validRef(ref)) throw new Error('PR target branch is invalid');
  return { ...pr, base: { ...pr.base, sha: await targetTip(api, ref) } };
}

// Re-reads that only confirm the PR identity did not move. With git ls-remote this
// costs no REST call: refs/pull/N/head is the PR head, refs/heads/<base> the target tip.
async function readIdentity(api, pr) {
  if (!api.lsRemote) return identity(await readPull(api, pr.number));
  const head = `refs/pull/${pr.number}/head`, base = `refs/heads/${pr.base.ref}`;
  const refs = await api.lsRemote([head, base]);
  if (!sha(refs.get(head)) || !sha(refs.get(base))) throw new Error('PR identity is unreadable');
  return { pr_number: pr.number, head_sha: refs.get(head), base_sha: refs.get(base) };
}

export async function readContext(api, number) {
  if (!/^\d+$/.test(String(number)) || Number(number) < 1) throw new Error('Invalid PR number');
  const pr = await readPull(api, number);
  if (pr.state !== 'open' || !sha(pr.head?.sha) || !sha(pr.base?.sha) || !Number.isSafeInteger(pr.changed_files)) throw new Error('PR is closed or its identity is invalid');
  const files = await paginate(api, `/pulls/${number}/files`);
  if (files.length !== pr.changed_files || files.length >= 3000) throw new Error('Incomplete changed-file discovery; triage required');
  if (!sameIdentity(identity(pr), await readIdentity(api, pr))) throw new Error('PR changed during discovery; retry');
  const paths = [...new Set(files.flatMap(f => [f.filename, ...(f.previous_filename ? [f.previous_filename] : [])]))].sort();
  const removed_paths = [...new Set(files.flatMap(f => f.status === 'removed' ? [f.filename]
    : f.status === 'renamed' && f.previous_filename ? [f.previous_filename] : []))].sort();
  if (paths.some(p => typeof p !== 'string' || !p || /[\r\n\0]/.test(p))) throw new Error('Invalid changed path');
  const diff_fingerprint = createHash('sha256').update(JSON.stringify(files.map(f => [f.filename, f.previous_filename ?? null, f.status, f.sha]).sort((a, b) => a[0].localeCompare(b[0])))).digest('hex');
  return { pr, files, paths, removed_paths, diff_fingerprint };
}

// The target branch moves many times an hour. A decision, or a tested merge,
// made on an older target commit stays usable when that commit is in the
// current tip's history and nothing merged since touches a path the PR
// changes. The head, the diff fingerprint and the catalogs are still bound
// exactly. Anything unclear fails closed: the caller treats `false` as stale.
const MAX_COMPARE_FILES = 300; // GitHub returns at most 300 files; a full list may be truncated.
export async function baseCarriesOver(api, from, context) {
  const tip = context.pr.base.sha;
  if (!sha(from) || !sha(tip)) return false;
  if (from === tip) return true;
  const cache = context.base_carry ??= new Map();
  if (!cache.has(from)) cache.set(from, (async () => {
    try {
      const compared = await api(`/compare/${from}...${tip}`);
      if (compared?.status !== 'ahead' || compared.merge_base_commit?.sha !== from) return false;
      const files = compared.files;
      if (!Array.isArray(files) || files.length >= MAX_COMPARE_FILES || files.some(f => typeof f?.filename !== 'string' || !f.filename)) return false;
      const touched = new Set(files.flatMap(f => [f.filename, ...(f.previous_filename ? [f.previous_filename] : [])]));
      return !context.paths.some(path => touched.has(path));
    } catch { return false; }
  })());
  return cache.get(from);
}

export function validateDecision(decision, context, { baseCarries = false } = {}) {
  const fail = reason => ({ valid: false, reason });
  const current = identity(context.pr);
  // Only a selected decision carries over a moved base; full approval is per base.
  const sameBase = decision?.base_sha === current.base_sha || (baseCarries && decision?.mode === 'selected');
  if (!decision || decision.schema_version !== 2 || decision.pr_number !== current.pr_number || decision.head_sha !== current.head_sha || !sameBase) return fail('missing-or-stale-decision');
  if (Object.entries(catalog).some(([key, value]) => decision[key] !== value)) return fail('stale-policy-or-catalog');
  if (decision.diff_fingerprint !== context.diff_fingerprint) return fail('changed-diff');
  if (!['selected', 'all', 'triage'].includes(decision.mode) || !['labeling', 'triage'].includes(decision.source) || !text(decision.reason) || !validScenarios(decision.scenarios) || 'categories' in decision) return fail('invalid-decision');
  if (decision.mode === 'selected' && decision.scenarios.some(pair => !hasPrCoverage(pair))) return fail('scenario-without-e2e-coverage');
  if (decision.mode === 'triage') return fail('triage-requested');
  // Owner decision 2026-12-04: no full E2E run in the PR flow; the remedy is a pair-based decision.
  if (decision.mode === 'all') return fail('full-not-in-pr-flow');
  if (!Array.isArray(decision.evidence) || !decision.evidence.length) return fail('missing-path-evidence');
  const covered = new Set();
  const used = new Set();
  const selected = new Set(decision.scenarios.map(scenarioKey));
  for (const item of decision.evidence) {
    if (!Array.isArray(item.paths) || !item.paths.length || !item.paths.every(p => context.paths.includes(p)) || !text(item.reason) || !validScenarios(item.scenarios) || 'categories' in item) return fail('invalid-path-evidence');
    if (decision.mode === 'selected' && item.scenarios.some(pair => !selected.has(scenarioKey(pair)))) return fail('evidence-scenario-not-selected');
    item.scenarios.forEach(pair => used.add(scenarioKey(pair)));
    item.paths.forEach(p => covered.add(p));
  }
  if (decision.mode === 'selected' && [...selected].some(key => !used.has(key))) return fail('unused-selected-scenario');
  if (context.paths.some(p => !covered.has(p))) return fail('unreviewed-path');
  return { valid: true, reason: 'current-collaborator-decision' };
}

// The Claude Code cloud container's GitHub proxy appends this exact footer to every
// comment it posts. Accept it only verbatim, after the closing fence; any other
// trailing text still makes the decision malformed.
export const CLOUD_PROXY_FOOTER = '\n\n---\n_Generated by [Claude Code](https://claude.ai/code)_';

export function parseComment(comment) {
  if (!comment.body?.startsWith(`${MARKER}\n`) || comment.created_at !== comment.updated_at) return null;
  const body = comment.body.trimEnd();
  const unwrapped = body.endsWith(CLOUD_PROXY_FOOTER) ? body.slice(0, -CLOUD_PROXY_FOOTER.length) : body;
  const match = /^<!-- pr-test-decision:v2 -->\n```json\n([\s\S]+)\n```$/.exec(unwrapped);
  if (!match) return null;
  try { return JSON.parse(match[1]); } catch { return null; }
}

const isControllerComment = comment => comment.user?.login === 'github-actions[bot]'
  && comment.performed_via_github_app?.slug === 'github-actions';

export async function recordDeletedDecision(api, context, event, eventName) {
  // Only the controller's trusted webhook payload supplies revocation evidence.
  // Leave a durable blocker: deleting a newer decision must not expose an older approval.
  const revokedBody = event?.action === 'edited' ? event.changes?.body?.from : event?.comment?.body;
  if (eventName !== 'issue_comment' || !['deleted', 'edited'].includes(event?.action)
      || event.issue?.number !== context.pr.number || !event.issue?.pull_request
      || !revokedBody?.startsWith(MARKER_PREFIX)
      || !Number.isSafeInteger(event.comment.id) || event.comment.id < 1) return false;
  if (!isControllerComment(event.comment)) {
    const login = event.comment.user?.login;
    if (!login) return false;
    let permission;
    try { permission = (await api(`/collaborators/${encodeURIComponent(login)}/permission`)).permission; }
    catch { return false; }
    if (!['admin', 'maintain', 'write'].includes(permission)) return false;
  }
  const comments = await paginate(api, `/issues/${context.pr.number}/comments`);
  if (comments.some(c => isControllerComment(c) && parseComment(c)?.revoked_comment_id === event.comment.id)) return false;
  const decision = {
    schema_version: 2, ...identity(context.pr), ...catalog, diff_fingerprint: context.diff_fingerprint,
    mode: 'triage', source: 'triage', scenarios: [], evidence: [],
    reason: `A PR test decision was ${event.action}; publish a fresh decision before running E2E.`,
    revoked_comment_id: event.comment.id,
  };
  await api(`/issues/${context.pr.number}/comments`, 'POST', {
    body: `${MARKER}\n\`\`\`json\n${JSON.stringify(decision, null, 2)}\n\`\`\``,
  });
  return true;
}

export async function findDecision(api, context) {
  const comments = await paginate(api, `/issues/${context.pr.number}/comments`);
  const permissions = new Map();
  // The newest trusted decision supersedes older decisions, including a triage request.
  for (const comment of comments.sort((a, b) => b.id - a.id)) {
    if (!comment.body?.startsWith(MARKER_PREFIX)) continue;
    const login = comment.user?.login;
    if (!login) continue;
    if (isControllerComment(comment)) {
      // The controller can revoke, but can never approve selected or full execution.
      // Edited/malformed controller records also block rather than exposing old approvals.
      const decision = parseComment(comment);
      return { valid: false, reason: decision?.mode === 'triage' ? 'decision-deleted' : 'invalid-controller-decision',
        comment_id: comment.id, author: login, url: comment.html_url };
    }
    if (!permissions.has(login)) {
      try { permissions.set(login, (await api(`/collaborators/${encodeURIComponent(login)}/permission`)).permission); }
      catch { return { valid: false, reason: 'collaborator-permission-unavailable', comment_id: comment.id }; }
    }
    if (!['admin', 'maintain', 'write'].includes(permissions.get(login))) continue;
    const decision = parseComment(comment);
    // Editing a decision invalidates it; never revive an older approval.
    if (!decision) return { valid: false, reason: 'edited-or-malformed-decision', comment_id: comment.id };
    const moved = decision.mode === 'selected' && decision.pr_number === context.pr.number && decision.head_sha === context.pr.head.sha && decision.base_sha !== context.pr.base.sha;
    const baseCarries = moved && await baseCarriesOver(api, decision.base_sha, context);
    let result = validateDecision(decision, context, { baseCarries });
    // A catalog change on main carries over only when it touches none of the decision's
    // pairs, judged against the catalog rebuilt at the decision's base (catalog-carry.mjs).
    // Only on a base that carried over; any loader or rule failure keeps it stale.
    if (result.reason === 'stale-policy-or-catalog' && baseCarries && typeof api.catalogAt === 'function') {
      let carry;
      try { carry = catalogCarries(decision, currentCatalogPreimage(), await api.catalogAt(decision.base_sha), { prPaths: context.paths }); } catch { carry = { carries: false }; }
      if (carry.carries) {
        const again = validateDecision({ ...decision, ...catalog }, context, { baseCarries });
        if (again.valid) result = { ...again, catalog_carried: true };
      }
    }
    return { ...result, decision, comment_id: comment.id, author: login, url: comment.html_url };
  }
  return { valid: false, reason: 'missing-collaborator-decision' };
}

export async function synchronize(api, context, result, { deferDraft = false } = {}) {
  const number = context.pr.number;
  const current = await readPull(api, number);
  if (!sameIdentity(identity(current), identity(context.pr))) throw new Error('PR changed before synchronization; retry');
  const desired = result.valid
    ? result.decision.mode === 'all' ? ['test:all-approved'] : ['test:selected', ...new Set(result.decision.scenarios.flatMap(pair => [`feature:${pair.feature}`, `interface:${pair.interface}`]))]
    : ['test:triage'];
  const managed = new Set(['test:triage', 'test:selected', 'test:all-approved', 'test:jev-all', 'test:all', ...[...categoryIds].map(id => `test:${id}`)]);
  const existing = await paginate(api, `/issues/${number}/labels`);
  // Fetch repository labels once; avoid treating every 422 as an existing label.
  const repoLabels = new Set((await paginate(api, '/labels')).map(label => label.name));
  for (const name of desired) if (!repoLabels.has(name)) {
    try { await api('/labels', 'POST', { name, color: name === 'test:triage' ? 'fbca04' : 'bfdadc', description: 'Current-commit PR E2E test decision' }); }
    catch { await api(`/labels/${encodeURIComponent(name)}`); } // A concurrent PR may have created it.
  }
  const added = desired.filter(name => !existing.some(label => label.name === name));
  if (added.length) await api(`/issues/${number}/labels`, 'POST', { labels: added });
  for (const label of existing) if ((managed.has(label.name) || label.name.startsWith('feature:') || label.name.startsWith('interface:')) && !desired.includes(label.name)) await api(`/issues/${number}/labels/${encodeURIComponent(label.name)}`, 'DELETE');
  if (!deferDraft && !result.valid && !current.draft) await api('graphql', 'POST', {
    query: 'mutation($id:ID!){convertPullRequestToDraft(input:{pullRequestId:$id}){pullRequest{id}}}', variables: { id: current.node_id },
  });
  return { mode: result.valid ? result.decision.mode : 'triage', executable: result.valid, reason: result.reason, labels: desired, comment_id: result.comment_id ?? null, needs_draft: deferDraft && !result.valid && !current.draft };
}

// The check is published before the workflow requests Draft conversion. The
// separate job has only the additional permissions needed for the mutation.
export async function syncAndPublish(api, context, result, { deferDraft = false, publishCheck = false } = {}) {
  const synced = await synchronize(api, context, result, { deferDraft });
  if (publishCheck) await api('/check-runs', 'POST', {
    name: 'PR test decision', head_sha: context.pr.head.sha, status: 'completed', conclusion: result.valid ? 'success' : 'failure',
    output: { title: result.valid ? 'Current E2E scope approved' : 'Manual test triage required', summary: JSON.stringify({ ...synced, head_sha: context.pr.head.sha, decision_url: result.url ?? null }) },
  });
  return synced;
}

export async function draftIfUnresolved(api, number) {
  const context = await readContext(api, number);
  if (context.pr.draft) return { converted: false, reason: 'already-draft' };
  const result = await findDecision(api, context);
  if (result.valid) return { converted: false, reason: 'decision-approved' };
  // Re-read both the PR and decision to avoid acting on an old webhook state.
  const fresh = await readContext(api, number);
  if (!sameIdentity(identity(fresh.pr), identity(context.pr))) throw new Error('PR changed before Draft conversion; retry');
  if (fresh.pr.draft) return { converted: false, reason: 'already-draft' };
  if ((await findDecision(api, fresh)).valid) return { converted: false, reason: 'decision-approved' };
  await api('graphql', 'POST', {
    query: 'mutation($id:ID!){convertPullRequestToDraft(input:{pullRequestId:$id}){pullRequest{id}}}', variables: { id: fresh.pr.node_id },
  });
  return { converted: true, reason: 'unresolved-decision' };
}

export async function publish(api, context, input) {
  // An already configured gh login is used, without introducing a model/API provider.
  const actor = await api('user');
  const permission = await api(`/collaborators/${encodeURIComponent(actor.login)}/permission`);
  if (!['admin', 'maintain', 'write'].includes(permission.permission)) throw new Error('Publishing requires repository write permission');
  const decision = { ...input, ...catalog, diff_fingerprint: context.diff_fingerprint };
  const checked = validateDecision(decision, context);
  if (!checked.valid && checked.reason !== 'triage-requested') throw new Error(`Decision rejected: ${checked.reason}`);
  if (!sameIdentity(await readIdentity(api, context.pr), identity(context.pr))) throw new Error('PR changed before publication; inspect again');
  await api(`/issues/${context.pr.number}/comments`, 'POST', { body: `${MARKER}\n\`\`\`json\n${JSON.stringify(decision, null, 2)}\n\`\`\`` });
  const latest = await readContext(api, context.pr.number);
  return synchronize(api, latest, await findDecision(api, latest));
}

// Parses the candidate's map with trusted code and records its pair-level diff.
function candidateMapFields(markdown) {
  let structure;
  try { structure = parseProductImpact(markdown).structure; } catch { throw new Error('E2E blocked: invalid-candidate-map; fix IMPACT-MAP.md'); }
  return {
    trusted_product_impact_structure: PRODUCT_IMPACT_STRUCTURE,
    candidate_product_impact_fingerprint: createHash('sha256').update(markdown).digest('hex'),
    product_impact_changed_pairs: changedProductImpactPairs(PRODUCT_IMPACT_STRUCTURE, structure),
  };
}

export function selectionFromDecision(context, result, candidate, tree, testedBase = context.pr.base.sha, candidateMap = null) {
  if (!result.valid || !sha(candidate) || !sha(tree)) throw new Error(`E2E blocked: ${result.reason}`);
  const { decision: d, comment_id } = result;
  return {
    schema_version: 1, ...catalog, selection_scope: 'pr', decision_source: 'agent', decision_id: comment_id,
    pr_number: context.pr.number, pr_head_sha: context.pr.head.sha, base_sha: testedBase,
    head_sha: candidate, tested_tree: tree, source_paths: context.paths, removed_paths: context.removed_paths, source: d.source,
    mode: d.mode, execution_mode: 'enabled', decision_schema_version: 2, scenarios: d.scenarios, categories: Object.fromEntries(CATEGORIES.map(c => [c.id, { selected: false }])),
    required: ['smoke'], full_reason: d.full_reason ?? null, reason: d.reason, evidence: d.evidence,
    // The exact preimage of scenario_coverage_fingerprint, so a candidate that
    // only adds scenario tests can prove it is a superset (see resolve.mjs).
    trusted_scenario_coverage: { browser: SCENARIO_COVERAGE, api: API_LANES },
    // Lets a candidate whose map changes only prose or evidence keep this pair set.
    product_impact_structure_fingerprint: PRODUCT_IMPACT_STRUCTURE_FINGERPRINT,
    ...(candidateMap === null ? {} : candidateMapFields(candidateMap)),
    model: null, request: { outcome: 'not-requested', source: 'agent-skill' }, fallback_reason: null, diff_complete: true,
  };
}

export async function authorize(api, number, { candidate, expectedDecision, expectedMode, expectedGrep } = {}) {
  const context = await readContext(api, number);
  const result = await findDecision(api, context);
  if (!result.valid) throw new Error(`E2E blocked: ${result.reason}; publish a pair-based decision for the current head (pr-labeling)`);
  if (expectedDecision && String(result.comment_id) !== String(expectedDecision)) throw new Error('E2E blocked: decision superseded');
  // Resolve the immutable tested merge and prove both parents still belong to this PR.
  const source = candidate || context.pr.merge_commit_sha;
  if (!sha(source)) throw new Error('E2E blocked: candidate merge is unavailable');
  const commit = await api(`/git/commits/${source}`);
  const parents = commit.parents?.map(p => p.sha) ?? [];
  const isHead = source === context.pr.head.sha;
  // The merge may have been built before the target moved; its base must still carry over.
  if (!isHead && (parents.length !== 2 || parents[1] !== context.pr.head.sha || !await baseCarriesOver(api, parents[0], context))) throw new Error('E2E blocked: stale or unrelated candidate');
  // Record the base that was tested, so later rechecks of this candidate agree after the target moves.
  // Only a PR that changes the map can have a candidate map that differs from the trusted one.
  let candidateMap = null;
  if (context.paths.includes('IMPACT-MAP.md')) {
    const file = await api(`/contents/IMPACT-MAP.md?ref=${source}`);
    if (file?.encoding !== 'base64' || typeof file.content !== 'string') throw new Error('E2E blocked: candidate IMPACT-MAP.md unreadable');
    candidateMap = Buffer.from(file.content, 'base64').toString('utf8');
  }
  const selection = selectionFromDecision(context, result, source, commit.tree?.sha, isHead ? context.pr.base.sha : parents[0], candidateMap);
  const resolved = resolveSelection({ selection, files: context.paths, head: source, tree: commit.tree.sha });
  if (!['selected', 'all'].includes(resolved.mode)) throw new Error('E2E blocked: invalid resolution');
  if (expectedMode && expectedMode !== resolved.mode || expectedGrep !== undefined && expectedGrep !== resolved.grep) throw new Error('E2E blocked: dispatch differs from decision');
  const fresh = await readIdentity(api, context.pr);
  // Bind the head. A target that moved during this job stays acceptable when the new
  // commits touch no PR file, the same rule as the decision's own base
  // (docs/ops/pr-decision-staleness.md, option E). A fresh context: the carry cache is per tip.
  if (fresh.pr_number !== context.pr.number || fresh.head_sha !== context.pr.head.sha
    || fresh.base_sha !== context.pr.base.sha && !await baseCarriesOver(api, context.pr.base.sha, { pr: { base: { sha: fresh.base_sha } }, paths: context.paths })) throw new Error('E2E blocked: PR advanced during authorization');
  return { context, result, selection, resolved, candidate: source };
}

// Light re-check for E2E plan and shard jobs (docs/ops/ci-api-budget.md, phase 2a).
// The child's parent job already ran the full `check`; this asks only whether that
// result still stands: the decision comment is unchanged, no newer decision from a
// trusted author exists, and the PR head is still the candidate's head. Two REST
// calls; the head comes from git (ls-remote and the candidate commit object).
const TRUSTED_ASSOCIATIONS = new Set(['OWNER', 'MEMBER', 'COLLABORATOR']);
export async function recheckLight(api, number, { candidate, decisionId, git }) {
  if (!/^[1-9][0-9]*$/.test(String(number)) || !sha(candidate) || !/^[1-9][0-9]*$/.test(String(decisionId))) throw new Error('E2E blocked: invalid recheck input');
  let comment;
  try { comment = await api(`/issues/comments/${decisionId}`); } catch { comment = null; }
  if (!comment?.body?.startsWith(MARKER_PREFIX)) throw new Error('E2E blocked: decision unavailable');
  if (comment.created_at !== comment.updated_at) throw new Error('E2E blocked: decision edited');
  const later = await api(`/issues/${number}/comments?since=${encodeURIComponent(comment.created_at)}&per_page=100`);
  if (!Array.isArray(later) || later.length >= 100) throw new Error('E2E blocked: comment listing incomplete');
  const newer = later.find(c => c.id > comment.id && c.body?.startsWith(MARKER_PREFIX)
    && (isControllerComment(c) || TRUSTED_ASSOCIATIONS.has(c.author_association)));
  if (newer) throw new Error(`E2E blocked: decision superseded by comment ${newer.id}`);
  const parents = git(['cat-file', '-p', candidate]).split('\n').filter(line => line.startsWith('parent ')).map(line => line.slice(7).trim());
  const candidateHead = parents.length === 2 ? parents[1] : candidate;
  const remote = git(['ls-remote', 'origin', `refs/pull/${number}/head`]).trim().split(/\s+/)[0];
  if (!sha(remote) || remote !== candidateHead) throw new Error('E2E blocked: PR head moved since the decision was checked');
  return { current: true, head: candidateHead, decision_id: String(decisionId) };
}

function args(argv) {
  const result = { command: argv[0] };
  for (let i = 1; i < argv.length; i += 2) {
    if (!argv[i].startsWith('--') || argv[i + 1] === undefined) throw new Error('Expected --name value');
    result[argv[i].slice(2)] = argv[i + 1];
  }
  return result;
}

// Check-run gate for the preview and export suites (docs/ops/ci-api-budget.md, phase 2b).
// The controller's sync publishes a "PR test decision" check run on the PR head.
// When the newest one from github-actions approves this head, that is the gate:
// one counted call. The sync often lags the push, and a push-time failure is often
// followed by the decision comment's success (replay of 60 authorize jobs,
// 2026-12-08/09: 40% approved at start, 60% within 90 s, 88% within 300 s), so a
// missing or failing check run is re-polled. Re-polls send If-None-Match; a 304
// does not count against the rate limit. On timeout the caller runs the full check.
const DECISION_CHECK = 'PR test decision';
export async function gateFromCheckRun(request, { head, waitMs = 300000, pollMs = 15000, maxCounted = 4, now = Date.now, sleep = ms => new Promise(r => setTimeout(r, ms)) }) {
  if (!sha(head)) throw new Error('Invalid PR head');
  const path = `/commits/${head}/check-runs?check_name=${encodeURIComponent(DECISION_CHECK)}&filter=all&per_page=100`;
  const deadline = now() + waitMs;
  let etag, body, counted = 0;
  for (;;) {
    const response = await request(path, etag);
    if (response.status === 200) { counted++; etag = response.etag ?? undefined; body = response.body; }
    else if (response.status !== 304) return { passed: false, reason: `check-run-http-${response.status}`, counted };
    const runs = (body?.check_runs ?? []).filter(run => run?.name === DECISION_CHECK && run.app?.slug === 'github-actions');
    const newest = runs.sort((a, b) => b.id - a.id)[0];
    if (newest) {
      let summary = null;
      try { summary = JSON.parse(newest.output?.summary ?? ''); } catch {}
      const approved = newest.status === 'completed' && newest.conclusion === 'success' && newest.head_sha === head
        && summary?.executable === true && summary.head_sha === head;
      if (approved) return { passed: true, check_run_id: newest.id, counted };
    }
    const reason = newest ? 'check-run-not-approved' : 'check-run-missing';
    if (counted >= maxCounted || now() + pollMs > deadline) return { passed: false, reason, counted };
    await sleep(pollMs);
  }
}

function checkRunRequest(repo) {
  const token = process.env.GH_TOKEN;
  const root = process.env.GITHUB_API_URL || 'https://api.github.com';
  return async (path, etag) => {
    const response = await fetch(`${root}/repos/${repo}${path}`, { headers: {
      accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28',
      ...(token ? { authorization: `Bearer ${token}` } : {}), ...(etag ? { 'if-none-match': etag } : {}),
    }, signal: AbortSignal.timeout(30000) });
    return { status: response.status, etag: response.headers.get('etag'), body: response.status === 200 ? await response.json() : null };
  };
}

async function main() {
  const a = args(process.argv.slice(2));
  const repo = a.repo || process.env.GITHUB_REPOSITORY || execFileSync('gh', ['repo', 'view', '--json', 'nameWithOwner', '--jq', '.nameWithOwner'], { encoding: 'utf8' }).trim();
  const api = githubApi(repo);
  if (a.command === 'check') {
    const authorized = await authorize(api, a.pr, { candidate: a.candidate, expectedDecision: a['decision-id'], expectedMode: a.mode, expectedGrep: a.grep });
    writeFileSync('test-selection.json', JSON.stringify(authorized.selection, null, 2));
    writeFileSync('selection.json', JSON.stringify(authorized.resolved, null, 2));
    writeFileSync('changed-files.txt', authorized.context.paths.join('\n') + '\n');
    const output = { mode: authorized.resolved.mode, grep: authorized.resolved.grep, candidate: authorized.candidate, 'pr-number': String(authorized.context.pr.number), 'decision-id': String(authorized.result.comment_id) };
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, Object.entries(output).map(([k, v]) => `${k}=${v}\n`).join(''));
    console.log(JSON.stringify(output));
    return;
  }
  if (a.command === 'recheck') {
    const git = argv => execFileSync('git', argv, { encoding: 'utf8', timeout: 60000 });
    console.log(JSON.stringify(await recheckLight(api, a.pr, { candidate: a.candidate, decisionId: a['decision-id'], git })));
    return;
  }
  if (a.command === 'gate') {
    let gate;
    try { gate = await gateFromCheckRun(checkRunRequest(repo), { head: a.head }); }
    catch (error) { gate = { passed: false, reason: `check-run-error: ${error.message}` }; }
    console.log(JSON.stringify(gate));
    if (gate.passed) return;
    console.log('Falling back to the full decision check.');
    const authorized = await authorize(api, a.pr, { candidate: a.candidate });
    console.log(JSON.stringify({ mode: authorized.resolved.mode, candidate: authorized.candidate, 'decision-id': String(authorized.result.comment_id) }));
    return;
  }
  if (a.command === 'draft') { console.log(JSON.stringify(await draftIfUnresolved(api, a.pr))); return; }
  let context, discoveryFailure;
  try { context = await readContext(api, a.pr); }
  catch (error) {
    if (a.command !== 'sync' || !/^[1-9][0-9]*$/.test(String(a.pr))) throw error;
    const pr = await readPull(api, a.pr);
    if (pr.state !== 'open') return;
    context = { pr, files: [], paths: [], removed_paths: [] };
    discoveryFailure = { valid: false, reason: 'changed-file-discovery-failed' };
  }
  if (a.command === 'inspect') {
    // The full diff is obtained separately with gh pr diff; this is its complete file inventory.
    console.log(JSON.stringify({ repo, ...identity(context.pr), files: context.files, source_paths: context.paths, removed_paths: context.removed_paths,
      floor: selectAgentFloor(context.paths, { removedPaths: context.removed_paths }), features: FEATURES, interfaces: INTERFACES, scenarios: SCENARIOS, uncovered_scenarios: SCENARIOS.filter(pair => !hasPrCoverage(pair)), ...catalog,
      decision_template: { schema_version: 2, ...identity(context.pr), mode: 'triage', source: 'labeling', scenarios: [], reason: '', evidence: [] } }, null, 2));
  } else if (a.command === 'publish') console.log(JSON.stringify(await publish(withOwnPermissionFallback(api, repo), context, JSON.parse(readFileSync(a.file, 'utf8')))));
  else if (a.command === 'sync') {
    if (!discoveryFailure && process.env.GITHUB_EVENT_NAME === 'issue_comment' && process.env.GITHUB_EVENT_PATH) {
      await recordDeletedDecision(api, context, JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8')), process.env.GITHUB_EVENT_NAME);
    }
    const result = discoveryFailure || await findDecision(api, context);
    const synced = await syncAndPublish(api, context, result, {
      deferDraft: process.env.DEFER_DRAFT === 'true', publishCheck: process.env.PUBLISH_CHECK === 'true',
    });
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `needs-draft=${synced.needs_draft}\npr-number=${context.pr.number}\n`);
    console.log(JSON.stringify(synced));
  } else throw new Error('Usage: pr-decision.mjs inspect|publish|sync|draft|check|recheck|gate --pr NUMBER [--file decision.json]');
}
if (process.argv[1] && existsSync(process.argv[1]) && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) main().catch(error => { console.error(error.message); process.exitCode = 1; });
