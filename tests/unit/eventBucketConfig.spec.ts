import fs from 'node:fs'

import { describe, expect, it } from 'vitest'

// EVENT_BUCKET bucket per wrangler config and Pages environment. Staging, PR
// preview and dev must never write into the production bucket `atlassian-events`.
function eventBuckets(file: string): Record<string, string> {
  const config = fs.readFileSync(file, 'utf8')
  const found: Record<string, string> = {}
  const pattern = /^\[\[\s*(?:env\.(\w+)\.)?r2_buckets\s*\]\]\s*\nbinding\s*=\s*"EVENT_BUCKET"\s*\nbucket_name\s*=\s*"([^"]+)"/gm
  for (const match of config.matchAll(pattern)) found[match[1] ?? 'top-level'] = match[2]
  return found
}

describe('EVENT_BUCKET R2 bindings', () => {
  it('staging and PR preview use the staging bucket', () => {
    expect(eventBuckets('wrangler-stg.toml')).toEqual({
      production: 'atlassian-events-stg',
      preview: 'atlassian-events-stg',
    })
  })

  it('local dev and the dev Pages environment use the dev bucket', () => {
    expect(eventBuckets('wrangler-dev.toml')).toEqual({
      'top-level': 'atlassian-events-dev',
      production: 'atlassian-events-dev',
    })
  })

  it('production keeps the production bucket', () => {
    expect(eventBuckets('wrangler-prod.toml')).toEqual({ production: 'atlassian-events' })
  })
})
