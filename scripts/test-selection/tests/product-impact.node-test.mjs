import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FEATURES, INTERFACES, SCENARIOS, parseProductImpact, validScenarios, scenarioTag } from '../../../tests/e2e-tests/config/product-impact.mjs';
import { dependencyTagsForScenarios } from '../../../tests/e2e-tests/config/scenario-dependencies.mjs';
const document = readFileSync(new URL('../../../IMPACT-MAP.md', import.meta.url), 'utf8');

test('document registry and both matrix views produce typed known pairs', () => {
  assert.ok(FEATURES.includes('editing'));
  assert.ok(INTERFACES.includes('editor'));
  assert.ok(validScenarios([{feature:'editing',interface:'editor'}]));
  assert.ok(validScenarios([{feature:'document-export',interface:'document-export'}]));
  assert.equal(scenarioTag({feature:'editing',interface:'editor'}),'@scenario:editing:editor');
  assert.ok(SCENARIOS.length > FEATURES.length);
});
test('unknown, duplicate, unpaired and extra-field scenarios are rejected', () => {
  for (const pairs of [null, ['editing'], [{feature:'editing'}], [{feature:'no-such-feature',interface:'editor'}],
    [{feature:'editing',interface:'page-banner'}], [{feature:'editing',interface:'editor',reason:'extra'}],
    [{feature:'editing',interface:'editor'},{feature:'editing',interface:'editor'}]]) assert.equal(validScenarios(pairs),false);
});
test('a matrix edit without its contract cannot silently authorize a new pair', () => {
  const bad = document.replace(/(\| \[F02 [^\n]*?\|) · \|/, '$1 ● |');
  assert.notEqual(bad,document);
  assert.throws(()=>parseProductImpact(bad), /disagree/);
  assert.throws(()=>parseProductImpact('no registry'),/registry/);
});
test('known dependencies remain a floor without selecting unrelated parent categories', () => {
  assert.deepEqual(dependencyTagsForScenarios([]),[]);
  const tags=dependencyTagsForScenarios([{feature:'view-source',interface:'inline-viewer'}]);
  assert.ok(tags.every(tag=>tag.startsWith('@test:')));
  assert.throws(()=>dependencyTagsForScenarios([{feature:'unknown',interface:'editor'}]),/Invalid/);
});


test('opt-in byline activation stays mapped but cannot authorize default PR coverage', async () => {
  const { hasPrCoverage, SCENARIO_TESTS } = await import('../../../tests/e2e-tests/config/scenario-coverage.mjs');
  const { optInTestIgnores, isDefaultPrSpec } = await import('../../../tests/e2e-tests/config/test-discovery-policy.mjs');
  assert.equal(validScenarios([{feature:'prepared-diagram-activation',interface:'byline-activation'}]),true);
  assert.equal(hasPrCoverage({feature:'prepared-diagram-activation',interface:'byline-activation'}),false);
  assert.ok(SCENARIO_TESTS.some(t=>t.file==='insert/byline-activation.spec.ts'&&t.execution.includes('@execution:opt-in')));
  assert.deepEqual(optInTestIgnores({}),['**/byline-activation.spec.ts']);
  assert.deepEqual(optInTestIgnores({BYLINE_ACTIVATION_LIVE:'1'}),[]);
  assert.equal(isDefaultPrSpec('insert/byline-activation.spec.ts'),false);
});

// A synthetic map in the same format, so each structural edit is explicit.
const mini = (cells = '● | ·', relations = '`alpha` ●', prose = 'evidence one', codes = ['AA', 'BB']) => `| 短码 | Interface ID | 交互面与边界 | 入口证据 |
| --- | --- | --- | --- |
| ${codes[0]} | \`alpha\` — Alpha | first | a |
| ${codes[1]} | \`beta\` — Beta | second | b |

| Feature | ${codes[0]} • alpha | ${codes[1]} • beta |
| --- | --- | --- |
| [F01 One](#f01) | ${cells} |

### F01 · One — \`one\`

**交互面**：${relations}。
**代码证据**：${prose}
`;

test('the structure fingerprint ignores prose and evidence but not pairs, marks or the registry', async () => {
  const { productImpactStructureFingerprint, PRODUCT_IMPACT_STRUCTURE_FINGERPRINT } = await import('../../../tests/e2e-tests/config/product-impact.mjs');
  const base = productImpactStructureFingerprint(mini());
  assert.match(base, /^[a-f0-9]{64}$/);
  assert.equal(PRODUCT_IMPACT_STRUCTURE_FINGERPRINT, productImpactStructureFingerprint(document));
  // Same pairs, same marks: contract prose, evidence links and registry descriptions may change.
  assert.equal(productImpactStructureFingerprint(mini(undefined, undefined, 'evidence two, with [a link](src/x.ts#L1)')), base);
  assert.equal(productImpactStructureFingerprint(mini().replace('| first |', '| first, reworded |')), base);
  // A changed mark, an added pair, or a changed interface code is structural.
  assert.notEqual(productImpactStructureFingerprint(mini('G | ·', '`alpha` G')), base);
  assert.notEqual(productImpactStructureFingerprint(mini('G | ·')), base, 'matrix mark alone');
  assert.notEqual(productImpactStructureFingerprint(mini(undefined, '`alpha` G')), base, 'contract mark alone');
  assert.notEqual(productImpactStructureFingerprint(mini('● | ●', '`alpha` ●；`beta` ●')), base);
  assert.notEqual(productImpactStructureFingerprint(mini(undefined, undefined, undefined, ['AA', 'BC'])), base);
});
