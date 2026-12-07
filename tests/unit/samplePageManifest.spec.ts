import fs from 'node:fs'

import { load } from 'js-yaml'
import { describe, expect, it } from 'vitest'

import { getManifestEditYqArgs } from '../../scripts/forge-wizard.mjs'
import { variantForAppId } from '../../src/sample-page-variants'

const manifest = load(fs.readFileSync('manifest.yml', 'utf8')) as any
const exprsFor = (variant: string): string[] =>
  getManifestEditYqArgs(variant).map((x: { expr: string }) => x.expr)

const APP_IDS: Record<string, string> = {
  lite: '8ad26115-211f-4216-971b-0540f606303d',
  full: 'd9e4002b-120b-426b-834b-402a4a5adce7',
  diagramly: '01ede8b1-4e88-451a-b9ef-89eeef93afaf',
  asyncapi: '49017727-af19-4ab6-8d5a-7d28108936b6',
}
// Manifest key templates after variable substitution, per variant.
const SUBST: Record<string, Record<string, string>> = {
  lite: { SEQUENCE_MACRO_KEY: 'zenuml-sequence-macro-lite', LITE_KEY_SUFFIX: '-lite' },
  full: { SEQUENCE_MACRO_KEY: 'zenuml-sequence-macro', LITE_KEY_SUFFIX: '' },
  diagramly: { SEQUENCE_MACRO_KEY: 'gpt-diagram-macro', LITE_KEY_SUFFIX: '' },
}

describe('sample page manifest wiring', () => {
  it('declares the install and removal triggers on Forge functions', () => {
    expect(manifest.modules.trigger).toContainEqual({
      key: 'sample-page-installed-trigger',
      function: 'samplePageInstalledFn',
      events: ['avi:forge:installed:app'],
    })
    const removed = manifest.modules.trigger.find((t: any) => t.key === 'sample-page-removed-trigger')
    expect(removed.function).toBe('samplePageRemovedFn')
    expect(removed.events).toEqual([
      'avi:confluence:trashed:page',
      'avi:confluence:archived:page',
      'avi:confluence:deleted:page',
    ])
    const fnKeys = manifest.modules.function.map((f: any) => f.key)
    expect(fnKeys).toEqual(expect.arrayContaining(['samplePageInstalledFn', 'samplePageRemovedFn']))
  })

  it('never subscribes the sample page to upgrades', () => {
    const t = manifest.modules.trigger.find((x: any) => x.key === 'sample-page-installed-trigger')
    expect(t.events).not.toContain('avi:forge:upgraded:app')
  })

  it.each(['lite', 'full', 'diagramly'])('%s keeps the sample-page functions and triggers', (variant) => {
    const all = exprsFor(variant).join('\n')
    expect(all).not.toMatch(/samplePageInstalledFn|samplePageRemovedFn|sample-page-(installed|removed)-trigger/)
    expect(all).not.toMatch(/del\(\.modules\.trigger\)/)
  })

  it('asyncapi strips both sample-page functions and triggers', () => {
    const all = exprsFor('asyncapi').join('\n')
    for (const key of ['samplePageInstalledFn', 'samplePageRemovedFn', 'sample-page-installed-trigger', 'sample-page-removed-trigger']) {
      expect(all).toContain(`"${key}"`)
    }
    expect(variantForAppId(APP_IDS.asyncapi)).toBeNull()
  })

  it.each(['lite', 'full', 'diagramly'])('every %s sample macro is a macro that variant ships', (variant) => {
    const v = variantForAppId(APP_IDS[variant])!
    expect(v.productType).toBe(variant)
    const shipped = manifest.modules.macro
      .map((m: any) => m.key.replace(/\$\{(\w+)\}/g, (_: string, name: string) => SUBST[variant][name] ?? ''))
    const strips = exprsFor(variant).filter((e) => e.includes('.modules.macro'))
    for (const macro of v.macros) {
      expect(shipped, `${variant} ${macro.macroKey}`).toContain(macro.macroKey)
      const strippedByKey = strips.some((e) => e.includes(`"${macro.macroKey}"`))
      expect(strippedByKey, `${variant} strips ${macro.macroKey}`).toBe(false)
    }
  })
})
