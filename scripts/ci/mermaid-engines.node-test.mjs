import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import yaml from 'js-yaml';

// tests/e2e-tests/mermaid-engines is the only suite that renders in WebKit, the
// engine where blank Mermaid label lines failed. These checks keep it running
// in both pipelines, with WebKit installed.
const read = file => readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8');

for (const name of ['pr-checks', 'main-build-preparation']) {
  test(`${name} runs the Mermaid engine tests with WebKit installed`, () => {
    const steps = yaml.load(read(`.github/workflows/${name}.yml`)).jobs['preview-e2e'].steps;
    const install = steps.findIndex(step => step.name === 'Install Playwright browsers');
    const libraries = steps.findIndex(step => step.name === 'Install WebKit system libraries');
    const gate = steps.findIndex(step => step.run === 'pnpm test:mermaid-engines');
    assert.match(steps[install].run, /playwright install chromium webkit$/);
    assert.equal(steps[libraries].run, 'scripts/ci/install-webkit-libraries.sh');
    // The browser cache does not hold the libraries, so a cache hit needs them too.
    assert.equal(steps[libraries].if, undefined);
    assert.ok(install < gate && libraries < gate);
    // A conditional or non-blocking step is a gate that can quietly stop gating.
    assert.equal(steps[gate].if, undefined);
    assert.equal(steps[gate]['continue-on-error'], undefined);
  });
}

test('the engine suite covers WebKit and Chromium', () => {
  assert.match(JSON.parse(read('package.json')).scripts['test:mermaid-engines'], /-c playwright\.mermaid-engines\.config\.ts$/);
  const config = read('tests/e2e-tests/playwright.mermaid-engines.config.ts');
  for (const engine of ['webkit', 'chromium']) assert.match(config, new RegExp(`name: '${engine}'`));
});

test('no workflow runs an apt install through Playwright without a time limit', () => {
  const dir = new URL('../../.github/workflows/', import.meta.url);
  for (const file of readdirSync(dir)) {
    assert.doesNotMatch(readFileSync(new URL(file, dir), 'utf8'), /playwright install(-deps| --with-deps)/, file);
  }
});

test('two stalled mirrors fail within two minutes without starting dpkg', () => {
  // Intercept every privileged command. Simulate GNU timeout without waiting.
  const script = fileURLToPath(new URL('./install-webkit-libraries.sh', import.meta.url));
  const result = spawnSync('bash', ['-c', `
    sudo() {
      echo "$*"
      if [[ $1 == timeout ]]; then return 124; fi
      if [[ $1 == tee ]]; then cat; fi
    }
    source "$0"
  `, script], { encoding: 'utf8' });
  assert.equal(result.status, 124, result.stderr);
  assert.doesNotMatch(result.stdout, /^apt-get .*install/m);
  const attempts = [...result.stdout.matchAll(/^timeout -k (\d+) (\d+) .* install-deps webkit$/gm)];
  assert.equal(attempts.length, 2, result.stdout);
  const seconds = attempts.reduce((sum, [, grace, limit]) => sum + Number(grace) + Number(limit), 0);
  assert.ok(seconds <= 120, `two stalled downloads can take ${seconds}s`);
});
