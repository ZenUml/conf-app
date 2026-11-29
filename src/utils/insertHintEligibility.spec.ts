import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const isInsertHintEnabled = vi.hoisted(() => vi.fn())
const forgeRequest = vi.hoisted(() => vi.fn())
vi.mock('@/apis/aiTitleFeatureFlag', () => ({ isInsertHintEnabled }))
vi.mock('@/utils/requestUtil', () => ({ forgeRequest }))
vi.mock('@/model/globals', () => ({
  default: {
    apWrapper: {
      getMacroContentTypes: () => ['forge:app:env:zenuml-content-sequence', 'forge:app:env:zenuml-content-graph'],
    },
  },
}))

import forgeGlobal from '@/model/globals/forgeGlobal'
import { isInsertHintPendingNow } from './insertHint'
import { buildInsertHintCreatorCql, resolveInsertHintEligibility } from './insertHintEligibility'

const original = (forgeGlobal as any).forgeContext

describe('resolveInsertHintEligibility', () => {
  beforeEach(() => {
    isInsertHintEnabled.mockReset()
    isInsertHintEnabled.mockResolvedValue(true)
    forgeRequest.mockReset()
    forgeRequest.mockResolvedValue({ results: [] })
    localStorage.clear()
    localStorage.setItem('mockClientDomain', 'example-tenant')
    vi.stubEnv('PRODUCT_TYPE', 'lite')
    ;(forgeGlobal as any).forgeContext = {
      accountId: 'acct-1',
      extension: { location: 'https://example-tenant.atlassian.net/wiki/spaces/ENG/pages/edit-v2/555' },
    }
  })
  afterEach(() => {
    ;(forgeGlobal as any).forgeContext = original
    vi.unstubAllEnvs()
    localStorage.clear()
  })

  it('asks for one diagram of this variant created by the current user', () => {
    expect(buildInsertHintCreatorCql(['forge:a:b:zenuml-content-sequence', 'forge:a:b:zenuml-content-graph'])).toBe(
      '(type="forge:a:b:zenuml-content-sequence" or type="forge:a:b:zenuml-content-graph") and creator = currentUser()',
    )
  })

  it('is eligible when the flag is on and the user created no diagram', async () => {
    await expect(resolveInsertHintEligibility()).resolves.toBe('eligible')
    const url = forgeRequest.mock.calls[0][0] as string
    expect(url.startsWith('/wiki/rest/api/search?cql=')).toBe(true)
    expect(url).toContain('&limit=1')
    expect(decodeURIComponent(url)).toContain('creator = currentUser()')
  })

  it('does not search when the flag is off', async () => {
    isInsertHintEnabled.mockResolvedValue(false)
    await expect(resolveInsertHintEligibility()).resolves.toBe('flag-off')
    expect(forgeRequest).not.toHaveBeenCalled()
  })

  it('a creator is not eligible, and the gate remembers it', async () => {
    forgeRequest.mockResolvedValue({ results: [{ content: { id: '123' } }] })
    await expect(resolveInsertHintEligibility()).resolves.toBe('has-created')
    expect(isInsertHintPendingNow()).toBe(false)
  })

  it('an error envelope (no results array) is unknown, not "never created"', async () => {
    forgeRequest.mockResolvedValue({ statusCode: 400, message: 'Could not parse cql' })
    await expect(resolveInsertHintEligibility()).resolves.toBe('unknown')
    expect(isInsertHintPendingNow()).toBe(true)
  })

  it('a failed search is unknown', async () => {
    forgeRequest.mockRejectedValue(new Error('network'))
    await expect(resolveInsertHintEligibility()).resolves.toBe('unknown')
  })
})
