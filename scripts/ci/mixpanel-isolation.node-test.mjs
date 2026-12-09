import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import yaml from 'js-yaml';

for (const name of ['pr-checks', 'main-build-preparation']) {
  test(`${name} gates on the offline Mixpanel browser regression with installed Chromium`, () => {
    const workflow = yaml.load(readFileSync(new URL(`../../.github/workflows/${name}.yml`, import.meta.url), 'utf8'));
    const steps = workflow.jobs['preview-e2e'].steps;
    const index = stepName => steps.findIndex(step => step.name === stepName);
    const isolation = index('Verify Mixpanel isolation without network egress');
    assert.ok(isolation >= 0);
    // Dependencies, browser cache and Chromium come from one composite action.
    // pr-checks uses the composite action; main-build-preparation keeps the inline
    // steps (it checks out an older source SHA, which may lack the action).
    const toolchain = steps.findIndex(step => step.uses === './.github/actions/e2e-toolchain' || step.name === 'Install Playwright browsers');
    assert.ok(toolchain >= 0, 'E2E toolchain action is present');
    assert.ok(toolchain < isolation);
    assert.ok(index('Run preview specs against a local Vite dev server') >= 0);
    assert.ok(isolation < index('Run preview specs against a local Vite dev server'));
    assert.equal(steps[isolation].run,
      'cd tests/e2e-tests && pnpm exec playwright test -c playwright.mixpanel-isolation.config.ts');
  });
}

test('the E2E toolchain action installs deps, then caches and installs Chromium', () => {
  const action = yaml.load(readFileSync(new URL('../../.github/actions/e2e-toolchain/action.yml', import.meta.url), 'utf8'));
  const names = action.runs.steps.map(step => step.name);
  assert.deepEqual(names, ['Install E2E test dependencies', 'Cache Playwright browsers', 'Install Playwright browsers']);
  const cache = action.runs.steps[1];
  assert.equal(cache.with.key, "${{ runner.os }}-pw-${{ hashFiles('tests/e2e-tests/pnpm-lock.yaml') }}");
  assert.equal(cache.with.path, '~/.cache/ms-playwright');
  assert.match(action.runs.steps[0].run, /cd tests\/e2e-tests && pnpm install --ignore-workspace/);
  assert.match(action.runs.steps[2].run, /pnpm exec playwright install --with-deps chromium/);
});
