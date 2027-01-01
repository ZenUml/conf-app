// @vitest-environment node
//
// tests/setup/shared-graph-reset.ts cleans up between spec files, so only a run with
// several files in one worker can test it. This starts one, in a fixed order.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('../..', import.meta.url));

describe('shared-graph-reset', { timeout: 60_000 }, () => {
  it('gives the next file working animation frames and none of the timers left behind', () => {
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('VITEST')));
    const run = spawnSync(process.execPath, [
      'node_modules/vitest/vitest.mjs', '--run', '--reporter=verbose', '--no-color',
      '--config', 'tests/setup/fixtures/shared-worker/vitest.config.mjs',
    ], { cwd: root, env, encoding: 'utf8' });
    const output = run.stdout + run.stderr;
    expect(run.status, output).toBe(0);
    expect(output).toMatch(/Tests\s+4 passed \(4\)/);
  });
});
