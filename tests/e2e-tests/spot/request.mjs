// What a cloud spot check may be asked to do. Pure functions, so
// tests/unit/spotCheckRequest.spec.ts can check them without a browser.

/** Our own sites only. Every id is a profile in ../config/apps.ts. */
export const SPOT_APPS = {
  'zenuml-lite@stg': 'lite',
  'zenuml-full@stg': 'full',
  'diagramly@stg': 'diagramly',
  'zenuml-lite@prod': 'lite',
  'zenuml-full@prod': 'full',
  'diagramly@prod': 'diagramly',
};

// VITE_APP_VERSION: a release tag (v2026.12.302338-lite) or a CI staging build
// (ci-<commit>-lite).
const VERSION = /^(?:v\d{4}\.\d{1,2}\.\d{4,8}|ci-[0-9a-f]{40})-(lite|full|diagramly)$/;
const SPEC_FILE = /^[a-z0-9][a-z0-9-]*\.spec\.ts$/;
const TAG = /^@[a-z0-9][a-z0-9:-]*$/;

export function parseRequest({ app, spec = '', expectedVersion = '' }) {
  if (!Object.hasOwn(SPOT_APPS, app ?? '')) {
    throw new Error(`APP must be one of: ${Object.keys(SPOT_APPS).join(', ')}`);
  }
  const match = VERSION.exec(expectedVersion);
  if (!match) throw new Error('Expected version must look like v2026.12.302338-lite or ci-<40 hex>-lite');
  if (match[1] !== SPOT_APPS[app]) throw new Error(`Expected version is for ${match[1]}, but ${app} is ${SPOT_APPS[app]}`);
  if (spec && !SPEC_FILE.test(spec) && !TAG.test(spec)) {
    throw new Error('Spec must be empty, a file name in tests/e2e-tests/spot (name.spec.ts) or a tag (@name)');
  }
  return { app, expectedVersion, file: SPEC_FILE.test(spec) ? spec : '', tag: TAG.test(spec) ? spec : '' };
}

export function playwrightArgs({ file, tag }) {
  return ['test', '-c', 'spot/playwright.config.ts', ...(file ? [`spot/${file}`] : []), ...(tag ? ['--grep', tag] : [])];
}

const VERDICT = { passed: 'PASS', failed: 'FAIL', timedOut: 'FAIL', interrupted: 'FAIL', skipped: 'NOT RUN' };

/** One row per test from Playwright's JSON report. Titles only: the summary is public. */
export function checkRows(report) {
  const rows = [];
  const walk = (suite) => {
    for (const spec of suite.specs ?? []) {
      for (const test of spec.tests ?? []) {
        const status = test.results?.at(-1)?.status ?? 'skipped';
        rows.push({ project: test.projectName, title: spec.title, result: VERDICT[status] ?? 'FAIL' });
      }
    }
    (suite.suites ?? []).forEach(walk);
  };
  (report.suites ?? []).forEach(walk);
  return rows.filter((row) => row.project !== 'auth');
}

/** A run proves something only when a check ran and nothing failed. */
export function passed(rows) {
  return rows.some((row) => row.project === 'spot' && row.result === 'PASS') && rows.every((row) => row.result === 'PASS');
}

export function summary({ app, expectedVersion }, rows) {
  return [
    `### Spot check: ${app}, expected \`${expectedVersion}\` — ${passed(rows) ? 'PASS' : 'FAIL'}`,
    '',
    '| Check | Result |',
    '|---|---|',
    ...rows.map((row) => `| ${row.title.replaceAll('|', '\\|')} | ${row.result} |`),
    ...(rows.some((row) => row.project === 'spot') ? [] : ['| No check matched the requested spec or tag | FAIL |']),
    '',
  ].join('\n');
}
