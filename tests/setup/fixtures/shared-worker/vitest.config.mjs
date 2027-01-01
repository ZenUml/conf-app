// Runs the fixtures beside it in one worker, in name order, with the unit suite's
// own environment and reset file. Started by tests/unit/sharedGraphReset.spec.ts.
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const byName = (files) => [...files].sort((a, b) => a.moduleId.localeCompare(b.moduleId));

export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  test: {
    include: ['*.fixture.ts'],
    environment: fileURLToPath(new URL('../../persistent-jsdom-environment.ts', import.meta.url)),
    setupFiles: [fileURLToPath(new URL('../../shared-graph-reset.ts', import.meta.url))],
    isolate: false,
    poolOptions: { forks: { singleFork: true } },
    sequence: { sequencer: class { shard(files) { return files; } sort(files) { return byName(files); } } },
  },
});
