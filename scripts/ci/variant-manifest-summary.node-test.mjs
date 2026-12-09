import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import test from 'node:test'

import { SNAPSHOT_PATH, allSummaries, serialize, summarize } from './variant-manifest-summary.mjs'

const hasYq = spawnSync('yq', ['--version']).status === 0

test('summarize keeps module keys, remotes, scopes and egress, sorted', () => {
  const summary = summarize({
    app: { licensing: { enabled: true } },
    modules: { macro: [{ key: 'b' }, { key: 'a' }], 'confluence:pageBanner': [{ key: 'x' }] },
    remotes: [{ key: 'connect', operations: ['storage', 'compute'] }],
    permissions: {
      scopes: ['write:a', 'read:a'],
      external: { fetch: { backend: ['https://b', { remote: 'connect' }] }, images: ['https://i'] },
    },
  })
  assert.deepEqual(summary, {
    licensing: true,
    modules: { 'confluence:pageBanner': ['x'], macro: ['a', 'b'] },
    remotes: ['connect: compute, storage'],
    scopes: ['read:a', 'write:a'],
    external: { fetch: { backend: ['https://b', '{"remote":"connect"}'] }, images: ['https://i'] },
    content: null,
  })
})

// A change to manifest.yml or to a variant's edits in scripts/forge-wizard.mjs
// that changes what a variant ships must come with this snapshot, so the
// per-variant difference is reviewed (#904). Regenerate with
//   node scripts/ci/variant-manifest-summary.mjs --update
test('each variant manifest matches the committed snapshot', { skip: !hasYq && 'yq not installed' }, () => {
  assert.equal(
    serialize(allSummaries()),
    fs.readFileSync(SNAPSHOT_PATH, 'utf8'),
    'Run `node scripts/ci/variant-manifest-summary.mjs --update` and review the diff',
  )
})
