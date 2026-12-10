// Replay of per-pair catalog carry over the stale-policy-or-catalog Select E2E jobs.
// Input: stale-catalog-jobs.jsonl. For each job it rebuilds, from local git (no network):
//   - the catalog of main at job time (that commit's own pr-decision.mjs `catalog`),
//   - the preimages at the decision's base and at main,
// then runs catalogCarries() from this branch, plus the path rule (main's commits since
// the decision base touch none of the decision's evidence paths).
import { execFileSync } from 'node:child_process';
import { readFileSync, mkdtempSync, mkdirSync, rmSync, symlinkSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const WT = process.env.REPO ?? process.cwd(); // a checkout of this branch with full history
const NM = join(WT, 'node_modules');
const { catalogCarries, pairCoverageView } = await import(`${WT}/scripts/test-selection/catalog-carry.mjs`);
const { parseProductImpact, changedProductImpactPairs, scenarioKey } = await import(`${WT}/tests/e2e-tests/config/product-impact.mjs`);
const S = process.argv[2] ?? '.'; // directory holding stale-catalog-jobs.jsonl
const git = (...a) => execFileSync('git', ['-C', WT, ...a], { encoding: 'utf8', maxBuffer: 256e6 }).trim();
const work = mkdtempSync(join(tmpdir(), 'replay-'));
const trees = new Map();
function tree(commit) {
  if (trees.has(commit)) return trees.get(commit);
  const dir = join(work, commit.slice(0, 12));
  mkdirSync(dir);
  execFileSync('sh', ['-c', `git -C ${WT} archive ${commit} scripts tests/e2e-tests IMPACT-MAP.md package.json | tar -x -C ${dir}`]);
  symlinkSync(NM, join(dir, 'node_modules'));
  const out = JSON.parse(execFileSync('node', ['--input-type=module', '-e', `
    import { readFileSync } from 'node:fs';
    const d = ${JSON.stringify(dir)};
    const c = await import(d + '/tests/e2e-tests/config/scenario-coverage.mjs');
    let catalog = null; try { catalog = (await import(d + '/scripts/test-selection/pr-decision.mjs')).catalog; } catch (e) { catalog = { error: e.message }; }
    console.log(JSON.stringify({ catalog, preimage: { coverage: { browser: c.SCENARIO_COVERAGE, api: c.API_LANES }, impact_map: readFileSync(d + '/IMPACT-MAP.md', 'utf8'), pr_test_projects: c.PR_TEST_PROJECTS } }));`],
    { cwd: dir, encoding: 'utf8', maxBuffer: 256e6 }));
  trees.set(commit, out);
  return out;
}
const rows = [];
for (const line of readFileSync(join(S, 'stale-catalog-jobs.jsonl'), 'utf8').split('\n').filter(Boolean)) {
  const job = JSON.parse(line);
  const row = { run: job.run, pr: job.pr, started: job.started, decision_id: job.decision_id };
  try {
    const d = job.decision;
    if (!d) throw new Error('no decision found before the job');
    const main = git('rev-parse', job.main);
    row.main = main.slice(0, 9); row.base = d.base_sha.slice(0, 9); row.head = d.head_sha.slice(0, 9); row.pairs = d.scenarios.map(p => `${p.feature}:${p.interface}`);
    const tip = tree(main);
    row.fields = Object.keys(tip.catalog).filter(k => d[k] !== tip.catalog[k]);
    const ancestor = (() => { try { git('merge-base', '--is-ancestor', d.base_sha, main); return true; } catch { return false; } })();
    const paths = [...new Set(d.evidence.flatMap(e => e.paths))];
    const touched = ancestor ? git('diff', '--name-only', d.base_sha, main).split('\n').filter(p => paths.includes(p)) : null;
    row.base_carries = d.base_sha !== main && ancestor && touched.length === 0;
    const old = tree(d.base_sha);
    const { global } = { global: Object.fromEntries(['category_version', 'category_catalog_fingerprint', 'policy_version', 'selector_catalog_version', 'selector_catalog_fingerprint'].map(k => [k, tip.catalog[k]])) };
    row.old_catalog_verified = old.catalog.scenario_coverage_fingerprint === d.scenario_coverage_fingerprint && old.catalog.product_impact_fingerprint === d.product_impact_fingerprint;
    const result = catalogCarries(d, tip.preimage, old.preimage, { globalFields: global, prPaths: paths });
    row.carry = result.carries && row.base_carries;
    row.reason = !row.base_carries ? 'base-does-not-carry' : result.carries ? 'carries' : result.reason;
    if (result.pairs) row.reason_pairs = result.pairs;
    // What main changed in the catalog between the decision's base and the job's main.
    const keys = pre => new Set([...pre.coverage.browser.flatMap(e => [...e.scenarios, ...e.tests.flatMap(t => t.scenarios)]), ...pre.coverage.api.flatMap(l => l.scenarios)].map(scenarioKey));
    const all = [...new Set([...keys(old.preimage), ...keys(tip.preimage)])].sort();
    row.coverage_changed_pairs = all.filter(k => pairCoverageView(old.preimage.coverage, k) !== pairCoverageView(tip.preimage.coverage, k));
    try {
      const a = parseProductImpact(old.preimage.impact_map).structure, b = parseProductImpact(tip.preimage.impact_map).structure;
      row.map_changed_pairs = changedProductImpactPairs(a, b).map(scenarioKey);
      row.map_registry = { features_added: b.features.filter(f => !a.features.includes(f)), interfaces_added: b.interfaces.filter(i => !a.interfaces.includes(i)) };
    } catch (e) { row.map_changed_pairs = 'unparsable'; }
    row.catalog_commits = git('log', '--format=%h %s', `${d.base_sha}..${main}`, '--', 'IMPACT-MAP.md', 'tests/e2e-tests/tests', 'tests/e2e-tests/config').split(/\n/).filter(Boolean);
  } catch (e) { row.carry = false; row.reason = `error: ${e.message.split('\n')[0]}`; }
  rows.push(row);
  console.log(JSON.stringify(row));
}
rmSync(work, { recursive: true, force: true });
const after = rows.filter(r => !r.carry).length;
console.log(`SUMMARY jobs=${rows.length} stale_before=${rows.length} stale_after=${after} carried=${rows.length - after}`);
