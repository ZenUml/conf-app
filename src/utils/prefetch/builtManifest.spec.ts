// @vitest-environment node
import { existsSync, readFileSync, readdirSync } from 'node:fs'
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

it.skipIf(!existsSync('dist/index.html'))('keeps pilot and sample checks off an unassigned page’s initial request path', () => {
  const html = readFileSync('dist/index.html', 'utf8')
  expect.soft(html.match(/(?:samplePageContent|pilot)-[\w-]+\.js/g)).toBeNull()
  for (const file of readdirSync('dist/assets').filter(name => /^survey-[\w-]+\.js$/.test(name))) {
    const survey = readFileSync('dist/assets/' + file, 'utf8')
    expect(survey.match(/import\s*(?:[^;]*?from\s*)?["']\.\/pilot-[\w-]+\.js["']/g)).toBeNull()
  }
})
