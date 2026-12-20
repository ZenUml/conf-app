import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';

for (const project of ['forge-console', 'local-crm']) {
  test(`${project} uses patched Vite and Rolldown (GHSA-p4f5-76q4-ffq7)`, () => {
    const fromProject = createRequire(new URL(`../../${project}/package.json`, import.meta.url));
    const fromVite = createRequire(fromProject.resolve('vite/package.json'));
    const vite = fromProject('vite/package.json').version;
    const rolldown = fromVite('rolldown/package.json').version;
    console.log(project, { vite, rolldown });
    const [major, minor, patch] = vite.split('.').map(Number);
    assert.ok(major > 8 || (major === 8 && (minor > 3 || (minor === 3 && patch >= 7))), vite);
    const [rMajor, rMinor, rPatch] = rolldown.split('.').map(Number);
    assert.ok(rMajor > 1 || (rMajor === 1 && (rMinor > 2 || (rMinor === 2 && rPatch >= 17))), rolldown);
  });
}
