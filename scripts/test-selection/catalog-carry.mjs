// Per-pair catalog carry for PR test decisions (docs/ops/pr-decision-staleness.md, option C).
//
// A decision records fingerprints of the test catalog it was made on. When main
// changes the catalog, every queued decision used to go stale at once
// (stale-policy-or-catalog), whatever pairs it selected. A decision now carries
// over a catalog change when all of these hold; anything unclear is stale:
//   - category, policy and selector fields are unchanged (they are global);
//   - the old catalog, rebuilt from the decision's base commit, hashes exactly
//     to the decision's scenario-coverage and product-impact fingerprints;
//   - no selected pair's tests or API lanes changed (a test shared with another
//     pair counts for both; a renamed or deleted spec changes the pair);
//   - no pair gained PR coverage (an uncovered pair could not be selected);
//   - the impact map added no pair, feature or interface, and no selected
//     pair's marks changed;
//   - the impact map names none of the PR's files in a section where it did
//     not name them before (a new code-evidence anchor or contract mention can
//     tie the PR to a feature it did not select);
//   - the list of PR test projects is unchanged.
import process from 'node:process';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { CATEGORIES, CATEGORY_VERSION } from '../../tests/e2e-tests/config/categories.mjs';
import { EXECUTION_SELECTOR_CATALOG_VERSION } from '../../tests/e2e-tests/config/impact-map.mjs';
import { POLICY_VERSION, EXECUTION_SELECTOR_CATALOG_FINGERPRINT } from './classify.mjs';
import { SCENARIO_COVERAGE, API_LANES, PR_TEST_PROJECTS } from '../../tests/e2e-tests/config/scenario-coverage.mjs';
import { parseProductImpact, changedProductImpactPairs, structureFingerprint, scenarioKey } from '../../tests/e2e-tests/config/product-impact.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const sha256 = text => createHash('sha256').update(text).digest('hex');
const GLOBAL = {
  category_version: CATEGORY_VERSION,
  category_catalog_fingerprint: sha256(JSON.stringify(CATEGORIES)),
  policy_version: POLICY_VERSION,
  selector_catalog_version: EXECUTION_SELECTOR_CATALOG_VERSION,
  selector_catalog_fingerprint: EXECUTION_SELECTOR_CATALOG_FINGERPRINT,
};

// The exact preimages of scenario_coverage_fingerprint and product_impact_fingerprint,
// plus the PR test project list, which decides PR coverage but is in neither hash.
export function currentCatalogPreimage() {
  return { coverage: { browser: SCENARIO_COVERAGE, api: API_LANES }, impact_map: readFileSync(join(root, 'IMPACT-MAP.md'), 'utf8'), pr_test_projects: PR_TEST_PROJECTS };
}

// Reads the same preimage from another tree (an extracted older main commit).
// Run it in its own process: the old modules read their own files on import.
export async function catalogPreimageAt(tree) {
  const coverage = await import(pathToFileURL(join(tree, 'tests/e2e-tests/config/scenario-coverage.mjs')).href);
  if (!Array.isArray(coverage.SCENARIO_COVERAGE) || !Array.isArray(coverage.API_LANES)) throw new Error('old catalog has no scenario coverage');
  return { coverage: { browser: coverage.SCENARIO_COVERAGE, api: coverage.API_LANES }, impact_map: readFileSync(join(tree, 'IMPACT-MAP.md'), 'utf8'), pr_test_projects: coverage.PR_TEST_PROJECTS };
}

// Everything in a coverage preimage that is about one pair.
export function pairCoverageView(coverage, key) {
  const tests = new Map();
  const categories = [];
  for (const entry of coverage.browser) {
    if (entry.scenarios.some(pair => scenarioKey(pair) === key)) categories.push(entry.category);
    for (const test of entry.tests) if (test.scenarios.some(pair => scenarioKey(pair) === key)) tests.set(JSON.stringify(test), test);
  }
  const api = coverage.api.filter(lane => lane.scenarios.some(pair => scenarioKey(pair) === key));
  return JSON.stringify({ categories: categories.sort(), tests: [...tests.keys()].sort(), api });
}

// Same rule as hasPrCoverage, evaluated on a preimage with that side's own project list.
function coveredPairs(coverage, projects) {
  const keys = new Set(coverage.api.flatMap(lane => lane.scenarios.map(scenarioKey)));
  for (const entry of coverage.browser) for (const test of entry.tests) {
    if (test.default_pr_collection && !test.statuses.includes('@status:retired') && test.variants.includes('lite') && projects.includes(test.file.split('/')[0])) {
      test.scenarios.forEach(pair => keys.add(scenarioKey(pair)));
    }
  }
  return keys;
}

// Every file or directory name the map mentions, counted per section: the nearest
// heading above it, plus the first cell for a table row. A mention moved to another
// feature, or to another row of one table (one interface or feature per row), counts as new.
const PATH_TOKEN = /[A-Za-z0-9_.@-]+(?:\/[A-Za-z0-9_.@-]*)*/g;
const normalizePath = token => token.replace(/#L\d+.*$/, '').replace(/:\d+(?:-\d+)?$/, '').replace(/\/+$/, '');
function mentions(text) {
  const counts = new Map();
  let section = '';
  for (const line of text.split('\n')) {
    if (/^#{1,6} /.test(line)) { section = line; continue; }
    for (const token of line.match(PATH_TOKEN) ?? []) {
      const name = normalizePath(token);
      if (!name.includes('/') && !/\.[A-Za-z0-9]+$/.test(name)) continue;
      const row = line.startsWith('|') ? line.split('|')[1].trim() : '';
      const id = `${section}\n${row}\n${name}`;
      counts.set(id, (counts.get(id) ?? 0) + 1);
    }
  }
  return counts;
}
const namesPath = (name, path) => name.includes('/') ? path === name || path.startsWith(`${name}/`) : path.split('/').pop() === name;

// PR paths that today's map mentions in some section more often than the old map did.
export function pathsNewlyInMap(oldMap, currentMap, prPaths) {
  const before = mentions(oldMap);
  const added = [...mentions(currentMap)].filter(([id, count]) => count > (before.get(id) ?? 0)).map(([id]) => id.split('\n')[2]);
  return prPaths.filter(path => added.some(name => namesPath(name, path))).sort();
}

export function mapChange(before, after, selected) {
  if (JSON.stringify(before.interfaces) !== JSON.stringify(after.interfaces) || JSON.stringify(before.features) !== JSON.stringify(after.features)) return { carries: false, reason: 'map-registry-changed' };
  const existed = new Set(before.relations.map(entry => entry.split(':').slice(0, 2).join(':')));
  const changed = changedProductImpactPairs(before, after).map(scenarioKey);
  const added = changed.filter(key => !existed.has(key));
  if (added.length) return { carries: false, reason: 'map-pair-added', pairs: added };
  const touched = changed.filter(key => selected.includes(key));
  if (touched.length) return { carries: false, reason: 'selected-pair-map-changed', pairs: touched };
  return { carries: true };
}

// `prPaths` are the PR's changed files. `globalFields` defaults to this tree's catalog;
// the replay passes the catalog of the main commit it judges.
export function catalogCarries(decision, current, old, { globalFields = GLOBAL, prPaths } = {}) {
  const stale = (reason, pairs) => ({ carries: false, reason, ...(pairs ? { pairs } : {}) });
  try {
    if (decision?.mode !== 'selected' || !Array.isArray(decision.scenarios)) return stale('not-a-selected-decision');
    if (!Array.isArray(prPaths) || !prPaths.length || !prPaths.every(path => typeof path === 'string' && path)) return stale('pr-paths-unknown');
    if (Object.entries(globalFields).some(([field, value]) => decision[field] !== value)) return stale('global-catalog-changed');
    if (!old?.coverage || !Array.isArray(old.coverage.browser) || !Array.isArray(old.coverage.api) || typeof old.impact_map !== 'string' || !Array.isArray(old.pr_test_projects)) return stale('old-catalog-unreadable');
    if (sha256(JSON.stringify(old.coverage)) !== decision.scenario_coverage_fingerprint || sha256(old.impact_map) !== decision.product_impact_fingerprint) return stale('old-catalog-unverified');
    const selected = decision.scenarios.map(scenarioKey);
    let before;
    try { before = parseProductImpact(old.impact_map).structure; } catch { return stale('old-map-unreadable'); }
    const after = parseProductImpact(current.impact_map).structure;
    if (structureFingerprint(before) !== structureFingerprint(after)) {
      const map = mapChange(before, after, selected);
      if (!map.carries) return map;
    }
    const touched = selected.filter(key => pairCoverageView(old.coverage, key) !== pairCoverageView(current.coverage, key));
    if (touched.length) return stale('selected-pair-coverage-changed', touched);
    if (JSON.stringify(old.pr_test_projects) !== JSON.stringify(current.pr_test_projects)) return stale('pr-test-projects-changed');
    const wasCovered = coveredPairs(old.coverage, old.pr_test_projects);
    const gained = [...coveredPairs(current.coverage, current.pr_test_projects)].filter(key => !wasCovered.has(key)).sort();
    if (gained.length) return stale('pair-newly-covered', gained);
    const named = pathsNewlyInMap(old.impact_map, current.impact_map, prPaths);
    if (named.length) return { carries: false, reason: 'pr-path-newly-in-map', paths: named };
    return { carries: true };
  } catch { return stale('catalog-carry-error'); }
}

// CLI for the loader: `node catalog-carry.mjs preimage <tree>` prints the old preimage.
if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1]) && process.argv[2] === 'preimage') {
  catalogPreimageAt(process.argv[3]).then(preimage => process.stdout.write(JSON.stringify(preimage)), error => { console.error(error.message); process.exitCode = 1; });
}
