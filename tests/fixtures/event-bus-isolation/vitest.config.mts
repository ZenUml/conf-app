// Run by tests/unit/eventBusIsolation.spec.ts: the same shared-graph setup as
// the unit suite (isolate: false), with both fixture files in one worker.
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

const root = fileURLToPath(new URL('../../..', import.meta.url))

export default defineConfig({
  root,
  resolve: { alias: { '@': fileURLToPath(new URL('../../../src', import.meta.url)) } },
  test: {
    include: ['tests/fixtures/event-bus-isolation/*.fixture.ts'],
    isolate: false,
    pool: 'forks',
    poolOptions: { forks: { singleFork: true } },
    setupFiles: ['./tests/setup/shared-graph-reset.ts'],
  },
})
