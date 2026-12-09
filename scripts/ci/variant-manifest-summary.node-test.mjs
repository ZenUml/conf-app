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
    remotes: [{ key: 'connect', baseUrl: null, operations: ['compute', 'storage'], storage: null, auth: {} }],
    scopes: ['read:a', 'write:a'],
    external: { fetch: { backend: ['https://b', '{"remote":"connect"}'] }, images: ['https://i'] },
    content: null,
  })
})

// Codex review on #1524: a variant edit that drops the connect remote's storage
// declaration (the #383/#460 drift), changes its baseUrl or turns off a token
// must change the summary, or the snapshot cannot catch it.
test('summarize records each remote baseUrl, storage declaration and auth flags', () => {
  const remote = {
    key: 'connect',
    baseUrl: '${BACKEND_API_BASE_URL}',
    operations: ['compute', 'storage'],
    storage: { inScopeEUD: true },
    auth: { appSystemToken: { enabled: true }, appUserToken: { enabled: true } },
  }
  const base = summarize({ remotes: [remote] })
  const withoutStorage = summarize({ remotes: [{ ...remote, storage: undefined }] })
  const otherUrl = summarize({ remotes: [{ ...remote, baseUrl: 'https://elsewhere' }] })
  const noUserToken = summarize({ remotes: [{ ...remote, auth: { ...remote.auth, appUserToken: { enabled: false } } }] })
  assert.notDeepEqual(withoutStorage, base, 'storage declaration')
  assert.notDeepEqual(otherUrl, base, 'baseUrl')
  assert.notDeepEqual(noUserToken, base, 'auth flags')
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
