import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';

for (const project of ['.', 'forge-console', 'local-crm']) {
  test(`${project} Vitest resolves patched Vite (GHSA-p4f5-76q4-ffq7)`, () => {
    const fromProject = createRequire(new URL(`../../${project}/package.json`, import.meta.url));
    const fromVitest = createRequire(fromProject.resolve('vitest/package.json'));
    const vitest = fromProject('vitest/package.json').version;
    const vite = fromVitest('vite/package.json').version;
    console.log(project, { vitest, vite });
    const [major, minor, patch] = vite.split('.').map(Number);
    assert.ok(major > 8 || (major === 8 && (minor > 3 || (minor === 3 && patch >= 7)))
      || (major === 7 && (minor > 3 || (minor === 3 && patch >= 8))), vite);
    if (project === '.') assert.equal(fromProject('@vitest/coverage-v8/package.json').version, vitest);
  });
}
