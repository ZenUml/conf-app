// @vitest-environment node
// The cloud spot check (tests/e2e-tests/spot): what it accepts, what it reports,
// and that nothing in it joins the smoke suite or PR E2E.
import { execFileSync, spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SPOT_APPS, checkRows, parseRequest, passed, prBuildVersion, playwrightArgs, summary } from '../e2e-tests/spot/request.mjs';
import { APP_PROFILES } from '../e2e-tests/config/apps';

const cwd = resolve(__dirname, '../e2e-tests');
const request = { app: 'zenuml-lite@prod', expectedVersion: 'v2026.12.302338-lite' };

describe('spot check request', () => {
  it('runs only on profiles of our own sites, with the matching variant', () => {
    for (const [app, variant] of Object.entries(SPOT_APPS)) {
      expect(APP_PROFILES[app]?.productType, app).toBe(variant);
    }
    expect(() => parseRequest({ ...request, app: 'someone@prod' })).toThrow(/APP must be one of/);
    expect(() => parseRequest({ ...request, app: 'toString' })).toThrow(/APP must be one of/);
  });

  it('accepts a release tag or a CI build of the same variant', () => {
    expect(parseRequest(request).expectedVersion).toBe('v2026.12.302338-lite');
    const ci = `ci-${'a'.repeat(40)}-full`;
    expect(parseRequest({ app: 'zenuml-full@stg', expectedVersion: ci }).expectedVersion).toBe(ci);
    expect(() => parseRequest({ ...request, expectedVersion: 'v2026.12.302338-full' })).toThrow(/is for full/);
    expect(() => parseRequest({ ...request, expectedVersion: '' })).toThrow(/must look like/);
  });

  it('names a PR build by the PR number and its head commit', () => {
    const head = 'b'.repeat(40), repository = 'o/r';
    const pr = { state: 'open', head: { sha: head, repo: { full_name: repository } } };
    expect(prBuildVersion(pr, { repository, number: '12' })).toBe(`pr-12-${head}`);
    // A given version is checked as given: the run then fails when the site loads another commit.
    const other = `pr-12-${'c'.repeat(40)}`;
    expect(prBuildVersion(pr, { repository, number: '12', expected: other })).toBe(other);
    expect(parseRequest({ app: 'zenuml-lite@pr', expectedVersion: other }).prNumber).toBe('12');
    expect(() => prBuildVersion(pr, { repository, number: '12', expected: `pr-13-${head}` })).toThrow(/PR 12/);
    expect(() => parseRequest({ app: 'zenuml-lite@pr', expectedVersion: `ci-${head}-lite` })).toThrow(/pr-<number>/);
    expect(() => parseRequest({ ...request, expectedVersion: `pr-12-${head}` })).toThrow(/must look like/);
  });

  it('refuses a fork, a closed PR and anything but a PR number', () => {
    const repository = 'o/r';
    const pr = { state: 'open', head: { sha: 'b'.repeat(40), repo: { full_name: repository } } };
    expect(() => prBuildVersion({ ...pr, head: { ...pr.head, repo: { full_name: 'fork/r' } } }, { repository, number: '12' })).toThrow(/fork/);
    expect(() => prBuildVersion({ ...pr, head: { ...pr.head, repo: null } }, { repository, number: '12' })).toThrow(/fork/);
    expect(() => prBuildVersion({ ...pr, state: 'closed' }, { repository, number: '12' })).toThrow(/open/);
    for (const number of ['', '0', '1 2', '1;id', '../1']) expect(() => prBuildVersion(pr, { repository, number }), number).toThrow(/PR number/);
  });

  it('takes a spec file name or a tag, never a path, an option or shell text', () => {
    expect(playwrightArgs(parseRequest({ ...request, spec: 'view-and-edit.spec.ts' }))).toContain('spot/view-and-edit.spec.ts');
    expect(playwrightArgs(parseRequest({ ...request, spec: '@view-edit' })).slice(-2)).toEqual(['--grep', '@view-edit']);
    for (const spec of ['../tests/insert/graph.spec.ts', '--update-snapshots', '@a; echo x', '$(id).spec.ts']) {
      expect(() => parseRequest({ ...request, spec }), spec).toThrow(/Spec must be/);
    }
  });

  it('passes only when a check ran and nothing failed', () => {
    const report = (version: string, spot: string) => ({ suites: [
      { specs: [{ title: 'authenticate', tests: [{ projectName: 'auth', results: [{ status: 'passed' }] }] }] },
      { specs: [{ title: 'version', tests: [{ projectName: 'version', results: [{ status: version }] }] }] },
      { suites: [{ specs: [{ title: 'view', tests: [{ projectName: 'spot', results: spot ? [{ status: spot }] : [] }] }] }] },
    ] });
    expect(passed(checkRows(report('passed', 'passed')))).toBe(true);
    const wrongVersion = checkRows(report('failed', ''));
    expect(wrongVersion.map((row) => row.result)).toEqual(['FAIL', 'NOT RUN']);
    expect(passed(wrongVersion)).toBe(false);
    expect(passed([])).toBe(false);
    expect(summary(parseRequest(request), [])).toContain('No check matched');
  });
});

describe('spot specs stay out of the normal suites', () => {
  const env = { PATH: process.env.PATH, HOME: process.env.HOME, CI: 'true', APP: 'zenuml-lite@stg', ATLASSIAN_OTP: 'JBSWY3DPEHPK3PXP', DOTENV_CONFIG_PATH: '/nonexistent' };
  const list = (args: string[]) => execFileSync('pnpm', ['exec', 'playwright', 'test', '--list', ...args], { cwd, env, encoding: 'utf8' });

  it('is not collected by the default config, and the spot config runs the version gate first', () => {
    expect(list([])).not.toMatch(/spot\//);
    const spot = list(['-c', 'spot/playwright.config.ts', '--grep', '@view-edit']);
    expect(spot).toContain('[version] › spot/version.setup.ts');
    expect(spot).toContain('[spot] › spot/view-and-edit.spec.ts');
  }, 60_000);

  it('run.mjs stops on a bad request before it starts a browser', () => {
    const run = spawnSync('node', ['spot/run.mjs', '--validate'], { cwd, env: { ...env, APP: 'x', EXPECTED_APP_VERSION: 'x' }, encoding: 'utf8' });
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('::error::');
  });
});
