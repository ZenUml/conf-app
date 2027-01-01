import fs from 'node:fs'

import { describe, expect, it } from 'vitest'

// SPACE_LICENSE_KV holds paid space licences. Staging and PR preview must never
// bind the production namespace: a test-mode Stripe payment or an admin call
// there would write a real licence.
const PRODUCTION = '8969e8528105403bb2d9adca9fc16567'
const NON_PRODUCTION = 'e56fcb64cca74e10aac68e1d57b6c05b' // SPACE_LICENSE_KV_preview

function licenseNamespaces(file: string): Record<string, string> {
  const config = fs.readFileSync(file, 'utf8')
  const found: Record<string, string> = {}
  const pattern = /^\[\[\s*(?:env\.(\w+)\.)?kv_namespaces\s*\]\]\s*\nbinding\s*=\s*"SPACE_LICENSE_KV"\s*\nid\s*=\s*"([^"]+)"/gm
  for (const match of config.matchAll(pattern)) found[match[1] ?? 'top-level'] = match[2]
  return found
}

describe('SPACE_LICENSE_KV bindings', () => {
  it('staging and PR preview use the non-production namespace', () => {
    expect(licenseNamespaces('wrangler-stg.toml')).toEqual({
      production: NON_PRODUCTION,
      preview: NON_PRODUCTION,
    })
  })

  it('local dev uses the non-production namespace', () => {
    expect(licenseNamespaces('wrangler-dev.toml')).toEqual({
      'top-level': NON_PRODUCTION,
      production: NON_PRODUCTION,
    })
  })

  it('production keeps the production namespace', () => {
    expect(licenseNamespaces('wrangler-prod.toml')).toEqual({ production: PRODUCTION })
  })
})
