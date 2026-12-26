import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import yaml from 'js-yaml';

// tests/e2e-tests/mermaid-engines is the only suite that renders in WebKit, the
// engine where blank Mermaid label lines failed, and in Firefox, the engine that
// accepts a cut-off module. These checks keep it running in both pipelines, with
// every engine installed.
const read = file => readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8');

for (const name of ['pr-checks', 'main-build-preparation']) {
  test(`${name} runs the Mermaid engine tests with every engine installed`, () => {
    const steps = yaml.load(read(`.github/workflows/${name}.yml`)).jobs['preview-e2e'].steps;
    const install = steps.findIndex(step => step.name === 'Install Playwright browsers');
    const libraries = steps.findIndex(step => step.name === 'Install WebKit and Firefox system libraries');
    const gate = steps.findIndex(step => step.run === 'pnpm test:mermaid-engines');
    const browsers = steps[install].run.match(/playwright install --with-deps ([a-z ]+)$/)[1].split(' ');
    assert.deepEqual(browsers, ['chromium', 'webkit', 'firefox']);
    // Chromium runs without extra libraries on a cache hit, as before.
    assert.match(steps[libraries].run, /playwright install-deps webkit firefox$/);
    // The cache key names the browsers. If it did not change with the list, an
    // old cache would hit, the install would be skipped, and a browser be missing.
    const cache = steps.find(step => step.id === 'pw-cache').with;
    assert.ok(cache.key.includes(`-pw-${browsers.join('-')}-\${{`), cache.key);
    assert.equal(cache['restore-keys'], undefined);
    assert.equal(steps[install].if, "steps.pw-cache.outputs.cache-hit != 'true'");
    assert.equal(steps[libraries].if, "steps.pw-cache.outputs.cache-hit == 'true'");
    assert.ok(install < gate && libraries < gate);
    // A conditional or non-blocking step is a gate that can quietly stop gating.
    assert.equal(steps[gate].if, undefined);
    assert.equal(steps[gate]['continue-on-error'], undefined);
  });
}

test('the engine suite covers WebKit, Chromium and Firefox', () => {
  assert.match(JSON.parse(read('package.json')).scripts['test:mermaid-engines'], /-c playwright\.mermaid-engines\.config\.ts$/);
  const config = read('tests/e2e-tests/playwright.mermaid-engines.config.ts');
  for (const engine of ['webkit', 'chromium', 'firefox']) assert.match(config, new RegExp(`name: '${engine}'`));
});
