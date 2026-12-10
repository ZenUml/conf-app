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
const check = (edit, scenarios, editMap) => { const old = oldCatalog(edit, editMap); return catalogCarries(decisionOn(old, scenarios), currentCatalogPreimage(), old); };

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
    assert.equal(catalogCarries(decisionOn(old, [P], { [field]: 'older' }), currentCatalogPreimage(), old).reason, 'global-catalog-changed', field);
  }
});

test('an old catalog that does not hash to the decision fingerprints is stale', () => {
  const old = oldCatalog(c => editTests(c, t => has(t, Q), t => [{ ...t, title: 'older' }]));
  const decision = decisionOn(old, [P]);
  old.coverage.api = [];
  assert.equal(catalogCarries(decision, currentCatalogPreimage(), old).reason, 'old-catalog-unverified');
  assert.equal(catalogCarries({ ...decision, product_impact_fingerprint: 'x' }, currentCatalogPreimage(), oldCatalog()).reason, 'old-catalog-unverified');
});

test('anything unreadable is stale', () => {
  const current = currentCatalogPreimage();
  for (const old of [null, {}, { coverage: { browser: 'x', api: [] }, impact_map: '' }, { coverage: current.coverage }]) {
    const decision = { ...catalog, mode: 'selected', scenarios: [P], scenario_coverage_fingerprint: 'x', product_impact_fingerprint: 'y' };
    assert.equal(catalogCarries(decision, current, old).carries, false);
  }
  // An old map that no longer parses.
  const broken = oldCatalog(() => {}, text => text.replace(/^\| Feature \|/m, '| Broken |'));
  assert.equal(catalogCarries(decisionOn(broken, [P]), current, broken).reason, 'old-map-unreadable');
  // Not a selected decision.
  const old = oldCatalog(c => editTests(c, t => has(t, Q), t => [{ ...t, title: 'older' }]));
  assert.equal(catalogCarries({ ...decisionOn(old, [P]), mode: 'all' }, current, old).carries, false);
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
