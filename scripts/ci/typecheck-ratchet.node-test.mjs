import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  BASELINE_PATH,
  compareWithBaseline,
  countErrorsByFile,
  DEFAULTS,
  parseArgs,
  serializeBaseline,
  total,
} from './typecheck-ratchet.mjs';

const SAMPLE = [
  "src/a.ts(1,10): error TS2305: Module '\"vue\"' has no exported member 'ref'.",
  "src/a.ts(4,3): error TS2322: Type 'string' is not assignable to type 'number'.",
  "src/components/B.vue(12,5): error TS2339: Property 'state' does not exist on type 'X'.",
  "  Type 'Y' is missing the following properties from type 'Z': a, b",
  'tests\\unit\\c.spec.ts(2,1): error TS2578: Unused \'@ts-expect-error\' directive.',
  'Found 4 errors in 3 files.',
].join('\n');

test('counts error lines per file and ignores continuation and summary lines', () => {
  assert.deepEqual(countErrorsByFile(SAMPLE), {
    'src/a.ts': 2,
    'src/components/B.vue': 1,
    'tests/unit/c.spec.ts': 1,
  });
});

test('a file above its baseline is a regression', () => {
  const { regressions, improvements } = compareWithBaseline({ 'src/a.ts': 3 }, { 'src/a.ts': 2 });
  assert.deepEqual(regressions, [{ file: 'src/a.ts', baseline: 2, current: 3 }]);
  assert.deepEqual(improvements, []);
});

test('a new file with errors is a regression from zero', () => {
  const { regressions } = compareWithBaseline({ 'src/new.ts': 1 }, {});
  assert.deepEqual(regressions, [{ file: 'src/new.ts', baseline: 0, current: 1 }]);
});

test('fewer errors, or a file that is now clean, is an improvement and passes', () => {
  const { regressions, improvements } = compareWithBaseline(
    { 'src/a.ts': 1 },
    { 'src/a.ts': 2, 'src/b.ts': 4 },
  );
  assert.deepEqual(regressions, []);
  assert.deepEqual(improvements, [
    { file: 'src/a.ts', baseline: 2, current: 1 },
    { file: 'src/b.ts', baseline: 4, current: 0 },
  ]);
});

test('equal counts pass with nothing to report', () => {
  const result = compareWithBaseline({ 'src/a.ts': 2 }, { 'src/a.ts': 2 });
  assert.deepEqual(result, { regressions: [], improvements: [] });
});

test('baseline is serialized with sorted keys and a trailing newline', () => {
  assert.equal(serializeBaseline({ 'b.ts': 1, 'a.ts': 2 }), '{\n  "a.ts": 2,\n  "b.ts": 1\n}\n');
});

test('committed baseline is sorted, positive and in the serialized form', () => {
  const raw = readFileSync(BASELINE_PATH, 'utf8');
  const baseline = JSON.parse(raw);
  assert.equal(raw, serializeBaseline(baseline));
  for (const [file, count] of Object.entries(baseline)) {
    assert.ok(Number.isInteger(count) && count > 0, `${file} has count ${count}`);
  }
  assert.ok(total(baseline) > 0);
});

test('parseArgs defaults to the root vue-tsc project', () => {
  assert.deepEqual(parseArgs([]), { ...DEFAULTS, command: 'check', input: null });
});

test('parseArgs takes a project, baseline, compiler and input', () => {
  assert.deepEqual(
    parseArgs(['update', '--project', 'tsconfig.functions.json', '--baseline', 'b.json', '--compiler', 'tsc', '--input', 'out.txt']),
    { command: 'update', project: 'tsconfig.functions.json', baseline: 'b.json', compiler: 'tsc', input: 'out.txt' },
  );
});

test('parseArgs rejects unknown options and compilers', () => {
  assert.throws(() => parseArgs(['check', '--nope', 'x']), /Unknown or incomplete option/);
  assert.throws(() => parseArgs(['check', '--project']), /Unknown or incomplete option/);
  assert.throws(() => parseArgs(['check', '--compiler', 'esbuild']), /Unsupported compiler/);
});

test('committed functions baseline is sorted, positive and in the serialized form', () => {
  const file = path.join(path.dirname(BASELINE_PATH), 'typecheck-baseline.functions.json');
  const raw = readFileSync(file, 'utf8');
  const baseline = JSON.parse(raw);
  assert.equal(raw, serializeBaseline(baseline));
  // Keys may lie outside functions/: tsc also checks files that functions/ imports
  // (for example tools/architecture-tokens/extract.ts), and counts their errors.
  for (const [name, count] of Object.entries(baseline)) {
    assert.ok(!path.isAbsolute(name) && !name.startsWith('..'), `${name} is not a repo-relative path`);
    assert.ok(Number.isInteger(count) && count > 0, `${name} has count ${count}`);
  }
});
