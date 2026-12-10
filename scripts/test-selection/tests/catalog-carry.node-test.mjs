import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { catalogCarries, currentCatalogPreimage, mapChange } from '../catalog-carry.mjs';
import { catalog } from '../pr-decision.mjs';

// A decision made on an older catalog. Only the scenario-coverage and product-impact
// fingerprints may differ from today's; the old preimage must hash to them exactly.
const sha = text => createHash('sha256').update(text).digest('hex');
const P = { feature: 'rendering', interface: 'inline-viewer' }; // shares asyncapi/macro-create-edit.spec.ts with api-spec-authoring:asyncapi-editor
const SHARED = { feature: 'api-spec-authoring', interface: 'asyncapi-editor' };
const Q = { feature: 'connect-mcp', interface: 'connect-mcp-dialog' };
const LANE = { feature: 'agent-authorization', interface: 'oauth-protocol' };
const key = pair => `${pair.feature}:${pair.interface}`;
const has = (test, pair) => test.scenarios.some(s => key(s) === key(pair));

function oldCatalog(edit = () => {}, editMap = text => text) {
  const old = structuredClone(currentCatalogPreimage());
  edit(old.coverage);
  old.impact_map = editMap(old.impact_map);
  return old;
}
const decisionOn = (old, scenarios, overrides = {}) => ({
  ...catalog, mode: 'selected', scenarios,
  scenario_coverage_fingerprint: sha(JSON.stringify(old.coverage)), product_impact_fingerprint: sha(old.impact_map), ...overrides,
});
// Edit every copy of the matching tests; a test appears once per category it belongs to.
const editTests = (coverage, match, change) => coverage.browser.forEach(entry => { entry.tests = entry.tests.flatMap(t => match(t) ? change(t) : [t]); });
const PR_PATHS = ['src/unrelated-to-the-map.ts'];
const carries = (decision, current, old, prPaths = PR_PATHS) => catalogCarries(decision, current, old, { prPaths });
const check = (edit, scenarios, editMap, prPaths) => { const old = oldCatalog(edit, editMap); return carries(decisionOn(old, scenarios), currentCatalogPreimage(), old, prPaths); };

test('the catalog changed and the change touches a selected pair: stale', () => {
  const result = check(c => editTests(c, t => has(t, P), t => [{ ...t, title: `${t.title} (older wording)` }]), [P]);
  assert.deepEqual(result, { carries: false, reason: 'selected-pair-coverage-changed', pairs: [key(P)] });
});

test('the catalog changed only in tests of other pairs: carries', () => {
  assert.equal(check(c => editTests(c, t => has(t, Q) && !has(t, P), t => [{ ...t, title: `${t.title} (older wording)` }]), [P]).carries, true);
});

test('a test that covers a selected pair and another pair is shared: a change to it is stale', () => {
  const result = check(c => editTests(c, t => has(t, P) && has(t, SHARED), t => [{ ...t, title: `${t.title} (older wording)` }]), [SHARED]);
  assert.equal(result.reason, 'selected-pair-coverage-changed');
});

test('a renamed spec of a selected pair is stale', () => {
  assert.equal(check(c => editTests(c, t => has(t, P), t => [{ ...t, file: `old/${t.file}` }]), [P]).reason, 'selected-pair-coverage-changed');
});

test('a deleted spec of a selected pair is stale', () => {
  // The old catalog had one more test for P than today's.
  const result = check(c => editTests(c, t => has(t, P) && has(t, SHARED), t => [t, { ...t, title: 'deleted since the decision' }]), [P]);
  assert.equal(result.reason, 'selected-pair-coverage-changed');
});

test('a changed API lane of a selected pair is stale; of another pair it carries', () => {
  const lane = c => { c.api[0] = { ...c.api[0], name: `${c.api[0].name}-old` }; };
  assert.equal(check(lane, [LANE]).reason, 'selected-pair-coverage-changed');
  assert.equal(check(lane, [P]).carries, true);
});

test('a pair that gained PR coverage since the decision is stale, even when no pair is selected', () => {
  // A pair without coverage could not be selected; the decision may have wanted it.
  const result = check(c => { editTests(c, t => has(t, Q), () => []); }, []);
  assert.deepEqual(result, { carries: false, reason: 'pair-newly-covered', pairs: [key(Q)] });
});

test('an empty selection carries over coverage changes of covered pairs', () => {
  assert.equal(check(c => editTests(c, t => has(t, Q), t => [{ ...t, title: `${t.title} (older wording)` }]), []).carries, true);
});

test('global catalog fields never carry', () => {
  for (const field of ['category_version', 'category_catalog_fingerprint', 'policy_version', 'selector_catalog_version', 'selector_catalog_fingerprint']) {
    const old = oldCatalog(c => editTests(c, t => has(t, Q), t => [{ ...t, title: 'older' }]));
    assert.equal(carries(decisionOn(old, [P], { [field]: 'older' }), currentCatalogPreimage(), old).reason, 'global-catalog-changed', field);
  }
});

test('an old catalog that does not hash to the decision fingerprints is stale', () => {
  const old = oldCatalog(c => editTests(c, t => has(t, Q), t => [{ ...t, title: 'older' }]));
  const decision = decisionOn(old, [P]);
  old.coverage.api = [];
  assert.equal(carries(decision, currentCatalogPreimage(), old).reason, 'old-catalog-unverified');
  // Only the impact-map hash is wrong; the coverage hash matches.
  const prose = oldCatalog(() => {}, text => `${text}\nOlder note.\n`);
  assert.equal(carries({ ...decisionOn(prose, [P]), product_impact_fingerprint: sha('another map') }, currentCatalogPreimage(), prose).reason, 'old-catalog-unverified');
});

test('anything unreadable is stale', () => {
  const current = currentCatalogPreimage();
  for (const old of [null, {}, { coverage: { browser: 'x', api: [] }, impact_map: '' }, { coverage: current.coverage }]) {
    const decision = { ...catalog, mode: 'selected', scenarios: [P], scenario_coverage_fingerprint: 'x', product_impact_fingerprint: 'y' };
    assert.equal(carries(decision, current, old).carries, false);
  }
  // An old map that no longer parses.
  const broken = oldCatalog(() => {}, text => text.replace(/^\| Feature \|/m, '| Broken |'));
  assert.equal(carries(decisionOn(broken, [P]), current, broken).reason, 'old-map-unreadable');
  // Not a selected decision.
  const old = oldCatalog(c => editTests(c, t => has(t, Q), t => [{ ...t, title: 'older' }]));
  assert.equal(carries({ ...decisionOn(old, [P]), mode: 'all' }, current, old).carries, false);
});

test('a map change in prose only carries', () => {
  assert.equal(check(() => {}, [P], text => `${text}\nOlder trailing note.\n`).carries, true);
});

// Map structure rules, on parsed structures.
const structure = (relations, extra = {}) => ({ interfaces: ['A:a', 'B:b'], features: ['f', 'g'], relations, matrix: relations, ...extra });
test('map: a mark change on a selected pair is stale, on another existing pair it carries', () => {
  const before = structure(['f:a:●', 'g:b:↗']);
  assert.deepEqual(mapChange(before, structure(['f:a:G', 'g:b:↗']), ['f:a']), { carries: false, reason: 'selected-pair-map-changed', pairs: ['f:a'] });
  assert.deepEqual(mapChange(before, structure(['f:a:●', 'g:b:G']), ['f:a']), { carries: true });
});

test('map: an added pair, feature or interface is stale; a removed unselected pair carries', () => {
  const before = structure(['f:a:●', 'g:b:↗']);
  assert.equal(mapChange(before, structure(['f:a:●', 'g:b:↗', 'g:a:G']), []).reason, 'map-pair-added');
  assert.equal(mapChange(before, structure(['f:a:●', 'g:b:↗'], { features: ['f', 'g', 'h'] }), []).reason, 'map-registry-changed');
  assert.equal(mapChange(before, structure(['f:a:●', 'g:b:↗'], { interfaces: ['A:a', 'B:b', 'C:c'] }), []).reason, 'map-registry-changed');
  assert.deepEqual(mapChange(before, structure(['f:a:●']), ['f:a']), { carries: true });
  assert.equal(mapChange(before, structure(['g:b:↗']), ['f:a']).reason, 'selected-pair-map-changed');
});

// --- Review of #1582: rules checked through catalogCarries, not only through mapChange. ---
const COPY = { feature: 'copy-independence', interface: 'inline-viewer' }; // F04 × IV is G on today's map
const F04_ROW = '| [F04 复制后的独立性](#f04) | G |';
const ANCHOR = '[src/forgeIndex.ts:912](src/forgeIndex.ts#L912)；'; // first code-evidence anchor of F04

test('a map mark change on a selected pair is stale through catalogCarries; on another pair it carries', () => {
  const older = text => { assert.equal(text.split(F04_ROW).length, 2); return text.replace(F04_ROW, '| [F04 复制后的独立性](#f04) | ↗ |'); };
  assert.deepEqual(check(() => {}, [COPY], older), { carries: false, reason: 'selected-pair-map-changed', pairs: [key(COPY)] });
  assert.equal(check(() => {}, [P], older).carries, true);
});

test('a PR path newly named in the map is stale, even under an unselected feature', () => {
  assert.equal(currentCatalogPreimage().impact_map.split(ANCHOR).length, 2);
  const older = text => text.replace(ANCHOR, '');
  assert.deepEqual(check(() => {}, [P], older, ['src/forgeIndex.ts']), { carries: false, reason: 'pr-path-newly-in-map', paths: ['src/forgeIndex.ts'] });
  assert.equal(check(() => {}, [P], older, ['src/other.ts']).carries, true);
  // A directory named in the map covers the PR's files under it.
  const dir = text => `${text}\n\n### Extra\n\n**代码证据**：[src/model/sync/](src/model/sync/)\n`;
  const withDir = currentCatalogPreimage();
  const old = oldCatalog();
  const current = { ...withDir, impact_map: dir(withDir.impact_map) };
  assert.equal(carries(decisionOn(old, [P]), current, old, ['src/model/sync/newFile.ts']).reason, 'pr-path-newly-in-map');
  // A bare file name in prose counts too.
  const bare = { ...withDir, impact_map: `${withDir.impact_map}\nSee forgeIndex.ts for the entry.\n` };
  assert.equal(carries(decisionOn(old, [P]), bare, old, ['src/forgeIndex.ts']).reason, 'pr-path-newly-in-map');
});

test('a PR path anchor moved to another feature section is stale; one removed from the map carries', () => {
  const current = currentCatalogPreimage();
  // Old map: the anchor sat under F01 instead of F04.
  const moved = text => text.replace(ANCHOR, '').replace('**代码证据**：[src/model/ApWrapper2.ts:350]', `**代码证据**：${ANCHOR}[src/model/ApWrapper2.ts:350]`);
  assert.notEqual(moved(current.impact_map), current.impact_map.replace(ANCHOR, ''));
  assert.equal(check(() => {}, [P], moved, ['src/forgeIndex.ts']).reason, 'pr-path-newly-in-map');
  // Old map had one more anchor than today's.
  const removed = text => text.replace(ANCHOR, `${ANCHOR}[src/forgeIndex.ts:999](src/forgeIndex.ts#L999)；`);
  assert.equal(check(() => {}, [P], removed, ['src/forgeIndex.ts']).carries, true);
});

test('unknown PR paths are stale', () => {
  const old = oldCatalog(c => editTests(c, t => has(t, Q), t => [{ ...t, title: 'older' }]));
  for (const prPaths of [undefined, [], 'src/a.ts', [1]]) {
    assert.equal(catalogCarries(decisionOn(old, [P]), currentCatalogPreimage(), old, { prPaths }).reason, 'pr-paths-unknown', String(prPaths));
  }
});

test('an error while comparing is stale', () => {
  const old = oldCatalog(() => {}, text => `${text}\nOlder note.\n`);
  const brokenNow = { ...currentCatalogPreimage(), impact_map: '# not a map\n' };
  assert.deepEqual(carries(decisionOn(old, [P]), brokenNow, old), { carries: false, reason: 'catalog-carry-error' });
  const malformed = oldCatalog(c => { c.browser[0] = { ...c.browser[0], tests: null }; });
  assert.deepEqual(carries(decisionOn(malformed, [P]), currentCatalogPreimage(), malformed), { carries: false, reason: 'catalog-carry-error' });
});

test('a category membership change of a selected pair is stale', () => {
  const result = check(c => { const entry = c.browser.find(e => e.scenarios.some(s => key(s) === key(P))); entry.scenarios = entry.scenarios.filter(s => key(s) !== key(P)); }, [P]);
  assert.equal(result.reason, 'selected-pair-coverage-changed');
});

test('PR coverage is judged by retired status, lite variant, PR project and API lanes on each side', () => {
  const qTests = change => c => editTests(c, t => has(t, Q), t => [change(t)]);
  for (const [name, edit] of [
    ['retired', qTests(t => ({ ...t, statuses: [...t.statuses, '@status:retired'] }))],
    ['not lite', qTests(t => ({ ...t, variants: t.variants.filter(v => v !== 'lite') }))],
    ['not a PR project', qTests(t => ({ ...t, file: `graph/${t.file.split('/').slice(1).join('/')}` }))],
    ['not a default PR spec', qTests(t => ({ ...t, default_pr_collection: false }))],
    ['no API lane', c => { c.api = []; }],
  ]) assert.equal(check(edit, []).reason, 'pair-newly-covered', name);
});

test('a PR test project list change is stale; a missing list is unreadable', () => {
  const old = oldCatalog(c => editTests(c, t => has(t, Q) && !has(t, P), t => [{ ...t, title: 'older' }]));
  assert.ok(Array.isArray(currentCatalogPreimage().pr_test_projects));
  const fewer = { ...old, pr_test_projects: old.pr_test_projects.slice(1) };
  assert.equal(carries(decisionOn(old, [P]), currentCatalogPreimage(), fewer).reason, 'pr-test-projects-changed');
  const { pr_test_projects: _, ...missing } = old;
  assert.equal(carries(decisionOn(old, [P]), currentCatalogPreimage(), missing).reason, 'old-catalog-unreadable');
  assert.equal(carries(decisionOn(old, [P]), currentCatalogPreimage(), old).carries, true);
});

test('a PR path anchor moved between rows of one table is stale', () => {
  // The Interface 目录 table is one heading section; each row is one interface.
  const anchor = '[src/forgeIndex.ts:1075](src/forgeIndex.ts#L1075)';
  const edRow = /^(\| ED \| .*\| )(\[src\/model\/globals\/forgeGlobal\.ts:227\][^|]*\|)$/m;
  const ivRow = /^(\| IV \| .*\| )\[src\/forgeIndex\.ts:1075\]\(src\/forgeIndex\.ts#L1075\)( \|)$/m;
  const current = currentCatalogPreimage().impact_map;
  assert.match(current, ivRow);
  assert.match(current, edRow);
  // Old map: the anchor sat in the ED row, not the IV row.
  const moved = text => text.replace(ivRow, (_, head, tail) => `${head}[src/other.ts:1](src/other.ts#L1)${tail}`).replace(edRow, (_, head, tail) => `${head}${anchor}；${tail}`);
  assert.equal(check(() => {}, [P], moved, ['src/forgeIndex.ts']).reason, 'pr-path-newly-in-map');
  // The same row with other text changed: carries.
  const sameRow = text => text.replace(ivRow, (_, head, tail) => `${head.replace('各格式有独立查看器', '各格式各有查看器')}${anchor}${tail}`);
  assert.equal(check(() => {}, [P], sameRow, ['src/forgeIndex.ts']).carries, true);
});
