import fs from 'node:fs'

import { load } from 'js-yaml'
import { describe, expect, it } from 'vitest'

import { getManifestEditYqArgs } from '../../scripts/forge-wizard.mjs'
import { variantForAppId } from '../../src/sample-page-variants'
import { samplePageTitle } from '../../src/sample-page'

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
  lite: { SEQUENCE_MACRO_KEY: 'zenuml-sequence-macro-lite', LITE_KEY_SUFFIX: '-lite', LITE_TITLE_SUFFIX: ' Lite' },
  full: { SEQUENCE_MACRO_KEY: 'zenuml-sequence-macro', LITE_KEY_SUFFIX: '', LITE_TITLE_SUFFIX: '' },
  diagramly: { SEQUENCE_MACRO_KEY: 'gpt-diagram-macro', LITE_KEY_SUFFIX: '', LITE_TITLE_SUFFIX: '' },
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

  it('filters removal events to the sample-page titles before invoking the function', () => {
    const removed = manifest.modules.trigger.find((t: any) => t.key === 'sample-page-removed-trigger')
    const titles = Array.from(String(removed.filter.expression).matchAll(/event\.content\?\.title == '([^']+)'/g)).map((m) => m[1])
    const expected = ['lite', 'full', 'diagramly'].map((v) => samplePageTitle(variantForAppId(APP_IDS[v])!))
    expect(new Set(titles)).toEqual(new Set(expected))
    expect(String(removed.filter.expression).split('||')).toHaveLength(expected.length)
  })

  it('never subscribes the sample page to upgrades', () => {
    const t = manifest.modules.trigger.find((x: any) => x.key === 'sample-page-installed-trigger')
    expect(t.events).not.toContain('avi:forge:upgraded:app')
  })

  // Which sample-page modules each variant build ships (owner, 2026-12-07;
  // backfill 2026-12-09): Diagramly all; Lite the install trigger and the
  // backfill; Full and AsyncAPI none.
  const BACKFILL = ['samplePageBackfillFn', 'sample-page-backfill-daily']
  const SHIPS: Record<string, string[]> = {
    diagramly: ['samplePageInstalledFn', 'sample-page-installed-trigger', 'samplePageRemovedFn', 'sample-page-removed-trigger', ...BACKFILL],
    lite: ['samplePageInstalledFn', 'sample-page-installed-trigger', ...BACKFILL],
    full: [],
    asyncapi: [],
  }
  const ALL_KEYS = SHIPS.diagramly

  it('declares the daily backfill on the backfill handler', () => {
    expect(manifest.modules.scheduledTrigger).toContainEqual({
      key: 'sample-page-backfill-daily',
      function: 'samplePageBackfillFn',
      interval: 'day',
    })
    expect(manifest.modules.function).toContainEqual({ key: 'samplePageBackfillFn', handler: 'sample-page.backfillHandler' })
  })

  it('stays within the Forge limit of five scheduled triggers, in the base and in every variant', () => {
    expect(manifest.modules.scheduledTrigger.length).toBeLessThanOrEqual(5)
  })

  it.each(Object.keys(SHIPS))('%s ships exactly its sample-page modules', (variant) => {
    const all = exprsFor(variant).join('\n')
    expect(all).not.toMatch(/del\(\.modules\.trigger\)/)
    const stripsAllScheduled = /del\(\.modules\.scheduledTrigger\)/.test(all)
    for (const key of ALL_KEYS) {
      const stripped = all.includes(`"${key}"`) || (key === 'sample-page-backfill-daily' && stripsAllScheduled)
      expect(stripped, `${variant} strips ${key}`).toBe(!SHIPS[variant].includes(key))
    }
  })

  it('asyncapi has no sample-page variant config', () => {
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

  it.each(['lite', 'full', 'diagramly'])('the %s page names the slash-menu title of its own diagram macro', (variant) => {
    const v = variantForAppId(APP_IDS[variant])!
    const seq = manifest.modules.macro.find((m: any) => m.key === '${SEQUENCE_MACRO_KEY}')
    const title = String(seq.title).replace(/\$\{(\w+)\}/g, (_: string, name: string) => SUBST[variant][name] ?? '')
    expect(v.insertMacroTitle).toBe(title)
  })
})
