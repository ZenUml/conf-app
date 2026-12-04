#!/usr/bin/env node
// Replay check for PRs that change the E2E selector (selector-paths.mjs).
// It runs the trusted selector (a checkout of the default branch) and the
// candidate selector over the same corpus of merged PR diffs and decisions,
// and fails when the candidate selects fewer tests than the trusted one for
// any entry. Widening is allowed. Tests absent from the candidate inventory
// are ignored, so a removed spec is not a narrowing.
import process from 'node:process';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';

const HEAD = /^(test(?:\.describe(?:\.serial|\.parallel)?)?)\(\s*('(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|`[^`]*`)\s*,\s*(\{[^}]*\})?/gm;
const SHA_HEAD = 'a'.repeat(40), SHA_TREE = 'b'.repeat(40), SHA_BASE = 'c'.repeat(40);

// Static inventory of top-level test blocks: no test code is executed.
export function staticInventory(root) {
  const dir = join(root, 'tests/e2e-tests/tests');
  const walk = path => readdirSync(path, { withFileTypes: true }).flatMap(entry => entry.isDirectory() ? walk(join(path, entry.name)) : entry.name.endsWith('.spec.ts') ? [join(path, entry.name)] : []);
  return walk(dir).sort().flatMap(path => {
    const file = relative(dir, path).replaceAll('\\', '/');
    return [...readFileSync(path, 'utf8').matchAll(HEAD)].map(match => {
      const tags = [...(match[3]?.match(/tag:\s*(\[[^\]]*\]|'[^']*'|"[^"]*")/)?.[1] ?? '').matchAll(/@[\w:-]+/g)].map(m => m[0]);
      return { id: `${file}#${match[2].slice(1, -1)}`, file, title: match[2].slice(1, -1), tags };
    });
  // Viewer-preview specs run in their own lane, not in the staging PR plan.
  }).filter(test => test.tags.some(tag => tag.startsWith('@variant:')));
}

export function compareReplay(trusted, candidate, inventory) {
  const present = new Set(inventory);
  const byPr = new Map(candidate.map(result => [result.pr, new Set(result.tests)]));
  const narrowed = [];
  for (const result of trusted) {
    const selected = byPr.get(result.pr) ?? new Set();
    const missing = result.tests.filter(id => present.has(id) && !selected.has(id));
    if (missing.length) narrowed.push({ pr: result.pr, missing });
  }
  return narrowed;
}

// Resolves and plans every corpus entry with the selector code under `root`.
export async function replaySelection(root, corpus) {
  const load = path => import(pathToFileURL(join(root, path)).href);
  const [{ resolveSelection }, { scopedPlan }, coverage, impact, categories, classify, selectors] = await Promise.all([
    load('scripts/test-selection/resolve.mjs'), load('scripts/test-selection/scoped-plan.mjs'),
    load('tests/e2e-tests/config/scenario-coverage.mjs'), load('tests/e2e-tests/config/product-impact.mjs'),
    load('tests/e2e-tests/config/categories.mjs'), load('scripts/test-selection/classify.mjs'), load('tests/e2e-tests/config/impact-map.mjs'),
  ]);
  const tests = staticInventory(root);
  const files = new Set(tests.map(test => test.file));
  const discovery = { config: { projects: [] }, suites: [{ title: 'tests', specs: tests.map(test => ({ id: test.id, file: test.file, line: 1, title: test.title, tags: test.tags, tests: [{ projectName: test.file.split('/')[0] }] })) }] };
  const fingerprint = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
  const results = [];
  for (const entry of corpus.entries) {
    const specPath = path => /^tests\/e2e-tests\/tests\/.+\.spec\.ts$/.test(path);
    // Specs that no longer exist cannot be executable floor tests.
    const removed = entry.paths.filter(path => (entry.removed_paths ?? []).includes(path) || (specPath(path) && !files.has(path.slice('tests/e2e-tests/tests/'.length))));
    const scenarios = (entry.scenarios ?? []).filter(pair => impact.validScenarios([pair]) && coverage.hasPrCoverage(pair));
    const selection = {
      schema_version: 1, category_version: categories.CATEGORY_VERSION, category_catalog_fingerprint: fingerprint(categories.CATEGORIES),
      policy_version: classify.POLICY_VERSION, selector_catalog_version: selectors.EXECUTION_SELECTOR_CATALOG_VERSION,
      selector_catalog_fingerprint: classify.EXECUTION_SELECTOR_CATALOG_FINGERPRINT, decision_schema_version: 2,
      product_impact_fingerprint: impact.PRODUCT_IMPACT_FINGERPRINT, scenario_coverage_fingerprint: coverage.SCENARIO_COVERAGE_FINGERPRINT,
      trusted_scenario_coverage: { browser: coverage.SCENARIO_COVERAGE, api: coverage.API_LANES },
      scenarios, selection_scope: 'pr', decision_source: 'agent', decision_id: 1, pr_number: entry.pr, pr_head_sha: SHA_HEAD, base_sha: SHA_BASE,
      head_sha: SHA_HEAD, tested_tree: SHA_TREE, source: 'labeling', source_paths: entry.paths, removed_paths: removed, mode: 'selected', execution_mode: 'enabled',
      categories: Object.fromEntries(categories.CATEGORIES.map(c => [c.id, { selected: false }])),
      required: ['smoke'], diff_complete: true, fallback_reason: null, request: { outcome: 'not-requested' }, model: null,
    };
    try {
      const resolved = resolveSelection({ selection, files: entry.paths, head: SHA_HEAD, tree: SHA_TREE });
      const plan = scopedPlan({ discover: () => discovery, selection, resolved, head: SHA_HEAD, tree: SHA_TREE, policy: classify.POLICY_VERSION, variant: 'lite', scope: 'all', shards: 1, grep: resolved.grep, sourcePaths: entry.paths, selectionScope: 'pr', requireAgentDecision: true });
      results.push({ pr: entry.pr, tests: plan.tests.map(test => test.id).sort() });
    } catch (error) { results.push({ pr: entry.pr, tests: [], error: error.message }); }
  }
  return { results, inventory: tests.map(test => test.id), smoke: tests.filter(test => test.tags.includes('@smoke')).map(test => test.id) };
}

// Builds a corpus from recently merged PRs: changed paths and the pairs of
// each PR's newest collaborator decision. Paths only; no diff contents.
export function buildCorpus(repo, limit) {
  const gh = args => JSON.parse(execFileSync('gh', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }));
  const prs = gh(['pr', 'list', '--repo', repo, '--state', 'merged', '--limit', String(limit), '--json', 'number']);
  const entries = [];
  for (const { number } of prs) {
    const files = gh(['api', '--paginate', '--slurp', `repos/${repo}/pulls/${number}/files?per_page=100`]).flat();
    const comments = gh(['api', '--paginate', '--slurp', `repos/${repo}/issues/${number}/comments?per_page=100`]).flat();
    const decision = comments.filter(c => c.body?.startsWith('<!-- pr-test-decision:v2 -->') && c.user?.login !== 'github-actions[bot]').at(-1);
    let scenarios = [];
    try { scenarios = JSON.parse(/```json\n([\s\S]+)\n```/.exec(decision?.body ?? '')?.[1] ?? '{}').scenarios ?? []; } catch { scenarios = []; }
    entries.push({
      pr: number,
      paths: [...new Set(files.flatMap(f => [f.filename, ...(f.previous_filename ? [f.previous_filename] : [])]))].sort(),
      removed_paths: [...new Set(files.flatMap(f => f.status === 'removed' ? [f.filename] : f.status === 'renamed' && f.previous_filename ? [f.previous_filename] : []))].sort(),
      scenarios,
    });
  }
  return { schema_version: 1, repo, entries: entries.filter(entry => entry.paths.length) };
}

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  const opt = Object.fromEntries(rest.reduce((pairs, value, i, all) => i % 2 ? pairs : [...pairs, [all[i].replace(/^--/, ''), all[i + 1]]], []));
  if (command === 'corpus') {
    writeFileSync(opt.out, JSON.stringify(buildCorpus(opt.repo ?? 'ZenUml/conf-app', Number(opt.limit ?? 30)), null, 2) + '\n');
    return;
  }
  if (command !== 'compare' || !opt.trusted) throw new Error('Usage: pr-replay.mjs compare --trusted <default-branch checkout> [--corpus file] | corpus --out file [--limit N]');
  // The corpus comes from the trusted checkout once it exists there, so a candidate cannot pick its own cases.
  const trustedCorpus = join(opt.trusted, 'scripts/test-selection/replay-corpus.json');
  const corpusPath = opt.corpus ?? (existsSync(trustedCorpus) ? trustedCorpus : 'scripts/test-selection/replay-corpus.json');
  const corpus = JSON.parse(readFileSync(corpusPath, 'utf8'));
  const trusted = await replaySelection(resolve(opt.trusted), corpus);
  const candidate = await replaySelection(resolve('.'), corpus);
  const erred = candidate.results.filter(result => result.error && !trusted.results.find(t => t.pr === result.pr)?.error);
  const narrowed = compareReplay(trusted.results.filter(result => !result.error), candidate.results, candidate.inventory);
  const summary = { corpus: corpusPath, entries: corpus.entries.length, trusted_errors: trusted.results.filter(r => r.error).length, candidate_errors: erred.map(({ pr, error }) => ({ pr, error })), narrowed,
    widened: candidate.results.filter(result => (trusted.results.find(t => t.pr === result.pr)?.tests.length ?? 0) < result.tests.length).map(result => result.pr) };
  console.log(JSON.stringify(summary, null, 2));
  if (erred.length || narrowed.length) process.exitCode = 1;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch(error => { console.error(error.message); process.exitCode = 1; });
