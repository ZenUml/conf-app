// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import type { PrefetchManifest } from './prefetchAssets'

const file = 'dist/prefetch-manifest.json'
it.skipIf(!existsSync(file))('only prefetches files present in the built renderer bundles', () => {
  const manifest: PrefetchManifest = JSON.parse(readFileSync(file, 'utf8'))
  expect(manifest.renderers.openapi).toEqual(expect.arrayContaining([expect.stringMatching(/\.css$/)]))
  for (const assets of Object.values(manifest.renderers)) {
    expect(assets.filter(asset => !existsSync('dist/' + asset))).toEqual([])
  }
})
