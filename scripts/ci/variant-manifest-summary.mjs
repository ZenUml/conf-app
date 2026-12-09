#!/usr/bin/env node
// What each variant's generated manifest ships, as a committed snapshot (#904).
//
// manifest.yml is one superset; each variant (lite, full, diagramly, asyncapi)
// is produced by the yq edits in scripts/forge-wizard.mjs (applied in CI through
// scripts/ci/manifest-edits.mjs). A change to those edits, or to manifest.yml,
// can add or drop a module, a scope, a remote or an egress host for one variant
// only. This snapshot makes that a reviewed diff: the node test fails until the
// snapshot is regenerated and committed.
//
//   node scripts/ci/variant-manifest-summary.mjs --update   rewrite the snapshot
//
// Needs mikefarah yq v4 on PATH (CI runners ship it).
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import yaml from 'js-yaml'

import { manifestEditsScript } from './manifest-edits.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
export const VARIANTS = ['lite', 'full', 'diagramly', 'asyncapi']
export const SNAPSHOT_PATH = path.join(root, 'scripts/ci/variant-manifest-summary.json')

const sorted = (values) => [...values].sort()
const entry = (value) => (typeof value === 'string' ? value : JSON.stringify(value))

/** The parts of a manifest that decide what a variant ships and what it may reach. */
export function summarize(manifest) {
  const modules = {}
  for (const [type, list] of Object.entries(manifest.modules ?? {}).sort(([a], [b]) => a.localeCompare(b))) {
    modules[type] = sorted(list.map((module) => module.key))
  }
  const external = {}
  // `fetch` holds { backend: [...], client: [...] }; `images`, `scripts` etc. are plain lists.
  for (const [kind, value] of Object.entries(manifest.permissions?.external ?? {}).sort(([a], [b]) => a.localeCompare(b))) {
    if (Array.isArray(value)) {
      external[kind] = sorted(value.map(entry))
      continue
    }
    external[kind] = {}
    for (const [target, list] of Object.entries(value).sort(([a], [b]) => a.localeCompare(b))) {
      external[kind][target] = sorted(list.map(entry))
    }
  }
  return {
    licensing: manifest.app?.licensing?.enabled === true,
    modules,
    // baseUrl, storage and auth too: dropping the storage declaration (#383/#460)
    // or a token is a per-variant change the snapshot must show.
    remotes: [...(manifest.remotes ?? [])]
      .sort((a, b) => a.key.localeCompare(b.key))
      .map((remote) => ({
        key: remote.key,
        baseUrl: remote.baseUrl ?? null,
        operations: sorted(remote.operations ?? []),
        storage: remote.storage ?? null,
        auth: Object.fromEntries(
          Object.entries(remote.auth ?? {}).sort(([a], [b]) => a.localeCompare(b)).map(([name, value]) => [name, value?.enabled === true]),
        ),
      })),
    scopes: sorted(manifest.permissions?.scopes ?? []),
    external,
    content: manifest.permissions?.content ?? null,
  }
}

/** Apply one variant's edits to a copy of manifest.yml with yq and summarize the result. */
export function variantSummary(variant, manifestText = fs.readFileSync(path.join(root, 'manifest.yml'), 'utf8')) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `variant-manifest-${variant}-`))
  try {
    fs.writeFileSync(path.join(dir, 'manifest.yml'), manifestText)
    fs.writeFileSync(path.join(dir, 'manifest-edits.sh'), manifestEditsScript(variant))
    execFileSync('sh', ['manifest-edits.sh'], { cwd: dir, stdio: 'ignore' })
    return summarize(yaml.load(fs.readFileSync(path.join(dir, 'manifest.yml'), 'utf8')))
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

export function allSummaries() {
  return Object.fromEntries(VARIANTS.map((variant) => [variant, variantSummary(variant)]))
}

export const serialize = (summaries) => `${JSON.stringify(summaries, null, 2)}\n`

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv[2] !== '--update') {
    console.error('usage: variant-manifest-summary.mjs --update')
    process.exit(64)
  }
  fs.writeFileSync(SNAPSHOT_PATH, serialize(allSummaries()))
  console.log(`Wrote ${path.relative(root, SNAPSHOT_PATH)}`)
}
