// @vitest-environment node
import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { expect, it } from 'vitest'

// A listener left on the app-wide EventBus by one spec file must not fire in the
// next file of the same worker. It did: the forgeIndex listeners registered by
// one spec answered GenericViewer.spec's events and failed the run with
// unhandled rejections, in the file orders that put them in that sequence.
it('drops EventBus listeners between the spec files of one worker', () => {
  const run = spawnSync(process.execPath, [
    resolve('node_modules/vitest/vitest.mjs'), '--run',
    '--config', 'tests/fixtures/event-bus-isolation/vitest.config.mts',
  ], { encoding: 'utf8' })

  expect(run.status, run.stdout + run.stderr).toBe(0)
}, 60_000)
